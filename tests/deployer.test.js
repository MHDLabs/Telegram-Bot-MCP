import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { handleRequest, validateConfig } from "../deployer/src/index.js";

const BUNDLE = new TextEncoder().encode("export default { fetch() {} };\n");
const SHA = createHash("sha256").update(BUNDLE).digest("hex");

function finalUrlResponse(url, body = "ok", status = 200) {
  const response = new Response(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

const CONFIG = {
  cloudflareApiToken: "cf-secret-token-value",
  cloudflareAccountId: "b".repeat(32),
  telegramBotToken: "123456789:" + "A".repeat(35),
  adminId: "424242",
  webhookSecret: "webhook_secret-123",
  workerName: "telegram-bot-mcp",
  databaseName: "telegram-bot-mcp",
  autoUpdate: true,
};

function mockFetch(calls, { existing = false, sha = SHA, manifest404 = false, badRedirect = false, versions404Once = false } = {}) {
  let versions404Pending = versions404Once;
  return async (url, init = {}) => {
    const u = String(url);
    const method = init.method ?? "GET";
    calls.push({ url: u, method, init });
    const json = (body, status = 200) => new Response(JSON.stringify(body), {
      status, headers: { "content-type": "application/json" },
    });
    const cf = (result, status = 200) => json({ success: status < 400, result }, status);
    if (u.endsWith("/releases/latest")) {
      if (badRedirect) return new Response("nope", { status: 403 });
      // Redirects are followed: final response.url is the tag page.
      return finalUrlResponse(
        "https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.0");
    }
    if (u.endsWith("/worker.js.sha256")) {
      return new Response(sha + "  worker.js\n", { status: 200 });
    }
    if (u.endsWith("/manifest.json")) {
      if (manifest404) return new Response("not found", { status: 404 });
      return json({
        name: "telegram-bot-mcp", version: "2.3.0", tag: "v2.3.0",
        schema_version: 12, compatibility_date: "2026-12-08",
        compatibility_flags: ["nodejs_compat"],
        crons: ["*/15 * * * *", "17 3 * * *", "23 */6 * * *"],
        worker: { file: "worker.js", sha256: sha, size: BUNDLE.byteLength },
      });
    }
    if (u.endsWith("/worker.js")) return new Response(BUNDLE, { status: 200 });
    if (new URL(u).hostname === "api.telegram.org") {
      const tgMethod = u.split("/").pop();
      if (tgMethod === "getMe") {
        return json({ ok: true, result: { id: 123456789, username: "mcp_bot" } });
      }
      if (tgMethod === "setWebhook") return json({ ok: true, result: true });
      if (tgMethod === "getWebhookInfo") {
        return json({ ok: true, result: {
          url: "https://telegram-bot-mcp.example.workers.dev/webhook/telegram",
          pending_update_count: 0,
        } });
      }
    }
    if (u.endsWith("/health")) {
      return json({ ok: true, service: "telegram-bot-mcp",
        version: "2.3.0", app_version: "2.3.0", schema: 12 });
    }
    // Cloudflare
    if (/\/accounts\/b{32}$/u.test(u)) return cf({ id: "b".repeat(32), name: "Owner" });
    if (u.includes("/d1/database?")) {
      return cf(existing ? [{ uuid: "existing-db", name: "telegram-bot-mcp" }] : []);
    }
    if (u.endsWith("/d1/database") && method === "POST") {
      return cf({ uuid: "new-db", name: "telegram-bot-mcp" });
    }
    if (u.endsWith("/settings")) {
      if (!existing) {
        return json({ success: false, errors: [{ message: "not found" }] }, 404);
      }
      return cf({ bindings: [
        { type: "d1", name: "DB", id: "existing-db" },
        { type: "secret_text", name: "TELEGRAM_BOT_TOKEN" },
        { type: "plain_text", name: "APP_VERSION", text: "2.1.0" },
      ] });
    }
    if (u.endsWith("/versions")) {
      if (versions404Pending) {
        versions404Pending = false;
        return json({ success: false, errors: [{ message:
          "This Worker does not exist on your account." }] }, 404);
      }
      return cf({ id: "version-1" });
    }
    if (method === "PUT" && u.endsWith("/workers/scripts/telegram-bot-mcp")) {
      return cf({ id: "script-1" });
    }
    if (method === "DELETE" && u.endsWith("/workers/scripts/telegram-bot-mcp")) {
      return existing ? cf({}) :
        json({ success: false, errors: [{ message: "not found" }] }, 404);
    }
    if (method === "DELETE" && u.includes("/d1/database/")) {
      return existing ? cf({}) :
        json({ success: false, errors: [{ message: "not found" }] }, 404);
    }
    if (u.endsWith("/deployments")) return cf({ id: "deployment-1" });
    if (u.endsWith("/subdomain") && method === "POST") return cf({ enabled: true });
    if (u.endsWith("/workers/subdomain")) return cf({ subdomain: "example" });
    if (u.endsWith("/secrets")) return cf({ name: JSON.parse(init.body).name });
    if (u.endsWith("/schedules")) return cf([]);
    return json({ success: false, errors: [{ message: "unexpected " + u }] }, 404);
  };
}

async function step(fetchFn, stepName, { mode = "install", config = CONFIG, state = {} } = {}) {
  const response = await handleRequest(new Request("https://deployer.example/api/step", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ step: stepName, mode, config, state }),
  }), {}, fetchFn);
  return { status: response.status, body: await response.json() };
}

test("health, release and CORS preflight", async () => {
  const calls = [];
  const fetchFn = mockFetch(calls);
  const health = await handleRequest(
    new Request("https://deployer.example/health"), {}, fetchFn);
  assert.equal((await health.json()).service, "telegram-bot-mcp-deployer");
  assert.equal(health.headers.get("access-control-allow-origin"), "*");

  const preflight = await handleRequest(new Request("https://deployer.example/api/step", {
    method: "OPTIONS",
  }), {}, fetchFn);
  assert.equal(preflight.status, 204);

  const release = await handleRequest(
    new Request("https://deployer.example/api/release"), {}, fetchFn);
  const body = await release.json();
  assert.equal(body.version, "2.3.0");
  assert.equal(body.manifest.schema_version, 12);
  assert.ok(!calls.some((c) => new URL(c.url).hostname === "api.github.com"));
  const latest = calls.find((c) => c.url.endsWith("/releases/latest"));
  assert.notEqual(latest.init.redirect, "manual");
  assert.notEqual(latest.init.redirect, "error");
});

test("release discovery: manifest 404 falls back to checksum; bad redirect errors", async () => {
  const release = await handleRequest(
    new Request("https://deployer.example/api/release"), {},
    mockFetch([], { manifest404: true }));
  const body = await release.json();
  assert.equal(body.version, "2.3.0");
  assert.equal(body.manifest, null);
  assert.deepEqual(body.assets, ["worker", "checksum"]);

  const bad = await handleRequest(
    new Request("https://deployer.example/api/release"), {},
    mockFetch([], { badRedirect: true }));
  assert.equal(bad.status, 502);
  assert.match((await bad.json()).error.message, /release lookup failed \(HTTP 403\)/u);

  // One retry on network error, then success.
  let attempts = 0;
  const inner = mockFetch([]);
  const flaky = async (url, init) => {
    if (String(url).endsWith("/releases/latest") && attempts++ === 0) {
      throw new TypeError("fetch failed");
    }
    return inner(url, init);
  };
  const retried = await handleRequest(
    new Request("https://deployer.example/api/release"), {}, flaky);
  assert.equal((await retried.json()).version, "2.3.0");
  assert.equal(attempts, 2);

  // Persistent network failure reports the sanitized cause.
  const down = async (url, init) => {
    if (String(url).endsWith("/releases/latest")) {
      throw new TypeError("fetch failed");
    }
    return inner(url, init);
  };
  const failed = await handleRequest(
    new Request("https://deployer.example/api/release"), {}, down);
  assert.equal(failed.status, 502);
  assert.match((await failed.json()).error.message,
    /network error: TypeError: fetch failed/u);
});

test("validation rejects bad config without echoing secrets", async () => {
  assert.ok(validateConfig({ ...CONFIG, workerName: "Bad_Name" }, "install").length);
  assert.ok(validateConfig({ ...CONFIG, cloudflareAccountId: "xyz" }, "install").length);
  assert.equal(validateConfig(CONFIG, "install").length, 0);
  // Webhook secret is optional at validate time (installer generates it
  // before installing); a malformed provided value is still rejected.
  assert.equal(validateConfig({ ...CONFIG, webhookSecret: "" }, "install").length, 0);
  assert.ok(validateConfig({ ...CONFIG, webhookSecret: "bad secret!" }, "install").length);
  assert.equal(validateConfig(
    { ...CONFIG, telegramBotToken: "", webhookSecret: "" }, "adopt").length, 0);

  const { status, body } = await step(mockFetch([]), "validate", {
    config: { ...CONFIG, workerName: "Bad_Name" },
  });
  assert.equal(status, 400);
  assert.equal(body.ok, false);
  assert.ok(!JSON.stringify(body).includes(CONFIG.cloudflareApiToken));
  assert.ok(!JSON.stringify(body).includes(CONFIG.telegramBotToken));

  const unknown = await step(mockFetch([]), "explode");
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error.code, "unknown_step");
});

test("full install step sequence with mocked upstreams", async () => {
  const calls = [];
  const fetchFn = mockFetch(calls);
  let state = {};
  const results = {};
  for (const stepName of ["validate", "database", "release", "deploy",
    "secrets", "cron", "webhook", "verify"]) {
    const { status, body } = await step(fetchFn, stepName, { state });
    assert.equal(body.ok, true, stepName + ": " + JSON.stringify(body));
    assert.equal(status, 200);
    state = body.state;
    results[stepName] = body.result;
    assert.ok(!JSON.stringify(body).includes(CONFIG.cloudflareApiToken), stepName);
    assert.ok(!JSON.stringify(body).includes(CONFIG.telegramBotToken), stepName);
    assert.ok(!JSON.stringify(body).includes(CONFIG.webhookSecret), stepName);
  }
  assert.equal(results.validate.bot.username, "mcp_bot");
  // Fresh account: settings 404 + no database = nothing exists, and the
  // deploy step still succeeds with fresh bindings.
  assert.equal(results.validate.existingWorker, null);
  assert.equal(results.validate.existingDatabase, null);
  assert.equal(results.database.databaseId, "new-db");
  assert.equal(results.database.reused, false);
  assert.equal(results.deploy.workerUrl,
    "https://telegram-bot-mcp.example.workers.dev");
  assert.deepEqual(results.secrets.secretsSet, [
    "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET",
    "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID",
  ]);
  assert.deepEqual(results.cron.crons,
    ["*/15 * * * *", "17 3 * * *", "23 */6 * * *"]);
  assert.equal(results.verify.health.appVersion, "2.3.0");
  assert.equal(results.verify.webhook.matches, true);

  const versionCall = calls.find((c) => c.url.endsWith("/versions"));
  const metadata = JSON.parse(await versionCall.init.body.get("metadata").text());
  const byName = Object.fromEntries(metadata.bindings.map((b) => [b.name, b]));
  assert.deepEqual(byName.DB, { type: "d1", name: "DB", id: "new-db" });
  assert.equal(byName.APP_VERSION.text, "2.3.0");
  assert.equal(byName.AUTO_UPDATE.text, "1");
  assert.equal(byName.TELEGRAM_ADMIN_ID.text, "424242");

  const schedules = calls.find((c) => c.url.endsWith("/schedules"));
  assert.deepEqual(JSON.parse(schedules.init.body), [
    { cron: "*/15 * * * *" }, { cron: "17 3 * * *" }, { cron: "23 */6 * * *" },
  ]);
  const setWebhook = calls.find((c) => c.url.endsWith("/setWebhook"));
  const webhookBody = JSON.parse(setWebhook.init.body);
  assert.equal(webhookBody.url,
    "https://telegram-bot-mcp.example.workers.dev/webhook/telegram");
  assert.ok(webhookBody.allowed_updates.includes("callback_query"));
  assert.ok(!webhookBody.allowed_updates.includes("pre_checkout_query"));
});

test("adopt preserves existing Worker/D1, creates nothing, secrets only when provided", async () => {
  const calls = [];
  const fetchFn = mockFetch(calls, { existing: true });
  const adoptConfig = { ...CONFIG, telegramBotToken: "", webhookSecret: "" };
  let state = {};
  for (const stepName of ["validate", "database", "release", "deploy",
    "secrets", "cron", "webhook", "verify"]) {
    const { body } = await step(fetchFn, stepName,
      { mode: "adopt", config: adoptConfig, state });
    assert.equal(body.ok, true, stepName + ": " + JSON.stringify(body));
    state = body.state;
    if (stepName === "database") {
      assert.equal(body.result.databaseId, "existing-db");
      assert.equal(body.result.adopted, true);
    }
    if (stepName === "secrets") {
      assert.deepEqual(body.result.secretsSet,
        ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]);
    }
    if (stepName === "webhook") assert.equal(body.result.skipped, true);
  }
  assert.equal(calls.some((c) =>
    c.method === "POST" && c.url.endsWith("/d1/database")), false);
  assert.equal(calls.some((c) => c.method === "DELETE"), false);
  const versionCall = calls.find((c) => c.url.endsWith("/versions"));
  const metadata = JSON.parse(await versionCall.init.body.get("metadata").text());
  const byName = Object.fromEntries(metadata.bindings.map((b) => [b.name, b]));
  assert.deepEqual(byName.DB, { type: "d1", name: "DB", id: "existing-db" });
  assert.deepEqual(byName.TELEGRAM_BOT_TOKEN,
    { type: "inherit", name: "TELEGRAM_BOT_TOKEN" });
  assert.equal(byName.APP_VERSION.text, "2.3.0");
});

test("adopt of a missing Worker and checksum mismatch fail cleanly", async () => {
  const missing = await step(mockFetch([]), "validate", { mode: "adopt" });
  assert.equal(missing.body.ok, false);
  assert.equal(missing.body.error.code, "adopt_not_found");

  const bad = await step(mockFetch([], { sha: "0".repeat(64) }), "deploy",
    { state: { databaseId: "new-db" } });
  assert.equal(bad.body.ok, false);
  assert.equal(bad.body.error.code, "checksum");
  assert.ok(!JSON.stringify(bad.body).includes(CONFIG.cloudflareApiToken));
});

test("accounts endpoint lists token accounts without echoing the token", async () => {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({
      success: true,
      result: [
        { id: "a".repeat(32), name: "Main account" },
        { id: "b".repeat(32), name: "Second" },
        { name: "no id, dropped" },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const response = await handleRequest(new Request(
    "https://deployer.example/api/accounts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cloudflareApiToken: CONFIG.cloudflareApiToken }),
    }), {}, fetchFn);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.deepEqual(body.accounts, [
    { id: "a".repeat(32), name: "Main account" },
    { id: "b".repeat(32), name: "Second" },
  ]);
  assert.equal(calls[0].url, "https://api.cloudflare.com/client/v4/accounts");
  assert.equal(calls[0].init.headers.authorization,
    "Bearer " + CONFIG.cloudflareApiToken);
  assert.ok(!JSON.stringify(body).includes(CONFIG.cloudflareApiToken));
});

test("accounts endpoint rejects missing token and maps upstream errors", async () => {
  const missing = await handleRequest(new Request(
    "https://deployer.example/api/accounts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    }), {}, async () => { throw new Error("must not be called"); });
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error.code, "validation");

  const forbidden = await handleRequest(new Request(
    "https://deployer.example/api/accounts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cloudflareApiToken: CONFIG.cloudflareApiToken }),
    }), {}, async () => new Response(JSON.stringify({
      success: false,
      errors: [{ message: "Invalid access token " + CONFIG.cloudflareApiToken }],
    }), { status: 403, headers: { "content-type": "application/json" } }));
  const body = await forbidden.json();
  assert.equal(forbidden.status, 502);
  assert.equal(body.ok, false);
  assert.equal(body.error.code, "cloudflare");
  assert.equal(body.error.upstream_status, 403);
  assert.ok(!JSON.stringify(body).includes(CONFIG.cloudflareApiToken));
});

test("validate detects existing Worker and database for the warning flow", async () => {
  const { body } = await step(mockFetch([], { existing: true }), "validate");
  assert.equal(body.ok, true);
  assert.equal(body.result.existingWorker.name, "telegram-bot-mcp");
  assert.deepEqual(body.result.existingDatabase,
    { name: "telegram-bot-mcp", databaseId: "existing-db" });
  assert.equal(body.state.databaseId, "existing-db");
});

test("deploy creates a brand-new Worker when versions API 404s", async () => {
  const calls = [];
  const { body } = await step(
    mockFetch(calls, { versions404Once: true }), "deploy",
    { state: { databaseId: "new-db" } });
  assert.equal(body.ok, true, JSON.stringify(body));
  assert.equal(body.result.versionId, "version-1");
  const put = calls.find((c) => c.method === "PUT" &&
    c.url.endsWith("/workers/scripts/telegram-bot-mcp"));
  assert.ok(put, "classic script upload fallback ran");
  assert.equal(calls.filter((c) => c.url.endsWith("/versions")).length, 2);
});

test("force install overwrites existing Worker, reuses D1, sets secrets", async () => {
  const calls = [];
  const fetchFn = mockFetch(calls, { existing: true });
  let state = {};
  const results = {};
  for (const stepName of ["validate", "database", "release", "deploy",
    "secrets", "cron", "webhook", "verify"]) {
    const { body } = await step(fetchFn, stepName, { state });
    assert.equal(body.ok, true, stepName + ": " + JSON.stringify(body));
    state = body.state;
    results[stepName] = body.result;
  }
  assert.equal(results.database.databaseId, "existing-db");
  assert.equal(results.database.reused, true);
  assert.deepEqual(results.secrets.secretsSet, [
    "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET",
    "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID",
  ]);
  assert.equal(results.webhook.webhookUrl,
    "https://telegram-bot-mcp.example.workers.dev/webhook/telegram");
  assert.equal(calls.some((c) => c.method === "DELETE"), false);
  const versionCall = calls.find((c) => c.url.endsWith("/versions"));
  const metadata = JSON.parse(await versionCall.init.body.get("metadata").text());
  const byName = Object.fromEntries(metadata.bindings.map((b) => [b.name, b]));
  assert.deepEqual(byName.DB, { type: "d1", name: "DB", id: "existing-db" });
  assert.deepEqual(byName.TELEGRAM_BOT_TOKEN,
    { type: "inherit", name: "TELEGRAM_BOT_TOKEN" });
});

test("delete step removes Worker and D1, tolerating 404s", async () => {
  const calls = [];
  const gone = await step(mockFetch(calls, { existing: true }), "delete");
  assert.equal(gone.body.ok, true, JSON.stringify(gone.body));
  assert.equal(gone.body.result.deletedWorker, true);
  assert.equal(gone.body.result.deletedDatabase, true);
  assert.ok(calls.some((c) => c.method === "DELETE" &&
    c.url.endsWith("/workers/scripts/telegram-bot-mcp")));
  assert.ok(calls.some((c) => c.method === "DELETE" &&
    c.url.endsWith("/d1/database/existing-db")));
  assert.ok(!JSON.stringify(gone.body).includes(CONFIG.cloudflareApiToken));

  const fresh = await step(mockFetch([]), "delete");
  assert.equal(fresh.body.ok, true, JSON.stringify(fresh.body));
  assert.equal(fresh.body.result.deletedWorker, false);
  assert.equal(fresh.body.result.deletedDatabase, false);
});
