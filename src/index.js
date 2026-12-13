import { createMcpHandler } from "agents/mcp/server";
import { createMcpServer } from "./mcp.js";
import { applyMigrations, nowSeconds, requireDb, SCHEMA_VERSION } from "./db.js";
import {
  canonicalResource,
  clearSessionCookieHeader,
  clientIp,
  errorResponse,
  htmlResponse,
  jsonResponse,
  parseFormBody,
  readBodyBytes,
  sessionCookieHeader,
} from "./http.js";
import { validateAccessToken, wwwAuthenticateChallenge, authorizationServerMetadata, protectedResourceMetadata } from "./oauth.js";
import {
  authorizeErrorRedirect,
  handleRevokeRequest,
  handleTokenRequest,
  issueAuthorizationCode,
  registerClient,
  validateAuthorizeParams,
} from "./oauth-server.js";
import { consentPage, errorPage } from "./panel.js";
import { handleWebhook } from "./webhook.js";
import { dashboardPage } from "./dashboard.js";
import { clearAuditEvents, deleteClientAndRevoke, deleteObservedData, revokeGrant } from "./store.js";
import {
  SESSION_ABSOLUTE_SECONDS,
  authenticateOwner,
  checkLoginAllowed,
  endSession,
  isSetupComplete,
  recoverInstallation,
  setupOwner,
  startSession,
  csrfFailureReason,
  validateCsrf,
  validateSession,
} from "./auth.js";
import { loginPage, setupPage } from "./panel.js";
import { logAudit } from "./store.js";
import { sha256Hex } from "./crypto.js";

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

// Accept only same-origin absolute paths for post-login navigation. URL
// resolution also rejects backslash and protocol-relative host tricks.
function safeNextPath(value, origin) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//")
  ) {
    return "/dashboard";
  }
  try {
    const target = new URL(value, origin);
    if (target.origin !== origin || target.username || target.password) {
      return "/dashboard";
    }
    return target.pathname + target.search + target.hash;
  } catch {
    return "/dashboard";
  }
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
        version: env.SERVICE_VERSION ?? "unversioned",
        schema: SCHEMA_VERSION,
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
              ? "The password must be between 12 and 256 characters."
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
        const next = safeNextPath(url.searchParams.get("next"), url.origin);
        return htmlResponse(loginPage({ next }));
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
      const next = safeNextPath(form.next, url.origin);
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
      return htmlResponse(await dashboardPage(db, env, session));
    }

    if (pathname === "/dashboard/action") {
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
      const now = nowSeconds();
      if (form.action === "revoke_grant" && typeof form.grant_id === "string") {
        await revokeGrant(db, form.grant_id, now);
        await logAudit(db, { eventType: "dashboard.grant_revoked", actor: "owner", target: form.grant_id, outcome: "success", createdAt: now });
      } else if (form.action === "revoke_client" && typeof form.client_id === "string") {
        await deleteClientAndRevoke(db, form.client_id, now);
        await logAudit(db, { eventType: "dashboard.client_revoked", actor: "owner", target: form.client_id, outcome: "success", createdAt: now });
      } else if (form.action === "delete_observed") {
        await deleteObservedData(db);
        await logAudit(db, { eventType: "dashboard.observed_deleted", actor: "owner", outcome: "success", createdAt: now });
      } else if (form.action === "clear_audit") {
        await clearAuditEvents(db);
      } else {
        return errorResponse("invalid_request", 400, "Unknown dashboard action.");
      }
      return Response.redirect(new URL("/dashboard", request.url), 302);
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
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return errorResponse("invalid_request", 400, "Request body must be a JSON object.");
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

    if (
      pathname === "/.well-known/oauth-authorization-server" ||
      pathname === "/.well-known/oauth-authorization-server/mcp"
    ) {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      return jsonResponse(authorizationServerMetadata(new URL(request.url).origin));
    }

    if (
      pathname === "/.well-known/oauth-protected-resource" ||
      pathname === "/.well-known/oauth-protected-resource/mcp"
    ) {
      if (request.method !== "GET") return methodNotAllowed(["GET"]);
      return jsonResponse(protectedResourceMetadata(new URL(request.url).origin));
    }

    if (pathname === "/oauth/register") {
      if (request.method !== "POST") return methodNotAllowed(["POST"]);
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      return registerClient(db, request);
    }

    if (pathname === "/oauth/authorize") {
      const db = requireDb(env);
      if (!db) return errorResponse("server_error", 503, "Database is not configured.");
      await applyMigrations(db);
      const origin = new URL(request.url).origin;
      if (request.method === "GET") {
        const session = await validateSession(db, request);
        if (!session) {
          const loginUrl = new URL("/login", request.url);
          loginUrl.searchParams.set("next", url.pathname + url.search);
          return Response.redirect(loginUrl, 302);
        }
        const params = Object.fromEntries(url.searchParams);
        const validated = await validateAuthorizeParams(db, params, origin, fetch, request);
        if (validated.error) {
          if (validated.redirectable && validated.redirectUri) {
            return authorizeErrorRedirect(validated.redirectUri, validated.error,
              validated.state, validated.description, origin);
          }
          return htmlResponse(errorPage("Authorization error", validated.description ?? validated.error), 400);
        }
        return htmlResponse(consentPage({
          client: validated.client, scopes: validated.scopes,
          redirectUri: validated.redirectUri, state: validated.state,
          codeChallenge: validated.codeChallenge, resource: validated.resource,
          csrfToken: session.csrf_token,
        }));
      }
      if (request.method !== "POST") return methodNotAllowed(["GET", "POST"]);
      const form = await readForm(request);
      if (form === null) return errorResponse("invalid_request", 413, "Request body is too large.");
      const session = await validateSession(db, request);
      if (!session) {
        return Response.redirect(new URL("/login", request.url), 302);
      }
      const csrfFailure = csrfFailureReason(request, session, form);
      if (csrfFailure) {
        return htmlResponse(
          errorPage("Authorization error", "CSRF validation failed (" + csrfFailure + ")."),
          403,
        );
      }
      const validated = await validateAuthorizeParams(db, form, origin, fetch, request);
      if (validated.error) {
        if (validated.redirectable && validated.redirectUri) {
          return authorizeErrorRedirect(
            validated.redirectUri,
            validated.error,
            validated.state,
            validated.description,
            origin,
          );
        }
        return htmlResponse(
          errorPage("Authorization error", validated.description ?? validated.error),
          400,
        );
      }
      if (form.action === "deny") {
        await logAudit(db, {
          eventType: "oauth.consent",
          actor: "owner",
          target: validated.client.client_id,
          outcome: "denied",
          createdAt: nowSeconds(),
        });
        return authorizeErrorRedirect(validated.redirectUri, "access_denied", validated.state, undefined, origin);
      }
      if (form.action !== "approve") {
        return htmlResponse(errorPage("Authorization error", "Unknown consent action."), 400);
      }
      const issued = await issueAuthorizationCode(db, validated);
      const redirect = new URL(validated.redirectUri);
      redirect.searchParams.set("code", issued.code);
      redirect.searchParams.set("state", validated.state);
      redirect.searchParams.set("iss", origin);
      return Response.redirect(redirect.toString(), 302);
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
