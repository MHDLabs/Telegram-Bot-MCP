import { createMcpHandler } from "agents/mcp/server";
import { createMcpServer } from "./mcp.js";
import { applyMigrations, requireDb } from "./db.js";
import { errorResponse, jsonResponse, canonicalResource } from "./http.js";
import { validateAccessToken, wwwAuthenticateChallenge } from "./oauth.js";
import { nowSeconds } from "./db.js";

// The legacy public endpoint is contained here: every /mcp request must
// present a valid OAuth access token issued for this resource. No request
// reaches a tool handler without passing this check.
export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        service: "telegram-bot-mcp",
        version: "1.0.0",
        schema: 1,
      });
    }

    if (url.pathname === "/mcp") {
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
