import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { nowSeconds } from "../src/db.js";
import { randomToken, sha256Hex } from "../src/crypto.js";
import { createAccessToken, createClient, createGrant } from "../src/store.js";
import { testEnv } from "./helpers.js";

const ORIGIN = "https://example.workers.dev";
const REDIRECT = "https://client.example/callback";
const PASSWORD = "a-strong-password-123";

function form(body) {
  return new URLSearchParams(body).toString();
}

async function setup(env) {
  return worker.fetch(
    new Request(ORIGIN + "/setup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({
        bootstrap_secret: "test-bootstrap-secret",
        password: PASSWORD,
        password_confirm: PASSWORD,
      }),
    }),
    env,
    {},
  );
}

async function login(env, next = "/dashboard") {
  return worker.fetch(
    new Request(ORIGIN + "/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ password: PASSWORD, next }),
    }),
    env,
    {},
  );
}

function cookieToken(response) {
  const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
  return decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1));
}

test("login redirects remain same-origin for GET and POST next parameters", async () => {
  const env = await testEnv();
  await setup(env);

  const query = new URLSearchParams({ next: "//attacker.example/path" });
  const loginPage = await worker.fetch(new Request(ORIGIN + "/login?" + query), env, {});
  const html = await loginPage.text();
  assert.match(html, /name="next" value="\/dashboard"/u);
  assert.equal(html.includes("attacker.example"), false);

  const unsafe = await login(env, "//attacker.example/path");
  assert.equal(unsafe.status, 302);
  assert.equal(unsafe.headers.get("location"), "/dashboard");

  const safe = await login(env, "/dashboard?tab=events");
  assert.equal(safe.status, 302);
  assert.equal(safe.headers.get("location"), "/dashboard?tab=events");
});

test("owner sessions expire at both idle and absolute limits", async () => {
  const env = await testEnv();
  await setup(env);

  const idleLogin = await login(env);
  const idleTokenHash = await sha256Hex(cookieToken(idleLogin));
  await env.DB.prepare("UPDATE owner_sessions SET idle_expires_at = ? WHERE token_hash = ?")
    .bind(nowSeconds() - 1, idleTokenHash)
    .run();
  const idleExpired = await worker.fetch(
    new Request(ORIGIN + "/dashboard", { headers: { cookie: (idleLogin.headers.get("set-cookie") ?? "").split(";")[0] } }),
    env,
    {},
  );
  assert.equal(idleExpired.status, 302);

  const absoluteLogin = await login(env);
  const absoluteTokenHash = await sha256Hex(cookieToken(absoluteLogin));
  await env.DB.prepare("UPDATE owner_sessions SET absolute_expires_at = ? WHERE token_hash = ?")
    .bind(nowSeconds() - 1, absoluteTokenHash)
    .run();
  const absoluteExpired = await worker.fetch(
    new Request(ORIGIN + "/dashboard", { headers: { cookie: (absoluteLogin.headers.get("set-cookie") ?? "").split(";")[0] } }),
    env,
    {},
  );
  assert.equal(absoluteExpired.status, 302);
});

test("expired access tokens are rejected before reaching the MCP transport", async () => {
  const env = await testEnv();
  const now = nowSeconds();
  await createClient(env.DB, {
    clientId: "expired-client",
    displayName: "Expired Client",
    redirectUris: [REDIRECT],
    clientType: "public",
    createdAt: now,
  });
  await createGrant(env.DB, {
    id: "expired-grant",
    clientId: "expired-client",
    scopes: "telegram:read",
    resource: ORIGIN + "/mcp",
    consentedAt: now,
  });
  const token = randomToken();
  await createAccessToken(env.DB, {
    tokenHash: await sha256Hex(token),
    grantId: "expired-grant",
    clientId: "expired-client",
    audience: ORIGIN + "/mcp",
    scopes: "telegram:read",
    issuedAt: now - 900,
    expiresAt: now - 1,
  });

  const response = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    }),
    env,
    {},
  );
  assert.equal(response.status, 401);
});

test("JSON null bodies return 400 instead of throwing", async () => {
  const env = await testEnv();
  const recovery = await worker.fetch(new Request(ORIGIN + "/recover", {
    method: "POST", headers: { "content-type": "application/json" }, body: "null",
  }), env, {});
  assert.equal(recovery.status, 400);
  const revoke = await worker.fetch(new Request(ORIGIN + "/oauth/revoke", {
    method: "POST", headers: { "content-type": "application/json" }, body: "null",
  }), env, {});
  assert.equal(revoke.status, 400);
  const token = await worker.fetch(new Request(ORIGIN + "/oauth/token", {
    method: "POST", headers: { "content-type": "application/json" }, body: "null",
  }), env, {});
  assert.equal(token.status, 400);
});

test("DCR rejects explicitly empty grant_types and response_types", async () => {
  const env = await testEnv();
  for (const metadata of [
    { grant_types: [] },
    { response_types: [] },
  ]) {
    const response = await worker.fetch(
      new Request(ORIGIN + "/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: [REDIRECT], ...metadata }),
      }),
      env,
      {},
    );
    assert.equal(response.status, 400);
  }
});
