// Compatibility checks: exercise the Worker fetch handler, Telegram
// admin approval flow and MCP transport against a D1-backed test database.
// This is handler-level compatibility, not a Workerd run or a third-party
// live MCP client test.
// Run with: npm run compat
import http from "node:http";
import worker from "../src/index.js";
import { freshDb } from "../tests/helpers.js";
import { pkceChallenge, randomToken, sha256Hex } from "../src/crypto.js";
import {
  createAccessToken,
  createGrant,
  createClient,
  getTelegramAdmin,
} from "../src/store.js";

const ORIGIN = "https://example.workers.dev";
const REDIRECT = "https://client.example/callback";
const ADMIN_ID = 456789;

let passed = 0;
let failed = 0;
let updateId = 9000;
let messageId = 100;
let mcpBaseUrl = null;
const failures = [];
const telegramCalls = [];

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

function telegramStub(url, options = {}) {
  const method = String(url).split("/").pop();
  let body = {};
  try { body = options.body ? JSON.parse(options.body) : {}; } catch {}
  telegramCalls.push({ method, body });

  let result;
  if (method === "getMe") {
    result = { id: 1, is_bot: true, first_name: "Bot", username: "testbot" };
  } else if (method === "getWebhookInfo") {
    result = {
      url: ORIGIN + "/webhook/telegram",
      allowed_updates: ["message", "callback_query"],
      pending_update_count: 0,
    };
  } else if (method === "answerCallbackQuery") {
    result = true;
  } else if (method === "sendMessage") {
    result = {
      message_id: 7,
      chat: { id: body.chat_id ?? ADMIN_ID, type: "private" },
      text: body.text ?? "",
    };
  } else if (method === "editMessageText") {
    result = {
      message_id: body.message_id ?? ++messageId,
      chat: { id: body.chat_id ?? ADMIN_ID, type: "private" },
      text: body.text ?? "",
    };
  } else {
    result = { message_id: 7 };
  }

  return Promise.resolve(new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  }));
}

const db = await freshDb();
const env = {
  DB: db,
  TELEGRAM_BOT_TOKEN: "test-bot-token",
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

async function telegramUpdate(update) {
  updateId += 1;
  const response = await worker.fetch(
    new Request(ORIGIN + "/webhook/telegram", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": env.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify({ ...update, update_id: updateId }),
    }),
    env,
    {},
  );
  return response;
}

async function registerClient(name = "Compat Client") {
  const response = await worker.fetch(
    new Request(ORIGIN + "/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: name }),
    }),
    env,
    {},
  );
  const client = await response.json();
  check("dynamic client registration", response.status === 201 && typeof client.client_id === "string");
  return client;
}

async function authorize(clientId, scope, state, verifier, decision = "approve") {
  const challenge = await pkceChallenge(verifier);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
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
  const html = await waiting.text();
  const requestId = html.match(/data-request-id="([A-Za-z0-9_-]+)"/u)?.[1];
  check("OAuth request is handed to Telegram and browser waits",
    waiting.status === 200 && Boolean(requestId) &&
      html.includes("در انتظار تأیید تلگرام") &&
      telegramCalls.some((call) => call.method === "sendMessage" && String(call.body.text).includes(clientId)));
  if (!requestId) return { response: waiting, html };

  const action = decision === "deny" ? "d" : "a";
  const callback = await telegramUpdate({
    callback_query: {
      id: "compat-callback-" + updateId,
      from: { id: ADMIN_ID, first_name: "Owner" },
      message: {
        message_id: ++messageId,
        chat: { id: ADMIN_ID, type: "private" },
      },
      data: "oa:" + action + ":" + requestId,
    },
  });
  check("Telegram approval callback is accepted", callback.status === 200);

  const poll = await worker.fetch(
    new Request(ORIGIN + "/oauth/poll/" + requestId),
    env,
    {},
  );
  const result = await poll.json();
  check("browser poll receives Telegram decision",
    poll.status === 200 && result.status === (decision === "approve" ? "approved" : "denied"));
  return { requestId, result, redirect: result.redirect_url ? new URL(result.redirect_url) : null };
}

async function exchangeCode(clientId, verifier, code) {
  return worker.fetch(
    new Request(ORIGIN + "/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT,
        client_id: clientId,
        code_verifier: verifier,
        resource: ORIGIN + "/mcp",
      }),
    }),
    env,
    {},
  );
}

async function rpc(token, payload) {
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
  try { data = JSON.parse(text); }
  catch {
    const lines = text.split("\n").filter((line) => line.startsWith("data:"));
    const last = lines[lines.length - 1];
    if (last) {
      try { data = JSON.parse(last.slice("data:".length).trim()); } catch {}
    }
  }
  return { status: response.status, data, raw: text.slice(0, 300) };
}

async function main() {
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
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
    // 1. Health and root information.
    const health = await worker.fetch(new Request(ORIGIN + "/health"), env, {});
    const healthBody = await health.json();
    check("1 health shape and schema", health.status === 200 &&
      healthBody.ok === true && healthBody.schema === 10 &&
      !("configured" in healthBody));

    const root = await worker.fetch(new Request(ORIGIN + "/"), env, {});
    check("2 root explains Telegram administration",
      root.status === 200 && (await root.text()).includes("/menu"));

    // 3. Removed owner panel routes.
    let oldRoutesMissing = true;
    for (const path of ["/setup", "/login", "/logout", "/dashboard", "/recover"]) {
      const response = await worker.fetch(new Request(ORIGIN + path), env, {});
      oldRoutesMissing = oldRoutesMissing && response.status === 404;
    }
    check("3 legacy web admin routes are removed", oldRoutesMissing);

    // 4-7. Discovery metadata.
    const prm = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-protected-resource"), env, {})).json();
    check("4 protected resource metadata", prm.resource === ORIGIN + "/mcp" &&
      prm.authorization_servers?.[0] === ORIGIN);
    const asm = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-authorization-server"), env, {})).json();
    check("5 authorization server metadata", asm.issuer === ORIGIN &&
      asm.token_endpoint === ORIGIN + "/oauth/token" &&
      asm.registration_endpoint === ORIGIN + "/oauth/register" &&
      asm.client_id_metadata_document_supported === true &&
      asm.authorization_response_iss_parameter_supported === true);
    const prmMcp = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-protected-resource/mcp"), env, {})).json();
    const asmMcp = await (await worker.fetch(new Request(ORIGIN + "/.well-known/oauth-authorization-server/mcp"), env, {})).json();
    check("6 /mcp metadata variants", prmMcp.resource === ORIGIN + "/mcp" && asmMcp.issuer === ORIGIN);

    // 7. Anonymous MCP challenge.
    const anon = await worker.fetch(
      new Request(ORIGIN + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
      env,
      {},
    );
    check("7 anonymous MCP requests are rejected",
      anon.status === 401 &&
      (anon.headers.get("www-authenticate") ?? "").includes("oauth-protected-resource"));

    // 8. First private /start claims the Telegram admin.
    const started = await telegramUpdate({
      message: {
        message_id: ++messageId,
        chat: { id: ADMIN_ID, type: "private" },
        from: { id: ADMIN_ID, first_name: "Owner" },
        text: "/start",
      },
    });
    const admin = await getTelegramAdmin(db);
    check("8 first private /start registers the admin",
      started.status === 200 && String(admin?.chat_id) === String(ADMIN_ID) &&
      telegramCalls.some((call) => call.method === "sendMessage" &&
        String(call.body.text).includes("ربات مدیریت آماده است")));

    // 9. /menu reopens the interactive menu.
    const menu = await telegramUpdate({
      message: {
        message_id: ++messageId,
        chat: { id: ADMIN_ID, type: "private" },
        from: { id: ADMIN_ID },
        text: "/menu",
      },
    });
    check("9 Telegram /menu returns interactive controls",
      menu.status === 200 && telegramCalls.some((call) =>
        call.method === "sendMessage" &&
        Array.isArray(call.body.reply_markup?.inline_keyboard)));

    // 10. Client registration.
    const client = await registerClient();
    const initialVerifier = randomToken(32);
    const approved = await authorize(client.client_id, "telegram:read telegram:send", "compat-state", initialVerifier);
    const code = approved.redirect?.searchParams.get("code");
    check("10 approval returns authorization code and state",
      Boolean(code) &&
      approved.redirect.searchParams.get("state") === "compat-state" &&
      approved.redirect.searchParams.get("iss") === ORIGIN);

    // 11. Token exchange.
    const exchanged = await exchangeCode(client.client_id, initialVerifier, code);
    const tokens = await exchanged.json();
    check("11 token exchange issues access and refresh tokens",
      exchanged.status === 200 && tokens.token_type === "Bearer" &&
      Boolean(tokens.access_token) && Boolean(tokens.refresh_token));

    // 12. MCP initialize over JSON-RPC.
    const init = await rpc(tokens.access_token, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "compat", version: "1.0.0" },
      },
    });
    check("12 MCP initialize over HTTP transport",
      init.status === 200 && Boolean(init.data?.result?.serverInfo) &&
      Boolean(init.data?.result?.capabilities?.tools), init.raw);

    // 13. tools/list.
    const listed = await rpc(tokens.access_token, {
      jsonrpc: "2.0", id: 2, method: "tools/list", params: {},
    });
    const toolNames = (listed.data?.result?.tools ?? []).map((tool) => tool.name);
    check("13 tools/list returns 40 tools", toolNames.length === 40,
      "got " + toolNames.length + ": " + toolNames.join(","));
    check("13a tools/list includes admin identity and archive tools",
      toolNames.includes("get_admin_info") && toolNames.includes("unpin_message") && toolNames.includes("list_archived_messages"));

    // 14. Tool call through the real MCP transport.
    const telegramCallsBeforeReview = telegramCalls.length;
    const called = await rpc(tokens.access_token, {
      jsonrpc: "2.0", id: 3, method: "tools/call",
      params: { name: "send_message", arguments: { chat_id: "123", text: "compat hello" } },
    });
    const callText = called.data?.result?.content?.[0]?.text ?? "";
    let review = null;
    try { review = JSON.parse(callText); } catch {}
    const reviewToken = review?.review_url
      ? new URL(review.review_url).pathname.split("/")[2]
      : "";
    const reviewRow = reviewToken
      ? await db.prepare("SELECT status FROM message_review_requests WHERE token_hash = ?")
          .bind(await sha256Hex(reviewToken)).first()
      : null;
    check("14 send_message creates a browser review before Telegram delivery",
      called.status === 200 &&
      review?.status === "pending_approval" &&
      reviewRow?.status === "pending" &&
      !called.data?.result?.isError &&
      telegramCalls.length === telegramCallsBeforeReview, called.raw);

    // 15. Denial path.
    const deniedVerifier = randomToken(32);
    const denied = await authorize(client.client_id, "telegram:read", "denied-state", deniedVerifier, "deny");
    check("15 Telegram Deny returns access_denied",
      denied.redirect?.searchParams.get("error") === "access_denied" &&
      denied.redirect.searchParams.get("state") === "denied-state" &&
      !denied.redirect.searchParams.has("code"));

    // 16. Read-only token cannot send.
    const readVerifier = randomToken(32);
    const read = await authorize(client.client_id, "telegram:read", "read-state", readVerifier);
    const readCode = read.redirect?.searchParams.get("code");
    const readExchange = await exchangeCode(client.client_id, readVerifier, readCode);
    const readTokens = await readExchange.json();
    const deniedTool = await rpc(readTokens.access_token, {
      jsonrpc: "2.0", id: 4, method: "tools/call",
      params: { name: "send_message", arguments: { chat_id: "123", text: "must not send" } },
    });
    check("16 read-only scope cannot invoke send_message",
      deniedTool.data?.result?.isError === true, deniedTool.raw);

    // 17. Refresh rotation and replay.
    const refreshed = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id: client.client_id,
        }),
      }),
      env,
      {},
    );
    const rotated = await refreshed.json();
    check("17 refresh token rotation succeeds",
      refreshed.status === 200 && rotated.refresh_token !== tokens.refresh_token);
    const replay = await worker.fetch(
      new Request(ORIGIN + "/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({
          grant_type: "refresh_token",
          refresh_token: tokens.refresh_token,
          client_id: client.client_id,
        }),
      }),
      env,
      {},
    );
    check("18 refresh-token replay is rejected", replay.status === 400);

    // 19. Token revocation.
    const revoked = await worker.fetch(
      new Request(ORIGIN + "/oauth/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form({
          token: readTokens.access_token,
          token_type_hint: "access_token",
          client_id: client.client_id,
        }),
      }),
      env,
      {},
    );
    const afterRevoke = await worker.fetch(
      new Request(ORIGIN + "/mcp", {
        method: "POST",
        headers: { authorization: "Bearer " + readTokens.access_token },
        body: "{}",
      }),
      env,
      {},
    );
    check("19 revoked access token is rejected",
      revoked.status === 200 && afterRevoke.status === 401);

    // 20-21. Webhook delivery and duplicate suppression.
    const webhookUpdate = {
      message: {
        message_id: 77,
        date: 1700000000,
        text: "compat webhook",
        chat: { id: 123, type: "private", username: "ada" },
        from: { id: 123, first_name: "Ada", username: "ada" },
      },
    };
    const accepted = await telegramUpdate(webhookUpdate);
    const duplicate = await worker.fetch(
      new Request(ORIGIN + "/webhook/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": env.TELEGRAM_WEBHOOK_SECRET,
        },
        body: JSON.stringify({ ...webhookUpdate, update_id: updateId }),
      }),
      env,
      {},
    );
    const duplicateBody = await duplicate.json();
    check("20 webhook accepts and deduplicates updates",
      accepted.status === 200 && duplicateBody.duplicate === true);
    const wrongSecret = await worker.fetch(
      new Request(ORIGIN + "/webhook/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wrong",
        },
        body: JSON.stringify({ ...webhookUpdate, update_id: updateId + 1 }),
      }),
      env,
      {},
    );
    check("21 webhook rejects an incorrect secret", wrongSecret.status === 401);

    // 22. Wrong-audience token.
    const now = Math.floor(Date.now() / 1000);
    await createClient(db, {
      clientId: "compat-other",
      displayName: "Other",
      redirectUris: [REDIRECT],
      clientType: "public",
      createdAt: now,
    });
    await createGrant(db, {
      id: "grant-other",
      clientId: "compat-other",
      scopes: "telegram:read",
      resource: "https://other.example/mcp",
      consentedAt: now,
    });
    const foreign = randomToken();
    await createAccessToken(db, {
      tokenHash: await sha256Hex(foreign),
      grantId: "grant-other",
      clientId: "compat-other",
      audience: "https://other.example/mcp",
      scopes: "telegram:read",
      issuedAt: now,
      expiresAt: now + 600,
    });
    const foreignCall = await worker.fetch(
      new Request(ORIGIN + "/mcp", {
        method: "POST",
        headers: { authorization: "Bearer " + foreign },
        body: "{}",
      }),
      env,
      {},
    );
    check("22 token for another audience is rejected", foreignCall.status === 401);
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
