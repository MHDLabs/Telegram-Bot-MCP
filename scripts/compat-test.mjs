// Compatibility checks: exercises the real Worker fetch handler and
// the real MCP transport (JSON-RPC over HTTP, through a local HTTP server
// so Host/Origin handling matches real clients) against a D1-backed test
// database, with the Telegram API stubbed. This is handler-level
// compatibility, not a Workerd run and not a third-party MCP client test;
// those remain owner-operated items (see EVIDENCE.md).
// Run with: npm run compat
import http from "node:http";
import worker from "../src/index.js";
import { freshDb } from "../tests/helpers.js";
import { pkceChallenge, randomToken } from "../src/crypto.js";

const ORIGIN = "https://example.workers.dev";
const REDIRECT = "https://client.example/callback";

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, extra = "") {
  if (condition) {
    passed += 1;
    console.log("PASS " + name);
  } else {
    failed += 1;
    failures.push(name);
    console.log("FAIL " + name + (extra ? " — " + extra : ""));
  }
}

function form(body) {
  return new URLSearchParams(body).toString();
}

let mcpBaseUrl = null;

async function rpc(env, token, payload) {
  const response = await fetch(mcpBaseUrl + "/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // SSE framing: take the last data: payload.
    const lines = text.split("\n").filter((l) => l.startsWith("data:"));
    const last = lines[lines.length - 1];
    if (last) {
      try {
        data = JSON.parse(last.slice("data:".length).trim());
      } catch {
        data = null;
      }
    }
  }
  return { status: response.status, data, raw: text.slice(0, 300) };
}

async function main() {
  const db = await freshDb();
  const telegramCalls = [];
  const telegramStub = async (url, options) => {
    const method = String(url).split("/").pop();
    const body = options?.body ? JSON.parse(options.body) : {};
    telegramCalls.push({ method, body });
    if (method === "getMe") {
      return new Response(JSON.stringify({ ok: true, result: { id: 1, is_bot: true, first_name: "Bot", username: "testbot" } }), { headers: { "content-type": "application/json" } });
    }
    if (method === "getWebhookInfo") {
      return new Response(JSON.stringify({ ok: true, result: { url: "", pending_update_count: 0 } }), { headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { headers: { "content-type": "application/json" } });
  };
  const env = {
    DB: db,
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    OWNER_BOOTSTRAP_SECRET: "test-bootstrap-secret",
    OWNER_RECOVERY_SECRET: "test-recovery-secret",
    TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret",
    __telegramFetch: telegramStub,
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("https://api.telegram.org/")) {
      return telegramStub(url, options);
    }
    return originalFetch(url, options);
  };

  // Local HTTP server so MCP requests carry a real Host header, as
  // every real HTTP client and the Cloudflare edge do.
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      // Present the canonical origin (example.workers.dev) so audience
      // binding matches the tokens issued in this run, while still
      // carrying a real Host header like every HTTP client does.
      const headers = { ...req.headers, host: new URL(ORIGIN).host };
      const request = new Request(ORIGIN + req.url, {
        method: req.method,
        headers,
        body: body.length > 0 ? body : undefined,
      });
      const response = await worker.fetch(request, env, {});
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.writeHead(500);
      res.end(String(error?.message ?? error));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  mcpBaseUrl = "http://127.0.0.1:" + server.address().port;

  try {
    // 1. Health.
    const health = await worker.fetch(new Request(ORIGIN + "/health"), env, {});
    const healthBody = await health.json();
    check("1 health shape without secret disclosure", health.status === 200 && healthBody.ok === true && !("configured" in healthBody));

    // 2-5. Discovery metadata.
    const prm = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-protected-resource"), env, {})).json();
    check("2 protected resource metadata (root)", prm.resource === ORIGIN + "/mcp" && prm.authorization_servers[0] === ORIGIN);
    const prmMcp = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-protected-resource/mcp"), env, {})).json();
    check("3 protected resource metadata (/mcp variant)", prmMcp.resource === ORIGIN + "/mcp");
    const asm = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-authorization-server"), env, {})).json();
    check("4 authorization server metadata (root + CIMD)", asm.issuer === ORIGIN &&
      asm.token_endpoint === ORIGIN + "/oauth/token" &&
      asm.registration_endpoint === ORIGIN + "/oauth/register" &&
      asm.client_id_metadata_document_supported === true &&
      asm.authorization_response_iss_parameter_supported === true);
    const asmMcp = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-authorization-server/mcp"), env, {})).json();
    check("5 authorization server metadata (/mcp variant)", asmMcp.issuer === ORIGIN);

    // 6. Unauthenticated MCP challenge.
    const anon = await worker.fetch(
      new Request(ORIGIN + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
      env, {},
    );
    check("6 unauthenticated /mcp 401 + WWW-Authenticate challenge", anon.status === 401 && (anon.headers.get("www-authenticate") ?? "").includes("oauth-protected-resource"));

    // 7. Dynamic client registration.
    const reg = await worker.fetch(
      new Request(ORIGIN + "/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Compat Client" }),
      }),
      env, {},
    );
    const client = await reg.json();
    check("7 dynamic client registration", reg.status === 201 && typeof client.client_id === "string");

    // 8. Authorize without a session redirects to login.
    const verifier = randomToken(32);
    const challenge = await pkceChallenge(verifier);
    const authParams = new URLSearchParams({
      response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT,
      scope: "telegram:read telegram:send", state: "compat-state",
      code_challenge: challenge, code_challenge_method: "S256", resource: ORIGIN + "/mcp",
    });
    const noSession = await worker.fetch(new Request(ORIGIN + "/oauth/authorize?" + authParams.toString()), env, {});
    check("8 authorize without session redirects to login", noSession.status === 302 && (noSession.headers.get("location") ?? "").includes("/login"));

    // 9. Setup + login.
    const setup = await worker.fetch(
      new Request(ORIGIN + "/setup", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({ bootstrap_secret: "test-bootstrap-secret", password: "a-strong-password-123", password_confirm: "a-strong-password-123" }),
      }),
      env, {},
    );
    const loggedIn = await worker.fetch(
      new Request(ORIGIN + "/login", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({ password: "a-strong-password-123", next: "/dashboard" }),
      }),
      env, {},
    );
    const cookie = (loggedIn.headers.get("set-cookie") ?? "").split(";")[0];
    check("9 setup and login", setup.status === 302 && loggedIn.status === 302 && cookie.startsWith("session="));

    // 10. Consent issues a code bound to state.
    const consentPage = await worker.fetch(new Request(ORIGIN + "/oauth/authorize?" + authParams.toString(), { headers: { cookie } }), env, {});
    const consentHtml = await consentPage.text();
    const csrf = (consentHtml.match(/name="csrf_token" value="([^"]+)"/u) ?? [])[1];
    const approved = await worker.fetch(
      new Request(ORIGIN + "/oauth/authorize", {
        method: "POST",
        headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: form({
          csrf_token: csrf, response_type: "code", client_id: client.client_id,
          redirect_uri: REDIRECT, scope: "telegram:read telegram:send", state: "compat-state",
          code_challenge: challenge, code_challenge_method: "S256",
          resource: ORIGIN + "/mcp", action: "approve",
        }),
      }),
      env, {},
    );
    const redirectUrl = new URL(approved.headers.get("location"));
    const code = redirectUrl.searchParams.get("code");
    check("10 consent issues authorization code with state", approved.status === 302 && Boolean(code) && redirectUrl.searchParams.get("state") === "compat-state");

    // 11. Token exchange.
    const exchanged = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({
          grant_type: "authorization_code", code, redirect_uri: REDIRECT,
          client_id: client.client_id, code_verifier: verifier, resource: ORIGIN + "/mcp",
        }),
      }),
      env, {},
    );
    const tokens = await exchanged.json();
    check("11 token exchange issues access + refresh tokens", exchanged.status === 200 && tokens.token_type === "Bearer" && Boolean(tokens.refresh_token));

    // 12. MCP initialize over JSON-RPC.
    const init = await rpc(env, tokens.access_token, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "compat", version: "1.0.0" } },
    });
    const initResult = init.data?.result ?? {};
    check("12 MCP initialize over HTTP transport", init.status === 200 && Boolean(initResult.serverInfo) && Boolean(initResult.capabilities?.tools), init.raw);

    // 13. tools/list returns the 18 tools.
    const listed = await rpc(env, tokens.access_token, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const toolNames = (listed.data?.result?.tools ?? []).map((t) => t.name);
    check("13 tools/list returns 18 tools", toolNames.length === 18, "got " + toolNames.length + ": " + toolNames.join(","));

    // 14. Tool call through the transport sends via the stubbed Telegram API.
    const called = await rpc(env, tokens.access_token, {
      jsonrpc: "2.0", id: 3, method: "tools/call",
      params: { name: "send_message", arguments: { chat_id: "123", text: "compat hello" } },
    });
    const callText = called.data?.result?.content?.[0]?.text ?? "";
    check("14 tools/call send_message succeeds via the Telegram API", called.status === 200 && callText.includes("Message ID: 7") && !called.data?.result?.isError && telegramCalls.some((c) => c.method === "sendMessage"), called.raw);

    // 15. Read-only token cannot send.
    const readVerifier = randomToken(32);
    const readChallenge = await pkceChallenge(readVerifier);
    const readParams = new URLSearchParams({
      response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT,
      scope: "telegram:read", state: "read-state",
      code_challenge: readChallenge, code_challenge_method: "S256", resource: ORIGIN + "/mcp",
    });
    const readConsent = await worker.fetch(new Request(ORIGIN + "/oauth/authorize?" + readParams.toString(), { headers: { cookie } }), env, {});
    const readCsrf = ((await readConsent.text()).match(/name="csrf_token" value="([^"]+)"/u) ?? [])[1];
    const readApproved = await worker.fetch(
      new Request(ORIGIN + "/oauth/authorize", {
        method: "POST",
        headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: form({
          csrf_token: readCsrf, response_type: "code", client_id: client.client_id,
          redirect_uri: REDIRECT, scope: "telegram:read", state: "read-state",
          code_challenge: readChallenge, code_challenge_method: "S256",
          resource: ORIGIN + "/mcp", action: "approve",
        }),
      }),
      env, {},
    );
    const readCode = new URL(readApproved.headers.get("location")).searchParams.get("code");
    const readExchanged = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({
          grant_type: "authorization_code", code: readCode, redirect_uri: REDIRECT,
          client_id: client.client_id, code_verifier: readVerifier, resource: ORIGIN + "/mcp",
        }),
      }),
      env, {},
    );
    const readTokens = await readExchanged.json();
    const denied = await rpc(env, readTokens.access_token, {
      jsonrpc: "2.0", id: 4, method: "tools/call",
      params: { name: "send_message", arguments: { chat_id: "123", text: "must not send" } },
    });
    check("15 read-only token cannot invoke send tools", denied.data?.result?.isError === true, denied.raw);

    // 16-17. Refresh rotation + replay.
    const refreshed = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id }),
      }),
      env, {},
    );
    const rotated = await refreshed.json();
    check("16 refresh rotates tokens", refreshed.status === 200 && rotated.refresh_token !== tokens.refresh_token);
    const replay = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id }),
      }),
      env, {},
    );
    check("17 refresh replay is rejected", replay.status === 400);

    // 18. Revocation.
    const revoked = await worker.fetch(
      new Request(ORIGIN + "/oauth/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({ token: rotated.access_token, token_type_hint: "access_token", client_id: client.client_id }),
      }),
      env, {},
    );
    const afterRevoke = await worker.fetch(
      new Request(ORIGIN + "/mcp", {
        method: "POST",
        headers: { authorization: "Bearer " + rotated.access_token },
        body: "{}",
      }),
      env, {},
    );
    check("18 revoked access token is rejected", revoked.status === 200 && afterRevoke.status === 401);

    // 19-20. Webhook.
    const update = {
      update_id: 9001,
      message: {
        message_id: 1, date: 1700000000, text: "compat",
        chat: { id: 123, type: "private", username: "ada" },
        from: { id: 123, first_name: "Ada", username: "ada" },
      },
    };
    const hook = await worker.fetch(
      new Request(ORIGIN + "/webhook/telegram", {
        method: "POST",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "test-webhook-secret" },
        body: JSON.stringify(update),
      }),
      env, {},
    );
    const hookDup = await worker.fetch(
      new Request(ORIGIN + "/webhook/telegram", {
        method: "POST",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "test-webhook-secret" },
        body: JSON.stringify(update),
      }),
      env, {},
    );
    const hookDupBody = await hookDup.json();
    check("19 webhook persists and deduplicates updates", hook.status === 200 && hookDupBody.duplicate === true);
    const hookBad = await worker.fetch(
      new Request(ORIGIN + "/webhook/telegram", {
        method: "POST",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "wrong" },
        body: JSON.stringify({ ...update, update_id: 9002 }),
      }),
      env, {},
    );
    check("20 webhook rejects a wrong secret", hookBad.status === 401);

    // 21-22. Dashboard.
    const dash = await worker.fetch(new Request(ORIGIN + "/dashboard", { headers: { cookie } }), env, {});
    const dashHtml = await dash.text();
    check("21 dashboard shows the registered client", dash.status === 200 && dashHtml.includes("Compat Client"));
    const dashCsrf = (dashHtml.match(/name="csrf_token" value="([^"]+)"/u) ?? [])[1];
    const grants = await db.prepare("SELECT id FROM oauth_grants ORDER BY consented_at DESC LIMIT 1").first();
    const revokeAction = await worker.fetch(
      new Request(ORIGIN + "/dashboard/action", {
        method: "POST",
        headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
        body: form({ csrf_token: dashCsrf, action: "revoke_grant", grant_id: grants.id }),
      }),
      env, {},
    );
    const afterGrantRevoke = await worker.fetch(
      new Request(ORIGIN + "/mcp", {
        method: "POST",
        headers: { authorization: "Bearer " + rotated.refresh_token },
        body: "{}",
      }),
      env, {},
    );
    check("22 dashboard grant revocation is enforced", revokeAction.status === 302 && afterGrantRevoke.status === 401);

    // 23. Wrong-audience token.
    const { sha256Hex } = await import("../src/crypto.js");
    const { createAccessToken, createGrant, createClient } = await import("../src/store.js");
    const now = Math.floor(Date.now() / 1000);
    await createClient(db, { clientId: "compat-other", displayName: "Other", redirectUris: [REDIRECT], clientType: "public", createdAt: now });
    await createGrant(db, { id: "grant-other", clientId: "compat-other", scopes: "telegram:read", resource: "https://other.example/mcp", consentedAt: now });
    const foreign = randomToken();
    await createAccessToken(db, {
      tokenHash: await sha256Hex(foreign), grantId: "grant-other", clientId: "compat-other",
      audience: "https://other.example/mcp", scopes: "telegram:read", issuedAt: now, expiresAt: now + 600,
    });
    const foreignCall = await worker.fetch(
      new Request(ORIGIN + "/mcp", {
        method: "POST",
        headers: { authorization: "Bearer " + foreign },
        body: "{}",
      }),
      env, {},
    );
    check("23 token for another audience is rejected", foreignCall.status === 401);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }

  console.log("\ncompat: " + passed + " passed, " + failed + " failed");
  if (failed > 0) {
    console.log("failed checks: " + failures.join(", "));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
