import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";
import { pkceChallenge, randomToken } from "../src/crypto.js";

const ORIGIN = "https://example.workers.dev";
const REDIRECT = "https://client.example/callback";

function form(body) {
  return new URLSearchParams(body).toString();
}

async function setupAndLogin(env) {
  await worker.fetch(
    new Request(ORIGIN + "/setup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        bootstrap_secret: "test-bootstrap-secret",
        password: "a-strong-password-123",
        password_confirm: "a-strong-password-123",
      }),
    }),
    env,
    {},
  );
  const loggedIn = await worker.fetch(
    new Request(ORIGIN + "/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ password: "a-strong-password-123", next: "/dashboard" }),
    }),
    env,
    {},
  );
  return (loggedIn.headers.get("set-cookie") ?? "").split(";")[0];
}

async function register(env, redirectUris = [REDIRECT]) {
  const response = await worker.fetch(
    new Request(ORIGIN + "/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: redirectUris, client_name: "Test Client" }),
    }),
    env,
    {},
  );
  assert.equal(response.status, 201);
  return response.json();
}

async function authorize(env, cookie, clientId, { verifier, scope = "telegram:read", state = "state-123", redirectUri = REDIRECT } = {}) {
  const challenge = await pkceChallenge(verifier);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: ORIGIN + "/mcp",
  });
  const consent = await worker.fetch(
    new Request(ORIGIN + "/oauth/authorize?" + params.toString(), { headers: { cookie } }),
    env,
    {},
  );
  assert.equal(consent.status, 200, await consent.clone().text().then((t) => t.slice(0, 200)));
  const html = await consent.text();
  const csrf = html.match(/name="csrf_token" value="([^"]+)"/u)[1];
  const approved = await worker.fetch(
    new Request(ORIGIN + "/oauth/authorize", {
      method: "POST",
      headers: {
        cookie,
        origin: ORIGIN,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form({
        csrf_token: csrf,
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: ORIGIN + "/mcp",
        action: "approve",
      }),
    }),
    env,
    {},
  );
  assert.equal(approved.status, 302);
  const location = new URL(approved.headers.get("location"));
  return { code: location.searchParams.get("code"), state: location.searchParams.get("state"), redirect: location };
}

async function exchange(env, { code, verifier, clientId, redirectUri = REDIRECT }) {
  return worker.fetch(
    new Request(ORIGIN + "/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
        resource: ORIGIN + "/mcp",
      }),
    }),
    env,
    {},
  );
}

test("metadata endpoints describe the real endpoints and scopes", async () => {
  const env = await testEnv();
  const prm = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-protected-resource"), env, {})).json();
  assert.equal(prm.resource, ORIGIN + "/mcp");
  assert.deepEqual(prm.authorization_servers, [ORIGIN]);
  assert.ok(prm.scopes_supported.includes("telegram:send"));

  const prmMcp = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-protected-resource/mcp"), env, {})).json();
  assert.equal(prmMcp.resource, ORIGIN + "/mcp");

  const as = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-authorization-server"), env, {})).json();
  assert.equal(as.issuer, ORIGIN);
  assert.equal(as.authorization_endpoint, ORIGIN + "/oauth/authorize");
  assert.equal(as.token_endpoint, ORIGIN + "/oauth/token");
  assert.equal(as.revocation_endpoint, ORIGIN + "/oauth/revoke");
  assert.equal(as.registration_endpoint, ORIGIN + "/oauth/register");
  assert.equal(as.client_id_metadata_document_supported, true);
  assert.equal(as.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);

  const asMcp = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-authorization-server/mcp"), env, {})).json();
  assert.equal(asMcp.issuer, ORIGIN);
});

test("full authorization code + PKCE flow issues a usable access token", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const { code, state, redirect } = await authorize(env, cookie, client.client_id, { verifier });
  assert.ok(code);
  assert.equal(state, "state-123");
  assert.equal(redirect.searchParams.get("iss"), ORIGIN);

  const tokenResponse = await exchange(env, { code, verifier, clientId: client.client_id });
  assert.equal(tokenResponse.status, 200);
  const tokens = await tokenResponse.json();
  assert.equal(tokens.token_type, "Bearer");
  assert.equal(tokens.expires_in, 600);
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);
  assert.equal(tokens.scope, "telegram:read");

  // The issued token opens /mcp (protocol check happens at the handler;
  // here the gate must pass instead of returning 401).
  const mcp = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + tokens.access_token, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: {} }),
    }),
    env,
    {},
  );
  assert.notEqual(mcp.status, 401);
});

test("authorization codes are single-use", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const { code } = await authorize(env, cookie, client.client_id, { verifier });
  const first = await exchange(env, { code, verifier, clientId: client.client_id });
  assert.equal(first.status, 200);
  const replay = await exchange(env, { code, verifier, clientId: client.client_id });
  assert.equal(replay.status, 400);
  const body = await replay.json();
  assert.equal(body.error, "invalid_grant");
});

test("wrong PKCE verifier, wrong redirect URI, and wrong client are rejected", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);

  const verifier = randomToken(32);
  const { code } = await authorize(env, cookie, client.client_id, { verifier });
  const wrongVerifier = await exchange(env, { code, verifier: randomToken(32), clientId: client.client_id });
  assert.equal(wrongVerifier.status, 400);
  const retryWithCorrectVerifier = await exchange(env, { code, verifier, clientId: client.client_id });
  assert.equal(retryWithCorrectVerifier.status, 200);

  const verifier2 = randomToken(32);
  const second = await authorize(env, cookie, client.client_id, { verifier: verifier2, state: "s2" });
  const wrongRedirect = await exchange(env, { code: second.code, verifier: verifier2, clientId: client.client_id, redirectUri: "https://client.example/other" });
  assert.equal(wrongRedirect.status, 400);

  const verifier3 = randomToken(32);
  const third = await authorize(env, cookie, client.client_id, { verifier: verifier3, state: "s3" });
  const otherClient = await register(env, ["https://other.example/callback"]);
  const wrongClient = await exchange(env, { code: third.code, verifier: verifier3, clientId: otherClient.client_id });
  assert.equal(wrongClient.status, 400);
});

test("redirect URI manipulation at the authorize endpoint is rejected", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const challenge = await pkceChallenge(verifier);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: "https://evil.example/callback",
    scope: "telegram:read",
    state: "x",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  const response = await worker.fetch(
    new Request(ORIGIN + "/oauth/authorize?" + params.toString(), { headers: { cookie } }),
    env,
    {},
  );
  // Untrusted redirect: error shown in-page, never redirected to the attacker.
  assert.equal(response.status, 400);
  const location = response.headers.get("location");
  assert.ok(!location || !location.startsWith("https://evil.example"));
});

test("state is required and unknown scopes are rejected", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const challenge = await pkceChallenge(verifier);
  const noState = await worker.fetch(
    new Request(
      ORIGIN + "/oauth/authorize?" + new URLSearchParams({
        response_type: "code",
        client_id: client.client_id,
        redirect_uri: REDIRECT,
        scope: "telegram:read",
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString(),
      { headers: { cookie } },
    ),
    env,
    {},
  );
  assert.equal(noState.status, 302);
  assert.match(noState.headers.get("location"), /error=invalid_request/u);

  const badScope = await worker.fetch(
    new Request(
      ORIGIN + "/oauth/authorize?" + new URLSearchParams({
        response_type: "code",
        client_id: client.client_id,
        redirect_uri: REDIRECT,
        scope: "telegram:everything",
        state: "s",
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString(),
      { headers: { cookie } },
    ),
    env,
    {},
  );
  assert.equal(badScope.status, 302);
  assert.match(badScope.headers.get("location"), /error=invalid_scope/u);
});

test("consent denial redirects with access_denied and issues no code", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const challenge = await pkceChallenge(verifier);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: REDIRECT,
    scope: "telegram:read",
    state: "deny-state",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: ORIGIN + "/mcp",
  });
  const consent = await worker.fetch(
    new Request(ORIGIN + "/oauth/authorize?" + params.toString(), { headers: { cookie } }),
    env,
    {},
  );
  const csrf = (await consent.text()).match(/name="csrf_token" value="([^"]+)"/u)[1];
  const denied = await worker.fetch(
    new Request(ORIGIN + "/oauth/authorize", {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: form({
        csrf_token: csrf,
        response_type: "code",
        client_id: client.client_id,
        redirect_uri: REDIRECT,
        scope: "telegram:read",
        state: "deny-state",
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: ORIGIN + "/mcp",
        action: "deny",
      }),
    }),
    env,
    {},
  );
  assert.equal(denied.status, 302);
  const location = new URL(denied.headers.get("location"));
  assert.equal(location.searchParams.get("error"), "access_denied");
  assert.equal(location.searchParams.get("code"), null);
});

test("DCR rejects dangerous redirect URIs", async () => {
  const env = await testEnv();
  for (const bad of [
    ["https://example.com/cb#fragment"],
    ["https://*.example.com/cb"],
    ["javascript:alert(1)"],
    ["https://user:pass@example.com/cb"],
    ["http://example.com/cb"],
    [],
  ]) {
    const response = await worker.fetch(
      new Request(ORIGIN + "/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: bad }),
      }),
      env,
      {},
    );
    assert.notEqual(response.status, 201, JSON.stringify(bad));
  }
  // Loopback HTTP is allowed for local clients.
  const ok = await worker.fetch(
    new Request(ORIGIN + "/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:8080/callback"] }),
    }),
    env,
    {},
  );
  assert.equal(ok.status, 201);
});

test("refresh rotates tokens and replay revokes the whole family and grant", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const { code } = await authorize(env, cookie, client.client_id, { verifier });
  const first = await exchange(env, { code, verifier, clientId: client.client_id });
  const tokens = await first.json();

  const refresh = async (refreshToken) =>
    worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: client.client_id,
        }),
      }),
      env,
      {},
    );

  const rotated = await refresh(tokens.refresh_token);
  assert.equal(rotated.status, 200);
  const rotatedTokens = await rotated.json();
  assert.notEqual(rotatedTokens.access_token, tokens.access_token);
  assert.notEqual(rotatedTokens.refresh_token, tokens.refresh_token);

  // Old access token still works until expiry (it was not revoked by rotation).
  // Replaying the old refresh token must fail and revoke the family.
  const replay = await refresh(tokens.refresh_token);
  assert.equal(replay.status, 400);

  // The rotated refresh token is now dead too (family revoked).
  const afterReplay = await refresh(rotatedTokens.refresh_token);
  assert.equal(afterReplay.status, 400);

  // The rotated access token is dead too (grant revoked).
  const mcp = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + rotatedTokens.access_token },
      body: "{}",
    }),
    env,
    {},
  );
  assert.equal(mcp.status, 401);
});

test("refresh-token rotation rolls back completely when one insert fails", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const { code } = await authorize(env, cookie, client.client_id, { verifier });
  const issued = await exchange(env, { code, verifier, clientId: client.client_id });
  const tokens = await issued.json();
  const refresh = (refreshToken) => worker.fetch(new Request(ORIGIN + "/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: client.client_id }),
  }), env, {});

  env.DB.exec("CREATE TRIGGER reject_refresh_insert BEFORE INSERT ON oauth_access_tokens BEGIN SELECT RAISE(FAIL, 'injected refresh failure'); END;");
  await assert.rejects(() => refresh(tokens.refresh_token));
  env.DB.exec("DROP TRIGGER reject_refresh_insert");

  const oldHash = await (await import("../src/crypto.js")).sha256Hex(tokens.refresh_token);
  const oldRecord = await env.DB.prepare("SELECT revoked_at, replaced_by_hash FROM oauth_refresh_tokens WHERE token_hash = ?").bind(oldHash).first();
  assert.equal(oldRecord.revoked_at, null);
  assert.equal(oldRecord.replaced_by_hash, null);

  const retry = await refresh(tokens.refresh_token);
  assert.equal(retry.status, 200);
});

test("revocation rejects the revoked access token; unknown tokens return 200", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const { code } = await authorize(env, cookie, client.client_id, { verifier });
  const tokens = await (await exchange(env, { code, verifier, clientId: client.client_id })).json();

  const revoked = await worker.fetch(
    new Request(ORIGIN + "/oauth/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ token: tokens.access_token, token_type_hint: "access_token", client_id: client.client_id }),
    }),
    env,
    {},
  );
  assert.equal(revoked.status, 200);

  const mcp = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + tokens.access_token },
      body: "{}",
    }),
    env,
    {},
  );
  assert.equal(mcp.status, 401);

  const unknown = await worker.fetch(
    new Request(ORIGIN + "/oauth/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ token: "no-such-token" }),
    }),
    env,
    {},
  );
  assert.equal(unknown.status, 200);
});

test("CIMD clients are fetched, validated, and can complete the flow", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const docUrl = "https://client.example/.well-known/oauth-client";
  const doc = {
    client_id: docUrl,
    client_name: "CIMD Client",
    redirect_uris: [REDIRECT],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    // ChatGPT supports both methods and can express private_key_jwt as its
    // preference. This Worker must negotiate the shared "none" method.
    token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
    token_endpoint_auth_method: "private_key_jwt",
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url) === docUrl) {
      return new Response(JSON.stringify(doc), { headers: { "content-type": "application/json" } });
    }
    return originalFetch(url);
  };
  try {
    const verifier = randomToken(32);
    const { code } = await authorize(env, cookie, docUrl, { verifier });
    assert.ok(code);
    const tokens = await exchange(env, { code, verifier, clientId: docUrl });
    assert.equal(tokens.status, 200);

    // A public CIMD client negotiated "none": credentials must not be
    // accepted or silently ignored at the token endpoint.
    const assertion = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({
          grant_type: "refresh_token",
          client_id: docUrl,
          refresh_token: "unused",
          client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          client_assertion: "not-a-valid-assertion",
        }),
      }),
      env,
      {},
    );
    assert.equal(assertion.status, 401);

    const secret = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          authorization: "Basic " + btoa(docUrl + ":unexpected-secret"),
        },
        body: form({
          grant_type: "refresh_token",
          client_id: docUrl,
          refresh_token: "unused",
        }),
      }),
      env,
      {},
    );
    assert.equal(secret.status, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ChatGPT first-party CIMD is resolved locally without a Worker outbound fetch", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const clientId = "https://chatgpt.com/oauth/client.json";
  const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
  const originalFetch = globalThis.fetch;
  let metadataFetches = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://chatgpt.com/oauth/")) {
      metadataFetches += 1;
      return new Response("Cloudflare challenge", { status: 403 });
    }
    return originalFetch(url, init);
  };
  try {
    const verifier = randomToken(32);
    const { code, redirect } = await authorize(env, cookie, clientId, { verifier, redirectUri });
    assert.ok(code);
    assert.equal(redirect.searchParams.get("iss"), ORIGIN);
    assert.equal(metadataFetches, 0);

    const row = await env.DB.prepare("SELECT client_type, redirect_uris FROM oauth_clients WHERE client_id = ?")
      .bind(clientId).first();
    assert.equal(row.client_type, "cimd");
    assert.deepEqual(JSON.parse(row.redirect_uris), [redirectUri]);

    const tokenResponse = await exchange(env, { code, verifier, clientId, redirectUri });
    assert.equal(tokenResponse.status, 200);
    const tokens = await tokenResponse.json();
    assert.ok(tokens.access_token);
    assert.ok(tokens.refresh_token);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ChatGPT callback-specific CIMD IDs map only to their matching redirect", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const callbackId = "Ab12_cd-34";
  const clientId = "https://chatgpt.com/oauth/" + callbackId + "/client.json";
  const redirectUri = "https://chatgpt.com/connector/oauth/" + callbackId;
  const verifier = randomToken(32);
  const { code } = await authorize(env, cookie, clientId, { verifier, redirectUri });
  const tokenResponse = await exchange(env, { code, verifier, clientId, redirectUri });
  assert.equal(tokenResponse.status, 200);
  const row = await env.DB.prepare("SELECT redirect_uris FROM oauth_clients WHERE client_id = ?")
    .bind(clientId).first();
  assert.deepEqual(JSON.parse(row.redirect_uris), [redirectUri]);

  const wrong = await worker.fetch(new Request(ORIGIN + "/oauth/authorize?" + new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "https://chatgpt.com/connector/oauth/another-id",
    scope: "telegram:read",
    state: "wrong-callback",
    code_challenge: await pkceChallenge(randomToken(32)),
    code_challenge_method: "S256",
  }), { headers: { cookie } }), env, {});
  assert.equal(wrong.status, 400);
});

test("anonymous authorize requests do not cause an outbound CIMD fetch", async () => {
  const env = await testEnv();
  const docUrl = "https://client.example/.well-known/client.json";
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      client_id: docUrl, client_name: "Client", redirect_uris: [REDIRECT],
    }), { headers: { "content-type": "application/json" } });
  };
  try {
    const response = await worker.fetch(new Request(ORIGIN + "/oauth/authorize?" +
      new URLSearchParams({ client_id: docUrl, redirect_uri: REDIRECT }).toString()), env, {});
    assert.equal(response.status, 302);
    assert.equal(new URL(response.headers.get("location")).pathname, "/login");
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("CIMD documents with mismatched client_id or private hosts are rejected", async () => {
  const { fetchClientMetadata } = await import("../src/oauth-server.js");
  const stub = async (url) => {
    if (String(url).includes("mismatch")) {
      return new Response(JSON.stringify({ client_id: "https://other.example/x", redirect_uris: [REDIRECT] }), { headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { headers: { "content-type": "application/json" } });
  };
  const mismatch = await fetchClientMetadata("https://client.example/mismatch", stub);
  assert.ok(mismatch.error);
  const privateHost = await fetchClientMetadata("https://192.168.1.10/.well-known/oauth-client", stub);
  assert.ok(privateHost.error);
  const httpDoc = await fetchClientMetadata("http://client.example/doc", stub);
  assert.ok(httpDoc.error);
  const redirect = await fetchClientMetadata("https://client.example/redirect", async () =>
    new Response("", { status: 302, headers: { location: "https://127.0.0.1/private", "content-type": "application/json" } }));
  assert.ok(redirect.error);
  const wrongType = await fetchClientMetadata("https://client.example/html", async () =>
    new Response("{}", { headers: { "content-type": "text/html" } }));
  assert.ok(wrongType.error);

  const privateKeyOnlyUrl = "https://client.example/private-key-only";
  const privateKeyOnly = await fetchClientMetadata(privateKeyOnlyUrl, async () =>
    new Response(JSON.stringify({
      client_id: privateKeyOnlyUrl,
      client_name: "Private key only",
      redirect_uris: [REDIRECT],
      token_endpoint_auth_methods_supported: ["private_key_jwt"],
      token_endpoint_auth_method: "private_key_jwt",
    }), { headers: { "content-type": "application/json" } }));
  assert.ok(privateKeyOnly.error);

  const inconsistentPreferenceUrl = "https://client.example/inconsistent";
  const inconsistentPreference = await fetchClientMetadata(inconsistentPreferenceUrl, async () =>
    new Response(JSON.stringify({
      client_id: inconsistentPreferenceUrl,
      client_name: "Inconsistent methods",
      redirect_uris: [REDIRECT],
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
      token_endpoint_auth_method: "client_secret_basic",
    }), { headers: { "content-type": "application/json" } }));
  assert.ok(inconsistentPreference.error);

  const queryUrl = await fetchClientMetadata("https://client.example/client.json?version=1", async () =>
    new Response(JSON.stringify({
      client_id: "https://client.example/client.json?version=1",
      client_name: "Query URL",
      redirect_uris: [REDIRECT],
    }), { headers: { "content-type": "application/json" } }));
  assert.ok(queryUrl.error);
});
