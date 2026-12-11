import { createMcpHandler } from "agents/mcp/server";
import { createMcpServer } from "./mcp.js";
import { applyMigrations, nowSeconds, requireDb } from "./db.js";
import {
  canonicalResource,
  clearSessionCookieHeader,
  errorResponse,
  htmlResponse,
  jsonResponse,
  parseFormBody,
  readBodyBytes,
  sessionCookieHeader,
} from "./http.js";
import { validateAccessToken, wwwAuthenticateChallenge } from "./oauth.js";
import {
  SESSION_ABSOLUTE_SECONDS,
  authenticateOwner,
  checkLoginAllowed,
  endSession,
  isSetupComplete,
  recoverInstallation,
  setupOwner,
  startSession,
  validateCsrf,
  validateSession,
} from "./auth.js";
import { loginPage, setupPage, statusPage } from "./panel.js";
import { logAudit } from "./store.js";
import { sha256Hex } from "./crypto.js";
import { clientIp } from "./http.js";

function methodNotAllowed(allowed) {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: { allow: allowed.join(", ") },
  });
}

async function readForm(request, maxBytes = 65536) {
  const bytes = await readBodyBytes(request, maxBytes);
  if (bytes === null) return null;
  return parseFormBody(new TextDecoder().decode(bytes));
}

// The legacy public endpoint is contained here: every /mcp request must
// present a valid OAuth access token issued for this resource. No request
// reaches a tool handler without passing this check.
export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === "/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        service: "telegram-bot-mcp",
        version: "1.0.0",
        schema: 1,
      });
    }

    if (pathname === "/") {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      const db = requireDb(env);
      if (!db) return htmlResponse("<p>Database is not configured.</p>", 503);
      await applyMigrations(db);
      if (!(await isSetupComplete(db))) {
        return Response.redirect(new URL("/setup", request.url), 302);
      }
      return Response.redirect(new URL("/dashboard", request.url), 302);
    }

    if (pathname === "/setup") {
      if (request.method !== "GET" && request.method !== "POST") {
        return methodNotAllowed(["GET", "POST"]);
      }
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      if (request.method === "GET") {
        if (await isSetupComplete(db)) {
          return Response.redirect(new URL("/login", request.url), 302);
        }
        return htmlResponse(setupPage({ bootstrapConfigured: Boolean(env.OWNER_BOOTSTRAP_SECRET) }));
      }
      const form = await readForm(request);
      if (form === null) return errorResponse("invalid_request", 413, "Request body is too large.");
      if (form.password !== form.password_confirm) {
        return htmlResponse(setupPage({ error: "Passwords do not match." }), 400);
      }
      const result = await setupOwner(db, env, form.bootstrap_secret, form.password);
      if (result.error) {
        const message =
          result.error === "invalid_bootstrap_secret"
            ? "The bootstrap secret is invalid."
            : result.error === "weak_password"
              ? "The password must be at least 12 characters."
              : result.error === "setup_complete"
                ? "Setup is already complete."
                : "Setup is unavailable.";
        await logAudit(db, {
          eventType: "owner.setup",
          actor: "anonymous",
          outcome: "failure",
          metadata: { reason: result.error },
          createdAt: nowSeconds(),
        });
        return htmlResponse(setupPage({ error: message }), result.status);
      }
      await logAudit(db, {
        eventType: "owner.setup",
        actor: "owner",
        outcome: "success",
        createdAt: nowSeconds(),
      });
      return Response.redirect(new URL("/login", request.url), 302);
    }

    if (pathname === "/login") {
      if (request.method !== "GET" && request.method !== "POST") {
        return methodNotAllowed(["GET", "POST"]);
      }
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      if (request.method === "GET") {
        if (!(await isSetupComplete(db))) {
          return Response.redirect(new URL("/setup", request.url), 302);
        }
        const next = url.searchParams.get("next") ?? "/dashboard";
        return htmlResponse(loginPage({ next: next.startsWith("/") ? next : "/dashboard" }));
      }
      const form = await readForm(request);
      if (form === null) return errorResponse("invalid_request", 413, "Request body is too large.");
      const ipHash = await sha256Hex(clientIp(request));
      if (!(await checkLoginAllowed(db, ipHash, nowSeconds()))) {
        return htmlResponse(loginPage({ error: "Too many failed attempts. Try again later." }), 429);
      }
      // Generic failure message: do not reveal whether the password or
      // the account state caused the failure.
      const auth = await authenticateOwner(db, form.password ?? "", ipHash);
      if (!auth.ok) {
        await logAudit(db, {
          eventType: "owner.login",
          actor: "anonymous",
          outcome: "failure",
          createdAt: nowSeconds(),
        });
        return htmlResponse(loginPage({ error: "Login failed." }), 401);
      }
      const session = await startSession(db);
      await logAudit(db, {
        eventType: "owner.login",
        actor: "owner",
        outcome: "success",
        createdAt: nowSeconds(),
      });
      const next = typeof form.next === "string" && form.next.startsWith("/") ? form.next : "/dashboard";
      return new Response(null, {
        status: 302,
        headers: {
          location: next,
          "set-cookie": sessionCookieHeader(session.token, SESSION_ABSOLUTE_SECONDS),
          "cache-control": "no-store",
        },
      });
    }

    if (pathname === "/logout") {
      if (request.method !== "POST") return methodNotAllowed(["POST"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      const session = await validateSession(db, request);
      const form = await readForm(request);
      if (form === null) return errorResponse("invalid_request", 413, "Request body is too large.");
      if (!session || !validateCsrf(request, session, form)) {
        return errorResponse("invalid_request", 403, "CSRF validation failed.");
      }
      await endSession(db, request);
      return new Response(null, {
        status: 302,
        headers: {
          location: "/login",
          "set-cookie": clearSessionCookieHeader(),
          "cache-control": "no-store",
        },
      });
    }

    if (pathname === "/dashboard") {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      const session = await validateSession(db, request);
      if (!session) {
        return Response.redirect(new URL("/login?next=/dashboard", request.url), 302);
      }
      return htmlResponse(
        statusPage({
          csrfToken: session.csrf_token,
          botConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
        }),
      );
    }

    if (pathname === "/recover") {
      if (request.method !== "POST") return methodNotAllowed(["POST"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      const bytes = await readBodyBytes(request, 4096);
      if (bytes === null) return errorResponse("invalid_request", 413, "Request body is too large.");
      let body = {};
      try {
        body = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        return errorResponse("invalid_request", 400, "Request body must be valid JSON.");
      }
      const result = await recoverInstallation(db, env, body.recovery_secret);
      if (result.error) {
        return errorResponse("invalid_client", result.status, "Recovery failed.");
      }
      await logAudit(db, {
        eventType: "owner.recovery",
        actor: "recovery",
        outcome: "success",
        createdAt: nowSeconds(),
      });
      return jsonResponse({ ok: true, setup_complete: false });
    }

    if (pathname === "/mcp") {
      const db = requireDb(env);
      if (!db) {
        return errorResponse("server_error", 503, "Database is not configured.");
      }
      if (!env.TELEGRAM_BOT_TOKEN) {
        return errorResponse("server_error", 503, "The service has not been configured.");
      }
      await applyMigrations(db);
      const origin = new URL(request.url).origin;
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
        () => createMcpServer(env, auth),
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
