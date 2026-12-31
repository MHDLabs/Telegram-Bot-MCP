import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";
import { pkceChallenge, randomToken } from "../src/crypto.js";
import { claimTelegramAdmin } from "../src/store.js";

const ORIGIN = "https://example.workers.dev";
const REDIRECT = "https://client.example/callback";
const ADMIN_ID = 456789;
let webhookUpdateId = 7000;

function form(body) {
  return new URLSearchParams(body).toString();
}

async function setupAndLogin(env) {
  env.__botMessages = [];
  env.__telegramFetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const body = JSON.parse(init.body);
    if (method === "sendMessage") env.__botMessages.push(body);
    const result = method === "answerCallbackQuery" ? true : {
      message_id: webhookUpdateId,
      chat: { id: ADMIN_ID, type: "private" },
      text: body.text ?? "",
    };
    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  await claimTelegramAdmin(env.DB, {
    chatId: String(ADMIN_ID),
    userId: String(ADMIN_ID),
    createdAt: Math.floor(Date.now() / 1000),
  });
  return "";
}

async function register(env, redirectUris = [REDIRECT], tokenEndpointAuthMethod = "none") {
  const response = await worker.fetch(
    new Request(ORIGIN + "/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        redirect_uris: redirectUris,
        client_name: "Test Client",
        token_endpoint_auth_method: tokenEndpointAuthMethod,
      }),
    }),
    env,
    {},
  );
  assert.equal(response.status, 201);
  return response.json();
}

async function simulateBotDecision(env, requestId, decision) {
  webhookUpdateId += 1;
  const action = decision === "deny" ? "d" : "a";
  const update = {
    update_id: webhookUpdateId,
    callback_query: {
      id: "callback-" + webhookUpdateId,
      from: { id: ADMIN_ID, first_name: "Owner" },
      message: {
        message_id: webhookUpdateId,
        chat: { id: ADMIN_ID, type: "private" },
      },
      data: "oa:" + action + ":" + requestId,
    },
  };
  const response = await worker.fetch(
    new Request(ORIGIN + "/webhook/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": "test-webhook-secret",
      },
      body: JSON.stringify(update),
    }),
    env,
    {},
  );
  assert.equal(response.status, 200, await response.clone().text());
}

async function authorize(env, cookie, clientId, {
  verifier,
  scope = "telegram:read",
  state = "state-123",
  redirectUri = REDIRECT,
  decision = "approve",
} = {}) {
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
  const waiting = await worker.fetch(
    new Request(ORIGIN + "/oauth/authorize?" + params.toString()),
    env,
    {},
  );
  assert.equal(waiting.status, 200, await waiting.clone().text());
  const html = await waiting.text();
  const requestId = html.match(/data-request-id="([A-Za-z0-9_-]+)"/u)?.[1];
  assert.ok(requestId, "waiting page must contain its pending request ID");
  assert.ok(env.__botMessages.length > 0, "approval request must be sent to Telegram");

  await simulateBotDecision(env, requestId, decision);
  const polled = await worker.fetch(new Request(ORIGIN + "/oauth/poll/" + requestId), env, {});
  assert.equal(polled.status, 200);
  const result = await polled.json();
  assert.equal(result.status, decision === "approve" ? "approved" : "denied");
  const redirect = new URL(result.redirect_url);
  return {
    code: redirect.searchParams.get("code"),
    state: redirect.searchParams.get("state"),
    redirect,
    requestId,
  };
}

async function exchange(env, { code, verifier, clientId, clientSecret, redirectUri = REDIRECT }) {
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  if (clientSecret) headers.authorization = "Basic " + btoa(clientId + ":" + clientSecret);
  return worker.fetch(
    new Request(ORIGIN + "/oauth/token", {
      method: "POST",
      headers,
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
  assert.ok(prm.scopes_supported.includes("telegram:archive"));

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

test("Telegram denial redirects with access_denied and issues no code", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env);
  const verifier = randomToken(32);
  const { redirect } = await authorize(env, cookie, client.client_id, {
    verifier,
    state: "deny-state",
    decision: "deny",
  });
  assert.equal(redirect.searchParams.get("error"), "access_denied");
  assert.equal(redirect.searchParams.get("state"), "deny-state");
  assert.equal(redirect.searchParams.get("code"), null);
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
      body: form({ token: "no-such-token", client_id: client.client_id }),
    }),
    env,
    {},
  );
  assert.equal(unknown.status, 200);
});

test("revocation requires client authentication and cannot revoke another client's token", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const ownerClient = await register(env);
  const otherClient = await register(env);
  const verifier = randomToken(32);
  const { code } = await authorize(env, cookie, ownerClient.client_id, { verifier });
  const tokens = await (await exchange(env, {
    code, verifier, clientId: ownerClient.client_id,
  })).json();

  const revoke = (body) => worker.fetch(
    new Request(ORIGIN + "/oauth/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form(body),
    }),
    env,
    {},
  );

  const unauthenticated = await revoke({
    token: tokens.access_token, token_type_hint: "access_token",
  });
  assert.equal(unauthenticated.status, 401);

  const foreign = await revoke({
    token: tokens.access_token,
    token_type_hint: "access_token",
    client_id: otherClient.client_id,
  });
  assert.equal(foreign.status, 200);

  const stillValid = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + tokens.access_token },
      body: "{}",
    }),
    env,
    {},
  );
  assert.notEqual(stillValid.status, 401);

  const owned = await revoke({
    token: tokens.access_token,
    token_type_hint: "access_token",
    client_id: ownerClient.client_id,
  });
  assert.equal(owned.status, 200);

  const revoked = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + tokens.access_token },
      body: "{}",
    }),
    env,
    {},
  );
  assert.equal(revoked.status, 401);
});

test("confidential clients must authenticate to revoke their own tokens", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const client = await register(env, [REDIRECT], "client_secret_basic");
  assert.ok(client.client_secret);
  const verifier = randomToken(32);
  const { code } = await authorize(env, cookie, client.client_id, { verifier });
  const tokensResponse = await exchange(env, {
    code, verifier, clientId: client.client_id, clientSecret: client.client_secret,
  });
  assert.equal(tokensResponse.status, 200);
  const tokens = await tokensResponse.json();

  const unauthenticated = await worker.fetch(
    new Request(ORIGIN + "/oauth/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        token: tokens.access_token,
        token_type_hint: "access_token",
        client_id: client.client_id,
      }),
    }),
    env,
    {},
  );
  assert.equal(unauthenticated.status, 401);

  const authenticated = await worker.fetch(
    new Request(ORIGIN + "/oauth/revoke", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: "Basic " + btoa(client.client_id + ":" + client.client_secret),
      },
      body: form({
        token: tokens.access_token,
        token_type_hint: "access_token",
        client_id: client.client_id,
      }),
    }),
    env,
    {},
  );
  assert.equal(authenticated.status, 200);
  env.DB.close();
});

test("revoking a refresh token also invalidates access tokens for its grant", async () => {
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
      body: form({
        token: tokens.refresh_token,
        token_type_hint: "refresh_token",
        client_id: client.client_id,
      }),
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
  env.DB.close();
});

test("CIMD clients are fetched, validated, and can complete the flow", async () => {
  const env = await testEnv();
  const cookie = await setupAndLogin(env);
  const docUrl = "https://claude.ai/oauth/mcp-oauth-client-metadata";
  const redirectUri = "https://claude.ai/api/mcp/auth_callback";
  const doc = {
    client_id: docUrl,
    client_name: "Claude",
    redirect_uris: [redirectUri],
    grant_types: [
      "authorization_code",
      "refresh_token",
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    ],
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
    const { code } = await authorize(env, cookie, docUrl, { verifier, redirectUri });
    assert.ok(code);
    const tokens = await exchange(env, { code, verifier, clientId: docUrl, redirectUri });
    assert.equal(tokens.status, 200);

    // Claude advertises jwt-bearer in its CIMD document, but this server
    // intentionally supports only authorization_code and refresh_token.
    const unsupportedGrant = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          client_id: docUrl,
          assertion: "not-supported",
        }),
      }),
      env,
      {},
    );
    assert.equal(unsupportedGrant.status, 400);
    assert.equal((await unsupportedGrant.json()).error, "unsupported_grant_type");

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

test("CIMD authorization reaches the Telegram handoff without a web login", async () => {
  const env = await testEnv();
  const docUrl = "https://client.example/.well-known/client.json";
  let calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url) === docUrl) {
      calls += 1;
      return new Response(JSON.stringify({
        client_id: docUrl, client_name: "Client", redirect_uris: [REDIRECT],
      }), { headers: { "content-type": "application/json" } });
    }
    return originalFetch(url);
  };
  try {
    const response = await worker.fetch(new Request(ORIGIN + "/oauth/authorize?" +
      new URLSearchParams({
        response_type: "code",
        client_id: docUrl,
        redirect_uri: REDIRECT,
        scope: "telegram:read",
        state: "no-admin",
        code_challenge: await pkceChallenge(randomToken(32)),
        code_challenge_method: "S256",
        resource: ORIGIN + "/mcp",
      }).toString()), env, {});
    assert.equal(response.status, 503);
    assert.equal(calls, 1);
    assert.match(await response.text(), /ربات تلگرام/u);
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


test("authorization requests are rate limited per registered client before admin notifications", async () => {
  const env = await testEnv();
  await setupAndLogin(env);
  const client = await register(env);
  const challenge = await pkceChallenge(randomToken(32));
  const statuses = [];

  for (let index = 0; index < 6; index += 1) {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: REDIRECT,
      scope: "telegram:read",
      state: "rate-limit-" + index,
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: ORIGIN + "/mcp",
    });
    const response = await worker.fetch(
      new Request(ORIGIN + "/oauth/authorize?" + params.toString()),
      env,
      {},
    );
    statuses.push(response.status);
  }

  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  assert.equal(env.__botMessages.length, 5);
  const pending = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM oauth_pending_authorizations WHERE status = 'pending'",
  ).first();
  assert.equal(pending.count, 5);
  env.DB.close();
});

test("authorization approval queue has an atomic cap and returns 429 when full", async () => {
  const env = await testEnv();
  await setupAndLogin(env);
  const client = await register(env);
  const now = Math.floor(Date.now() / 1000);
  const fixtures = Array.from({ length: 20 }, (_item, index) =>
    env.DB.prepare(
      "INSERT INTO oauth_pending_authorizations (id, request_json, status, created_at, expires_at) VALUES (?, ?, 'pending', ?, ?)",
    ).bind("queue-fixture-" + index, "{}", now, now + 300),
  );
  await env.DB.batch(fixtures);

  const params = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: REDIRECT,
    scope: "telegram:read",
    state: "queue-full",
    code_challenge: await pkceChallenge(randomToken(32)),
    code_challenge_method: "S256",
    resource: ORIGIN + "/mcp",
  });
  const response = await worker.fetch(
    new Request(ORIGIN + "/oauth/authorize?" + params.toString()),
    env,
    {},
  );
  assert.equal(response.status, 429);
  assert.match(await response.text(), /صف درخواست‌ها تکمیل است/u);
  assert.equal(env.__botMessages.length, 0);
  const pending = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM oauth_pending_authorizations WHERE status = 'pending'",
  ).first();
  assert.equal(pending.count, 20);
  env.DB.close();
});
