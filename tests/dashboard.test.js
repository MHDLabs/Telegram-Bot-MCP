import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";

const ORIGIN = "https://example.workers.dev";

function form(body) {
  return new URLSearchParams(body).toString();
}

async function loginCookie(env) {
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

function dashboardFetch(env, cookie, stub) {
  const telegramStub = async (url) => {
    const method = String(url).split("/").pop();
    if (method === "getMe") {
      return new Response(JSON.stringify({ ok: true, result: { id: 99, is_bot: true, first_name: "TestBot", username: "testbot" } }), { headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ ok: true, result: { url: "https://example.workers.dev/webhook/telegram", pending_update_count: 3 } }), { headers: { "content-type": "application/json" } });
  };
  const envWithStub = stub ? { ...env, __telegramFetch: telegramStub } : env;
  return worker.fetch(new Request(ORIGIN + "/dashboard", { headers: { cookie } }), envWithStub, {});
}

async function csrfToken(env, cookie) {
  const page = await dashboardFetch(env, cookie, true);
  const html = await page.text();
  return html.match(/name="csrf_token" value="([^"]+)"/u)[1];
}

test("dashboard shows real bot status, clients, grants, chats, updates, and audit", async () => {
  const env = await testEnv();
  const cookie = await loginCookie(env);

  // Seed one client + grant + observed chat + update via the real flows.
  const registered = await worker.fetch(
    new Request(ORIGIN + "/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["https://client.example/callback"], client_name: "Dash Client" }),
    }),
    env,
    {},
  );
  const client = await registered.json();
  await env.DB.prepare(
    "INSERT INTO oauth_grants (id, client_id, scopes, resource, consented_at) VALUES ('grant-dash', ?, 'telegram:read', ?, 1700000000)",
  ).bind(client.client_id, ORIGIN + "/mcp").run();
  await env.DB.prepare(
    "INSERT INTO telegram_chats (chat_id, type, title, username, source, first_seen_at, last_seen_at) VALUES ('777', 'private', 'Ada', 'ada', 'webhook', 1700000000, 1700000000)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO telegram_updates (update_id, update_type, received_at, status, chat_id) VALUES (55, 'message', 1700000000, 'processed', '777')",
  ).run();

  const response = await dashboardFetch(env, cookie, true);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /TestBot/u);
  assert.match(html, /@testbot/u);
  assert.match(html, /pending updates: 3/u);
  assert.match(html, /Dash Client/u);
  assert.match(html, /grant-dash/u);
  assert.match(html, /777/u);
  assert.match(html, /55/u);
  assert.match(html, /owner\.setup/u);
  assert.equal(html.includes("test-bot-token"), false);
  assert.equal(html.includes("test-webhook-secret"), false);
});

test("dashboard grant revocation revokes the grant and its tokens", async () => {
  const env = await testEnv();
  const cookie = await loginCookie(env);
  const { createClient, createGrant, createAccessToken } = await import("../src/store.js");
  const { sha256Hex, randomToken } = await import("../src/crypto.js");
  const now = Math.floor(Date.now() / 1000);
  await createClient(env.DB, { clientId: "c-revoke", displayName: "R", redirectUris: ["https://client.example/callback"], clientType: "public", createdAt: now });
  await createGrant(env.DB, { id: "g-revoke", clientId: "c-revoke", scopes: "telegram:read", resource: ORIGIN + "/mcp", consentedAt: now });
  const token = randomToken();
  await createAccessToken(env.DB, { tokenHash: await sha256Hex(token), grantId: "g-revoke", clientId: "c-revoke", audience: ORIGIN + "/mcp", scopes: "telegram:read", issuedAt: now, expiresAt: now + 600 });

  const csrf = await csrfToken(env, cookie);
  const revoked = await worker.fetch(
    new Request(ORIGIN + "/dashboard/action", {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: form({ csrf_token: csrf, action: "revoke_grant", grant_id: "g-revoke" }),
    }),
    env,
    {},
  );
  assert.equal(revoked.status, 302);

  const mcp = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: "{}",
    }),
    env,
    {},
  );
  assert.equal(mcp.status, 401);
});

test("dashboard client revocation deletes the client and revokes its grants", async () => {
  const env = await testEnv();
  const cookie = await loginCookie(env);
  const registered = await worker.fetch(
    new Request(ORIGIN + "/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["https://client.example/callback"] }),
    }),
    env,
    {},
  );
  const client = await registered.json();
  const { createGrant, createAccessToken, createRefreshToken } = await import("../src/store.js");
  const { sha256Hex, randomToken } = await import("../src/crypto.js");
  const now = Math.floor(Date.now() / 1000);
  await createGrant(env.DB, { id: "client-delete-grant", clientId: client.client_id,
    scopes: "telegram:read", resource: ORIGIN + "/mcp", consentedAt: now });
  await createAccessToken(env.DB, { tokenHash: await sha256Hex(randomToken()),
    grantId: "client-delete-grant", clientId: client.client_id,
    audience: ORIGIN + "/mcp", scopes: "telegram:read", issuedAt: now, expiresAt: now + 600 });
  await createRefreshToken(env.DB, { tokenHash: await sha256Hex(randomToken()),
    grantId: "client-delete-grant", clientId: client.client_id, familyId: "delete-family",
    audience: ORIGIN + "/mcp", scopes: "telegram:read", issuedAt: now, expiresAt: now + 3600 });
  const csrf = await csrfToken(env, cookie);
  const response = await worker.fetch(
    new Request(ORIGIN + "/dashboard/action", {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: form({ csrf_token: csrf, action: "revoke_client", client_id: client.client_id }),
    }),
    env,
    {},
  );
  assert.equal(response.status, 302);
  const found = await env.DB.prepare("SELECT * FROM oauth_clients WHERE client_id = ?").bind(client.client_id).first();
  assert.equal(found, null);
  const grants = await env.DB.prepare("SELECT COUNT(*) AS n FROM oauth_grants WHERE client_id = ?").bind(client.client_id).first();
  const accessTokens = await env.DB.prepare("SELECT COUNT(*) AS n FROM oauth_access_tokens WHERE client_id = ?").bind(client.client_id).first();
  const refreshTokens = await env.DB.prepare("SELECT COUNT(*) AS n FROM oauth_refresh_tokens WHERE client_id = ?").bind(client.client_id).first();
  assert.equal(grants.n, 0);
  assert.equal(accessTokens.n, 0);
  assert.equal(refreshTokens.n, 0);
});

test("dashboard actions require a session, CSRF token, and matching Origin", async () => {
  const env = await testEnv();
  const cookie = await loginCookie(env);
  const csrf = await csrfToken(env, cookie);

  const noSession = await worker.fetch(
    new Request(ORIGIN + "/dashboard/action", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: form({ csrf_token: csrf, action: "delete_observed" }),
    }),
    env,
    {},
  );
  assert.equal(noSession.status, 403);

  const wrongOrigin = await worker.fetch(
    new Request(ORIGIN + "/dashboard/action", {
      method: "POST",
      headers: { cookie, origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" },
      body: form({ csrf_token: csrf, action: "delete_observed" }),
    }),
    env,
    {},
  );
  assert.equal(wrongOrigin.status, 403);

  const unknown = await worker.fetch(
    new Request(ORIGIN + "/dashboard/action", {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: form({ csrf_token: csrf, action: "explode" }),
    }),
    env,
    {},
  );
  assert.equal(unknown.status, 400);
});

test("delete observed data and clear audit work from the dashboard", async () => {
  const env = await testEnv();
  const cookie = await loginCookie(env);
  await env.DB.prepare("INSERT INTO telegram_chats (chat_id, source, first_seen_at, last_seen_at) VALUES ('1', 'webhook', 1, 1)").run();
  const csrf = await csrfToken(env, cookie);
  const deleted = await worker.fetch(
    new Request(ORIGIN + "/dashboard/action", {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: form({ csrf_token: csrf, action: "delete_observed" }),
    }),
    env,
    {},
  );
  assert.equal(deleted.status, 302);
  const chats = await env.DB.prepare("SELECT COUNT(*) AS n FROM telegram_chats").first();
  assert.equal(chats.n, 0);

  const cleared = await worker.fetch(
    new Request(ORIGIN + "/dashboard/action", {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      body: form({ csrf_token: csrf, action: "clear_audit" }),
    }),
    env,
    {},
  );
  assert.equal(cleared.status, 302);
  const audit = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_events").first();
  assert.equal(audit.n, 0);
});
