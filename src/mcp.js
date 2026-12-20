// Protected MCP tools. Every tool declares its required OAuth scope and
// the scope is enforced here, at the handler boundary, on every call.
// Tool handlers never see raw tokens; they receive the validated grant
// context. Destructive and administrative tools require confirm: true.
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { telegramRequest, telegramUpload, telegramDownload, validateFileId } from "./telegram.js";
import { validateRichMessageHtml, validateTelegramCaption, validateTelegramText } from "./validation.js";
import { hasScope } from "./oauth.js";
import { nowSeconds } from "./db.js";
import { checkRateLimit, listChats, listContacts, listPendingCallbackQueries, markCallbackQueryAnswered } from "./store.js";

const chatIdSchema = z.string().regex(
  /^-?\d{1,20}$/u,
  "chat_id must be a numeric Telegram user or chat ID.",
);

const captionSchema = z.string().min(1).refine(
  (value) => Array.from(value).length <= 1024,
  "caption must not exceed Telegram's 1024-character limit.",
);


const inlineKeyboardButtonSchema = z.object({
  text: z.string().min(1).max(64),
  url: z.string().url().max(2048).optional(),
  callback_data: z.string().min(1).refine((value) => new TextEncoder().encode(value).byteLength <= 64, "callback_data must not exceed Telegram's 64-byte limit.").optional(),
  switch_inline_query: z.string().max(256).optional(),
  switch_inline_query_current_chat: z.string().max(256).optional(),
  pay: z.boolean().optional(),
}).refine((button) => ["url", "callback_data", "switch_inline_query", "switch_inline_query_current_chat", "pay"]
  .filter((key) => button[key] !== undefined).length === 1,
{ message: "Each inline button must define exactly one action." });

const replyKeyboardButtonSchema = z.object({
  text: z.string().min(1).max(64),
  request_contact: z.boolean().optional(),
  request_location: z.boolean().optional(),
});

const inlineKeyboardSchema = z.object({
  inline_keyboard: z.array(z.array(inlineKeyboardButtonSchema).min(1).max(8)).min(1).max(100),
});
const replyKeyboardSchema = z.object({
  keyboard: z.array(z.array(replyKeyboardButtonSchema).min(1).max(8)).min(1).max(100),
  is_persistent: z.boolean().optional(),
  resize_keyboard: z.boolean().optional(),
  one_time_keyboard: z.boolean().optional(),
  input_field_placeholder: z.string().max(64).optional(),
  selective: z.boolean().optional(),
});
const replyMarkupSchema = z.union([
  inlineKeyboardSchema,
  replyKeyboardSchema,
  z.object({ remove_keyboard: z.literal(true), selective: z.boolean().optional() }),
  z.object({ force_reply: z.literal(true), input_field_placeholder: z.string().max(64).optional(), selective: z.boolean().optional() }),
]);

const replyParametersSchema = z.object({
  message_id: z.number().int().positive(),
  chat_id: chatIdSchema.optional(),
  allow_sending_without_reply: z.boolean().optional(),
  quote: z.string().max(1024).optional(),
  quote_parse_mode: z.enum(["HTML"]).optional(),
  quote_position: z.number().int().min(0).optional(),
});

const threadOptions = {
  message_thread_id: z.number().int().positive().optional(),
  reply_parameters: replyParametersSchema.optional(),
  reply_markup: replyMarkupSchema.optional(),
};

function appendMessageOptions(payload, args) {
  for (const key of ["message_thread_id", "reply_parameters", "reply_markup"]) {
    if (args[key] !== undefined) payload[key] = args[key];
  }
  return payload;
}

function fileIdTool(name, method, field, description, allowCaption = true) {
  return {
    name,
    scope: "telegram:send",
    description,
    inputSchema: z.object({
      chat_id: chatIdSchema,
      [field]: z.string().min(1).max(1024).optional(),
      file_id: z.string().min(1).max(1024).optional(),
      caption: allowCaption ? z.string().max(1024).optional() : z.never().optional(),
      ...threadOptions,
    }).refine((value) => Boolean(value[field] || value.file_id), { message: "Provide the media field or file_id." })
      .refine((value) => !(value[field] && value.file_id), { message: "Provide either the media field or file_id, not both." }),
    async handler(env, auth, args, fetchFn) {
      const fileId = args[field] ?? args.file_id;
      const fileError = validateFileId(fileId);
      if (fileError) return errorResult(fileError);
      return sendMedia(env, auth, { ...args, [field]: fileId }, method, field, fetchFn);
    },
  };
}

function mediaInputSchema(field) {
  return z.object({
    chat_id: chatIdSchema,
    [field]: z.string().min(1).max(1024).optional(),
    file_id: z.string().min(1).max(1024).optional(),
    caption: captionSchema.optional(),
    ...threadOptions,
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
  const payload = appendMessageOptions({ chat_id: args.chat_id, [mediaField]: args[mediaField] }, args);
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
      "Omit parse_mode for plain text. If parse_mode is HTML, provide valid Telegram-supported HTML. For callback buttons handled by an MCP client, use callback_data beginning with mcp:; only those routing values are exposed to MCP for 24 hours.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      text: z.string().min(1).max(4096),
      parse_mode: z.enum(["HTML"]).optional(),
      ...threadOptions,
    }),
    async handler(env, auth, args, fetchFn) {
      const validationError = validateTelegramText(args.text);
      if (validationError) return errorResult(validationError);
      const payload = appendMessageOptions({ chat_id: args.chat_id, text: args.text }, args);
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
      ...threadOptions,
    }),
    async handler(env, auth, args, fetchFn) {
      try {
        const message = await telegramRequest(env, "sendLocation", {
          chat_id: args.chat_id,
          latitude: args.latitude,
          longitude: args.longitude,
          ...Object.fromEntries(["message_thread_id", "reply_parameters", "reply_markup"].filter((key) => args[key] !== undefined).map((key) => [key, args[key]])),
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
      ...threadOptions,
    }),
    async handler(env, auth, args, fetchFn) {
      try {
        const message = await telegramRequest(env, "sendPoll", {
          chat_id: args.chat_id,
          question: args.question,
          options: args.options,
          ...Object.fromEntries(["message_thread_id", "reply_parameters", "reply_markup"].filter((key) => args[key] !== undefined).map((key) => [key, args[key]])),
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
      message_thread_id: z.number().int().positive().optional(),
    }),
    async handler(env, auth, args, fetchFn) {
      try {
        const message = await telegramRequest(env, "forwardMessage", args, fetchFn);
        return textResult("Message forwarded successfully. Message ID: " + message.message_id);
      } catch (error) {
        return errorResult("Message was not forwarded: " + error.message);
      }
    },
  },

  fileIdTool("send_audio", "sendAudio", "audio", "Send an audio track by Telegram file_id. Supports MP3/M4A, captions, forum topics and reply markup."),
  fileIdTool("send_voice", "sendVoice", "voice", "Send a voice message by Telegram file_id. Supports OGG/OPUS, MP3 or M4A, captions, forum topics and reply markup."),
  fileIdTool("send_animation", "sendAnimation", "animation", "Send an animation (GIF or silent MPEG-4) by Telegram file_id, with optional caption and reply options."),
  fileIdTool("send_sticker", "sendSticker", "sticker", "Send a Telegram sticker by file_id. URLs and arbitrary file paths are not accepted.", false),
  {
    name: "send_media_group",
    scope: "telegram:send",
    description: "Send an album of 2-10 existing Telegram file_ids. Each item must be photo, video, document or audio; document/audio albums must contain only that same type. Uploads and URLs are not accepted in albums.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      media: z.array(z.object({
        type: z.enum(["photo", "video", "document", "audio"]),
        media: z.string().min(1).max(1024),
        caption: z.string().max(1024).optional(),
        parse_mode: z.enum(["HTML"]).optional(),
      })).min(2).max(10),
      message_thread_id: z.number().int().positive().optional(),
      reply_parameters: replyParametersSchema.optional(),
    }).refine((value) => {
      const types = new Set(value.media.map((item) => item.type));
      return !(types.has("document") && types.size > 1) && !(types.has("audio") && types.size > 1);
    }, { message: "Document and audio albums must contain items of the same type." }),
    async handler(env, auth, args, fetchFn) {
      for (const item of args.media) {
        const error = validateFileId(item.media);
        if (error) return errorResult(error);
        if (item.caption !== undefined) {
          const captionError = validateTelegramCaption(item.caption);
          if (captionError) return errorResult(captionError);
        }
      }
      try {
        const payload = appendMessageOptions({ chat_id: args.chat_id, media: args.media }, args);
        const messages = await telegramRequest(env, "sendMediaGroup", payload, fetchFn);
        return textResult("Media group sent successfully. Message IDs: " + messages.map((item) => item.message_id).join(", "));
      } catch (error) { return errorResult("Media group was not sent: " + error.message); }
    },
  },
  {
    name: "copy_message",
    scope: "telegram:send",
    description: "Copy a message from one chat to another without the forward attribution. Both numeric chat IDs and the source message ID must be explicitly provided.",
    inputSchema: z.object({
      chat_id: chatIdSchema, from_chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
      caption: z.string().max(1024).optional(),
      parse_mode: z.enum(["HTML"]).optional(),
      message_thread_id: z.number().int().positive().optional(),
    }),
    async handler(env, auth, args, fetchFn) {
      try {
        const result = await telegramRequest(env, "copyMessage", args, fetchFn);
        return textResult("Message copied successfully. New message ID: " + result.message_id);
      } catch (error) { return errorResult("Message was not copied: " + error.message); }
    },
  },
  {
    name: "edit_message_caption",
    scope: "telegram:manage",
    description: "Edit the caption of a bot message, including media captions. Requires confirm: true.",
    inputSchema: z.object({
      chat_id: chatIdSchema, message_id: z.number().int().positive(),
      caption: z.string().max(1024).optional(),
      parse_mode: z.enum(["HTML"]).optional(),
      reply_markup: inlineKeyboardSchema.optional(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      const { confirm, ...payload } = args;
      try {
        const result = await telegramRequest(env, "editMessageCaption", payload, fetchFn);
        return textResult("Message caption edited successfully. Message ID: " + (result?.message_id ?? args.message_id));
      } catch (error) { return errorResult("Caption was not edited: " + error.message); }
    },
  },
  {
    name: "edit_message_reply_markup",
    scope: "telegram:manage",
    description: "Replace or remove an inline keyboard on a bot message. To remove buttons, pass {inline_keyboard: []}. Requires confirm: true.",
    inputSchema: z.object({
      chat_id: chatIdSchema, message_id: z.number().int().positive(),
      reply_markup: z.object({ inline_keyboard: z.array(z.array(inlineKeyboardButtonSchema).max(8)).max(100) }).optional(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      const { confirm, ...payload } = args;
      try {
        const result = await telegramRequest(env, "editMessageReplyMarkup", payload, fetchFn);
        return textResult("Inline keyboard updated. Message ID: " + (result?.message_id ?? args.message_id));
      } catch (error) { return errorResult("Inline keyboard was not updated: " + error.message); }
    },
  },
  {
    name: "list_observed_callback_queries",
    scope: "telegram:read",
    description: "List unacknowledged callback-query IDs and routing data from buttons whose callback_data begins with mcp:. Only that namespaced data is retained for up to 24 hours; other callback payloads are not stored.",
    inputSchema: z.object({ limit: z.number().int().min(1).max(100).optional(), offset: z.number().int().min(0).max(10000).optional() }),
    async handler(env, auth, args) {
      const items = await listPendingCallbackQueries(env.DB, args.limit ?? 50, args.offset ?? 0);
      return textResult(JSON.stringify(items));
    },
  },
  {
    name: "answer_callback_query",
    scope: "telegram:send",
    description: "Acknowledge a pending MCP-namespaced callback query. Retrieve its ID with list_observed_callback_queries; optionally show a short notification or alert to the user.",
    inputSchema: z.object({
      callback_query_id: z.string().min(1).max(256),
      text: z.string().max(200).optional(),
      show_alert: z.boolean().optional(),
      cache_time: z.number().int().min(0).max(86400).optional(),
    }),
    async handler(env, auth, args, fetchFn) {
      try {
        await telegramRequest(env, "answerCallbackQuery", args, fetchFn);
        await markCallbackQueryAnswered(env.DB, args.callback_query_id, nowSeconds());
        return textResult("Callback query acknowledged.");
      } catch (error) { return errorResult("Callback query was not acknowledged: " + error.message); }
    },
  },
  {
    name: "get_file_info",
    scope: "telegram:read",
    description: "Resolve a Telegram file_id with getFile. Returns file metadata but never exposes the bot-token download URL or server path.",
    inputSchema: z.object({ file_id: z.string().min(1).max(1024) }),
    async handler(env, auth, args, fetchFn) {
      const invalid = validateFileId(args.file_id);
      if (invalid) return errorResult(invalid);
      try {
        const file = await telegramRequest(env, "getFile", { file_id: args.file_id }, fetchFn);
        return textResult(JSON.stringify({ file_id: args.file_id, file_unique_id: file.file_unique_id ?? null, file_size: file.file_size ?? null, downloadable: Boolean(file.file_path) }));
      } catch (error) { return errorResult("File metadata was not available: " + error.message); }
    },
  },
  {
    name: "download_file",
    scope: "telegram:read",
    description: "Download a Telegram file by file_id and return base64 content. Downloads are limited to 4 MiB; the bot token and Telegram download URL are never returned.",
    inputSchema: z.object({ file_id: z.string().min(1).max(1024) }),
    async handler(env, auth, args, fetchFn) {
      const invalid = validateFileId(args.file_id);
      if (invalid) return errorResult(invalid);
      try {
        const file = await telegramRequest(env, "getFile", { file_id: args.file_id }, fetchFn);
        if (!file.file_path) return errorResult("Telegram did not provide a downloadable file path.");
        const downloaded = await telegramDownload(env, file.file_path, fetchFn);
        return textResult(JSON.stringify(downloaded));
      } catch (error) { return errorResult("File download failed: " + error.message); }
    },
  },
  {
    name: "upload_document",
    scope: "telegram:send",
    description: "Upload a new document using base64 content and multipart/form-data. Maximum 8 MiB. This sends the supplied bytes to Telegram; it does not retain them.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      filename: z.string().min(1).max(128).regex(/^[A-Za-z0-9._ -]+$/u),
      content_base64: z.string().min(4).max(11184812),
      content_type: z.string().max(100).optional(),
      caption: z.string().max(1024).optional(),
      message_thread_id: z.number().int().positive().optional(),
      reply_parameters: replyParametersSchema.optional(),
      reply_markup: replyMarkupSchema.optional(),
    }),
    async handler(env, auth, args, fetchFn) {
      let binary;
      try { binary = atob(args.content_base64); }
      catch { return errorResult("content_base64 must be valid base64."); }
      if (binary.length > 8 * 1024 * 1024) return errorResult("Uploads are limited to 8 MiB.");
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const fields = { chat_id: args.chat_id };
      for (const key of ["caption", "message_thread_id", "reply_parameters", "reply_markup"]) {
        if (args[key] !== undefined) fields[key] = args[key];
      }
      try {
        const message = await telegramUpload(env, "sendDocument", fields, {
          bytes, filename: args.filename, contentType: args.content_type,
        }, fetchFn);
        return textResult("Document uploaded and sent successfully. Message ID: " + message.message_id);
      } catch (error) { return errorResult("Document upload failed: " + error.message); }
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
      reply_markup: inlineKeyboardSchema.optional(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      const validationError = validateTelegramText(args.text);
      if (validationError) return errorResult(validationError);
      const payload = { chat_id: args.chat_id, message_id: args.message_id, text: args.text };
      if (args.reply_markup) payload.reply_markup = args.reply_markup;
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
    name: "unpin_message",
    scope: "telegram:manage",
    description: "Unpin one specific message in a chat (unpinChatMessage). A message_id is required so this tool never unpins every message. Requires confirm: true.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
      confirm: z.boolean(),
    }),
    async handler(env, auth, args, fetchFn) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      try {
        await telegramRequest(env, "unpinChatMessage", {
          chat_id: args.chat_id,
          message_id: args.message_id,
        }, fetchFn);
        return textResult("Message unpinned successfully.");
      } catch (error) {
        return errorResult("Message was not unpinned: " + error.message);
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
    version: env.APP_VERSION ?? "2.1.0",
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
