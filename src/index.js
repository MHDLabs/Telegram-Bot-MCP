import { createMcpHandler } from "agents/mcp/server";
import { createMcpServer } from "./mcp.js";
import { handleTelegramWebhook } from "./bot.js";
import { constantTimeEqual, deriveSecret } from "./security.js";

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
        configured: Boolean(env.TELEGRAM_BOT_TOKEN && env.ADMIN_ID),
      });
    }

    if (url.pathname === "/telegram/webhook") {
      return handleTelegramWebhook(request, env);
    }

    if (url.pathname === "/mcp") {
      if (!env.TELEGRAM_BOT_TOKEN || !env.ADMIN_ID) {
        return jsonResponse(
          { error: "The service has not been configured." },
          503,
        );
      }

      const expectedToken = await deriveSecret(
        env.TELEGRAM_BOT_TOKEN,
        "mcp",
      );
      const authorization = request.headers.get("Authorization") ?? "";
      const match = authorization.match(/^Bearer\s+(.+)$/iu);
      const suppliedToken = match?.[1] ?? "";

      if (!constantTimeEqual(suppliedToken, expectedToken)) {
        return jsonResponse(
          { error: "A valid Bearer token is required." },
          401,
        );
      }

      const handler = createMcpHandler(
        () => createMcpServer(env),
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
