import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { freshDb } from "./helpers.js";
import {
  parseSemver, compareSemver, isNewerVersion, selectRelease,
  fetchLatestRelease, downloadVerifiedBundle, mergeBindings,
  getUpdateState, setUpdateState, checkForUpdate, performUpdate,
  selfUpdateConfig,
} from "../src/update.js";
import { buildManifest, readSchemaVersion } from "../scripts/build-manifest.mjs";

const BUNDLE = new TextEncoder().encode("export default { fetch() {} };\n");
const SHA = createHash("sha256").update(BUNDLE).digest("hex");

function releasePayload(version = "2.4.0", overrides = {}) {
  return {
    tag_name: "v" + version,
    draft: false,
    prerelease: false,
    html_url: "https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v" + version,
    assets: [
      { name: "worker.js", browser_download_url: "https://dl.example/worker.js" },
      { name: "manifest.json", browser_download_url: "https://dl.example/manifest.json" },
      { name: "worker.js.sha256", browser_download_url: "https://dl.example/worker.js.sha256" },
    ],
    ...overrides,
  };
}

function manifestPayload(version = "2.4.0", sha = SHA) {
  return {
    name: "telegram-bot-mcp", version, tag: "v" + version,
    schema_version: 12, compatibility_date: "2026-12-08",
    compatibility_flags: ["nodejs_compat"],
    crons: ["*/15 * * * *", "17 3 * * *", "23 */6 * * *"],
    worker: { file: "worker.js", sha256: sha, size: BUNDLE.byteLength },
  };
}


function finalUrlResponse(url, body = "ok", status = 200) {
  const response = new Response(body, { status });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

// Mock GitHub + Cloudflare. Records every call for payload assertions.
function mockFetch(calls, { version = "2.4.0", sha = SHA, manifest404 = false, badRedirect = false } = {}) {
  return async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    const json = (body, status = 200) => new Response(JSON.stringify(body), {
      status, headers: { "content-type": "application/json" },
    });
    if (u.endsWith("/releases/latest")) {
      if (badRedirect) return new Response("nope", { status: 403 });
      return finalUrlResponse(
        "https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v" + version);
    }
    if (new URL(u).hostname === "api.github.com") return json([releasePayload(version)]);
    if (u.endsWith("/manifest.json")) {
      if (manifest404) return new Response("not found", { status: 404 });
      return json(manifestPayload(version, sha));
    }
    if (u.endsWith("/worker.js")) return new Response(BUNDLE, { status: 200 });
    if (u.endsWith("/worker.js.sha256")) {
      return new Response(sha + "  worker.js\n", { status: 200 });
    }
    if (u.includes("/workers/scripts/") && u.endsWith("/settings")) {
      return json({ success: true, result: { bindings: [
        { type: "d1", name: "DB", id: "db-123" },
        { type: "secret_text", name: "TELEGRAM_BOT_TOKEN" },
        { type: "secret_text", name: "CLOUDFLARE_API_TOKEN" },
        { type: "plain_text", name: "APP_VERSION", text: "2.3.0" },
        { type: "plain_text", name: "CUSTOM", text: "keep" },
      ] } });
    }
    if (u.endsWith("/versions")) {
      return json({ success: true, result: { id: "version-abc" } });
    }
    if (u.endsWith("/deployments")) {
      return json({ success: true, result: { id: "deployment-1" } });
    }
    return json({ success: false, errors: [{ message: "unexpected " + u }] }, 404);
  };
}

const ENV = {
  APP_VERSION: "2.3.0",
  CLOUDFLARE_API_TOKEN: "cf-token-value",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  WORKER_NAME: "telegram-bot-mcp",
};

test("semver parse/compare handles prereleases", () => {
  assert.equal(parseSemver("v2.3.0").version, "2.3.0");
  assert.equal(parseSemver("nope"), null);
  assert.ok(compareSemver("2.4.0", "2.3.9") > 0);
  assert.ok(compareSemver("2.3.0", "2.3.0-beta.1") > 0);
  assert.ok(compareSemver("2.3.0-beta.2", "2.3.0-beta.10") < 0);
  assert.equal(isNewerVersion("2.3.0", "2.3.0"), false);
  assert.equal(isNewerVersion("2.3.1", "2.3.0"), true);
});

test("selectRelease skips drafts and prereleases unless allowed", () => {
  const releases = [
    releasePayload("2.5.0-beta.1", { prerelease: true }),
    releasePayload("2.4.0"),
    releasePayload("2.6.0", { draft: true }),
  ];
  assert.equal(selectRelease(releases).tag_name, "v2.4.0");
  assert.equal(
    selectRelease(releases, { allowPrerelease: true }).tag_name, "v2.5.0-beta.1");
});

test("fetchLatestRelease uses releases/latest redirect, never the GitHub API", async () => {
  const calls = [];
  const release = await fetchLatestRelease({}, mockFetch(calls));
  assert.equal(release.version, "2.4.0");
  assert.equal(release.tag, "v2.4.0");
  assert.match(calls[0].init.headers["user-agent"], /telegram-bot-mcp/u);
  assert.notEqual(calls[0].init.redirect, "manual");
  assert.notEqual(calls[0].init.redirect, "error");
  assert.ok(!calls.some((c) => new URL(c.url).hostname === "api.github.com"));
  assert.equal(release.assets.worker.browser_download_url,
    "https://github.com/MHDLabs/Telegram-Bot-MCP/releases/download/v2.4.0/worker.js");

  await assert.rejects(
    fetchLatestRelease({}, mockFetch([], { badRedirect: true })),
    /release lookup failed \(HTTP 403\)/u);

  // Retry once on network error; persistent failure includes the cause.
  let attempts = 0;
  const inner = mockFetch([]);
  const flaky = async (url, init) => {
    if (String(url).endsWith("/releases/latest") && attempts++ === 0) {
      throw new TypeError("fetch failed");
    }
    return inner(url, init);
  };
  assert.equal((await fetchLatestRelease({}, flaky)).version, "2.4.0");
  assert.equal(attempts, 2);
  await assert.rejects(
    fetchLatestRelease({}, async () => { throw new TypeError("fetch failed"); }),
    /network error: TypeError: fetch failed/u);

  // Prerelease opt-in still uses the API list and validates assets.
  const bare = async () => new Response(JSON.stringify(
    [releasePayload("2.4.0", { assets: [] })]), { status: 200 });
  await assert.rejects(
    fetchLatestRelease({ ALLOW_PRERELEASE: "1" }, bare), /no worker\.js asset/u);
});

test("downloadVerifiedBundle falls back to checksum when manifest 404s", async () => {
  const fetchFn = mockFetch([], { manifest404: true });
  const release = await fetchLatestRelease({}, fetchFn);
  const { manifest, sha256 } = await downloadVerifiedBundle(release, fetchFn);
  assert.equal(sha256, SHA);
  assert.equal(manifest.version, "2.4.0");
});

test("downloadVerifiedBundle verifies SHA-256 and rejects mismatch", async () => {
  const release = await fetchLatestRelease({}, mockFetch([]));
  const { bundle, sha256 } = await downloadVerifiedBundle(release, mockFetch([]));
  assert.equal(sha256, SHA);
  assert.equal(bundle.byteLength, BUNDLE.byteLength);

  const bad = await fetchLatestRelease({}, mockFetch([], { sha: "0".repeat(64) }));
  await assert.rejects(
    downloadVerifiedBundle(bad, mockFetch([], { sha: "0".repeat(64) })),
    /SHA-256 mismatch/u);
});

test("mergeBindings preserves D1/secrets and refreshes plain_text vars", () => {
  const merged = mergeBindings([
    { type: "d1", name: "DB", id: "db-123" },
    { type: "secret_text", name: "TELEGRAM_BOT_TOKEN" },
    { type: "plain_text", name: "APP_VERSION", text: "2.3.0" },
  ], { APP_VERSION: "2.4.0", AUTO_UPDATE: "1" });
  assert.deepEqual(merged, [
    { type: "d1", name: "DB", id: "db-123" },
    { type: "inherit", name: "TELEGRAM_BOT_TOKEN" },
    { type: "plain_text", name: "APP_VERSION", text: "2.4.0" },
    { type: "plain_text", name: "AUTO_UPDATE", text: "1" },
  ]);
});

test("update state defaults from AUTO_UPDATE env and persists patches", async () => {
  const db = await freshDb();
  const initial = await getUpdateState(db, { AUTO_UPDATE: "1" });
  assert.equal(initial.autoUpdate, true);
  await setUpdateState(db, {}, { autoUpdate: false, latestVersion: "2.4.0" });
  const next = await getUpdateState(db, { AUTO_UPDATE: "1" });
  assert.equal(next.autoUpdate, false);
  assert.equal(next.latestVersion, "2.4.0");
  db.close();
});

test("checkForUpdate records latest version without installing", async () => {
  const db = await freshDb();
  const calls = [];
  const check = await checkForUpdate(db, ENV, mockFetch(calls));
  assert.equal(check.available, true);
  assert.equal(check.latest, "2.4.0");
  assert.equal(calls.some((c) => c.url.includes("cloudflare")), false);
  const state = await getUpdateState(db, ENV);
  assert.equal(state.latestVersion, "2.4.0");
  assert.ok(state.lastCheckedAt > 0);
  db.close();
});

test("performUpdate creates a version preserving bindings and deploys 100%", async () => {
  const db = await freshDb();
  await setUpdateState(db, ENV, { autoUpdate: true });
  const calls = [];
  const outcome = await performUpdate(db, ENV, mockFetch(calls));
  assert.equal(outcome.updated, true);
  assert.equal(outcome.versionId, "version-abc");

  const versionCall = calls.find((c) => c.url.endsWith("/versions"));
  assert.ok(versionCall);
  assert.match(versionCall.url,
    /\/accounts\/a{32}\/workers\/scripts\/telegram-bot-mcp\/versions$/u);
  const metadataPart = versionCall.init.body.get("metadata");
  const metadata = JSON.parse(await metadataPart.text());
  assert.equal(metadata.main_module, "worker.js");
  assert.equal(metadata.compatibility_date, "2026-12-08");
  const byName = Object.fromEntries(metadata.bindings.map((b) => [b.name, b]));
  assert.deepEqual(byName.DB, { type: "d1", name: "DB", id: "db-123" });
  assert.deepEqual(byName.TELEGRAM_BOT_TOKEN,
    { type: "inherit", name: "TELEGRAM_BOT_TOKEN" });
  assert.equal(byName.APP_VERSION.text, "2.4.0");
  assert.equal(byName.SERVICE_VERSION.text, "2.4.0");
  assert.equal(byName.AUTO_UPDATE.text, "1");
  assert.equal(byName.CUSTOM.text, "keep");
  const modulePart = versionCall.init.body.get("worker.js");
  assert.equal(modulePart.type, "application/javascript+module");

  const deployCall = calls.find((c) => c.url.endsWith("/deployments"));
  assert.deepEqual(JSON.parse(deployCall.init.body), {
    strategy: "percentage",
    versions: [{ version_id: "version-abc", percentage: 100 }],
  });
  const state = await getUpdateState(db, ENV);
  assert.equal(state.lastResult, "updated:2.3.0->2.4.0");
  assert.equal(state.notifiedVersion, "2.4.0");
  db.close();
});

test("performUpdate is a no-op when already latest and errors when unconfigured", async () => {
  const db = await freshDb();
  const outcome = await performUpdate(
    db, { ...ENV, APP_VERSION: "2.4.0" }, mockFetch([], { version: "2.4.0" }));
  assert.equal(outcome.updated, false);
  assert.equal(selfUpdateConfig({}), null);
  await assert.rejects(
    performUpdate(db, { APP_VERSION: "2.3.0" }, mockFetch([])),
    /Self-update is not configured/u);
  const state = await getUpdateState(db, ENV);
  assert.match(state.lastError, /not configured/u);
  db.close();
});

test("buildManifest produces the OTA contract from package/wrangler/bundle", () => {
  const manifest = buildManifest({
    packageJson: { name: "telegram-bot-mcp", version: "2.3.0" },
    wranglerConfig: {
      compatibility_date: "2026-12-08",
      compatibility_flags: ["nodejs_compat"],
      triggers: { crons: ["*/15 * * * *", "23 */6 * * *"] },
    },
    bundleBytes: BUNDLE,
    schemaVersion: 12,
    generatedAt: "2026-12-31T00:00:00.000Z",
  });
  assert.equal(manifest.tag, "v2.3.0");
  assert.equal(manifest.schema_version, 12);
  assert.equal(manifest.worker.sha256, SHA);
  assert.equal(manifest.worker.size, BUNDLE.byteLength);
  assert.equal(readSchemaVersion("export const SCHEMA_VERSION = 12;"), 12);
  assert.throws(() => buildManifest({
    packageJson: { version: "x" }, wranglerConfig: {},
    bundleBytes: BUNDLE, schemaVersion: 12,
  }), /not a valid semver/u);
});
