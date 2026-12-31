// OTA update engine for self-service installations.
//
// The authoritative update source is official GitHub Releases of
// MHDLabs/Telegram-Bot-MCP. A release must carry worker.js + manifest.json
// (worker.js.sha256 is accepted as a checksum fallback). The downloaded
// bundle is SHA-256 verified before a new Cloudflare Worker Version is
// created and deployed at 100%. Existing bindings are preserved: plain_text
// version vars are refreshed, secret_text bindings are carried over with
// the Cloudflare "inherit" binding type so secret values are never resent,
// and the D1 binding is kept as-is. Cron Triggers are script-level
// configuration and are untouched by version deployments.
//
// Required environment for self-update:
//   CLOUDFLARE_API_TOKEN  (Worker secret)
//   CLOUDFLARE_ACCOUNT_ID (Worker secret)
//   WORKER_NAME           (plain_text var)
// Legacy installations without these get a clear "not configured" error.
import { nowSeconds } from "./db.js";

export const RELEASE_REPO = "MHDLabs/Telegram-Bot-MCP";
export const UPDATE_CRON = "23 */6 * * *";
const GITHUB_API = "https://api.github.com";
const GITHUB_WEB = "https://github.com";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const USER_AGENT = "telegram-bot-mcp-updater";

// ---------------------------------------------------------------- semver

export function parseSemver(value) {
  if (typeof value !== "string") return null;
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u
    .exec(value.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
    version: match[1] + "." + match[2] + "." + match[3] +
      (match[4] ? "-" + match[4] : ""),
  };
}

export function compareSemver(a, b) {
  const left = typeof a === "string" ? parseSemver(a) : a;
  const right = typeof b === "string" ? parseSemver(b) : b;
  if (!left || !right) throw new Error("Cannot compare invalid versions.");
  for (const key of ["major", "minor", "patch"]) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  }
  if (!left.prerelease.length && !right.prerelease.length) return 0;
  if (!left.prerelease.length) return 1;
  if (!right.prerelease.length) return -1;
  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < length; i += 1) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const ln = /^\d+$/u.test(l) ? Number(l) : null;
    const rn = /^\d+$/u.test(r) ? Number(r) : null;
    if (ln !== null && rn !== null) {
      if (ln !== rn) return ln < rn ? -1 : 1;
    } else if (ln !== null) return -1;
    else if (rn !== null) return 1;
    else if (l !== r) return l < r ? -1 : 1;
  }
  return 0;
}

export function isNewerVersion(candidate, current) {
  const next = parseSemver(candidate);
  const installed = parseSemver(current);
  if (!next || !installed) return false;
  return compareSemver(next, installed) > 0;
}

// ------------------------------------------------------------ update state

function envAutoUpdate(env) {
  return env?.AUTO_UPDATE === "1" || env?.AUTO_UPDATE === "true" ||
    env?.AUTO_UPDATE === true;
}

export async function getUpdateState(db, env = {}) {
  let row = await db.prepare(
    "SELECT auto_update, last_checked_at, latest_version, notified_version, " +
    "last_result, last_error, updated_at FROM update_state WHERE id = 1",
  ).first();
  if (!row) {
    const now = nowSeconds();
    await db.prepare(
      "INSERT OR IGNORE INTO update_state (id, auto_update, updated_at) VALUES (1, ?, ?)",
    ).bind(envAutoUpdate(env) ? 1 : 0, now).run();
    row = await db.prepare(
      "SELECT auto_update, last_checked_at, latest_version, notified_version, " +
      "last_result, last_error, updated_at FROM update_state WHERE id = 1",
    ).first();
  }
  return {
    autoUpdate: Boolean(row?.auto_update),
    lastCheckedAt: row?.last_checked_at ?? null,
    latestVersion: row?.latest_version ?? null,
    notifiedVersion: row?.notified_version ?? null,
    lastResult: row?.last_result ?? null,
    lastError: row?.last_error ?? null,
    updatedAt: row?.updated_at ?? null,
  };
}

const STATE_COLUMNS = {
  autoUpdate: "auto_update",
  lastCheckedAt: "last_checked_at",
  latestVersion: "latest_version",
  notifiedVersion: "notified_version",
  lastResult: "last_result",
  lastError: "last_error",
};

export async function setUpdateState(db, env, patch) {
  await getUpdateState(db, env);
  const assignments = [];
  const values = [];
  for (const [key, column] of Object.entries(STATE_COLUMNS)) {
    if (!(key in patch)) continue;
    assignments.push(column + " = ?");
    values.push(key === "autoUpdate" ? (patch[key] ? 1 : 0) : patch[key]);
  }
  assignments.push("updated_at = ?");
  values.push(nowSeconds());
  await db.prepare(
    "UPDATE update_state SET " + assignments.join(", ") + " WHERE id = 1",
  ).bind(...values).run();
  return getUpdateState(db, env);
}

// ------------------------------------------------------------- GitHub side

function updateError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function fetchJson(fetchFn, url, init = {}) {
  let response;
  try {
    response = await fetchFn(url, {
      ...init,
      headers: { "user-agent": USER_AGENT, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw updateError("network", "Network request failed: " + new URL(url).host);
  }
  let body = null;
  try { body = await response.json(); } catch { /* handled below */ }
  return { response, body };
}

export function selectRelease(releases, { allowPrerelease = false } = {}) {
  const list = Array.isArray(releases) ? releases : [releases];
  const candidates = list
    .filter((release) => release && !release.draft &&
      (allowPrerelease || !release.prerelease))
    .map((release) => ({ release, parsed: parseSemver(release.tag_name ?? "") }))
    .filter((entry) => entry.parsed &&
      (allowPrerelease || entry.parsed.prerelease.length === 0))
    .sort((a, b) => compareSemver(b.parsed, a.parsed));
  return candidates[0]?.release ?? null;
}

export function releaseAssets(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const byName = (name) => assets.find((asset) => asset?.name === name) ?? null;
  return {
    worker: byName("worker.js"),
    manifest: byName("manifest.json"),
    checksum: byName("worker.js.sha256"),
  };
}

function constructedAssets(tag) {
  const download = GITHUB_WEB + "/" + RELEASE_REPO +
    "/releases/download/" + tag + "/";
  const asset = (name) => ({ name, browser_download_url: download + name });
  return {
    worker: asset("worker.js"),
    manifest: asset("manifest.json"),
    checksum: asset("worker.js.sha256"),
  };
}

export async function fetchLatestRelease(env = {}, fetchFn = (...args) => fetch(...args)) {
  const allowPrerelease = env.ALLOW_PRERELEASE === "1";
  if (!allowPrerelease) {
    // Stable discovery without api.github.com: unauthenticated API calls
    // from Cloudflare's shared egress IPs hit GitHub's rate limit
    // (HTTP 403). releases/latest redirects to the latest stable tag;
    // asset URLs are constructed and verified by SHA-256 at download.
    // Follow redirects (default fetch): final response.url is the tag
    // page; a 3xx Location header is a fallback. Retry once on network
    // error and include the sanitized cause for diagnosability. Never
    // use "fetch_redirect_error" compat flag: it breaks this in Workers.
    let response = null;
    let lastError = null;
    for (let attempt = 0; attempt < 2 && !response; attempt += 1) {
      try {
        response = await fetchFn(
          GITHUB_WEB + "/" + RELEASE_REPO + "/releases/latest",
          { headers: { "user-agent": USER_AGENT },
            signal: AbortSignal.timeout(20000) });
      } catch (error) {
        lastError = error;
      }
    }
    if (!response) {
      const cause = ((lastError?.name ?? "Error") + ": " +
        (lastError?.message ?? "unknown")).slice(0, 200);
      throw updateError("network",
        "GitHub release lookup failed (network error: " + cause + ").");
    }
    const tagFrom = (value) => {
      if (!value) return null;
      try {
        return /\/releases\/tag\/(v\d+\.\d+\.\d+)$/u
          .exec(new URL(value, GITHUB_WEB).pathname);
      } catch { return null; }
    };
    const match = tagFrom(response.url) ??
      (response.status >= 300 && response.status < 400
        ? tagFrom(response.headers.get("location"))
        : null);
    if (!match) {
      throw updateError("release_lookup",
        "GitHub release lookup failed (HTTP " + response.status + ").");
    }
    const tag = match[1];
    return {
      tag,
      version: parseSemver(tag).version,
      prerelease: false,
      htmlUrl: GITHUB_WEB + "/" + RELEASE_REPO + "/releases/tag/" + tag,
      assets: constructedAssets(tag),
    };
  }
  // Prerelease opt-in only: list releases via the API (may rate-limit).
  const { response, body } = await fetchJson(fetchFn,
    GITHUB_API + "/repos/" + RELEASE_REPO + "/releases?per_page=20",
    { headers: { accept: "application/vnd.github+json" } });
  if (!response.ok) {
    throw updateError("release_lookup",
      "GitHub release lookup failed (HTTP " + response.status + ").");
  }
  const release = selectRelease(body, { allowPrerelease });
  if (!release) {
    throw updateError("release_lookup", "No stable GitHub release was found.");
  }
  const parsed = parseSemver(release.tag_name);
  const assets = releaseAssets(release);
  if (!assets.worker?.browser_download_url) {
    throw updateError("release_assets",
      "Release " + release.tag_name + " has no worker.js asset.");
  }
  if (!assets.manifest?.browser_download_url &&
      !assets.checksum?.browser_download_url) {
    throw updateError("release_assets",
      "Release " + release.tag_name +
      " has no manifest.json or worker.js.sha256 asset; refusing unverified update.");
  }
  return {
    tag: release.tag_name,
    version: parsed.version,
    prerelease: Boolean(release.prerelease),
    htmlUrl: release.html_url ?? null,
    assets,
  };
}

export async function sha256HexOf(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function downloadBytes(fetchFn, url, label, { allow404 = false } = {}) {
  let response;
  try {
    response = await fetchFn(url, {
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw updateError("network", "Downloading " + label + " failed.");
  }
  if (allow404 && response.status === 404) return null;
  if (!response.ok) {
    throw updateError("download",
      "Downloading " + label + " failed (HTTP " + response.status + ").");
  }
  return new Uint8Array(await response.arrayBuffer());
}

// Downloads manifest (or checksum file) + bundle and verifies SHA-256.
// Returns { manifest, bundle } where manifest may be synthesized from the
// checksum file for older releases.
export async function downloadVerifiedBundle(release, fetchFn = (...args) => fetch(...args)) {
  let manifest = null;
  if (release.assets.manifest?.browser_download_url) {
    const bytes = await downloadBytes(
      fetchFn, release.assets.manifest.browser_download_url, "manifest.json",
      { allow404: true });
    if (bytes) {
      try {
        manifest = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw updateError("manifest", "Release manifest.json is not valid JSON.");
      }
    }
    // manifest stays null on 404 (older releases): checksum fallback below.
    if (manifest?.version && manifest.version !== release.version) {
      throw updateError("manifest",
        "Manifest version " + manifest.version +
        " does not match release " + release.version + ".");
    }
  }
  const bundle = await downloadBytes(
    fetchFn, release.assets.worker.browser_download_url, "worker.js");
  const actual = await sha256HexOf(bundle);
  let expected = manifest?.worker?.sha256 ?? null;
  if (!expected && release.assets.checksum?.browser_download_url) {
    const bytes = await downloadBytes(
      fetchFn, release.assets.checksum.browser_download_url, "worker.js.sha256");
    expected = new TextDecoder().decode(bytes).trim().split(/\s+/u)[0];
  }
  if (!expected || !/^[0-9a-f]{64}$/iu.test(expected)) {
    throw updateError("checksum", "Release provides no valid SHA-256 checksum.");
  }
  if (actual !== expected.toLowerCase()) {
    throw updateError("checksum",
      "worker.js SHA-256 mismatch; refusing to deploy an unverified bundle.");
  }
  if (!manifest) {
    manifest = {
      name: "telegram-bot-mcp",
      version: release.version,
      tag: release.tag,
      worker: { file: "worker.js", sha256: actual, size: bundle.byteLength },
    };
  }
  return { manifest, bundle, sha256: actual };
}

// ---------------------------------------------------------- Cloudflare side

export function selfUpdateConfig(env = {}) {
  const token = env.CLOUDFLARE_API_TOKEN;
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const workerName = env.WORKER_NAME;
  if (!token || !accountId || !workerName) return null;
  return { token, accountId, workerName };
}

async function cloudflare(fetchFn, config, path, init = {}) {
  const { response, body } = await fetchJson(
    fetchFn, CLOUDFLARE_API + "/accounts/" + config.accountId + path, {
      ...init,
      headers: {
        authorization: "Bearer " + config.token,
        ...(init.headers ?? {}),
      },
    });
  if (!response.ok || body?.success === false) {
    const detail = body?.errors?.[0]?.message;
    const safe = typeof detail === "string"
      ? detail.split(config.token).join("[redacted]").slice(0, 300)
      : "request rejected";
    throw updateError("cloudflare",
      "Cloudflare API failed (HTTP " + response.status + "): " + safe);
  }
  return body?.result ?? body;
}

// Merge existing bindings with refreshed plain_text vars. secret_text
// bindings become "inherit" so existing secret values persist server-side
// without being resent; every other binding (D1 included) is copied.
export function mergeBindings(existing, plainTextUpdates) {
  const updates = new Map(Object.entries(plainTextUpdates));
  const bindings = [];
  const seen = new Set();
  for (const binding of Array.isArray(existing) ? existing : []) {
    if (!binding?.name || !binding?.type) continue;
    seen.add(binding.name);
    if (binding.type === "secret_text") {
      bindings.push({ type: "inherit", name: binding.name });
    } else if (binding.type === "plain_text" && updates.has(binding.name)) {
      bindings.push({
        type: "plain_text", name: binding.name, text: updates.get(binding.name),
      });
      updates.delete(binding.name);
    } else {
      bindings.push({ ...binding });
    }
  }
  for (const [name, text] of updates) {
    if (!seen.has(name)) bindings.push({ type: "plain_text", name, text });
  }
  return bindings;
}

export async function deployWorkerVersion(env, {
  fetchFn = (...args) => fetch(...args), bundle, manifest, version, extraPlainText = {},
} = {}) {
  const config = selfUpdateConfig(env);
  if (!config) {
    throw updateError("not_configured",
      "Self-update is not configured: CLOUDFLARE_API_TOKEN, " +
      "CLOUDFLARE_ACCOUNT_ID and WORKER_NAME are required. " +
      "Adopt this installation through the installer to enable OTA.");
  }
  const scriptPath = "/workers/scripts/" + encodeURIComponent(config.workerName);
  const settings = await cloudflare(fetchFn, config, scriptPath + "/settings");
  const bindings = mergeBindings(settings?.bindings, {
    APP_VERSION: version,
    SERVICE_VERSION: version,
    WORKER_NAME: config.workerName,
    ...extraPlainText,
  });
  const metadata = {
    main_module: "worker.js",
    compatibility_date: manifest?.compatibility_date ?? "2026-12-08",
    // Strip fetch_redirect_error even if an older manifest carries it:
    // it breaks redirect-following fetches (release lookup/downloads).
    compatibility_flags: (manifest?.compatibility_flags ??
      ["nodejs_compat", "global_fetch_strictly_public"])
      .filter((flag) => flag !== "fetch_redirect_error"),
    bindings,
  };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], {
    type: "application/json",
  }), "metadata.json");
  form.append("worker.js", new Blob([bundle], {
    type: "application/javascript+module",
  }), "worker.js");
  const created = await cloudflare(fetchFn, config, scriptPath + "/versions", {
    method: "POST",
    body: form,
  });
  const versionId = created?.id;
  if (!versionId) {
    throw updateError("cloudflare",
      "Cloudflare did not return a Worker version id.");
  }
  await cloudflare(fetchFn, config, scriptPath + "/deployments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      strategy: "percentage",
      versions: [{ version_id: versionId, percentage: 100 }],
    }),
  });
  return { versionId, bindings };
}

// --------------------------------------------------------------- high level

export function installedVersion(env = {}) {
  return env.APP_VERSION ?? "0.0.0";
}

// Checks GitHub, records state, and reports whether a newer release exists.
// Does not install anything.
export async function checkForUpdate(db, env, fetchFn = (...args) => fetch(...args)) {
  const current = installedVersion(env);
  try {
    const release = await fetchLatestRelease(env, fetchFn);
    const available = isNewerVersion(release.version, current);
    const state = await setUpdateState(db, env, {
      lastCheckedAt: nowSeconds(),
      latestVersion: release.version,
      lastError: null,
    });
    return { current, latest: release.version, available, release, state };
  } catch (error) {
    await setUpdateState(db, env, {
      lastCheckedAt: nowSeconds(),
      lastError: String(error?.message ?? error).slice(0, 300),
    }).catch(() => {});
    throw error;
  }
}

// Full OTA: check, download, verify, create version, deploy, record result.
// The result is written to D1 before the deployment call as well as after,
// because the code swap means the confirming reply may come from the new
// version; update_state is the durable record either way.
export async function performUpdate(db, env, fetchFn = (...args) => fetch(...args)) {
  const current = installedVersion(env);
  const check = await checkForUpdate(db, env, fetchFn);
  if (!check.available) {
    const result = "already_latest:" + current;
    await setUpdateState(db, env, { lastResult: result });
    return { updated: false, current, latest: check.latest, result };
  }
  try {
    const { manifest, bundle } = await downloadVerifiedBundle(check.release, fetchFn);
    const state = await getUpdateState(db, env);
    await setUpdateState(db, env, {
      lastResult: "installing:" + check.latest,
      lastError: null,
    });
    const { versionId } = await deployWorkerVersion(env, {
      fetchFn,
      bundle,
      manifest,
      version: check.latest,
      extraPlainText: { AUTO_UPDATE: state.autoUpdate ? "1" : "0" },
    });
    const result = "updated:" + current + "->" + check.latest;
    await setUpdateState(db, env, {
      lastResult: result,
      notifiedVersion: check.latest,
      lastError: null,
    }).catch(() => {});
    return {
      updated: true, current, latest: check.latest, versionId, result,
    };
  } catch (error) {
    await setUpdateState(db, env, {
      lastResult: "failed:" + check.latest,
      lastError: String(error?.message ?? error).slice(0, 300),
    }).catch(() => {});
    throw error;
  }
}
