import { createMcpHandler } from "agents/mcp/server";
import { createMcpServer } from "./mcp.js";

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
        configured: Boolean(env.TELEGRAM_BOT_TOKEN),
        authentication: "none",
      });
    }

    if (url.pathname === "/mcp") {
      if (!env.TELEGRAM_BOT_TOKEN) {
        return jsonResponse(
          { error: "The service has not been configured." },
          503,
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
