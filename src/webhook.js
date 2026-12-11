// Telegram webhook receiver. The secret-token header is validated
// (constant-time, on hashes) before the update JSON is parsed, the body
// is bounded before parsing, and updates are deduplicated by update_id
// at the database level. Message text is never stored.
import { sha256Hex, timingSafeEqual } from "./crypto.js";
import { nowSeconds } from "./db.js";
import {
  errorResponse,
  jsonResponse,
  readBodyBytes,
} from "./http.js";
import {
  insertTelegramUpdate,
  logAudit,
  upsertChat,
  upsertContact,
} from "./store.js";

export const MAX_WEBHOOK_BYTES = 256 * 1024;

const SUPPORTED_TYPES = new Set([
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "my_chat_member",
  "chat_member",
]);

function updateType(update) {
  for (const key of SUPPORTED_TYPES) {
    if (update[key] !== undefined && update[key] !== null) return key;
  }
  const keys = Object.keys(update).filter((k) => k !== "update_id");
  return keys[0] ?? "unknown";
}

function extractChatAndUser(update) {
  let chat = null;
  let user = null;
  for (const key of Object.keys(update)) {
    const value = update[key];
    if (value && typeof value === "object") {
      if (!chat && value.chat && typeof value.chat === "object") chat = value.chat;
      if (!user && value.from && typeof value.from === "object") user = value.from;
      if (value.chat && typeof value.chat === "object") chat = value.chat;
      if (value.from && typeof value.from === "object") user = value.from;
    }
  }
  // my_chat_member / chat_member carry chat + from at the top level of
  // the update object itself.
  if (!chat && update.chat) chat = update.chat;
  return { chat, user };
}

export async function handleWebhook(request, env) {
  const db = env.DB;
  if (!db) return errorResponse("server_error", 503, "Database is not configured.");
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    return errorResponse("server_error", 503, "Webhook secret is not configured.");
  }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { allow: "POST" },
    });
  }
  const bytes = await readBodyBytes(request, MAX_WEBHOOK_BYTES);
  if (bytes === null) {
    return errorResponse("invalid_request", 413, "Request body is too large.");
  }
  // Secret check happens before any JSON parsing.
  const supplied = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const suppliedHash = await sha256Hex(supplied);
  const expectedHash = await sha256Hex(env.TELEGRAM_WEBHOOK_SECRET);
  if (!supplied || !timingSafeEqual(suppliedHash, expectedHash)) {
    return errorResponse("unauthorized", 401, "Invalid webhook secret.");
  }
  let update;
  try {
    update = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return errorResponse("invalid_request", 400, "Request body must be valid JSON.");
  }
  if (!update || typeof update !== "object" || Array.isArray(update)) {
    return errorResponse("invalid_request", 400, "Update must be a JSON object.");
  }
  if (!Number.isInteger(update.update_id)) {
    return errorResponse("invalid_request", 400, "update_id must be an integer.");
  }
  const type = updateType(update);
  const now = nowSeconds();
  const { chat, user } = extractChatAndUser(update);
  const chatId = chat?.id !== undefined ? String(chat.id) : null;
  const userId = user?.id !== undefined ? String(user.id) : null;
  const inserted = await insertTelegramUpdate(db, {
    updateId: update.update_id,
    updateType: type,
    receivedAt: now,
    processedAt: now,
    status: SUPPORTED_TYPES.has(type) ? "processed" : "unsupported",
    chatId,
    userId,
    source: "webhook",
  });
  if (!inserted) {
    // Duplicate delivery: acknowledge without repeating side effects.
    return jsonResponse({ ok: true, duplicate: true });
  }
  if (chat && chatId) {
    await upsertChat(db, {
      chatId,
      type: typeof chat.type === "string" ? chat.type : null,
      title: typeof chat.title === "string" ? chat.title : null,
      username: typeof chat.username === "string" ? chat.username : null,
      source: "webhook",
    }, now);
  }
  if (user && userId) {
    await upsertContact(db, {
      userId,
      firstName: typeof user.first_name === "string" ? user.first_name : null,
      lastName: typeof user.last_name === "string" ? user.last_name : null,
      username: typeof user.username === "string" ? user.username : null,
      source: "webhook",
    }, now);
  }
  await logAudit(db, {
    eventType: "telegram.update_received",
    actor: "telegram",
    target: String(update.update_id),
    outcome: SUPPORTED_TYPES.has(type) ? "success" : "unsupported",
    metadata: { update_type: type, chat_id: chatId, user_id: userId },
    createdAt: now,
  });
  return jsonResponse({ ok: true });
}
