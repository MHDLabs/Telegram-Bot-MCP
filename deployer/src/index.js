// Central Deployer Worker for the Telegram Bot MCP self-service platform.
//
// Stateless: no D1, no storage. User credentials arrive per request from
// the GitHub Pages installer, are used only for that request's Cloudflare /
// Telegram calls, and are never stored, logged or echoed back. Each
// POST /api/step executes exactly one real installation step so installer
// progress reflects backend results, not frontend simulation.
//
// Steps: validate -> database -> release -> deploy -> secrets -> cron ->
// webhook -> verify, plus an explicit "delete" step the installer only
// calls after the user confirms replacing an existing installation.
// Modes: "install" (create/reuse by name; the installer UI always uses
// it and warns before overwriting) and "adopt" (existing Worker + D1
// preserved, nothing created or deleted, secrets only set when
// provided; kept for API compatibility).
//
// Note on ordering: the secrets endpoint requires an existing script, so
// deploy runs first; each secret PUT creates and deploys a new Worker
// version server-side, which is harmless because the bundle and bindings
// are unchanged. Cron triggers are script-level and set afterwards.
export const DEPLOYER_VERSION = "2.3.2";
const RELEASE_REPO = "MHDLabs/Telegram-Bot-MCP";
const GITHUB_WEB = "https://github.com";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const TELEGRAM_API = "https://api.telegram.org";
const USER_AGENT = "telegram-bot-mcp-deployer";
export const CRONS = ["*/15 * * * *", "17 3 * * *", "23 */6 * * *"];
const COMPATIBILITY_DATE = "2026-12-08";
// NOTE: never add "fetch_redirect_error": it makes redirect handling
// throw in Workers, breaking release discovery and asset downloads
// (github.com redirects to the tag page / release-assets host).
const COMPATIBILITY_FLAGS = [
  "nodejs_compat", "global_fetch_strictly_public",
];
// Mirror of src/telegram-update-types.js SUPPORTED_TYPES (the Deployer is
// a separate Worker bundle and cannot import the application source).
export const ALLOWED_UPDATES = [
  "message", "edited_message", "channel_post", "edited_channel_post",
  "business_connection", "business_message", "edited_business_message",
  "deleted_business_messages", "guest_message", "message_reaction",
  "message_reaction_count", "inline_query", "chosen_inline_result",
  "callback_query", "widget_query", "shared_widget_query",
  "purchased_paid_media", "poll", "poll_answer", "my_chat_member",
  "chat_member", "chat_join_request", "chat_boost", "removed_chat_boost",
  "managed_bot", "subscription", "stopped_message_generation",
];
export const STEPS = [
  "validate", "database", "release", "deploy",
  "secrets", "cron", "webhook", "verify", "delete",
];

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS_HEADERS },
  });
}

class StepError extends Error {
  constructor(code, message, status = 400, upstreamStatus = null) {
    super(message);
    this.code = code;
    this.status = status;
    this.upstreamStatus = upstreamStatus;
  }
}

function sanitize(text, secrets) {
  let out = String(text ?? "");
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out.slice(0, 400);
}

// -------------------------------------------------------------- validation

export function validateConfig(config, mode) {
  const errors = [];
  const c = config ?? {};
  if (!/^[0-9a-f]{32}$/iu.test(c.cloudflareAccountId ?? "")) {
    errors.push("cloudflareAccountId must be a 32-character hex account id.");
  }
  if (typeof c.cloudflareApiToken !== "string" || c.cloudflareApiToken.length < 10) {
    errors.push("cloudflareApiToken is required.");
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(c.workerName ?? "")) {
    errors.push("workerName must be lowercase letters, digits and hyphens (max 63).");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/u.test(c.databaseName ?? "")) {
    errors.push("databaseName must be letters, digits, hyphens or underscores (max 63).");
  }
  const telegramRequired = mode === "install";
  if ((telegramRequired || c.telegramBotToken) &&
      !/^\d+:[A-Za-z0-9_-]{30,}$/u.test(c.telegramBotToken ?? "")) {
    errors.push("telegramBotToken format is invalid (expected <bot-id>:<token>).");
  }
  // Optional: the installer generates one before the install sequence;
  // only validate the format when a value was actually provided.
  if (c.webhookSecret &&
      !/^[A-Za-z0-9_-]{1,256}$/u.test(c.webhookSecret)) {
    errors.push("webhookSecret must be 1-256 characters of A-Za-z0-9_-.");
  }
  if (c.adminId !== undefined && c.adminId !== null && c.adminId !== "" &&
      !/^-?\d{1,20}$/u.test(String(c.adminId))) {
    errors.push("adminId must be a numeric Telegram user id.");
  }
  return errors;
}

// ------------------------------------------------------------- HTTP helpers

async function callJson(fetchFn, url, init, secrets) {
  let response;
  try {
    response = await fetchFn(url, {
      ...init,
      headers: { "user-agent": USER_AGENT, ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw new StepError("network",
      "Network request to " + new URL(url).host + " failed.", 502);
  }
  let body = null;
  try { body = await response.json(); } catch { /* handled by callers */ }
  return { response, body, secrets };
}

function cfBase(config) {
  return CLOUDFLARE_API + "/accounts/" + config.cloudflareAccountId;
}

async function cloudflareRaw(ctx, path, init = {}) {
  return callJson(ctx.fetchFn, cfBase(ctx.config) + path, {
    ...init,
    headers: {
      authorization: "Bearer " + ctx.config.cloudflareApiToken,
      ...(init.headers ?? {}),
    },
  }, ctx.secrets);
}

async function cloudflare(ctx, path, init = {}) {
  const { response, body } = await cloudflareRaw(ctx, path, init);
  if (!response.ok || body?.success === false) {
    const detail = body?.errors?.[0]?.message;
    throw new StepError("cloudflare",
      sanitize("Cloudflare API failed (HTTP " + response.status + "): " +
        (typeof detail === "string" ? detail : "request rejected"), ctx.secrets),
      502, response.status);
  }
  return body?.result ?? body;
}

// Existence probe: 404 means "not there", never an install failure.
async function cloudflareOrNull(ctx, path) {
  try {
    return await cloudflare(ctx, path);
  } catch (error) {
    if (error.upstreamStatus === 404) return null;
    throw error;
  }
}

async function telegram(ctx, method, payload = {}) {
  const { response, body } = await callJson(
    ctx.fetchFn,
    TELEGRAM_API + "/bot" + ctx.config.telegramBotToken + "/" + method,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }, ctx.secrets);
  if (!response.ok || body?.ok !== true) {
    throw new StepError("telegram",
      sanitize("Telegram " + method + " failed (HTTP " + response.status + "): " +
        (body?.description ?? "request rejected"), ctx.secrets),
      502, response.status);
  }
  return body.result;
}

// ------------------------------------------------------------ release side

async function fetchLatestRelease(ctx) {
  // Stable-release discovery without api.github.com: unauthenticated API
  // calls from Cloudflare's shared egress IPs hit GitHub's rate limit
  // (HTTP 403). github.com/.../releases/latest redirects to the latest
  // stable tag page; asset URLs are then constructed deterministically.
  // Follow redirects (default fetch): the final response.url is the tag
  // page. A 3xx Location header is accepted as a fallback. Retry once on
  // network error; the sanitized cause is included for diagnosability.
  let response = null;
  let lastError = null;
  for (let attempt = 0; attempt < 2 && !response; attempt += 1) {
    try {
      response = await ctx.fetchFn(
        GITHUB_WEB + "/" + RELEASE_REPO + "/releases/latest",
        { headers: { "user-agent": USER_AGENT },
          signal: AbortSignal.timeout(20000) });
    } catch (error) {
      lastError = error;
    }
  }
  if (!response) {
    const cause = sanitize(
      (lastError?.name ?? "Error") + ": " + (lastError?.message ?? "unknown"),
      ctx.secrets);
    throw new StepError("release_lookup",
      "Latest stable GitHub release lookup failed (network error: " +
      cause + ").", 502);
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
    throw new StepError("release_lookup",
      "Latest stable GitHub release lookup failed (HTTP " +
      response.status + ").", 502, response.status);
  }
  const tag = match[1];
  const version = tag.slice(1);
  const download = GITHUB_WEB + "/" + RELEASE_REPO +
    "/releases/download/" + tag + "/";
  const assets = {
    worker: download + "worker.js",
    manifest: download + "manifest.json",
    checksum: download + "worker.js.sha256",
  };
  let manifest = null;
  const got = await callJson(ctx.fetchFn, assets.manifest, {}, ctx.secrets);
  if (got.response.status === 404) {
    // Older releases predate manifest.json; the checksum file is the
    // verification fallback (enforced in downloadVerifiedBundle).
    assets.manifest = null;
  } else if (!got.response.ok || !got.body) {
    throw new StepError("manifest", "Downloading manifest.json failed.", 502,
      got.response.status);
  } else {
    manifest = got.body;
    if (manifest.version && manifest.version !== version) {
      throw new StepError("manifest",
        "Manifest version does not match release tag.", 502);
    }
  }
  return {
    tag,
    version,
    htmlUrl: GITHUB_WEB + "/" + RELEASE_REPO + "/releases/tag/" + tag,
    manifest,
    assets,
  };
}

async function downloadVerifiedBundle(ctx, release) {
  let response;
  try {
    response = await ctx.fetchFn(release.assets.worker, {
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new StepError("network", "Downloading worker.js failed.", 502);
  }
  if (!response.ok) {
    throw new StepError("download",
      "Downloading worker.js failed (HTTP " + response.status + ").",
      502, response.status);
  }
  const bundle = new Uint8Array(await response.arrayBuffer());
  const digest = await crypto.subtle.digest("SHA-256", bundle);
  const actual = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  let expected = release.manifest?.worker?.sha256 ?? null;
  if (!expected && release.assets.checksum) {
    const got = await ctx.fetchFn(release.assets.checksum, {
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (got?.ok) expected = (await got.text()).trim().split(/\s+/u)[0];
  }
  if (!expected || actual !== String(expected).toLowerCase()) {
    throw new StepError("checksum",
      "worker.js SHA-256 mismatch; refusing to deploy an unverified bundle.", 502);
  }
  return bundle;
}

// ------------------------------------------------------------------- steps

function scriptPath(config) {
  return "/workers/scripts/" + encodeURIComponent(config.workerName);
}

async function existingSettings(ctx) {
  return cloudflare(ctx, scriptPath(ctx.config) + "/settings");
}

// Settings of the target Worker, or null when it does not exist yet
// (fresh install): a 404 here must never fail the deploy.
async function existingSettingsOrNull(ctx) {
  return cloudflareOrNull(ctx, scriptPath(ctx.config) + "/settings");
}

async function findDatabase(ctx) {
  const list = await cloudflare(ctx,
    "/d1/database?name=" + encodeURIComponent(ctx.config.databaseName));
  const matches = (Array.isArray(list) ? list : [])
    .filter((db) => db?.name === ctx.config.databaseName);
  if (matches.length > 1) {
    throw new StepError("ambiguous_d1_name",
      "Cloudflare returned multiple D1 databases with the installation name. " +
      "No resource was changed.", 409);
  }
  const match = matches[0] ?? null;
  if (match && !(match.uuid ?? match.id)) {
    throw new StepError("database_identity",
      "Cloudflare returned the named D1 database without a UUID. " +
      "No resource was changed.", 409);
  }
  return match
    ? { name: match.name, databaseId: match.uuid ?? match.id }
    : null;
}

async function getDatabaseById(ctx, databaseId) {
  if (!databaseId) return null;
  const database = await cloudflare(ctx,
    "/d1/database/" + encodeURIComponent(databaseId));
  const actualId = database?.uuid ?? database?.id ?? null;
  if (actualId !== databaseId || typeof database?.name !== "string") {
    throw new StepError("database_identity",
      "Cloudflare could not confirm the requested D1 database identity.", 409);
  }
  return { name: database.name, databaseId: actualId };
}

async function getDatabaseByIdOrNull(ctx, databaseId) {
  if (!databaseId) return null;
  try {
    return await getDatabaseById(ctx, databaseId);
  } catch (error) {
    if (error.upstreamStatus === 404) return null;
    throw error;
  }
}

function summarizeBindings(settings) {
  const bindings = Array.isArray(settings?.bindings) ? settings.bindings : [];
  const d1Bindings = bindings.filter((b) => b?.type === "d1");
  const namedDb = d1Bindings.find((b) => b.name === "DB") ?? null;
  const d1 = namedDb ?? (d1Bindings.length === 1 ? d1Bindings[0] : null);
  return {
    bindings,
    databaseId: d1?.id ?? d1?.database_id ?? null,
    databaseBindingName: d1?.name ?? null,
    ambiguousDatabaseBindings: d1Bindings.length > 1 && !namedDb,
    names: bindings.map((b) => b.name),
  };
}

async function resolveWorkerDatabase(ctx, settings, { allowMissing = false } = {}) {
  const summary = summarizeBindings(settings);
  if (summary.ambiguousDatabaseBindings) {
    throw new StepError("ambiguous_d1_binding",
      "The existing Worker has multiple D1 bindings and no unambiguous DB binding. " +
      "No resource was changed.", 409);
  }
  if (!summary.databaseId) return null;
  const database = allowMissing
    ? await getDatabaseByIdOrNull(ctx, summary.databaseId)
    : await getDatabaseById(ctx, summary.databaseId);
  if (!database) return null;
  return {
    ...database,
    bindingName: summary.databaseBindingName,
    boundToWorker: true,
  };
}

async function stepValidate(ctx) {
  const account = await cloudflare(ctx, "");
  const result = {
    accountId: ctx.config.cloudflareAccountId,
    accountName: account?.name ?? null,
  };
  if (ctx.config.telegramBotToken) {
    const me = await telegram(ctx, "getMe");
    result.bot = { id: me.id, username: me.username ?? null };
  }

  // Resolve the D1 database from the Worker's actual binding first. A
  // same-name database is only a fallback when no Worker exists; it must
  // never override a different database already bound to the Worker.
  const settings = await existingSettingsOrNull(ctx);
  const namedDatabase = await findDatabase(ctx);
  let existingDatabase = namedDatabase
    ? { ...namedDatabase, boundToWorker: false, bindingName: null }
    : null;
  let boundDatabase = null;

  if (settings) {
    boundDatabase = await resolveWorkerDatabase(ctx, settings);
    if (boundDatabase) {
      existingDatabase = boundDatabase;
      if (namedDatabase &&
          namedDatabase.databaseId !== boundDatabase.databaseId) {
        result.databaseNameConflict = {
          name: namedDatabase.name,
          databaseId: namedDatabase.databaseId,
        };
      }
    } else if (namedDatabase) {
      result.databaseBindingMissing = true;
    }
  }

  result.existingWorker = settings ? {
    name: ctx.config.workerName,
    bindingNames: summarizeBindings(settings).names,
    databaseId: boundDatabase?.databaseId ?? null,
    databaseName: boundDatabase?.name ?? null,
    databaseBindingName: boundDatabase?.bindingName ?? null,
  } : null;
  result.existingDatabase = existingDatabase;

  if (ctx.mode === "adopt" && !settings) {
    throw new StepError("adopt_not_found",
      "No existing Worker named " + ctx.config.workerName +
      " was found in this account.", 404);
  }
  if (ctx.mode === "adopt" && !boundDatabase) {
    throw new StepError("adopt_database_not_found",
      "The existing Worker has no verifiable D1 binding; nothing was changed.", 409);
  }

  const selectedDatabase = boundDatabase ?? namedDatabase;
  return {
    result,
    state: {
      workerExists: Boolean(settings),
      databaseId: selectedDatabase?.databaseId ?? null,
      databaseName: selectedDatabase?.name ?? null,
      databaseBoundToWorker: Boolean(boundDatabase),
      databaseBindingName: boundDatabase?.bindingName ?? null,
    },
  };
}

async function stepDatabase(ctx) {
  const settings = await existingSettingsOrNull(ctx);
  if (settings) {
    const database = await resolveWorkerDatabase(ctx, settings);
    if (!database) {
      throw new StepError("existing_worker_database_binding_missing",
        "The existing Worker has no verifiable D1 binding. " +
        "Refusing to create or attach another database during Force Deploy.", 409);
    }
    return {
      result: {
        databaseId: database.databaseId,
        databaseName: database.name,
        reused: true,
        adopted: ctx.mode === "adopt",
        boundToWorker: true,
      },
      state: {
        databaseId: database.databaseId,
        databaseName: database.name,
        databaseBoundToWorker: true,
        databaseBindingName: database.bindingName,
        workerExists: true,
      },
    };
  }

  if (ctx.mode === "adopt") {
    throw new StepError("adopt_not_found",
      "No existing Worker named " + ctx.config.workerName +
      " was found in this account.", 404);
  }

  const match = await findDatabase(ctx);
  if (match?.databaseId) {
    // A same-name D1 may already belong to another Worker. Confirm its
    // identity by UUID first, then do not attach it to a new Worker unless
    // the account-wide reference check proves it is currently unbound. The
    // check fails closed on errors or large accounts.
    const confirmed = await getDatabaseById(ctx, match.databaseId);
    if (confirmed.name !== ctx.config.databaseName) {
      throw new StepError("database_identity",
        "The same-name D1 database identity could not be confirmed. " +
        "No resource was changed.", 409);
    }
    await findOtherWorkersUsingDatabase(ctx, match.databaseId);
    return {
      result: {
        databaseId: match.databaseId,
        databaseName: match.name,
        reused: true,
        boundToWorker: false,
      },
      state: {
        databaseId: match.databaseId,
        databaseName: match.name,
        databaseBoundToWorker: false,
        workerExists: false,
      },
    };
  }

  const created = await cloudflare(ctx, "/d1/database", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: ctx.config.databaseName }),
  });
  const databaseId = created?.uuid ?? created?.id;
  if (!databaseId) {
    throw new StepError("cloudflare",
      "Cloudflare did not return a D1 database id.", 502);
  }
  return {
    result: {
      databaseId,
      databaseName: created?.name ?? ctx.config.databaseName,
      reused: false,
      boundToWorker: false,
    },
    state: {
      databaseId,
      databaseName: created?.name ?? ctx.config.databaseName,
      databaseBoundToWorker: false,
      workerExists: false,
    },
  };
}

async function stepRelease(ctx) {
  const release = await fetchLatestRelease(ctx);
  return {
    result: {
      version: release.version,
      tag: release.tag,
      manifest: release.manifest ? {
        schema_version: release.manifest.schema_version ?? null,
        compatibility_date: release.manifest.compatibility_date ?? null,
        crons: release.manifest.crons ?? null,
        worker: release.manifest.worker ?? null,
      } : null,
    },
    state: { version: release.version, tag: release.tag },
  };
}

function plainTextBindings(ctx, version) {
  const vars = {
    APP_VERSION: version,
    SERVICE_VERSION: version,
    WORKER_NAME: ctx.config.workerName,
    AUTO_UPDATE: ctx.config.autoUpdate ? "1" : "0",
  };
  if (ctx.config.adminId) vars.TELEGRAM_ADMIN_ID = String(ctx.config.adminId);
  return vars;
}

async function stepDeploy(ctx) {
  const databaseId = ctx.state.databaseId;
  if (!databaseId) {
    throw new StepError("missing_state",
      "database step must run before deploy (no databaseId in state).");
  }
  const release = await fetchLatestRelease(ctx);
  const bundle = await downloadVerifiedBundle(ctx, release);
  const updates = plainTextBindings(ctx, release.version);
  let bindings;
  // Preserve existing bindings/secrets whenever the Worker already
  // exists (adopt or force deploy); a settings 404 is a fresh install
  // and proceeds with fresh bindings instead of failing.
  const existing = await existingSettingsOrNull(ctx);
  if (existing) {
    const summary = summarizeBindings(existing);
    if (!summary.databaseId || summary.databaseId !== databaseId) {
      throw new StepError("database_binding_changed", "The existing Worker's D1 binding changed after validation. " + "Refusing to deploy against a different database.", 409);
    }
    bindings = [];
    const seen = new Set();
    for (const binding of summary.bindings) {
      if (!binding?.name || !binding?.type) {
        throw new StepError("binding_preservation",
          "The existing Worker has a binding that cannot be identified " +
          "safely. Refusing to deploy and risk dropping it.", 409);
      }
      seen.add(binding.name);
      if (binding.type === "secret_text") {
        bindings.push({ type: "inherit", name: binding.name });
      } else if (binding.type === "plain_text" && binding.name in updates) {
        bindings.push({ type: "plain_text", name: binding.name, text: updates[binding.name] });
        delete updates[binding.name];
      } else if (binding.type === "d1") {
        bindings.push({ type: "d1", name: binding.name, id: binding.id ?? binding.database_id ?? databaseId });
      } else {
        bindings.push({ ...binding });
      }
    }
    if (!seen.has("DB")) bindings.push({ type: "d1", name: "DB", id: databaseId });
    for (const [name, text] of Object.entries(updates)) {
      if (!seen.has(name)) bindings.push({ type: "plain_text", name, text });
    }
  } else {
    bindings = [
      { type: "d1", name: "DB", id: databaseId },
      ...Object.entries(updates).map(([name, text]) =>
        ({ type: "plain_text", name, text })),
    ];
  }
  const metadata = {
    main_module: "worker.js",
    compatibility_date: release.manifest?.compatibility_date ?? COMPATIBILITY_DATE,
    compatibility_flags: (release.manifest?.compatibility_flags ??
      COMPATIBILITY_FLAGS).filter((flag) => flag !== "fetch_redirect_error"),
    bindings,
  };
  const uploadForm = () => {
    const form = new FormData();
    form.append("metadata", new Blob([JSON.stringify(metadata)], {
      type: "application/json",
    }), "metadata.json");
    form.append("worker.js", new Blob([bundle], {
      type: "application/javascript+module",
    }), "worker.js");
    return form;
  };
  let created;
  try {
    created = await cloudflare(ctx, scriptPath(ctx.config) + "/versions", {
      method: "POST",
      body: uploadForm(),
    });
  } catch (error) {
    if (error.upstreamStatus !== 404) throw error;
    // Brand-new Worker: the Versions API has no script to version yet
    // ("This Worker does not exist on your account"). Create the script
    // with the classic upload, then create the version to deploy.
    await cloudflare(ctx, scriptPath(ctx.config), {
      method: "PUT",
      body: uploadForm(),
    });
    created = await cloudflare(ctx, scriptPath(ctx.config) + "/versions", {
      method: "POST",
      body: uploadForm(),
    });
  }
  const versionId = created?.id;
  if (!versionId) {
    throw new StepError("cloudflare",
      "Cloudflare did not return a Worker version id.", 502);
  }
  await cloudflare(ctx, scriptPath(ctx.config) + "/deployments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      strategy: "percentage",
      versions: [{ version_id: versionId, percentage: 100 }],
    }),
  });
  const warnings = [];
  try {
    await cloudflare(ctx, scriptPath(ctx.config) + "/subdomain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, previews_enabled: false }),
    });
  } catch {
    warnings.push("Could not enable the workers.dev subdomain automatically.");
  }
  let workerUrl = ctx.state.workerUrl ?? null;
  try {
    const subdomain = await cloudflare(ctx, "/workers/subdomain");
    if (subdomain?.subdomain) {
      workerUrl = "https://" + ctx.config.workerName + "." +
        subdomain.subdomain + ".workers.dev";
    }
  } catch {
    warnings.push("Could not resolve the account workers.dev subdomain.");
  }
  return {
    result: {
      version: release.version, versionId, workerUrl,
      adopted: ctx.mode === "adopt", warnings,
    },
    state: { version: release.version, versionId, workerUrl },
  };
}

async function stepSecrets(ctx) {
  const provided = [];
  if (ctx.config.telegramBotToken) {
    provided.push(["TELEGRAM_BOT_TOKEN", ctx.config.telegramBotToken]);
  }
  if (ctx.config.webhookSecret) {
    provided.push(["TELEGRAM_WEBHOOK_SECRET", ctx.config.webhookSecret]);
  }
  // Cloudflare credentials are always (re)set so OTA keeps working; in
  // adopt mode Telegram secrets above are only set when provided.
  provided.push(["CLOUDFLARE_API_TOKEN", ctx.config.cloudflareApiToken]);
  provided.push(["CLOUDFLARE_ACCOUNT_ID", ctx.config.cloudflareAccountId]);
  const set = [];
  for (const [name, text] of provided) {
    await cloudflare(ctx, scriptPath(ctx.config) + "/secrets", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, type: "secret_text", text }),
    });
    set.push(name);
  }
  return { result: { secretsSet: set }, state: {} };
}

async function stepCron(ctx) {
  // Cloudflare's schedules PUT replaces the entire schedule list. Read the
  // current list first and merge the project's required schedules so custom
  // Cron Triggers are not silently removed by Force Deploy.
  const current = await cloudflare(ctx, scriptPath(ctx.config) + "/schedules");
  if (!current || !Array.isArray(current.schedules)) {
    throw new StepError("cron_read",
      "Cloudflare did not return the current Cron Trigger list; refusing to replace it.", 502);
  }
  if (current.schedules.some((schedule) =>
    typeof schedule?.cron !== "string" || schedule.cron.length === 0)) {
    throw new StepError("cron_read",
      "Cloudflare returned a Cron Trigger entry without a schedule; " +
      "refusing to replace the list and risk dropping it.", 502);
  }
  const currentCrons = [...new Set(current.schedules
    .map((schedule) => schedule.cron))];
  const mergedCrons = [...new Set([...currentCrons, ...CRONS])];
  await cloudflare(ctx, scriptPath(ctx.config) + "/schedules", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(mergedCrons.map((cron) => ({ cron }))),
  });
  return {
    result: {
      crons: mergedCrons,
      addedCrons: CRONS.filter((cron) => !currentCrons.includes(cron)),
      preservedCustomCrons: currentCrons.filter((cron) => !CRONS.includes(cron)),
    },
    state: {},
  };
}

async function resolveWorkerUrl(ctx) {
  if (ctx.state.workerUrl) return ctx.state.workerUrl;
  const subdomain = await cloudflare(ctx, "/workers/subdomain");
  if (subdomain?.subdomain) {
    return "https://" + ctx.config.workerName + "." +
      subdomain.subdomain + ".workers.dev";
  }
  return null;
}

async function stepWebhook(ctx) {
  if (ctx.mode === "adopt" &&
      (!ctx.config.telegramBotToken || !ctx.config.webhookSecret)) {
    return {
      result: { skipped: true, reason: "Telegram credentials not provided; existing webhook preserved." },
      state: {},
    };
  }
  const workerUrl = await resolveWorkerUrl(ctx);
  if (!workerUrl) {
    throw new StepError("missing_state",
      "Could not resolve the Worker URL for webhook registration.", 502);
  }
  const webhookUrl = workerUrl + "/webhook/telegram";
  await telegram(ctx, "setWebhook", {
    url: webhookUrl,
    secret_token: ctx.config.webhookSecret,
    allowed_updates: ALLOWED_UPDATES,
    drop_pending_updates: false,
  });
  const info = await telegram(ctx, "getWebhookInfo");
  if (info?.url !== webhookUrl) {
    throw new StepError("telegram",
      "Telegram did not retain the expected webhook URL.", 502);
  }
  return {
    result: { webhookUrl, pendingUpdateCount: info.pending_update_count ?? 0 },
    state: { workerUrl, webhookUrl },
  };
}

async function stepVerify(ctx) {
  const workerUrl = await resolveWorkerUrl(ctx);
  if (!workerUrl) {
    throw new StepError("missing_state",
      "Could not resolve the Worker URL for verification.", 502);
  }
  const { response, body } = await callJson(
    ctx.fetchFn, workerUrl + "/health", {}, ctx.secrets);
  if (!response.ok || body?.ok !== true || body?.service !== "telegram-bot-mcp") {
    throw new StepError("verify",
      "Worker /health did not report a healthy telegram-bot-mcp service " +
      "(HTTP " + response.status + ").", 502, response.status);
  }

  let database = {
    verified: false,
    skipped: true,
    reason: "A webhook verification secret was not provided.",
  };
  if (ctx.config.webhookSecret) {
    const migrationCheck = await callJson(
      ctx.fetchFn,
      workerUrl + "/internal/verify-installation",
      {
        method: "POST",
        headers: { "x-telegram-setup-secret": ctx.config.webhookSecret },
      },
      ctx.secrets,
    );
    if (!migrationCheck.response.ok ||
        migrationCheck.body?.ok !== true ||
        migrationCheck.body?.pending !== 0 ||
        !Number.isInteger(migrationCheck.body?.schema) ||
        migrationCheck.body.schema !== body.schema ||
        migrationCheck.body.applied !== migrationCheck.body.schema) {
      throw new StepError("verify_database",
        "Worker D1 migration verification failed (HTTP " +
        migrationCheck.response.status + ").", 502,
        migrationCheck.response.status);
    }
    database = {
      verified: true,
      schema: migrationCheck.body.schema,
      applied: migrationCheck.body.applied,
      pending: migrationCheck.body.pending,
    };
  } else if (ctx.mode !== "adopt") {
    throw new StepError("verify_secret_missing",
      "A Webhook Secret is required to verify the installed D1 migrations.", 400);
  }

  const result = {
    workerUrl,
    health: {
      ok: true,
      version: body.version ?? null,
      appVersion: body.app_version ?? null,
      schema: body.schema ?? null,
    },
    database,
    webhook: null,
  };
  if (ctx.config.telegramBotToken) {
    const info = await telegram(ctx, "getWebhookInfo");
    result.webhook = {
      url: info?.url ?? null,
      matches: info?.url === workerUrl + "/webhook/telegram",
      pendingUpdateCount: info?.pending_update_count ?? 0,
    };
    if (!result.webhook.matches) {
      throw new StepError("verify_webhook",
        "Telegram webhook URL does not match the deployed Worker.", 502);
    }
  }
  return { result, state: { workerUrl, version: body.app_version ?? ctx.state.version ?? null } };
}

async function findOtherWorkersUsingDatabase(ctx, databaseId) {
  // The central Deployer targets Workers Free (50 external subrequests per
  // invocation). Leave headroom for validation, D1 lookups and the DELETEs.
  const perPage = 100;
  const maxPages = 1;
  const maxOtherWorkers = 40;
  const scripts = [];
  let totalPages = 1;

  for (let page = 1; page <= totalPages; page += 1) {
    const { response, body } = await cloudflareRaw(ctx,
      "/workers/scripts-search?per_page=" + perPage + "&page=" + page);
    if (!response.ok || body?.success === false || !Array.isArray(body?.result)) {
      const detail = body?.errors?.[0]?.message;
      throw new StepError("database_reference_check",
        sanitize("Could not verify D1 references across Workers (HTTP " +
          response.status + "): " +
          (typeof detail === "string" ? detail : "request rejected"), ctx.secrets),
        502, response.status);
    }
    scripts.push(...body.result);
    if (page === 1) {
      const reportedPages = Number(body.result_info?.total_pages);
      const totalCount = Number(body.result_info?.total_count);
      if (!Number.isInteger(reportedPages) || reportedPages < 0 ||
          !Number.isInteger(totalCount) || totalCount < 0) {
        throw new StepError("database_reference_check",
          "Cloudflare did not provide valid Worker-list metadata; refusing to assume the D1 is unshared.", 502);
      }
      const targetListed = body.result.some((script) =>
        script?.script_name === ctx.config.workerName);
      const otherWorkerCount = Math.max(0, totalCount - (targetListed ? 1 : 0));
      if (otherWorkerCount > maxOtherWorkers) {
        throw new StepError("database_reference_check",
          "This account has more than " + maxOtherWorkers +
          " other Workers. The D1 sharing check exceeds the safe Free-plan request budget; no resources were deleted.", 409);
      }
      if (body.result.length !== totalCount) {
        throw new StepError("database_reference_check",
          "Cloudflare returned an incomplete Worker list; refusing to " +
          "assume the D1 is unshared.", 502);
      }
      totalPages = Math.max(1, reportedPages);
      if (totalPages > maxPages) {
        throw new StepError("database_reference_check",
          "Cloudflare returned multiple Worker-list pages; refusing deletion to stay within the Free-plan request budget.", 409);
      }
    }
  }

  // The legacy script-settings endpoint only exposes the default script
  // settings. Cloudflare lists non-default environments separately; until
  // their bindings can be verified through a supported endpoint, refuse the
  // operation rather than risk deleting/reusing a D1 attached to staging.
  const hasUninspectableEnvironment = scripts.some((script) =>
    script?.environment_is_default === false ||
    (typeof script?.environment_name === "string" &&
      script.environment_name.length > 0 &&
      script.environment_name !== "production"));
  if (hasUninspectableEnvironment) {
    throw new StepError("database_reference_check",
      "Cloudflare reports a non-default Worker environment whose D1 bindings cannot be verified safely. " +
      "No resources were changed.", 409);
  }

  if (scripts.some((script) =>
    typeof script?.script_name !== "string" ||
    script.script_name.length === 0)) {
    throw new StepError("database_reference_check",
      "Cloudflare returned a Worker entry that cannot be inspected; " +
      "refusing to assume the D1 is unshared.", 502);
  }
  const names = [...new Set(scripts
    .map((script) => script.script_name)
    .filter((name) => name !== ctx.config.workerName))];
  if (names.length > maxOtherWorkers) {
    throw new StepError("database_reference_check",
      "The account has too many distinct Workers for a safe D1 sharing check; no resources were deleted.", 409);
  }
  for (let offset = 0; offset < names.length; offset += 8) {
    const batch = names.slice(offset, offset + 8);
    const checks = await Promise.all(batch.map(async (name) => {
      let settings;
      try {
        settings = await cloudflare(ctx,
          "/workers/scripts/" + encodeURIComponent(name) + "/settings");
      } catch {
        // A listed Worker whose bindings cannot be read (including a 404
        // race) is ambiguous, not proof that the D1 is unshared. Retrying
        // after the account state settles re-runs the whole check.
        throw new StepError("database_reference_check",
          "Could not inspect every Worker's D1 bindings; refusing to " +
          "assume the D1 is unshared. No resources were changed.", 502);
      }
      if (!Array.isArray(settings?.bindings)) {
        throw new StepError("database_reference_check",
          "Cloudflare returned Worker settings without a binding list; " +
          "refusing to assume the D1 is unshared.", 502);
      }
      return settings.bindings.some((binding) =>
        binding?.type === "d1" &&
        (binding.id ?? binding.database_id) === databaseId);
    }));
    if (checks.some(Boolean)) {
      throw new StepError("database_in_use",
        "The selected D1 database is also bound to another Worker. " +
        "No Worker or database was deleted.", 409);
    }
  }
}

// Explicit replacement only: the installer calls this after the user
// confirms deleting the existing Worker and D1 database. 404s are
// tolerated so a partially-deleted installation can be retried.
async function stepDelete(ctx) {
  const settings = await existingSettingsOrNull(ctx);
  const namedDatabase = await findDatabase(ctx);
  let targetDatabaseId = null;
  let targetDatabaseName = null;

  if (settings) {
    const boundDatabase = await resolveWorkerDatabase(ctx, settings, { allowMissing: true });
    if (boundDatabase) {
      // A same-name D1 that is not the Worker's actual binding is not the
      // installation database. Refuse before deleting either resource.
      if (namedDatabase &&
          namedDatabase.databaseId !== boundDatabase.databaseId) {
        throw new StepError("delete_database_mismatch",
          "A same-name D1 database is different from the database bound to this Worker. " +
          "No resources were deleted.", 409);
      }
      targetDatabaseId = boundDatabase.databaseId;
      targetDatabaseName = boundDatabase.name;
    } else if (namedDatabase) {
      throw new StepError("delete_database_unbound",
        "The existing Worker does not bind the same-name D1 database. " +
        "Refusing to delete an unverified database or the Worker.", 409);
    }
  } else if (ctx.state.databaseId) {
    // Supports retry when the Worker was already deleted but D1 deletion
    // failed during the previous attempt. The ID is re-resolved with
    // Cloudflare before it is used.
    targetDatabaseId = ctx.state.databaseId;
    const database = await getDatabaseByIdOrNull(ctx, targetDatabaseId);
    if (database) {
      targetDatabaseName = database.name;
      if (ctx.state.databaseName &&
          ctx.state.databaseName !== targetDatabaseName) {
        throw new StepError("delete_database_mismatch",
          "The D1 database no longer matches the validated installation state.", 409);
      }
    } else {
      targetDatabaseId = null;
    }
  } else {
    targetDatabaseId = namedDatabase?.databaseId ?? null;
    targetDatabaseName = namedDatabase?.name ?? null;
  }

  if (targetDatabaseId) {
    const confirmedDatabase = await getDatabaseById(ctx, targetDatabaseId);
    if (confirmedDatabase.name !== targetDatabaseName) {
      throw new StepError("delete_database_mismatch",
        "The D1 database identity changed during deletion validation.", 409);
    }
    await findOtherWorkersUsingDatabase(ctx, targetDatabaseId);
  }

  // All identity and shared-binding checks complete before the first DELETE.
  let deletedWorker = false;
  if (settings) {
    const worker = await cloudflareRaw(ctx, scriptPath(ctx.config),
      { method: "DELETE" });
    if (!worker.response.ok && worker.response.status !== 404) {
      const detail = worker.body?.errors?.[0]?.message;
      throw new StepError("cloudflare",
        sanitize("Deleting the existing Worker failed (HTTP " +
          worker.response.status + "): " +
          (typeof detail === "string" ? detail : "request rejected"),
          ctx.secrets),
        502, worker.response.status);
    }
    deletedWorker = worker.response.ok;
  }

  let deletedDatabase = false;
  if (targetDatabaseId) {
    const gone = await cloudflareRaw(ctx,
      "/d1/database/" + encodeURIComponent(targetDatabaseId),
      { method: "DELETE" });
    if (!gone.response.ok && gone.response.status !== 404) {
      const detail = gone.body?.errors?.[0]?.message;
      throw new StepError("cloudflare",
        sanitize("Deleting the existing D1 database failed (HTTP " +
          gone.response.status + "): " +
          (typeof detail === "string" ? detail : "request rejected"),
          ctx.secrets),
        502, gone.response.status);
    }
    deletedDatabase = gone.response.ok;
  }
  return {
    result: {
      deletedWorker,
      deletedDatabase,
      workerName: ctx.config.workerName,
      databaseName: targetDatabaseName ?? ctx.config.databaseName,
      databaseId: targetDatabaseId,
    },
    state: {
      databaseId: null,
      databaseName: null,
      databaseBoundToWorker: false,
      databaseBindingName: null,
      workerExists: false,
      workerUrl: null,
      versionId: null,
    },
  };
}

const STEP_HANDLERS = {
  validate: stepValidate,
  database: stepDatabase,
  release: stepRelease,
  deploy: stepDeploy,
  secrets: stepSecrets,
  cron: stepCron,
  webhook: stepWebhook,
  verify: stepVerify,
  delete: stepDelete,
};

// ------------------------------------------------------------------ router

export async function handleRequest(request, env = {}, fetchFn = null) {
  const doFetch = fetchFn ?? env.__fetch ?? ((...args) => fetch(...args));
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (url.pathname === "/health" && request.method === "GET") {
    return json({
      ok: true, service: "telegram-bot-mcp-deployer",
      version: env.SERVICE_VERSION ?? DEPLOYER_VERSION,
    });
  }
  if (url.pathname === "/api/release" && request.method === "GET") {
    const ctx = { fetchFn: doFetch, config: {}, mode: "install", state: {}, secrets: [] };
    try {
      const release = await fetchLatestRelease(ctx);
      return json({
        ok: true,
        version: release.version,
        tag: release.tag,
        htmlUrl: release.htmlUrl,
        assets: Object.keys(release.assets)
          .filter((key) => release.assets[key]),
        manifest: release.manifest ? {
          schema_version: release.manifest.schema_version ?? null,
          compatibility_date: release.manifest.compatibility_date ?? null,
          crons: release.manifest.crons ?? null,
          worker: release.manifest.worker ?? null,
        } : null,
      });
    } catch (error) {
      return json({
        ok: false,
        error: { code: error.code ?? "error", message: error.message },
      }, error.status ?? 502);
    }
  }
  if (url.pathname === "/api/accounts" && request.method === "POST") {
    // Account ID auto-detect for the installer: list the accounts the
    // supplied token can see. The token is used for this one call only
    // and is never stored, logged or echoed (errors are sanitized).
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, error: { code: "invalid_json", message: "Request body must be JSON." } }, 400);
    }
    const token = payload?.cloudflareApiToken;
    if (typeof token !== "string" || token.length < 10) {
      return json({
        ok: false,
        error: { code: "validation", message: "cloudflareApiToken is required." },
      }, 400);
    }
    try {
      const { response, body } = await callJson(doFetch, CLOUDFLARE_API + "/accounts", {
        headers: { authorization: "Bearer " + token },
      }, [token]);
      if (!response.ok || body?.success === false) {
        const detail = body?.errors?.[0]?.message;
        throw new StepError("cloudflare",
          sanitize("Cloudflare API failed (HTTP " + response.status + "): " +
            (typeof detail === "string" ? detail : "request rejected"), [token]),
          502, response.status);
      }
      const accounts = (Array.isArray(body?.result) ? body.result : [])
        .filter((account) => account && typeof account.id === "string")
        .map((account) => ({
          id: account.id,
          name: typeof account.name === "string" ? account.name : "",
        }));
      return json({ ok: true, accounts });
    } catch (error) {
      return json({
        ok: false,
        error: {
          code: error.code ?? "error",
          message: sanitize(error.message, [token]),
          ...(error.upstreamStatus ? { upstream_status: error.upstreamStatus } : {}),
        },
      }, error.status ?? 502);
    }
  }
  if (url.pathname === "/api/step" && request.method === "POST") {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, error: { code: "invalid_json", message: "Request body must be JSON." } }, 400);
    }
    const step = payload?.step;
    const mode = payload?.mode ?? "install";
    const config = payload?.config ?? {};
    const state = payload?.state ?? {};
    if (!STEPS.includes(step)) {
      return json({ ok: false, step: step ?? null, error: { code: "unknown_step", message: "Unknown step: " + String(step) } }, 400);
    }
    if (!["install", "adopt"].includes(mode)) {
      return json({ ok: false, step, error: { code: "unknown_mode", message: "Mode must be install or adopt." } }, 400);
    }
    const secrets = [
      config.cloudflareApiToken, config.telegramBotToken, config.webhookSecret,
    ].filter(Boolean);
    const errors = validateConfig(config, mode);
    if (errors.length) {
      return json({
        ok: false, step,
        error: { code: "validation", message: errors.join(" ") },
      }, 400);
    }
    const ctx = { fetchFn: doFetch, config, mode, state, secrets };
    try {
      const { result, state: statePatch } = await STEP_HANDLERS[step](ctx);
      return json({
        ok: true, step, mode, result,
        state: { ...state, ...statePatch },
      });
    } catch (error) {
      return json({
        ok: false, step, mode,
        error: {
          code: error.code ?? "error",
          message: sanitize(error.message, secrets),
          ...(error.upstreamStatus ? { upstream_status: error.upstreamStatus } : {}),
        },
      }, error.status ?? 502);
    }
  }
  return json({ ok: false, error: { code: "not_found", message: "Not found." } }, 404);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
