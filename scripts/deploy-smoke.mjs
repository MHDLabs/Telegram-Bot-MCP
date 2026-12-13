import assert from "node:assert/strict";

const configuredUrl = process.env.WORKER_URL;
if (!configuredUrl) {
  throw new Error("WORKER_URL must contain the deployed Worker URL.");
}

const base = new URL(configuredUrl);
if (base.protocol !== "https:" || base.pathname !== "/" || base.search || base.hash) {
  throw new Error("WORKER_URL must be an HTTPS origin without a path, query or fragment.");
}

async function request(path, init = {}) {
  const url = new URL(path, base);
  return fetch(url, {
    ...init,
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
  });
}

async function expectStatus(name, response, allowed) {
  if (!allowed.includes(response.status)) {
    const body = (await response.clone().text()).replace(/\s+/gu, " ").slice(0, 500);
    throw new Error(
      "Smoke test failed: " + name + " returned HTTP " + response.status +
      (body ? " — " + body : ""),
    );
  }
  console.log("PASS " + name + " (HTTP " + response.status + ")");
}

const health = await request("/health");
await expectStatus("health endpoint", health, [200]);
const healthBody = await health.json();
assert.equal(healthBody.ok, true, "health response must set ok=true");
assert.equal(healthBody.service, "telegram-bot-mcp", "health response must identify the service");
assert.equal(healthBody.schema, 2, "health response must report schema version 2");
console.log("PASS health response shape");

const root = await request("/");
await expectStatus("root route initializes and redirects", root, [302]);
const rootTarget = new URL(root.headers.get("location") ?? "/", base);
assert.equal(rootTarget.origin, base.origin, "root redirect must stay on this Worker");
assert.ok(["/setup", "/dashboard"].includes(rootTarget.pathname), "root must route to setup or dashboard");
console.log("PASS root redirect target");

const setup = await request("/setup");
await expectStatus("D1-backed setup route", setup, [200, 302]);
if (setup.status === 302) {
  const setupTarget = new URL(setup.headers.get("location") ?? "/", base);
  assert.equal(setupTarget.origin, base.origin, "setup redirect must stay on this Worker");
  assert.equal(setupTarget.pathname, "/login", "completed setup must redirect to login");
  console.log("PASS completed setup redirect");
}

for (const path of [
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
]) {
  const response = await request(path);
  await expectStatus(path + " discovery", response, [200]);
  const body = await response.json();
  assert.ok(body && typeof body === "object", path + " must return a JSON object");
  if (path === "/.well-known/oauth-authorization-server") {
    assert.equal(body.client_id_metadata_document_supported, true,
      "authorization-server metadata must advertise CIMD support");
    assert.equal(body.authorization_response_iss_parameter_supported, true,
      "authorization-server metadata must advertise RFC 9207 issuer support");
  }
}

const mcp = await request("/mcp", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "deployment-smoke-test", version: "1.0.0" },
    },
  }),
});
await expectStatus("MCP rejects anonymous requests", mcp, [401]);
assert.match(
  mcp.headers.get("www-authenticate") ?? "",
  /oauth-protected-resource/u,
  "MCP must return the OAuth resource metadata challenge",
);
console.log("PASS MCP OAuth challenge");
console.log("Deployment smoke tests passed.");
