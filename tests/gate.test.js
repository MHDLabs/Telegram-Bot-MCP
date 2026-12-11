// M0: the legacy public endpoint is contained. Unauthenticated /mcp
// requests must receive 401 with a resource-metadata challenge and must
// never reach a tool handler (the Telegram API is stubbed to fail the
// test loudly if it is ever called).
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";
import { sha256Hex, randomToken } from "../src/crypto.js";
import { createAccessToken, createGrant, createClient } from "../src/store.js";
import { nowSeconds } from "../src/db.js";

const ORIGIN = "https://example.workers.dev";

test("unauthenticated /mcp returns 401 with a WWW-Authenticate challenge", async () => {
  const env = await testEnv();
  const response = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    }),
    env,
    {},
  );
  assert.equal(response.status, 401);
  const challenge = response.headers.get("www-authenticate") ?? "";
  assert.match(challenge, /resource_metadata=/u);
  assert.match(challenge, /\.well-known\/oauth-protected-resource/u);
  const body = await response.json();
  assert.equal(body.error, "unauthorized");
});

test("an invalid bearer token is rejected before any tool handler runs", async () => {
  const env = await testEnv();
  const response = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer not-a-real-token" },
      body: "{}",
    }),
    env,
    {},
  );
  assert.equal(response.status, 401);
});

test("a token for a different audience is rejected", async () => {
  const env = await testEnv();
  const now = nowSeconds();
  const db = env.DB;
  await createClient(db, {
    clientId: "client-test",
    displayName: "Test",
    redirectUris: ["https://client.example/callback"],
    clientType: "public",
    createdAt: now,
  });
  await createGrant(db, {
    id: "grant-1",
    clientId: "client-test",
    scopes: "telegram:read",
    resource: "https://other.example/mcp",
    consentedAt: now,
  });
  const token = randomToken();
  await createAccessToken(db, {
    tokenHash: await sha256Hex(token),
    grantId: "grant-1",
    clientId: "client-test",
    audience: "https://other.example/mcp",
    scopes: "telegram:read",
    issuedAt: now,
    expiresAt: now + 600,
  });
  const response = await worker.fetch(
    new Request(ORIGIN + "/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: "{}",
    }),
    env,
    {},
  );
  assert.equal(response.status, 401);
});

test("health does not disclose secret or configuration state", async () => {
  const env = await testEnv();
  const response = await worker.fetch(new Request(ORIGIN + "/health"), env, {});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal("configured" in body, false);
  assert.equal("authentication" in body, false);
  assert.equal(JSON.stringify(body).includes("test-bot-token"), false);
});
