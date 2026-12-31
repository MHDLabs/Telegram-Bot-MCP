import { createMcpHandler } from "agents/mcp/server";
import { createMcpServer } from "./mcp.js";
import { applyMigrations, nowSeconds, requireDb, SCHEMA_VERSION } from "./db.js";
import { sha256Hex, timingSafeEqual } from "./crypto.js";
import {
  canonicalResource,
  errorResponse,
  jsonResponse,
} from "./http.js";
import {
  validateAccessToken,
  wwwAuthenticateChallenge,
  authorizationServerMetadata,
  protectedResourceMetadata,
} from "./oauth.js";
import {
  authorizeErrorRedirect,
  handleRevokeRequest,
  handleTokenRequest,
  registerClient,
  validateAuthorizeParams,
} from "./oauth-server.js";
import { authorizationWaitingPage, errorPage } from "./panel.js";
import { requestAuthorizationApproval } from "./bot.js";
import { handleWebhook, handleWebhookSetup } from "./webhook.js";
import {
  UPDATE_CRON,
  checkForUpdate,
  getUpdateState,
  performUpdate,
  setUpdateState,
} from "./update.js";
import { telegramRequest } from "./telegram.js";
import { escapeHtml } from "./http.js";
import {
  getPendingAuthorization,
  expirePendingAuthorization,
  cleanupExpired,
  cleanupLegacyMessageReviews,
  getTelegramAdmin,
} from "./store.js";

function methodNotAllowed(allowed) {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: { allow: allowed.join(", ") },
  });
}

function waitingResponse(requestId) {
  return new Response(authorizationWaitingPage(requestId), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
        "connect-src 'self'; img-src 'none'; font-src 'none'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}


// Every 6 hours: check GitHub Releases, notify the admin once per new
// version, and install automatically when the owner enabled auto-update.
// Failures are recorded in update_state; they must not break other crons.
async function runScheduledUpdateCheck(db, env) {
  const fetchFn = env.__updateFetch ?? ((...args) => fetch(...args));
  const telegramFetch = env.__telegramFetch ?? ((...args) => fetch(...args));
  let check;
  try {
    check = await checkForUpdate(db, env, fetchFn);
  } catch {
    return; // checkForUpdate already recorded last_error
  }
  if (!check.available) return;
  const state = await getUpdateState(db, env);
  const admin = await getTelegramAdmin(db);
  const notify = async (text) => {
    if (!admin) return;
    await telegramRequest(env, "sendMessage", {
      chat_id: admin.chat_id,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }, telegramFetch).catch(() => {});
  };
  if (state.autoUpdate) {
    try {
      const outcome = await performUpdate(db, env, fetchFn);
      if (outcome.updated) {
        await notify("✅ <b>آپدیت خودکار نصب شد.</b>\nنسخهٔ جدید: <code>" +
          escapeHtml(outcome.latest) + "</code>");
      }
    } catch (error) {
      await notify("❌ <b>آپدیت خودکار ناموفق بود.</b>\n" +
        escapeHtml(String(error?.message ?? error).slice(0, 300)));
    }
    return;
  }
  if (state.notifiedVersion !== check.latest) {
    await notify("🆕 <b>نسخهٔ جدید موجود است:</b> <code>" +
      escapeHtml(check.latest) + "</code>\n" +
      "از منوی ربات بخش «🔄 آپدیت‌ها» می‌توانی آن را نصب کنی.");
    await setUpdateState(db, env, { notifiedVersion: check.latest });
  }
}

export default {
  async scheduled(controller, env, context) {
    const db = requireDb(env);
    if (!db) throw new Error("Database is not configured for scheduled cleanup.");
    const cleanup = (async () => {
      await applyMigrations(db);
      if (controller?.cron === "*/15 * * * *") {
        return cleanupLegacyMessageReviews(db, nowSeconds());
      }
      if (controller?.cron === UPDATE_CRON) {
        return runScheduledUpdateCheck(db, env);
      }
      return cleanupExpired(db, nowSeconds());
    })();
    if (context?.waitUntil) context.waitUntil(cleanup);
    else await cleanup;
  },

  async fetch(request, env, context) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === "/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        service: "telegram-bot-mcp",
        version: env.SERVICE_VERSION ?? "unversioned",
        app_version: env.APP_VERSION ?? "unversioned",
        schema: SCHEMA_VERSION,
      });
    }

    // Installer-only verification. The existing webhook secret authenticates
    // the request; the endpoint applies pending migrations and then checks the
    // actual D1 migration registry rather than trusting the source constant.
    if (pathname === "/internal/verify-installation") {
      if (request.method !== "POST") return methodNotAllowed(["POST"]);
      const expected = env.TELEGRAM_WEBHOOK_SECRET ?? "";
      const supplied = request.headers.get("x-telegram-setup-secret") ?? "";
      if (!expected || !supplied ||
          !timingSafeEqual(await sha256Hex(supplied), await sha256Hex(expected))) {
        return errorResponse("unauthorized", 401, "Invalid setup secret.");
      }
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      try {
        await applyMigrations(db);
        const rows = await db.prepare(
          "SELECT version FROM _migrations ORDER BY version",
        ).all();
        const appliedVersions = (rows.results ?? [])
          .map((row) => Number(row.version))
          .filter((version) => Number.isInteger(version));
        const expectedVersions = Array.from(
          { length: SCHEMA_VERSION }, (_, index) => index + 1,
        );
        const missingVersions = expectedVersions.filter(
          (version) => !appliedVersions.includes(version),
        );
        const unexpectedVersions = appliedVersions.filter(
          (version) => !expectedVersions.includes(version),
        );
        const ok = missingVersions.length === 0 &&
          unexpectedVersions.length === 0;
        return jsonResponse({
          ok,
          schema: SCHEMA_VERSION,
          applied: appliedVersions.length,
          pending: missingVersions.length,
          ...(ok ? {} : {
            missing_versions: missingVersions,
            unexpected_versions: unexpectedVersions,
          }),
        }, ok ? 200 : 409);
      } catch {
        return errorResponse(
          "server_error", 503, "Could not apply or verify D1 migrations.",
        );
      }
    }

    // The browser root is informational only. All administration lives in Telegram.
    if (pathname === "/") {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      return new Response("Telegram Bot MCP is running. Manage this bot in Telegram with /menu.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (pathname === "/internal/setup-telegram") {
      return handleWebhookSetup(request, env);
    }

    if (
      pathname === "/.well-known/oauth-authorization-server" ||
      pathname === "/.well-known/oauth-authorization-server/mcp"
    ) {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      return jsonResponse(authorizationServerMetadata(url.origin));
    }

    if (
      pathname === "/.well-known/oauth-protected-resource" ||
      pathname === "/.well-known/oauth-protected-resource/mcp"
    ) {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      return jsonResponse(protectedResourceMetadata(url.origin));
    }

    if (pathname === "/oauth/register") {
      if (request.method !== "POST") return methodNotAllowed(["POST"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      return registerClient(db, request);
    }

    if (pathname === "/oauth/authorize") {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);

      const validated = await validateAuthorizeParams(
        db,
        Object.fromEntries(url.searchParams),
        url.origin,
        fetch,
        request,
      );
      if (validated.error) {
        if (validated.redirectable && validated.redirectUri) {
          return authorizeErrorRedirect(
            validated.redirectUri,
            validated.error,
            validated.state,
            validated.description,
            url.origin,
          );
        }
        return new Response(errorPage("خطای اتصال", validated.description ?? validated.error), {
          status: validated.status ?? 400,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            ...(validated.status === 429 ? { "retry-after": "3600" } : {}),
          },
        });
      }

      try {
        const requestId = await requestAuthorizationApproval(db, env, validated, url.origin);
        return waitingResponse(requestId);
      } catch (error) {
        const queueFull = error?.code === "AUTHORIZATION_QUEUE_FULL";
        return new Response(errorPage(
          queueFull ? "صف درخواست‌ها تکمیل است" : "ارسال درخواست ناموفق بود",
          queueFull
            ? "در حال حاضر تعداد درخواست‌های در انتظار به سقف مجاز رسیده است. پس از رسیدگی به درخواست‌های قبلی دوباره تلاش کن."
            : "درخواست به ربات مدیریت نرسید. ابتدا ربات تلگرام را با /start فعال کن و دوباره تلاش کن.",
        ), {
          status: queueFull ? 429 : 503,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            ...(queueFull ? { "retry-after": "300" } : {}),
          },
        });
      }
    }

    if (pathname.startsWith("/oauth/poll/")) {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      const id = pathname.slice("/oauth/poll/".length);
      if (!/^[A-Za-z0-9_-]{20,40}$/u.test(id)) {
        return errorResponse("invalid_request", 400, "Invalid authorization request ID.");
      }
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      let pending = await getPendingAuthorization(db, id);
      if (!pending) return errorResponse("not_found", 404, "Authorization request not found.");
      if (pending.status === "pending" && pending.expires_at <= nowSeconds()) {
        await expirePendingAuthorization(db, id, nowSeconds());
        pending = await getPendingAuthorization(db, id);
      }
      if (pending.status === "approved" || pending.status === "denied") {
        return jsonResponse({
          status: pending.status,
          redirect_url: pending.redirect_url,
        });
      }
      if (pending.status === "pending" || pending.status === "approving" || pending.status === "denying") {
        return jsonResponse({ status: "pending" });
      }
      return jsonResponse({ status: pending.status });
    }

    if (pathname === "/oauth/token") {
      if (request.method !== "POST") return methodNotAllowed(["POST"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      return handleTokenRequest(db, request);
    }

    if (pathname === "/oauth/revoke") {
      if (request.method !== "POST") return methodNotAllowed(["POST"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      return handleRevokeRequest(db, request);
    }

    if (pathname === "/webhook/telegram") {
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      return handleWebhook(request, env);
    }

    if (pathname === "/mcp") {
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      if (!env.TELEGRAM_BOT_TOKEN) {
        return errorResponse("server_error", 503, "The service has not been configured.");
      }
      await applyMigrations(db);
      const origin = url.origin;
      const resource = canonicalResource(request);
      const authorization = request.headers.get("authorization") ?? "";
      const token = authorization.startsWith("Bearer ")
        ? authorization.slice("Bearer ".length).trim()
        : "";
      const auth = await validateAccessToken(db, resource, token, nowSeconds());
      if (auth.error) {
        return jsonResponse(
          { error: "unauthorized", error_description: "A valid OAuth access token is required." },
          401,
          { "www-authenticate": wwwAuthenticateChallenge(origin) },
        );
      }

      const handler = createMcpHandler(
        () => createMcpServer(env, auth, { origin }),
        {
          route: "/mcp",
          corsOptions: false,
          legacy: "stateless",
        },
      );
      return handler(request, env, context);
    }

    return new Response("Not Found", { status: 404 });
  },
};
