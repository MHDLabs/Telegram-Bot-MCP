import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { nowSeconds } from "../src/db.js";
import { randomToken, sha256Hex } from "../src/crypto.js";
import { createAccessToken, createClient, createGrant } from "../src/store.js";
import { testEnv } from "./helpers.js";

const ORIGIN = "https://example.workers.dev";
const REDIRECT = "https://client.example/callback";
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
  assert.equal(recovery.status, 404);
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
