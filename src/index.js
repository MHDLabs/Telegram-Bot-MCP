import { createMcpHandler } from "agents/mcp/server";
import { createMcpServer } from "./mcp.js";
import { applyMigrations, nowSeconds, requireDb, SCHEMA_VERSION } from "./db.js";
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
  getPendingAuthorization,
  expirePendingAuthorization,
  cleanupExpired,
  cleanupExpiredMessageReviewUploads,
} from "./store.js";
import { handleMessageReview, handleMessageReviewMedia } from "./message-review.js";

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

export default {
  async scheduled(controller, env, context) {
    const db = requireDb(env);
    if (!db) throw new Error("Database is not configured for scheduled cleanup.");
    const cleanup = (async () => {
      await applyMigrations(db);
      if (controller?.cron === "*/15 * * * *") {
        return cleanupExpiredMessageReviewUploads(db, nowSeconds());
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
        schema: SCHEMA_VERSION,
      });
    }

    // The browser root is informational only. All administration lives in Telegram.
    if (pathname === "/") {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      return new Response("Telegram Bot MCP is running. Manage this bot in Telegram with /menu.", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (pathname.startsWith("/review/")) {
      const parts = pathname.split("/").filter(Boolean);
      const token = parts[1] ?? "";
      const decision = parts.length === 3 && parts[2] === "decision";
      const media = parts.length === 4 && parts[2] === "media";
      if (parts.length > 4 ||
          (parts.length === 3 && !decision) ||
          (parts.length === 4 && !media)) {
        return new Response("Not Found", { status: 404 });
      }
      if (decision && request.method !== "POST") return methodNotAllowed(["POST"]);
      if ((!decision || media) && request.method !== "GET") return methodNotAllowed(["GET"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error",503,"Database is not configured.");
      await applyMigrations(db);
      if (media) {
        const mediaIndex = /^\d{1,2}$/u.test(parts[3]) ? Number(parts[3]) : -1;
        return handleMessageReviewMedia(request, env, token, mediaIndex);
      }
      return handleMessageReview(request,env,token,decision);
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
