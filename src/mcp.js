import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { telegramRequest } from "./telegram.js";
import { validateRichMessageHtml, validateTelegramText } from "./validation.js";

export function createMcpServer(env) {
  const server = new McpServer({
    name: "telegram-bot-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "send_message",
    {
      description:
        "Send a Telegram message to a numeric Telegram chat ID supplied by the user. " +
        "Before calling this tool, ask the user for the recipient's numeric Telegram user/chat ID " +
        "unless it was already explicitly provided in the conversation. Never guess or invent an ID. " +
        "The chat must have started a conversation with this bot (Telegram does not allow bots to " +
        "start private chats). SECURITY WARNING: this MCP endpoint is public and unauthenticated. " +
        "Only send messages the user explicitly requests. Omit parse_mode for plain text. If parse_mode " +
        "is HTML, provide valid Telegram-supported HTML.",
      inputSchema: z.object({
        chat_id: z.string()
          .regex(/^-?\d{1,20}$/u, "chat_id must be a numeric Telegram user or chat ID."),
        text: z.string().min(1).max(4096),
        parse_mode: z.enum(["HTML"]).optional(),
      }),
    },
    async ({ chat_id, text, parse_mode }) => {
      const validationError = validateTelegramText(text);
      if (validationError) {
        return {
          isError: true,
          content: [{ type: "text", text: validationError }],
        };
      }

      const payload = { chat_id, text };
      if (parse_mode) payload.parse_mode = parse_mode;

      try {
        const message = await telegramRequest(env, "sendMessage", payload);
        return {
          content: [{
            type: "text",
            text: "Telegram message sent successfully. Message ID: " + message.message_id,
          }],
        };
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Unknown Telegram error.";
        return {
          isError: true,
          content: [{ type: "text", text: "Message was not sent: " + detail }],
        };
      }
    },
  );

  server.registerTool(
    "send_rich_message",
    {
      description:
        "Send a Telegram Rich Message using the official sendRichMessage Bot API method. " +
        "Use this for structured HTML content such as headings, paragraphs, lists, tables, " +
        "block quotations, collapsible details, formatted code, links, and supported rich buttons. " +
        "The html field must use Telegram's documented Rich HTML tags; browser HTML, CSS, and " +
        "JavaScript are not supported. Set is_rtl=true for right-to-left content such as Persian. " +
        "The rich message limit is 32768 Unicode code points. " +
        "Before calling this tool, ask for the numeric recipient chat ID unless it was explicitly " +
        "provided in the conversation. Never guess or invent an ID. The recipient must have " +
        "started a private conversation with this bot. Only send messages the user explicitly requests. " +
        "This MCP endpoint is public and unauthenticated.",
      inputSchema: z.object({
        chat_id: z.string()
          .regex(/^-?\d{1,20}$/u, "chat_id must be a numeric Telegram user or chat ID."),
        html: z.string().min(1).max(65536),
        is_rtl: z.boolean().optional(),
        skip_entity_detection: z.boolean().optional(),
      }),
    },
    async ({ chat_id, html, is_rtl, skip_entity_detection }) => {
      const validationError = validateRichMessageHtml(html);
      if (validationError) {
        return {
          isError: true,
          content: [{ type: "text", text: validationError }],
        };
      }

      const richMessage = { html };
      if (is_rtl !== undefined) richMessage.is_rtl = is_rtl;
      if (skip_entity_detection !== undefined) {
        richMessage.skip_entity_detection = skip_entity_detection;
      }

      try {
        const message = await telegramRequest(env, "sendRichMessage", {
          chat_id,
          rich_message: richMessage,
        });
        return {
          content: [{
            type: "text",
            text: "Telegram Rich Message sent successfully. Message ID: " + message.message_id,
          }],
        };
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Unknown Telegram error.";
        return {
          isError: true,
          content: [{ type: "text", text: "Rich Message was not sent: " + detail }],
        };
      }
    },
  );

  return server;
}
