// Telegram webhook receiver. The secret-token header is validated
// before parsing. Updates use a recoverable D1 processing lease so a failure
// after the initial insert does not permanently suppress Telegram retries.
import { sha256Hex, timingSafeEqual } from "./crypto.js";
import { nowSeconds } from "./db.js";
import { errorResponse, jsonResponse, readBodyBytes } from "./http.js";
import { handleBotUpdate } from "./bot.js";
import { telegramRequest } from "./telegram.js";
import {
  claimTelegramUpdate, completeTelegramUpdate, failTelegramUpdate,
  getTelegramUpdate, insertTelegramUpdate, logWebhookUpdate, recordCallbackQuery,
  upsertChat, upsertContact, upsertTelegramMessage,
} from "./store.js";

export const MAX_WEBHOOK_BYTES = 256 * 1024;
export const ARCHIVE_UPDATE_TYPES = [
  "message", "edited_message", "channel_post", "edited_channel_post",
  "business_message", "edited_business_message", "guest_message",
  "callback_query",
];
export const SUPPORTED_TYPES = new Set([
  "message", "edited_message", "channel_post", "edited_channel_post",
  "business_connection", "business_message", "edited_business_message",
  "deleted_business_messages", "guest_message", "message_reaction",
  "message_reaction_count", "inline_query", "chosen_inline_result",
  "callback_query", "widget_query", "shared_widget_query",
  "shipping_query", "pre_checkout_query",
  "purchased_paid_media", "poll", "poll_answer", "my_chat_member",
  "chat_member", "chat_join_request", "chat_boost", "removed_chat_boost",
  "managed_bot", "subscription", "stopped_message_generation",
]);

function updateType(update) {
  for (const key of SUPPORTED_TYPES) {
    if (update[key] !== undefined && update[key] !== null) return key;
  }
  return Object.keys(update).find((key) => key !== "update_id") ?? "unknown";
}

function extractChatAndUsers(update) {
  let chat = update.chat && typeof update.chat === "object" ? update.chat : null;
  const users = [];
  const seen = new Set();
  const addUser = (user) => {
    if (!user || typeof user !== "object" || user.id === undefined) return;
    const id = String(user.id);
    if (!seen.has(id)) { seen.add(id); users.push(user); }
  };
  addUser(update.from);
  for (const value of Object.values(update)) {
    if (!value || typeof value !== "object") continue;
    if (value.chat && typeof value.chat === "object") chat = value.chat;
    if (value.message?.chat && typeof value.message.chat === "object") chat = value.message.chat;
    addUser(value.from);
    addUser(value.user);
    addUser(value.new_chat_member?.user);
    addUser(value.old_chat_member?.user);
    addUser(value.member?.user);
    addUser(value.message?.from);
  }
  return { chat, users };
}

async function persistUser(db, user, now) {
  await upsertContact(db, {
    userId: String(user.id),
    firstName: typeof user.first_name === "string" ? user.first_name : null,
    lastName: typeof user.last_name === "string" ? user.last_name : null,
    username: typeof user.username === "string" ? user.username : null,
    source: "webhook",
  }, now);
}


export async function handleWebhookSetup(request, env) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
  }
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    return errorResponse("server_error", 503, "Telegram bot secrets are not configured.");
  }

  const supplied = request.headers.get("x-telegram-setup-secret") ?? "";
  const suppliedHash = await sha256Hex(supplied);
  const expectedHash = await sha256Hex(env.TELEGRAM_WEBHOOK_SECRET);
  if (!supplied || !timingSafeEqual(suppliedHash, expectedHash)) {
    return errorResponse("unauthorized", 401, "Invalid setup secret.");
  }

  const webhookUrl = new URL("/webhook/telegram", request.url).toString();
  const fetchFn = env.__telegramFetch ?? fetch;
  try {
    const previousInfo = await telegramRequest(env, "getWebhookInfo", {}, fetchFn);
    const previousUpdates = Array.isArray(previousInfo?.allowed_updates)
      ? previousInfo.allowed_updates
      : [];
    const allowedUpdates = [...new Set([
      ...previousUpdates,
      ...SUPPORTED_TYPES,
    ])];
    await telegramRequest(env, "setWebhook", {
      url: webhookUrl,
      secret_token: env.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: allowedUpdates,
      drop_pending_updates: false,
    }, fetchFn);
    const info = await telegramRequest(env, "getWebhookInfo", {}, fetchFn);
    const actualUpdates = Array.isArray(info?.allowed_updates) ? info.allowed_updates : [];
    if (info?.url !== webhookUrl ||
        !allowedUpdates.every((item) => actualUpdates.includes(item))) {
      throw new Error("Telegram did not retain the expected webhook configuration.");
    }
    return jsonResponse({
      ok: true,
      webhook_url: webhookUrl,
      allowed_updates: actualUpdates,
    });
  } catch (error) {
    const description = String(error?.message ?? "Telegram webhook configuration failed.").slice(0, 240);
    return errorResponse("server_error", 502, description);
  }
}


function messageArchiveRecord(message) {
  if (!message?.chat || !Number.isInteger(message.message_id)) return null;
  const mediaTypes = ["video", "animation", "document", "audio", "voice", "video_note", "sticker"];
  let mediaType = null;
  let media = null;
  let mediaItems = [];
  if (Array.isArray(message.photo) && message.photo.length) {
    mediaType = "photo";
    mediaItems = message.photo.map((item) => ({ type: "photo", ...serializeMedia(item) }));
    media = message.photo.reduce((largest, item) => {
      if (!largest) return item;
      const score = (value) => Number(value.file_size ?? 0) ||
        (Number(value.width ?? 0) * Number(value.height ?? 0));
      return score(item) > score(largest) ? item : largest;
    }, null);
  } else {
    for (const key of mediaTypes) {
      if (message[key] && typeof message[key] === "object") {
        mediaType = key;
        media = message[key];
        mediaItems = [{ type: key, ...serializeMedia(media) }];
        break;
      }
    }
  }
  const mediaSnapshot = media ? { ...serializeMedia(media), type: mediaType } : null;
  const content = {
    message_id: message.message_id,
    chat: {
      id: message.chat.id,
      type: message.chat.type ?? null,
      username: message.chat.username ?? null,
      title: message.chat.title ?? null,
    },
    date: message.date ?? null,
    edit_date: message.edit_date ?? null,
    text: message.text ?? null,
    caption: message.caption ?? null,
    entities: message.entities ?? null,
    caption_entities: message.caption_entities ?? null,
    media_group_id: message.media_group_id ?? null,
    media_type: mediaType,
    media: mediaSnapshot,
    media_items: mediaItems,
    reply_markup: message.reply_markup ?? null,
    from: message.from ? {
      id: message.from.id ?? null,
      username: message.from.username ?? null,
    } : null,
  };
  return {
    chat_id: String(message.chat.id),
    message_id: message.message_id,
    chat_type: message.chat.type ?? null,
    message_date: message.date ?? null,
    edit_date: message.edit_date ?? null,
    from_user_id: message.from?.id !== undefined ? String(message.from.id) : null,
    text: typeof message.text === "string" ? message.text : null,
    caption: typeof message.caption === "string" ? message.caption : null,
    content,
    file_id: media?.file_id ?? null,
    file_unique_id: media?.file_unique_id ?? null,
    media_type: mediaType,
  };
}

function serializeMedia(media) {
  return {
    file_id: media?.file_id ?? null,
    file_unique_id: media?.file_unique_id ?? null,
    file_size: media?.file_size ?? null,
    width: media?.width ?? null,
    height: media?.height ?? null,
    duration: media?.duration ?? null,
    mime_type: media?.mime_type ?? null,
    emoji: media?.emoji ?? null,
    set_name: media?.set_name ?? null,
    file_name: media?.file_name ?? null,
  };
}

export async function handleWebhook(request, env) {
  const db = env.DB;
  if (!db) return errorResponse("server_error", 503, "Database is not configured.");
  if (!env.TELEGRAM_WEBHOOK_SECRET) return errorResponse("server_error", 503, "Webhook secret is not configured.");
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
  }

  // Reject unauthenticated webhook calls before consuming their request body.
  const supplied = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const suppliedHash = await sha256Hex(supplied);
  const expectedHash = await sha256Hex(env.TELEGRAM_WEBHOOK_SECRET);
  if (!supplied || !timingSafeEqual(suppliedHash, expectedHash)) {
    return errorResponse("unauthorized", 401, "Invalid webhook secret.");
  }

  const bytes = await readBodyBytes(request, MAX_WEBHOOK_BYTES);
  if (bytes === null) return errorResponse("invalid_request", 413, "Request body is too large.");

  let update;
  try { update = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return errorResponse("invalid_request", 400, "Request body must be valid JSON."); }
  if (!update || typeof update !== "object" || Array.isArray(update)) {
    return errorResponse("invalid_request", 400, "Update must be a JSON object.");
  }
  if (!Number.isInteger(update.update_id)) return errorResponse("invalid_request", 400, "update_id must be an integer.");

  const type = updateType(update);
  const now = nowSeconds();
  const { chat, users } = extractChatAndUsers(update);
  const chatId = chat?.id !== undefined ? String(chat.id) : null;
  const userId = users[0]?.id !== undefined ? String(users[0].id) : null;

  await insertTelegramUpdate(db, {
    updateId: update.update_id, updateType: type, receivedAt: now,
    chatId, userId, source: "webhook",
  });
  const attempt = await claimTelegramUpdate(db, update.update_id, now);
  if (attempt === null) {
    const existing = await getTelegramUpdate(db, update.update_id);
    if (existing && ["handled", "observed", "processed", "unsupported"].includes(existing.status)) {
      return jsonResponse({ ok: true, duplicate: true });
    }
    return errorResponse("temporarily_unavailable", 503, "Update is already being processed; retry later.");
  }

  const supported = SUPPORTED_TYPES.has(type);
  try {
    if (chat && chatId) {
      await upsertChat(db, {
        chatId, type: typeof chat.type === "string" ? chat.type : null,
        title: typeof chat.title === "string" ? chat.title : null,
        username: typeof chat.username === "string" ? chat.username : null,
        source: "webhook",
      }, now);
    }
    for (const user of users) await persistUser(db, user, now);
    const message = update.message ?? update.edited_message ?? update.channel_post ??
      update.edited_channel_post ?? update.business_message ?? update.edited_business_message ??
      update.guest_message ?? null;
    const archiveRecord = messageArchiveRecord(message);
    if (archiveRecord) {
      await upsertTelegramMessage(db, archiveRecord, now, type);
    }
    // Callback telemetry is only used for MCP-originated callbacks. OAuth
    // consent and bot-menu callbacks must not depend on this optional write.
    if (type === "callback_query" &&
        update.callback_query?.id &&
        typeof update.callback_query?.data === "string" &&
        update.callback_query.data.startsWith("mcp:")) {
      await recordCallbackQuery(db, update.callback_query, now);
    }
    const handling = await handleBotUpdate(db, env, update);
    const status = !supported ? "unsupported" : handling === "handled" ? "handled" : "observed";
    await logWebhookUpdate(db, {
      updateId: update.update_id, outcome: status,
      metadata: { update_type: type, chat_id: chatId, user_ids: users.map((u) => String(u.id)) },
      createdAt: now,
    });
    const completed = await completeTelegramUpdate(
      db, update.update_id, status, now, attempt,
    );
    if (!completed) throw new Error("Webhook processing lease was lost.");
    return jsonResponse({ ok: true });
  } catch {
    await failTelegramUpdate(db, update.update_id, attempt).catch(() => {});
    return errorResponse("temporarily_unavailable", 503, "Update persistence failed; Telegram may retry.");
  }
}
