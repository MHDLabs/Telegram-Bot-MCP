// Protected MCP tools. Every tool declares its required OAuth scope and
// the scope is enforced here, at the handler boundary, on every call.
// Tool handlers never see raw tokens; they receive the validated grant
// context. Destructive and administrative tools require confirm: true.
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { telegramRequest, validateFileId } from "./telegram.js";
import { validateRichMessageHtml, validateTelegramCaption, validateTelegramText } from "./validation.js";
import { hasScope } from "./oauth.js";
import { nowSeconds } from "./db.js";
import { checkRateLimit, listChats, listContacts } from "./store.js";

const chatIdSchema = z.string().regex(
  /^-?\d{1,20}$/u,
  "chat_id must be a numeric Telegram user or chat ID.",
);

const captionSchema = z.string().min(1).refine(
  (value) => Array.from(value).length <= 1024,
  "caption must not exceed Telegram's 1024-character limit.",
);

function mediaInputSchema(field) {
  return z.object({
    chat_id: chatIdSchema,
    [field]: z.string().min(1).max(1024).optional(),
    file_id: z.string().min(1).max(1024).optional(),
    caption: captionSchema.optional(),
  }).refine(
    (value) => Boolean(value[field] || value.file_id),
    { message: "Provide the media field or file_id." },
  ).refine(
    (value) => !(value[field] && value.file_id),
    { message: "Provide either the media field or file_id, not both." },
  );
}

function textResult(text) {
  return { content: [{ type: "text", text }] };
}

function errorResult(text) {
  return { isError: true, content: [{ type: "text", text }] };
}

function requireConfirm(args) {
  if (args.confirm !== true) {
    return "This operation requires confirm: true. Re-run the tool with confirm set to true after reviewing the target and payload.";
  }
  return null;
}

// Compatibility helper retained for tests; rate limits now live in D1.
export function clearRateLimits() {}

async function sendMedia(env, auth, args, method, mediaField, fetchFn) {
  const fileError = validateFileId(args[mediaField]);
  if (fileError) return errorResult(fileError);
  const payload = { chat_id: args.chat_id, [mediaField]: args[mediaField] };
  if (args.caption) {
    const captionError = validateTelegramCaption(args.caption);
    if (captionError) return errorResult(captionError);
    payload.caption = args.caption;
  }
  try {
    const message = await telegramRequest(env, method, payload, fetchFn);
    return textResult(
      "Telegram message sent successfully. Message ID: " + message.message_id,
    );
  } catch (error) {
    return errorResult("Message was not sent: " + error.message);
  }
}

export const TOOL_DEFS = [
  {
    name: "get_bot_info",
    scope: "telegram:read",
    description: "Get the bot's own identity from the Telegram Bot API (getMe). Read-only.",
    inputSchema: z.object({}),
    async handler(env, auth, args, fetchFn) {
      try {
        const me = await telegramRequest(env, "getMe", {}, fetchFn);
        return textResult(JSON.stringify({
          id: me.id,
          is_bot: me.is_bot,
          first_name: me.first_name,
          username: me.username ?? null,
        }));
      } catch (error) {
        return errorResult("Could not read bot identity: " + error.message);
      }
    },
  },
  {
    name: "get_webhook_info",
    scope: "telegram:read",
    description: "Get webhook status from the Telegram Bot API (getWebhookInfo). Read-only; the webhook URL and secret are never returned.",
    inputSchema: z.object({}),
    async handler(env, auth, args, fetchFn) {
      try {
        const info = await telegramRequest(env, "getWebhookInfo", {}, fetchFn);
        return textResult(JSON.stringify({
          has_url: Boolean(info.url),
          pending_update_count: info.pending_update_count,
          max_connections: info.max_connections ?? null,
          allowed_updates: info.allowed_updates ?? null,
          last_error_date: info.last_error_date ?? null,
        }));
      } catch (error) {
        return errorResult("Could not read webhook status: " + error.message);
      }
    },
  },
  {
    name: "get_chat_info",
    scope: "telegram:read",
    description: "Get metadata for a chat by numeric chat ID (getChat). Read-only.",
    inputSchema: z.object({ chat_id: chatIdSchema }),
    async handler(env, auth, args, fetchFn) {
      try {
        const chat = await telegramRequest(env, "getChat", { chat_id: args.chat_id }, fetchFn);
        return textResult(JSON.stringify({
          id: chat.id,
          type: chat.type,
          title: chat.title ?? null,
          username: chat.username ?? null,
        }));
      } catch (error) {
        return errorResult("Could not read chat: " + error.message);
      }
    },
  },
  {
    name: "get_chat_member_count",
    scope: "telegram:read",
    description: "Get the member count of a chat by numeric chat ID (getChatMemberCount). Read-only.",
    inputSchema: z.object({ chat_id: chatIdSchema }),
    async handler(env, auth, args, fetchFn) {
      try {
        const count = await telegramRequest(env, "getChatMemberCount", { chat_id: args.chat_id }, fetchFn);
        return textResult(JSON.stringify({ chat_id: args.chat_id, member_count: count }));
      } catch (error) {
        return errorResult("Could not read member count: " + error.message);
      }
    },
  },
  {
    name: "list_observed_chats",
    scope: "telegram:read",
    description: "List chats observed through the webhook, with provenance and first/last-seen timestamps. Read-only; observations are not a complete directory.",
    inputSchema: z.object({
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).max(10000).optional(),
    }),
    async handler(env, auth, args) {
      const chats = await listChats(env.DB, args.limit ?? 50, args.offset ?? 0);
      return textResult(JSON.stringify(chats.map((c) => ({
        chat_id: c.chat_id,
        type: c.type,
        title: c.title,
        username: c.username,
        source: c.source,
        first_seen_at: c.first_seen_at,
        last_seen_at: c.last_seen_at,
      }))));
    },
  },
  {
    name: "search_observed_contacts",
    scope: "telegram:read",
    description: "Search or list contacts observed through Telegram webhook updates. Results are only observed contacts, not a complete Telegram directory. Supports limit and offset pagination.",
    inputSchema: z.object({
      query: z.string().trim().min(1).max(128).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).max(10000).optional(),
    }),
    async handler(env, auth, args) {
      const contacts = await listContacts(env.DB, args.query ?? null, args.limit ?? 50, args.offset ?? 0);
      return textResult(JSON.stringify(contacts.map((contact) => ({
        user_id: contact.user_id,
        first_name: contact.first_name,
        last_name: contact.last_name,
        username: contact.username,
        source: contact.source,
        first_seen_at: contact.first_seen_at,
        last_seen_at: contact.last_seen_at,
      }))));
    },
  },
  {
    name: "send_message",
    scope: "telegram:send",
    description:
      "Send a Telegram message to a numeric Telegram chat ID supplied by the user. " +
      "Before calling this tool, ask the user for the recipient's numeric Telegram user/chat ID " +
      "unless it was already explicitly provided. Never guess or invent an ID. " +
      "The chat must have started a conversation with this bot. Only send messages the user explicitly requests. " +
      "Omit parse_mode for plain text. If parse_mode is HTML, provide valid Telegram-supported HTML.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      text: z.string().min(1).max(4096),
      parse_mode: z.enum(["HTML"]).optional(),
    }),
    async handler(env, auth, args, fetchFn) {
      const validationError = validateTelegramText(args.text);
      if (validationError) return errorResult(validationError);
      const payload = { chat_id: args.chat_id, text: args.text };
      if (args.parse_mode) payload.parse_mode = args.parse_mode;
      try {
        const message = await telegramRequest(env, "sendMessage", payload, fetchFn);
        return textResult("Telegram message sent successfully. Message ID: " + message.message_id);
      } catch (error) {
        return errorResult("Message was not sent: " + error.message);
      }
    },
  },
  {
    name: "send_rich_message",
    scope: "telegram:send",
    description:
      "Send a Telegram Rich Message using the official sendRichMessage Bot API method. " +
      "Use this for structured HTML content such as headings, paragraphs, lists, tables, " +
      "block quotations, collapsible details, formatted code, links, and supported rich buttons. " +
      "The html field must use Telegram's documented Rich HTML tags; browser HTML, CSS, and " +
      "JavaScript are not supported. Set is_rtl=true for right-to-left content such as Persian. " +
      "The rich message limit is 32768 Unicode code points. " +
      "Before calling this tool, ask for the numeric recipient chat ID unless it was explicitly " +
      "provided. Never guess or invent an ID. Only send messages the user explicitly requests.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      html: z.string().min(1).max(65536),
      is_rtl: z.boolean().optional(),
      skip_entity_detection: z.boolean().optional(),
    }),
    async handler(env, auth, args, fetchFn) {
      const validationError = validateRichMessageHtml(args.html);
      if (validationError) return errorResult(validationError);
      const richMessage = { html: args.html };
      if (args.is_rtl !== undefined) richMessage.is_rtl = args.is_rtl;
      if (args.skip_entity_detection !== undefined) {
        richMessage.skip_entity_detection = args.skip_entity_detection;
      }
      try {
        const message = await telegramRequest(env, "sendRichMessage", { chat_id: args.chat_id, rich_message: richMessage }, fetchFn);
        return textResult("Telegram Rich Message sent successfully. Message ID: " + message.message_id);
      } catch (error) {
        return errorResult("Rich Message was not sent: " + error.message);
      }
    },
  },
  {
    name: "send_photo",
    scope: "telegram:send",
    description: "Send a photo by Telegram file_id to a numeric chat ID (sendPhoto). URLs are not accepted. Only send media the user explicitly requests.",
    inputSchema: mediaInputSchema("photo"),
    async handler(env, auth, args, fetchFn) {
      return sendMedia(env, auth, {
        ...args,
        photo: args.photo ?? args.file_id,
      }, "sendPhoto", "photo", fetchFn);
    },
  },
  {
    name: "send_video",
    scope: "telegram:send",
    description: "Send a video by Telegram file_id to a numeric chat ID (sendVideo). URLs are not accepted. Only send media the user explicitly requests.",
    inputSchema: mediaInputSchema("video"),
    async handler(env, auth, args, fetchFn) {
      return sendMedia(env, auth, {
        ...args,
        video: args.video ?? args.file_id,
      }, "sendVideo", "video", fetchFn);
    },
  },
  {
    name: "send_document",
    scope: "telegram:send",
    description: "Send a document by Telegram file_id to a numeric chat ID (sendDocument). URLs are not accepted. Only send files the user explicitly requests.",
    inputSchema: mediaInputSchema("document"),
    async handler(env, auth, args, fetchFn) {
      return sendMedia(env, auth, {
        ...args,
        document: args.document ?? args.file_id,
      }, "sendDocument", "document", fetchFn);
    },
  },
  {
    name: "send_location",
    scope: "telegram:send",
    description: "Send a location to a numeric chat ID (sendLocation). Latitude must be between -90 and 90, longitude between -180 and 180.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    }),
    async handler(env, auth, args, fetchFn) {
      try {
        const message = await telegramRequest(env, "sendLocation", {
          chat_id: args.chat_id,
          latitude: args.latitude,
          longitude: args.longitude,
        }, fetchFn);
        return textResult("Location sent successfully. Message ID: " + message.message_id);
      } catch (error) {
        return errorResult("Location was not sent: " + error.message);
      }
    },
  },
  {
    name: "send_poll",
    scope: "telegram:send",
    description: "Send a poll to a numeric chat ID (sendPoll). The question is 1-300 characters; provide 2-10 options of 1-100 characters each.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      question: z.string().min(1).max(300),
      options: z.array(z.string().min(1).max(100)).min(2).max(10),
    }),
    async handler(env, auth, args, fetchFn) {
      try {
        const message = await telegramRequest(env, "sendPoll", {
          chat_id: args.chat_id,
          question: args.question,
          options: args.options,
        }, fetchFn);
        return textResult("Poll sent successfully. Message ID: " + message.message_id);
      } catch (error) {
        return errorResult("Poll was not sent: " + error.message);
      }
    },
  },
  {
    name: "forward_message",
    scope: "telegram:send",
    description: "Forward a message from one chat to another by numeric chat IDs (forwardMessage). Both IDs must be explicitly provided.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      from_chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
    }),
    async handler(env, auth, args, fetchFn) {
      try {
        const message = await telegramRequest(env, "forwardMessage", {
          chat_id: args.chat_id,
          from_chat_id: args.from_chat_id,
          message_id: args.message_id,
        }, fetchFn);
        return textResult("Message forwarded successfully. Message ID: " + message.message_id);
      } catch (error) {
        return errorResult("Message was not forwarded: " + error.message);
      }
    },
  },
  {
    name: "edit_message_text",
    scope: "telegram:manage",
    description: "Edit the text of a message the bot sent (editMessageText). Requires confirm: true.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
      text: z.string().min(1).max(4096),
      parse_mode: z.enum(["HTML"]).optional(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      const validationError = validateTelegramText(args.text);
      if (validationError) return errorResult(validationError);
      const payload = { chat_id: args.chat_id, message_id: args.message_id, text: args.text };
      if (args.parse_mode) payload.parse_mode = args.parse_mode;
      try {
        const message = await telegramRequest(env, "editMessageText", payload, fetchFn);
        return textResult("Message edited successfully. Message ID: " + message.message_id);
      } catch (error) {
        return errorResult("Message was not edited: " + error.message);
      }
    },
  },
  {
    name: "delete_message",
    scope: "telegram:manage",
    description: "Delete a message (deleteMessage). Requires confirm: true.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      try {
        await telegramRequest(env, "deleteMessage", { chat_id: args.chat_id, message_id: args.message_id }, fetchFn);
        return textResult("Message deleted successfully.");
      } catch (error) {
        return errorResult("Message was not deleted: " + error.message);
      }
    },
  },
  {
    name: "pin_message",
    scope: "telegram:manage",
    description: "Pin a message in a chat (pinChatMessage). Requires confirm: true. The bot needs the appropriate admin right.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
      disable_notification: z.boolean().optional(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      const payload = { chat_id: args.chat_id, message_id: args.message_id };
      if (args.disable_notification !== undefined) {
        payload.disable_notification = args.disable_notification;
      }
      try {
        await telegramRequest(env, "pinChatMessage", payload, fetchFn);
        return textResult("Message pinned successfully.");
      } catch (error) {
        return errorResult("Message was not pinned: " + error.message);
      }
    },
  },
  {
    name: "set_webhook",
    scope: "telegram:admin",
    description: "Set the Telegram webhook URL (setWebhook). Requires confirm: true. The URL must be HTTPS and must point at this Worker's /webhook/telegram route. The webhook secret is configured as a Worker secret and is never returned by any tool.",
    inputSchema: z.object({
      url: z.string().url().max(1024),
      allowed_updates: z.array(z.string()).max(30).optional(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn, context = {}) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      let parsed;
      try {
        parsed = new URL(args.url);
      } catch {
        return errorResult("The webhook URL is not valid.");
      }
      if (parsed.protocol !== "https:") return errorResult("The webhook URL must use HTTPS.");
      if (!parsed.pathname.endsWith("/webhook/telegram")) {
        return errorResult("The webhook URL must point at the /webhook/telegram route.");
      }
      if (!env.TELEGRAM_WEBHOOK_SECRET) {
        return errorResult("TELEGRAM_WEBHOOK_SECRET must be configured before setting a webhook.");
      }
      if (!context.origin || parsed.origin !== context.origin ||
          parsed.pathname !== "/webhook/telegram" || parsed.search || parsed.hash ||
          parsed.username || parsed.password) {
        return errorResult("The webhook URL must be this Worker's exact HTTPS origin and /webhook/telegram path.");
      }
      const payload = { url: args.url, secret_token: env.TELEGRAM_WEBHOOK_SECRET };
      if (args.allowed_updates) payload.allowed_updates = args.allowed_updates;
      try {
        await telegramRequest(env, "setWebhook", payload, fetchFn);
        return textResult("Webhook configured successfully.");
      } catch (error) {
        return errorResult("Webhook was not configured: " + error.message);
      }
    },
  },
  {
    name: "delete_webhook",
    scope: "telegram:admin",
    description: "Delete the Telegram webhook (deleteWebhook). Pending updates are retained by default; set drop_pending_updates: true to discard them. Requires confirm: true.",
    inputSchema: z.object({
      drop_pending_updates: z.boolean().optional(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      const payload = {};
      if (args.drop_pending_updates !== undefined) {
        payload.drop_pending_updates = args.drop_pending_updates;
      }
      try {
        await telegramRequest(env, "deleteWebhook", payload, fetchFn);
        return textResult("Webhook deleted successfully.");
      } catch (error) {
        return errorResult("Webhook was not deleted: " + error.message);
      }
    },
  },
];

const TOOL_MAP = new Map(TOOL_DEFS.map((def) => [def.name, def]));

// Executes one tool with scope, schema, confirmation, and rate-limit
// enforcement. Used by the MCP server and directly by tests.
export async function executeTool(name, env, auth, rawArgs, fetchFn = fetch, context = {}) {
  const def = TOOL_MAP.get(name);
  if (!def) return errorResult("Unknown tool: " + name);
  if (!auth || !hasScope(auth.scopes, def.scope)) {
    return errorResult(
      "Insufficient scope: this tool requires " + def.scope + ".",
    );
  }
  const limit = def.scope === "telegram:send" ? 30 : 120;
  if (!env?.DB || !(await checkRateLimit(env.DB, "mcp:" + auth.grantId + ":" + name, limit, 60, nowSeconds()))) {
    return errorResult("Rate limit exceeded for this tool. Try again later.");
  }
  const parsed = def.inputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return errorResult("Invalid tool arguments: " + parsed.error.issues.map((i) => i.path.join(".") + " " + i.message).join("; "));
  }
  return def.handler(env, auth, parsed.data, fetchFn, context);
}

export function createMcpServer(env, auth, options = {}) {
  const server = new McpServer({
    name: "telegram-bot-mcp",
    version: env.APP_VERSION ?? "2.0.0",
  });
  const fetchFn = options.fetchFn ?? fetch;
  for (const def of TOOL_DEFS) {
    server.registerTool(
      def.name,
      { description: def.description, inputSchema: def.inputSchema },
      async (args) => executeTool(def.name, env, auth, args, fetchFn, options),
    );
  }
  return server;
}
