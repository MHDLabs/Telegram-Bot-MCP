import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { telegramRequest } from "./telegram.js";
import { validateTelegramText } from "./validation.js";

export function createMcpServer(env, authInfo, resourceMetadataUrl) {
  const server = new McpServer({
    name: "telegram-bot-mcp",
    version: "1.1.0",
  });

  server.registerTool(
    "send_message",
    {
      description:
        "Send a text message to the owner's own private Telegram chat. " +
        "The destination is fixed by the server and cannot be changed. " +
        "Omit parse_mode for plain text. If parse_mode is HTML, provide " +
        "valid Telegram-supported HTML.",
      inputSchema: z.object({
        text: z.string().min(1),
        parse_mode: z.enum(["HTML"]).optional(),
      }),
      _meta: {
        securitySchemes: [
          { type: "oauth2", scopes: ["telegram:send"] },
        ],
      },
    },
    async ({ text, parse_mode }) => {
      if (!authInfo) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Authentication is required. Connect this MCP server with OAuth.",
            },
          ],
          _meta: {
            "mcp/www_authenticate": [
              'Bearer resource_metadata="' +
                resourceMetadataUrl +
                '", error="invalid_token", error_description="OAuth authorization is required"',
            ],
          },
        };
      }

      const validationError = validateTelegramText(text);
      if (validationError) {
        return {
          isError: true,
          content: [{ type: "text", text: validationError }],
        };
      }

      const payload = {
        chat_id: env.ADMIN_ID,
        text,
      };

      if (parse_mode) {
        payload.parse_mode = parse_mode;
      }

      try {
        const message = await telegramRequest(env, "sendMessage", payload);
        return {
          content: [
            {
              type: "text",
              text:
                "Telegram message sent successfully. Message ID: " +
                message.message_id,
            },
          ],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown Telegram error.";

        return {
          isError: true,
          content: [{ type: "text", text: "Message was not sent: " + message }],
        };
      }
    },
  );

  return server;
}
