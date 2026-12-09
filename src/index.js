import { createMcpHandler } from "agents/mcp/server";
import { createMcpServer } from "./mcp.js";
import { handleTelegramWebhook } from "./bot.js";
import { handleOAuthRequest, validateAccessToken } from "./oauth.js";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        service: "telegram-bot-mcp",
        configured: Boolean(
          env.TELEGRAM_BOT_TOKEN && env.ADMIN_ID && env.DB,
        ),
        oauth: Boolean(env.DB),
      });
    }

    if (url.pathname === "/telegram/webhook") {
      return handleTelegramWebhook(request, env);
    }

    if (
      url.pathname.startsWith("/.well-known/") ||
      url.pathname === "/authorize" ||
      url.pathname === "/oauth/approval-status" ||
      url.pathname === "/token" ||
      url.pathname === "/revoke"
    ) {
      return handleOAuthRequest(request, env);
    }

    if (url.pathname === "/mcp") {
      if (!env.TELEGRAM_BOT_TOKEN || !env.ADMIN_ID || !env.DB) {
        return jsonResponse(
          { error: "The service has not been configured." },
          503,
        );
      }

      const resourceMetadataUrl =
        url.origin + "/.well-known/oauth-protected-resource";
      const authInfo = await validateAccessToken(
        request,
        env,
        url.origin + "/mcp",
      );

      const handler = createMcpHandler(
        () => createMcpServer(env, authInfo, resourceMetadataUrl),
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
