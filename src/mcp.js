// Protected MCP tools. Every tool declares its required OAuth scope and
// the scope is enforced here, at the handler boundary, on every call.
// Tool handlers never see raw tokens; they receive the validated grant
// context. Destructive and administrative tools require confirm: true.
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { telegramRequest, telegramUpload, telegramDownload, validateFileId, decodeBase64Upload, MAX_UPLOAD_BASE64_LENGTH } from "./telegram.js";
import { validateRichMessageHtml, validateTelegramCaption, validateTelegramText } from "./validation.js";
import { hasScope } from "./oauth.js";
import { nowSeconds } from "./db.js";
import { checkRateLimit, listChats, listContacts, listPendingCallbackQueries, markCallbackQueryAnswered, listArchivedMessages, getTelegramMessage, findTelegramMessageByFileId, listTelegramMessageVersions, findObservedUsername, getTelegramAdmin } from "./store.js";
import { createMessageReview } from "./message-review.js";
import { fetchPublicChannelPosts } from "./public-channel.js";
import { TOOL_GUIDANCE } from "./tool-guidance.js";
import {
  PAYMENT_RESPONSE_REQUIRED_UPDATE_TYPES,
  SUPPORTED_TYPES,
} from "./telegram-update-types.js";

const chatIdSchema = z.string().regex(/^-?\d{1,20}$/u, "chat_id must be a numeric Telegram user or chat ID.");
const chatTargetSchema = z.string().refine((value) => /^-?\d{1,20}$/u.test(value) || /^@[A-Za-z0-9_]{5,32}$/u.test(value), "chat_id must be a numeric ID or public channel/supergroup @username.");

const captionSchema = z.string().min(1).refine(
  (value) => Array.from(value).length <= 1024,
  "caption must not exceed Telegram's 1024-character limit.",
);
const messageEntitySchema = z.object({
  type: z.string().min(1).max(64),
  offset: z.number().int().min(0),
  length: z.number().int().positive(),
}).passthrough();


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

async function resolveDestinationChatId(db, requestedChatId) {
  if (requestedChatId !== undefined) return { chatId: requestedChatId };
  try {
    const admin = await getTelegramAdmin(db);
    const chatId = admin?.chat_id === undefined ? "" : String(admin.chat_id);
    if (!/^-?\d{1,20}$/u.test(chatId)) {
      return { error: "No Telegram admin is configured. Start the bot in a private chat with /start before sending without chat_id." };
    }
    return { chatId };
  } catch {
    return { error: "Could not resolve the registered Telegram admin destination." };
  }
}

const uploadBase64Schema = z.string().min(4).max(MAX_UPLOAD_BASE64_LENGTH);
const uploadFilenameSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9._ -]+$/u);
const uploadContentTypeSchema = z.string().min(1).max(100)
  .regex(/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/u)
  .transform((value) => value.toLowerCase());
function mediaUploadMimeAllowed(kind, contentType) {
  const allowed = {
    animation: ["image/gif", "video/mp4"],
    sticker: ["image/webp", "application/x-tgsticker", "video/webm"],
  };
  return allowed[kind]?.includes(contentType) ?? false;
}

function richMediaUploadMimeAllowed(kind, contentType) {
  const allowed = {
    photo: ["image/jpeg", "image/png", "image/webp"],
    video: ["video/mp4"],
    audio: ["audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/flac", "audio/aac"],
    animation: ["image/gif", "video/mp4"],
    voice: ["audio/ogg", "audio/mpeg", "audio/mp4"],
  };
  if (kind === "document") return true;
  return allowed[kind]?.includes(contentType) ?? false;
}

function richMediaPreviewable(kind, contentType) {
  if (kind === "photo" || kind === "sticker") return ["image/jpeg", "image/png", "image/webp"].includes(contentType);
  if (kind === "video") return contentType === "video/mp4";
  if (kind === "animation") return ["image/gif", "video/mp4"].includes(contentType);
  return false;
}

function fileIdTool(name, method, field, description, allowCaption = true, allowUpload = false) {
  const schema = z.object({
    chat_id: chatIdSchema.optional(),
    [field]: z.string().min(1).max(1024).optional(),
    file_id: z.string().min(1).max(1024).optional(),
    caption: allowCaption ? z.string().max(1024).optional() : z.never().optional(),
    ...threadOptions,
  });
  const inputSchema = allowUpload
    ? schema.extend({
        filename: uploadFilenameSchema.optional(),
        content_base64: uploadBase64Schema.optional(),
        content_type: uploadContentTypeSchema.optional(),
      }).superRefine((value, ctx) => {
        const sources = [value[field], value.file_id, value.content_base64].filter((item) => item !== undefined);
        if (sources.length !== 1) ctx.addIssue({ code: "custom", message: "Provide exactly one Telegram file_id or base64 upload." });
        if (value.content_base64 !== undefined) {
          if (!value.filename) ctx.addIssue({ code: "custom", path: ["filename"], message: "filename is required for an upload." });
          if (!value.content_type) ctx.addIssue({ code: "custom", path: ["content_type"], message: "content_type is required for an upload." });
          else if (!mediaUploadMimeAllowed(field, value.content_type)) {
            ctx.addIssue({ code: "custom", path: ["content_type"], message: "Unsupported content_type for this media kind." });
          }
        } else if (value.filename !== undefined || value.content_type !== undefined) {
          ctx.addIssue({ code: "custom", message: "filename and content_type are only valid with content_base64." });
        }
      })
    : schema.refine((value) => Boolean(value[field] || value.file_id), { message: "Provide the media field or file_id." })
      .refine((value) => !(value[field] && value.file_id), { message: "Provide either the media field or file_id, not both." });
  return {
    name,
    scope: "telegram:send",
    description,
    inputSchema,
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
    chat_id: chatIdSchema.optional(),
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

async function createReviewResult(env, auth, context, action, scope, telegram, preview, edit = null) {
  if (!context?.origin) return errorResult("A review origin is not available; no Telegram operation was executed.");
  try {
    const review = await createMessageReview(env, auth, context.origin, action, scope, telegram, preview, edit);
    return textResult(JSON.stringify(review));
  } catch (error) {
    return errorResult("Could not create the message review: " + error.message);
  }
}

function archivedPreview(row) {
  let content = {};
  try { content = JSON.parse(row.content_json); } catch {}
  return {
    kind: "text",
    text: row.text ?? row.caption ?? "(پیام رسانه‌ای بدون متن)",
    media: row.media_type ? [{ type: row.media_type, file_id: row.file_id ?? "", label: "پیام اصلی" }] : [],
    reply_markup: content.reply_markup ?? null,
    original_content: content,
  };
}

async function proposeEdit(env, auth, context, args, field, method) {
  const row = await getTelegramMessage(env.DB, args.chat_id, args.message_id);
  if (!row) return errorResult("This message is not in the local archive. Safe editing preview requires a stored original message; the Bot API cannot fetch arbitrary message history.");
  const newValue = field === "text" ? args.text : args.caption;
  const payload = {
    chat_id: args.chat_id, message_id: args.message_id,
    [field]: newValue,
    ...(args.parse_mode ? { parse_mode: args.parse_mode } : {}),
    ...(args.reply_markup ? { reply_markup: args.reply_markup } : {}),
  };
  let originalContent = {};
  try { originalContent = JSON.parse(row.content_json); } catch {}
  const proposedReplyMarkup = args.reply_markup !== undefined
    ? args.reply_markup
    : originalContent.reply_markup ?? null;
  return createReviewResult(env, auth, context, method, "telegram:manage",
    { method, payload },
    { kind: "text", text: String(newValue ?? ""), media: row.media_type ? [{ type: row.media_type, file_id: row.file_id ?? "", label: "رسانهٔ پیام" }] : [], reply_markup: proposedReplyMarkup },
    { chat_id: args.chat_id, message_id: args.message_id, field,
      original_text: row.text, original_caption: row.caption,
      original_reply_markup: originalContent.reply_markup ?? null,
      new_value: newValue, original_content_json: row.content_json });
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

async function sendMedia(env, auth, args, method, mediaField, fetchFn, context = {}) {
  const fileError = validateFileId(args[mediaField]);
  if (fileError) return errorResult(fileError);
  const destination = await resolveDestinationChatId(env.DB, args.chat_id);
  if (destination.error) return errorResult(destination.error);
  const payload = appendMessageOptions({ chat_id: destination.chatId, [mediaField]: args[mediaField] }, args);
  if (args.caption) {
    const captionError = validateTelegramCaption(args.caption);
    if (captionError) return errorResult(captionError);
    payload.caption = args.caption;
  }
  const kind = mediaField === "photo" ? "photo" : mediaField === "video" ? "video" : mediaField === "animation" ? "GIF/animation" : mediaField;
  return createReviewResult(env, auth, context, "send_" + mediaField, "telegram:send",
    { method, payload },
    { kind: "text", text: args.caption ?? "", media: [{ type: mediaField, label: kind, file_id: args[mediaField] }], ...(args.reply_markup !== undefined ? { reply_markup: args.reply_markup } : {}) });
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
    name: "get_admin_info",
    scope: "telegram:read",
    description: "Read the Telegram admin registered by the first private /start and identify the default destination used by send tools. Does not call Telegram or send messages.",
    inputSchema: z.object({}),
    async handler(env) {
      try {
        const admin = await getTelegramAdmin(env.DB);
        if (!admin?.chat_id) {
          return textResult(JSON.stringify({ configured: false, admin: null, default_destination: null }));
        }
        const chatId = String(admin.chat_id);
        return textResult(JSON.stringify({
          configured: true,
          admin: { user_id: String(admin.user_id), chat_id: chatId },
          default_destination: { chat_id: chatId, type: "private" },
        }));
      } catch {
        return errorResult("Could not read the registered Telegram admin.");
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
    inputSchema: z.object({ chat_id: chatTargetSchema }),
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
    name: "list_archived_messages",
    scope: "telegram:read",
    description: "List messages observed by this bot webhook or sent through this MCP server in one numeric chat. Results are limited to the 30-day local archive; this is not Telegram chat-history access.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).max(10000).optional(),
    }),
    async handler(env, auth, args) {
      const limit = args.limit ?? 50;
      const offset = args.offset ?? 0;
      const rows = await listArchivedMessages(env.DB, args.chat_id, limit + 1, offset);
      const hasMore = rows.length > limit;
      const messages = hasMore ? rows.slice(0, limit) : rows;
      return textResult(JSON.stringify({
        chat_id: args.chat_id,
        messages,
        limit,
        offset,
        has_more: hasMore,
        next_offset: hasMore ? offset + messages.length : null,
      }));
    },
  },
  {
    name: "get_archived_message",
    scope: "telegram:read",
    description: "Read a message previously observed by this bot webhook or sent through this MCP server. Only messages in the 30-day local archive are available; Telegram has no general arbitrary chat history method.",
    inputSchema: z.object({ chat_id: chatIdSchema, message_id: z.number().int().positive() }),
    async handler(env, auth, args) {
      const row = await getTelegramMessage(env.DB,args.chat_id,args.message_id);
      if (!row) return errorResult("Message not found in the local 30-day archive.");
      return textResult(JSON.stringify({
        chat_id:row.chat_id,message_id:row.message_id,text:row.text,caption:row.caption,
        media_type:row.media_type,file_id:row.file_id,file_unique_id:row.file_unique_id,
        revision:row.revision,source:row.source,updated_at:row.updated_at,
        content:JSON.parse(row.content_json),
      }));
    },
  },
  {
    name: "find_archived_message_by_file_id",
    scope: "telegram:read",
    description: "Find the latest locally archived message whose retained history referenced this Telegram media file_id, including IDs seen in earlier revisions. A file_id identifies media, not a message; the lookup result returns the latest archived message state.",
    inputSchema: z.object({ file_id: z.string().min(1).max(1024) }),
    async handler(env, auth, args) {
      const row = await findTelegramMessageByFileId(env.DB,args.file_id);
      if (!row) return errorResult("No archived message references this file_id.");
      return textResult(JSON.stringify({
        chat_id:row.chat_id,message_id:row.message_id,text:row.text,caption:row.caption,
        media_type:row.media_type,revision:row.revision,source:row.source,
        content:JSON.parse(row.content_json),
      }));
    },
  },
  {
    name: "list_archived_message_versions",
    scope: "telegram:read",
    description: "List stored previous versions of one archived message. Pre-edit snapshots are retained for 30 days.",
    inputSchema: z.object({
      chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    async handler(env, auth, args) {
      const rows = await listTelegramMessageVersions(env.DB,args.chat_id,args.message_id,args.limit??20);
      return textResult(JSON.stringify(rows.map((item)=>({
        revision:item.revision,snapshot_at:item.snapshot_at,expires_at:item.expires_at,
        content:JSON.parse(item.content_json),
      }))));
    },
  },
  {
    name: "resolve_username_to_id",
    scope: "telegram:read",
    description: "Resolve public channel/supergroup usernames via Telegram getChat or look up exact usernames already observed by this bot. Arbitrary user usernames cannot be resolved through Bot API.",
    inputSchema: z.object({
      username: z.string().trim().min(5).max(33).regex(/^@?[A-Za-z0-9_]{5,32}$/u),
    }),
    async handler(env, auth, args, fetchFn) {
      const username=args.username.replace(/^@/u,"");
      try {
        const chat=await telegramRequest(env,"getChat",{chat_id:"@"+username},fetchFn);
        return textResult(JSON.stringify({
          id:String(chat.id),type:chat.type,title:chat.title??null,
          username:chat.username??username,source:"telegram_getChat",
        }));
      } catch (error) {
        const description = String(error?.message ?? error);
        if (!/(?:chat|username) not found/iu.test(description)) {
          return errorResult(description || "Telegram getChat failed.");
        }
        const observed=await findObservedUsername(env.DB,username);
        if (!observed.length) return errorResult("Not found as a public channel/supergroup and not present in observed contacts. Telegram Bot API cannot resolve arbitrary user usernames.");
        return textResult(JSON.stringify(observed.map((item)=>({
          id:String(item.id),type:item.type,username:item.username,title:item.title,
          source:"observed_webhook",
        }))));
      }
    },
  },
  {
    name: "list_public_channel_posts",
    scope: "telegram:read",
    description: "Read recent text and public preview metadata from a public Telegram channel even if the bot is not a member. Uses t.me/s HTML preview, not Bot API; private channels and unavailable previews are not accessible. Returns direct post links.",
    inputSchema: z.object({
      channel_username: z.string().trim().min(5).max(32).regex(/^[A-Za-z0-9_]+$/u),
      limit: z.number().int().min(1).max(20).optional(),
      before_message_id: z.number().int().positive().optional(),
    }),
    async handler(env, auth, args, fetchFn = fetch) {
      try {
        return textResult(JSON.stringify(await fetchPublicChannelPosts(
          args.channel_username,{limit:args.limit??20,beforeMessageId:args.before_message_id},fetchFn
        )));
      } catch (error) { return errorResult("Public channel preview failed: "+error.message); }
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
    description: "Send a Telegram message. When chat_id is omitted, the server uses the registered admin's private chat. Provide a numeric chat_id only when the user explicitly selects another recipient, group or channel. Only send messages the user explicitly requests. Omit parse_mode for plain text; use valid Telegram HTML when parse_mode is HTML. For MCP callback buttons, use callback_data beginning with mcp:.",
    inputSchema: z.object({
      chat_id: chatIdSchema.optional(),
      text: z.string().min(1).max(4096),
      parse_mode: z.enum(["HTML"]).optional(),
      ...threadOptions,
    }),
    async handler(env, auth, args, fetchFn, context = {}) {
      const validationError = validateTelegramText(args.text);
      if (validationError) return errorResult(validationError);
      const destination = await resolveDestinationChatId(env.DB, args.chat_id);
      if (destination.error) return errorResult(destination.error);
      const payload = appendMessageOptions({ chat_id: destination.chatId, text: args.text }, args);
      if (args.parse_mode) payload.parse_mode = args.parse_mode;
      return createReviewResult(env, auth, context, "send_message", "telegram:send",
        { method: "sendMessage", payload },
        {
          kind: args.parse_mode === "HTML" ? "html" : "text",
          text: args.text,
          ...(args.parse_mode === "HTML" ? { html: args.text } : {}),
          ...(args.reply_markup !== undefined ? { reply_markup: args.reply_markup } : {}),
        });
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
      "The rich message limit is 32768 Unicode code points. Media items accept a Telegram file_id or a bounded base64 upload; upload bytes are retained only in the 20-minute review request and sent only after explicit approval by the registered Telegram admin in the bot chat. " +
      "When chat_id is omitted, the server uses the registered admin private chat. Supply a numeric chat_id only when the user explicitly selects another recipient, group or channel. Only send messages the user explicitly requests.",
    inputSchema: z.object({
      chat_id: chatIdSchema.optional(),
      html: z.string().min(1).max(65536),
      is_rtl: z.boolean().optional(),
      skip_entity_detection: z.boolean().optional(),
      media: z.array(z.object({
        id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
        type: z.enum(["photo","video","document","audio","animation","voice"]),
        file_id: z.string().min(1).max(1024).optional(),
        filename: uploadFilenameSchema.optional(),
        content_base64: uploadBase64Schema.optional(),
        content_type: uploadContentTypeSchema.optional(),
        caption: z.string().max(1024).optional(),
      })).max(10).superRefine((items, ctx) => {
        const ids = new Set();
        for (const [index, item] of items.entries()) {
          if (ids.has(item.id)) ctx.addIssue({ code: "custom", path: [index, "id"], message: "Media IDs must be unique." });
          ids.add(item.id);
          const hasFileId = item.file_id !== undefined;
          const hasUpload = item.content_base64 !== undefined;
          if (Number(hasFileId) + Number(hasUpload) !== 1) {
            ctx.addIssue({ code: "custom", path: [index], message: "Provide exactly one file_id or base64 upload for each media item." });
          }
          if (hasUpload) {
            if (!item.filename) ctx.addIssue({ code: "custom", path: [index, "filename"], message: "filename is required for an upload." });
            if (!item.content_type) ctx.addIssue({ code: "custom", path: [index, "content_type"], message: "content_type is required for an upload." });
            else if (!richMediaUploadMimeAllowed(item.type, item.content_type)) {
              ctx.addIssue({ code: "custom", path: [index, "content_type"], message: "Unsupported content_type for this rich media type." });
            }
          } else if (item.filename !== undefined || item.content_type !== undefined) {
            ctx.addIssue({ code: "custom", path: [index], message: "filename and content_type are only valid with content_base64." });
          }
        }
      }).optional(),
    }),
    async handler(env, auth, args, fetchFn, context = {}) {
      const validationError = validateRichMessageHtml(args.html);
      if (validationError) return errorResult(validationError);
      const destination = await resolveDestinationChatId(env.DB, args.chat_id);
      if (destination.error) return errorResult(destination.error);
      const richMessage = { html: args.html };
      if (args.is_rtl !== undefined) richMessage.is_rtl = args.is_rtl;
      if (args.skip_entity_detection !== undefined) richMessage.skip_entity_detection = args.skip_entity_detection;
      const uploads = [];
      const previewMedia = [];
      let totalUploadBytes = 0;
      if (args.media?.length) {
        for (const item of args.media) {
          if (item.content_base64 !== undefined) {
            let bytes;
            try { bytes = decodeBase64Upload(item.content_base64); }
            catch (error) { return errorResult(error.message); }
            totalUploadBytes += bytes.byteLength;
            if (totalUploadBytes > 8 * 1024 * 1024) return errorResult("All files in one Rich Message are limited to 8 MiB combined.");
          } else {
            const fileError = validateFileId(item.file_id);
            if (fileError) return errorResult(fileError);
          }
        }
        richMessage.media = args.media.map((item) => {
          let mediaValue = item.file_id;
          if (item.content_base64 !== undefined) {
            const field = "rich_" + item.id;
            const uploadIndex = uploads.length;
            mediaValue = "attach://" + field;
            uploads.push({
              field, filename: item.filename, content_type: item.content_type,
              content_base64: item.content_base64,
            });
            previewMedia.push({
              type: item.type, label: item.filename,
              upload_index: uploadIndex, upload_field: field,
              previewable: richMediaPreviewable(item.type, item.content_type),
              preview_as: item.content_type === "image/gif" ? "image" : undefined,
            });
          } else {
            previewMedia.push({ type: item.type, label: item.id, file_id: item.file_id });
          }
          return {
            id: item.id,
            media: {
              type: item.type === "voice" ? "voice_note" : item.type,
              media: mediaValue,
              ...(item.caption ? { caption: item.caption } : {}),
            },
          };
        });
      }
      return createReviewResult(env, auth, context, "send_rich_message", "telegram:send",
        {
          method: "sendRichMessage",
          payload: { chat_id: destination.chatId, rich_message: richMessage },
          ...(uploads.length ? { uploads } : {}),
        },
        { kind: "rich", html: args.html, media: previewMedia });
    },
  },
  {
    name: "send_photo",
    scope: "telegram:send",
    description: "Send a photo by Telegram file_id (sendPhoto). If chat_id is omitted, the registered admin's private chat is used. URLs are not accepted. Only send media the user explicitly requests.",
    inputSchema: mediaInputSchema("photo"),
    async handler(env, auth, args, fetchFn, context = {}) {
      return sendMedia(env, auth, {
        ...args,
        photo: args.photo ?? args.file_id,
      }, "sendPhoto", "photo", fetchFn, context);
    },
  },
  {
    name: "send_video",
    scope: "telegram:send",
    description: "Send a video by Telegram file_id (sendVideo). If chat_id is omitted, the registered admin's private chat is used. URLs are not accepted. Only send media the user explicitly requests.",
    inputSchema: mediaInputSchema("video"),
    async handler(env, auth, args, fetchFn, context = {}) {
      return sendMedia(env, auth, {
        ...args,
        video: args.video ?? args.file_id,
      }, "sendVideo", "video", fetchFn, context);
    },
  },
  {
    name: "send_document",
    scope: "telegram:send",
    description: "Send a document by Telegram file_id (sendDocument). If chat_id is omitted, the registered admin's private chat is used. URLs are not accepted. Only send files the user explicitly requests.",
    inputSchema: mediaInputSchema("document"),
    async handler(env, auth, args, fetchFn, context = {}) {
      return sendMedia(env, auth, {
        ...args,
        document: args.document ?? args.file_id,
      }, "sendDocument", "document", fetchFn, context);
    },
  },
  {
    name: "send_location",
    scope: "telegram:send",
    description: "Send a location. If chat_id is omitted, the registered admin private chat is the default. Latitude must be between -90 and 90; longitude between -180 and 180.",
    inputSchema: z.object({
      chat_id: chatIdSchema.optional(),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      ...threadOptions,
    }),
    async handler(env, auth, args, fetchFn, context = {}) {
      const destination = await resolveDestinationChatId(env.DB, args.chat_id);
      if (destination.error) return errorResult(destination.error);
      const payload = {
        chat_id: destination.chatId, latitude: args.latitude, longitude: args.longitude,
        ...Object.fromEntries(["message_thread_id", "reply_parameters", "reply_markup"].filter((key) => args[key] !== undefined).map((key) => [key, args[key]])),
      };
      return createReviewResult(env, auth, context, "send_location", "telegram:send",
        { method: "sendLocation", payload },
        { kind: "text", text: "📍 موقعیت: " + args.latitude + ", " + args.longitude, ...(args.reply_markup !== undefined ? { reply_markup: args.reply_markup } : {}) });
    },
  },
  {
    name: "send_poll",
    scope: "telegram:send",
    description: "Send a poll. If chat_id is omitted, the registered admin private chat is the default. The question is 1-300 characters; provide 2-10 options of 1-100 characters each.",
    inputSchema: z.object({
      chat_id: chatIdSchema.optional(),
      question: z.string().min(1).max(300),
      options: z.array(z.string().min(1).max(100)).min(2).max(10),
      ...threadOptions,
    }),
    async handler(env, auth, args, fetchFn, context = {}) {
      const destination = await resolveDestinationChatId(env.DB, args.chat_id);
      if (destination.error) return errorResult(destination.error);
      const payload = {
        chat_id: destination.chatId, question: args.question, options: args.options,
        ...Object.fromEntries(["message_thread_id", "reply_parameters", "reply_markup"].filter((key) => args[key] !== undefined).map((key) => [key, args[key]])),
      };
      return createReviewResult(env, auth, context, "send_poll", "telegram:send",
        { method: "sendPoll", payload },
        { kind: "text", text: args.question + "\n" + args.options.map((item,index)=>(index+1)+". "+item).join("\n"), ...(args.reply_markup !== undefined ? { reply_markup: args.reply_markup } : {}) });
    },
  },
  {
    name: "forward_message",
    scope: "telegram:send",
    description: "Forward an archived message. from_chat_id and message_id identify the source and remain required; destination chat_id may be omitted to use the registered admin private chat.",
    inputSchema: z.object({
      chat_id: chatIdSchema.optional(),
      from_chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
      message_thread_id: z.number().int().positive().optional(),
    }),
    async handler(env, auth, args, fetchFn, context = {}) {
      const original = await getTelegramMessage(env.DB,args.from_chat_id,args.message_id);
      if (!original) return errorResult("The source message is not in the local archive, so a safe forwarding preview cannot be generated.");
      const preview = archivedPreview(original);
      const destination = await resolveDestinationChatId(env.DB, args.chat_id);
      if (destination.error) return errorResult(destination.error);
      return createReviewResult(env,auth,context,"forward_message","telegram:send",
        {method:"forwardMessage",payload:{ ...args, chat_id: destination.chatId }},
        {...preview,text:"Forward from "+args.from_chat_id+"\n"+preview.text});
    },
  },

  ...["audio","voice","animation","sticker"].map((kind) => {
    const allowUpload = kind === "animation" || kind === "sticker";
    const sourceDescription = allowUpload
      ? "by reusable file_id or a bounded base64 upload. Upload bytes are held in the D1 review record for the 20-minute approval window."
      : "by reusable file_id only; this tool does not accept content_base64 uploads.";
    return fileIdTool("send_" + kind, "send" + kind[0].toUpperCase() + kind.slice(1), kind,
      "Create a Telegram send preview for " + kind + " " + sourceDescription + " Final execution requires explicit approval by the registered Telegram admin in the bot chat; the browser page only requests that decision.",
      kind !== "sticker", allowUpload);
  }).map((tool) => ({ ...tool, handler: async (env, auth, args, fetchFn, context = {}) => {
    const field = tool.name.slice(5);
    const method = "send" + field[0].toUpperCase() + field.slice(1);
    const destination = await resolveDestinationChatId(env.DB, args.chat_id);
    if (destination.error) return errorResult(destination.error);
    if (args.content_base64 !== undefined) {
      try { decodeBase64Upload(args.content_base64); }
      catch (error) { return errorResult(error.message); }
      const upload = {
        field, filename: args.filename, content_type: args.content_type,
        content_base64: args.content_base64,
      };
      const payload = appendMessageOptions({ chat_id: destination.chatId, [field]: "attach://" + field }, args);
      if (args.caption) payload.caption = args.caption;
      return createReviewResult(env, auth, context, tool.name, "telegram:send",
        { method, payload, uploads: [upload] },
        { kind: "text", text: args.caption ?? "", media: [{
          type: field, label: args.filename, upload_index: 0, upload_field: field,
          previewable: richMediaPreviewable(field, args.content_type),
          preview_as: args.content_type === "image/gif" ? "image" : undefined,
        }], ...(args.reply_markup !== undefined ? { reply_markup: args.reply_markup } : {}) });
    }
    const mediaId = args[field] ?? args.file_id;
    const fileError = validateFileId(mediaId);
    if (fileError) return errorResult(fileError);
    const payload = appendMessageOptions({ chat_id: destination.chatId, [field]: mediaId }, args);
    if (args.caption) payload.caption = args.caption;
    return createReviewResult(env, auth, context, tool.name, "telegram:send",
      { method, payload },
      { kind: "text", text: args.caption ?? "", media: [{ type: field, file_id: mediaId }], ...(args.reply_markup !== undefined ? { reply_markup: args.reply_markup } : {}) });
  }})),
  {
    name: "send_media_group",
    scope: "telegram:send",
    description: "Send an album of 2-10 existing Telegram file_ids. Each item must be photo, video, document or audio; document/audio albums must contain only that same type. Uploads and URLs are not accepted in albums.",
    inputSchema: z.object({
      chat_id: chatIdSchema.optional(),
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
    async handler(env, auth, args, fetchFn, context = {}) {
      for (const item of args.media) {
        const error = validateFileId(item.media);
        if (error) return errorResult(error);
        if (item.caption !== undefined) {
          const captionError = validateTelegramCaption(item.caption);
          if (captionError) return errorResult(captionError);
        }
      }
      const destination = await resolveDestinationChatId(env.DB, args.chat_id);
      if (destination.error) return errorResult(destination.error);
      const payload = appendMessageOptions({ chat_id: destination.chatId, media: args.media }, args);
      return createReviewResult(env, auth, context, "send_media_group", "telegram:send",
        { method: "sendMediaGroup", payload },
        { kind: "text", text: "پیش‌نمایش آلبوم", media: args.media.map((item) => ({ type: item.type, file_id: item.media, label: item.caption ?? "" })), ...(args.reply_markup !== undefined ? { reply_markup: args.reply_markup } : {}) });
    },
  },
  {
    name: "copy_message",
    scope: "telegram:send",
    description: "Copy an archived message without forward attribution. from_chat_id and message_id identify the source and remain required; chat_id defaults to the registered admin private chat. A replacement caption may use either parse_mode or caption_entities, and an optional inline keyboard may be supplied.",
    inputSchema: z.object({
      chat_id: chatIdSchema.optional(),
      from_chat_id: chatIdSchema,
      message_id: z.number().int().positive(),
      caption: z.string().refine(
        (value) => Array.from(value).length <= 1024,
        "caption must not exceed Telegram's 1024-character limit.",
      ).optional(),
      parse_mode: z.enum(["HTML"]).optional(),
      caption_entities: z.array(messageEntitySchema).optional(),
      show_caption_above_media: z.boolean().optional(),
      reply_markup: inlineKeyboardSchema.optional(),
      message_thread_id: z.number().int().positive().optional(),
    }).superRefine((args, ctx) => {
      if (args.parse_mode && args.caption_entities !== undefined) {
        ctx.addIssue({code:"custom",path:["caption_entities"],message:"Use parse_mode or caption_entities, not both."});
      }
      if (args.caption_entities !== undefined && args.caption === undefined) {
        ctx.addIssue({code:"custom",path:["caption_entities"],message:"caption_entities requires a replacement caption."});
      }
    }),
    async handler(env, auth, args, fetchFn, context = {}) {
      const original = await getTelegramMessage(env.DB,args.from_chat_id,args.message_id);
      if (!original) return errorResult("The source message is not in the local archive, so a safe copy preview cannot be generated.");
      const preview = archivedPreview(original);
      const destination = await resolveDestinationChatId(env.DB, args.chat_id);
      if (destination.error) return errorResult(destination.error);
      return createReviewResult(env,auth,context,"copy_message","telegram:send",
        {method:"copyMessage",payload:{ ...args, chat_id: destination.chatId },
          archive_source:{content:JSON.parse(original.content_json)}},
        {...preview,text:args.caption??preview.text,reply_markup:args.reply_markup??null});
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
    async handler(env, auth, args, fetchFn, context = {}) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      return proposeEdit(env,auth,context,args,"caption","editMessageCaption");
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
    async handler(env, auth, args, fetchFn, context = {}) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      const row = await getTelegramMessage(env.DB,args.chat_id,args.message_id);
      if (!row) return errorResult("This message is not in the local archive, so a safe keyboard edit preview cannot be generated.");
      const payload = {chat_id:args.chat_id,message_id:args.message_id};
      if (args.reply_markup !== undefined) payload.reply_markup=args.reply_markup;
      const preview = archivedPreview(row);
      const originalReplyMarkup = preview.original_content?.reply_markup ?? null;
      const proposedReplyMarkup = args.reply_markup !== undefined
        ? args.reply_markup
        : originalReplyMarkup;
      return createReviewResult(env, auth, context, "edit_message_reply_markup", "telegram:manage",
        { method: "editMessageReplyMarkup", payload },
        { ...preview, text: preview.text + "\n[Inline keyboard changes]", reply_markup: proposedReplyMarkup },
        {
          chat_id: args.chat_id,
          message_id: args.message_id,
          field: "markup",
          original_text: row.text ?? row.caption ?? "(پیام بدون متن)",
          original_caption: row.caption,
          original_reply_markup: originalReplyMarkup,
          original_content_json: row.content_json,
          new_value: proposedReplyMarkup,
        });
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
    description: "Upload a new document using base64 content and multipart/form-data. Maximum 8 MiB. The bytes are stored temporarily in the D1 review record during the 20-minute approval window and are sent to Telegram only after browser approval; expired review rows are removed by scheduled cleanup.",
    inputSchema: z.object({
      chat_id: chatIdSchema.optional(),
      filename: z.string().min(1).max(128).regex(/^[A-Za-z0-9._ -]+$/u),
      content_base64: uploadBase64Schema,
      content_type: z.string().max(100).optional(),
      caption: z.string().max(1024).optional(),
      message_thread_id: z.number().int().positive().optional(),
      reply_parameters: replyParametersSchema.optional(),
      reply_markup: replyMarkupSchema.optional(),
    }),
    async handler(env, auth, args, fetchFn, context = {}) {
      try { decodeBase64Upload(args.content_base64); }
      catch (error) { return errorResult(error.message); }
      const destination = await resolveDestinationChatId(env.DB, args.chat_id);
      if (destination.error) return errorResult(destination.error);
      const fields = { chat_id: destination.chatId };
      for (const key of ["caption", "message_thread_id", "reply_parameters", "reply_markup"]) {
        if (args[key] !== undefined) fields[key] = args[key];
      }
      return createReviewResult(env, auth, context, "upload_document", "telegram:send",
        {
          method: "sendDocument", payload: fields,
          uploads: [{ field: "document", filename: args.filename, content_base64: args.content_base64, content_type: args.content_type ?? "application/octet-stream" }],
        },
        { kind: "text", text: args.caption ?? "فایل سند", media: [{ type: "document", label: args.filename, upload_index: 0, upload_field: "document" }] });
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
    async handler(env, auth, args, fetchFn, context = {}) {
      const confirmError = requireConfirm(args);
      if (confirmError) return errorResult(confirmError);
      const validationError = validateTelegramText(args.text);
      if (validationError) return errorResult(validationError);
      return proposeEdit(env,auth,context,args,"text","editMessageText");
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
    description: "Set the Telegram webhook URL (setWebhook). Requires confirm: true. The URL must be HTTPS and must point at this Worker's /webhook/telegram route. By default, all update types supported by this Worker are enabled. Unsupported and payment-query update types are rejected because this MCP does not implement their handlers. The webhook secret is configured as a Worker secret and is never returned by any tool.",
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
      const allowedUpdates = args.allowed_updates ?? [...SUPPORTED_TYPES];
      const unsupportedUpdates = allowedUpdates.filter((type) =>
        !SUPPORTED_TYPES.has(type) || PAYMENT_RESPONSE_REQUIRED_UPDATE_TYPES.has(type));
      if (unsupportedUpdates.length) {
        return errorResult("Unsupported Telegram update types are not accepted: " + unsupportedUpdates.join(", "));
      }
      const payload = { url: args.url, secret_token: env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: allowedUpdates };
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
      { description: [def.description, TOOL_GUIDANCE[def.name]].filter(Boolean).join("\n\nAgent usage guide:\n"), inputSchema: def.inputSchema },
      async (args) => executeTool(def.name, env, auth, args, fetchFn, options),
    );
  }
  return server;
}
