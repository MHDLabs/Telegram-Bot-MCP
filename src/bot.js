// Telegram is the only owner interface. The first private /start claims
// this installation; all later administration is performed through menus.
import { randomToken } from "./crypto.js";
import { nowSeconds } from "./db.js";
import { escapeHtml } from "./http.js";
import { telegramRequest } from "./telegram.js";
import { authorizeErrorRedirect, issueAuthorizationCode } from "./oauth-server.js";
import { SCOPE_DESCRIPTIONS } from "./oauth.js";
import {
  checkForUpdate,
  getUpdateState,
  installedVersion,
  isNewerVersion,
  performUpdate,
  selfUpdateConfig,
  setUpdateState,
} from "./update.js";
import {
  claimTelegramAdmin,
  getTelegramAdmin,
  createPendingAuthorization,
  getPendingAuthorization,
  listPendingAuthorizations,
  claimPendingAuthorization,
  finishPendingAuthorization,
  resetPendingAuthorization,
  createTelegramMenuAction,
  getTelegramMenuAction,
  deleteTelegramMenuAction,
  listClients,
  listActiveGrants,
  listChats,
  listUpdates,
  listAuditEvents,
  deleteClientAndRevoke,
  revokeGrant,
  deleteObservedData,
  clearAuditEvents,
  logAudit,
  markCallbackQueryAnswered,
} from "./store.js";

const ADMIN_REQUEST_TTL = 5 * 60;
const MAX_PENDING_AUTHORIZATIONS = 20;
const MENU_ACTION_TTL = 24 * 60 * 60;

function telegramFetch(env) {
  return env.__telegramFetch ?? ((...args) => fetch(...args));
}

async function sendMessage(env, chatId, text, replyMarkup, replyToMessageId = null) {
  return telegramRequest(env, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    ...(Number.isInteger(replyToMessageId) ? {
      reply_parameters: { message_id: replyToMessageId, allow_sending_without_reply: true },
    } : {}),
    disable_web_page_preview: true,
  }, telegramFetch(env));
}

function messageInspection(message) {
  const lines = [
    "🧾 <b>اطلاعات پیام تلگرام</b>",
    "",
    "<b>Message ID:</b> <code>" + escapeHtml(String(message.message_id ?? "نامشخص")) + "</code>",
    "<b>Chat ID:</b> <code>" + escapeHtml(String(message.chat?.id ?? "نامشخص")) + "</code>",
    "<b>Chat type:</b> <code>" + escapeHtml(message.chat?.type ?? "نامشخص") + "</code>",
    "<b>From ID:</b> <code>" + escapeHtml(String(message.from?.id ?? "نامشخص")) + "</code>",
  ];
  if (message.from?.username) lines.push("<b>Username:</b> @" + escapeHtml(message.from.username));
  if (message.media_group_id) lines.push("<b>Media group ID:</b> <code>" + escapeHtml(message.media_group_id) + "</code>");

  const mediaFields = [
    ["photo", "Photo"], ["document", "Document"], ["video", "Video"],
    ["animation", "Animation"], ["audio", "Audio"], ["voice", "Voice"],
    ["video_note", "Video note"], ["sticker", "Sticker"],
  ];
  let media = null;
  let mediaType = null;
  for (const [key, label] of mediaFields) {
    if (message[key]) {
      media = key === "photo" && Array.isArray(message[key])
        ? message[key][message[key].length - 1]
        : message[key];
      mediaType = label;
      break;
    }
  }
  if (media && typeof media === "object") {
    lines.push("", "<b>Media type:</b> " + escapeHtml(mediaType));
    if (media.file_id) lines.push("<b>file_id:</b> <code>" + escapeHtml(media.file_id) + "</code>");
    if (media.file_unique_id) lines.push("<b>file_unique_id:</b> <code>" + escapeHtml(media.file_unique_id) + "</code>");
    if (media.file_size !== undefined) lines.push("<b>File size:</b> " + escapeHtml(String(media.file_size)) + " bytes");
    if (media.file_name) lines.push("<b>File name:</b> " + escapeHtml(media.file_name));
    if (media.mime_type) lines.push("<b>MIME type:</b> <code>" + escapeHtml(media.mime_type) + "</code>");
    if (media.width !== undefined && media.height !== undefined) lines.push("<b>Dimensions:</b> " + escapeHtml(String(media.width)) + " × " + escapeHtml(String(media.height)));
    if (media.duration !== undefined) lines.push("<b>Duration:</b> " + escapeHtml(String(media.duration)) + " sec");
    if (media.emoji) lines.push("<b>Emoji:</b> " + escapeHtml(media.emoji));
  }
  if (message.contact) {
    lines.push("", "<b>Contact:</b>");
    if (message.contact.phone_number) lines.push("<b>Phone:</b> <code>" + escapeHtml(message.contact.phone_number) + "</code>");
    if (message.contact.user_id !== undefined) lines.push("<b>Contact user ID:</b> <code>" + escapeHtml(String(message.contact.user_id)) + "</code>");
  }
  if (message.location) lines.push("", "<b>Location:</b> <code>" + escapeHtml(String(message.location.latitude)) + ", " + escapeHtml(String(message.location.longitude)) + "</code>");
  const body = typeof message.text === "string" ? message.text : message.caption;
  if (typeof body === "string" && body.length) {
    lines.push("", "<b>" + (typeof message.text === "string" ? "Text" : "Caption") + ":</b>",
      "<pre>" + escapeHtml(body.slice(0, 1200)) + (body.length > 1200 ? "…" : "") + "</pre>");
  }
  return lines.join("\n");
}

async function editMessage(env, message, text, replyMarkup) {
  if (!message?.chat?.id || !message?.message_id) return;
  await telegramRequest(env, "editMessageText", {
    chat_id: message.chat.id,
    message_id: message.message_id,
    text,
    parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    disable_web_page_preview: true,
  }, telegramFetch(env));
}

async function answerCallback(env, callback, text, showAlert = false) {
  if (!callback?.id || callback.__telegramAnswered) return;
  // Telegram's callback spinner has a short deadline. Mark the attempt before
  // awaiting the API so later status updates never try to answer it twice.
  callback.__telegramAnswered = true;
  try {
    await telegramRequest(env, "answerCallbackQuery", {
      callback_query_id: callback.id,
      ...(text ? { text } : {}),
      show_alert: showAlert,
    }, telegramFetch(env));
  } catch {
    // A failed acknowledgement must not roll back an already-issued OAuth code.
    return;
  }
  if (env.DB) {
    await markCallbackQueryAnswered(env.DB, callback.id, nowSeconds()).catch(() => {});
  }
}

function keyboard(rows) {
  return { inline_keyboard: rows };
}

function homeKeyboard() {
  return keyboard([
    [
      { text: "⏳ درخواست‌های مجوز", callback_data: "menu:pending" },
      { text: "🧩 کلاینت‌ها", callback_data: "menu:clients" },
    ],
    [
      { text: "🔑 دسترسی‌های فعال", callback_data: "menu:grants" },
      { text: "📊 وضعیت ربات", callback_data: "menu:status" },
    ],
    [
      { text: "💬 چت‌های مشاهده‌شده", callback_data: "menu:chats" },
      { text: "📥 آخرین آپدیت‌ها", callback_data: "menu:updates" },
    ],
    [
      { text: "🧾 رویدادهای اخیر", callback_data: "menu:audit" },
      { text: "🧹 پاکسازی", callback_data: "menu:maintenance" },
    ],
    [
      { text: "🔗 لینک MCP", callback_data: "menu:mcp" },
      { text: "🔄 آپدیت‌ها", callback_data: "menu:ota" },
    ],
  ]);
}

function backKeyboard() {
  return keyboard([[{ text: "⬅️ منوی اصلی", callback_data: "menu:home" }]]);
}

async function isAdmin(db, chatId, userId) {
  const admin = await getTelegramAdmin(db);
  return Boolean(admin &&
    String(admin.chat_id) === String(chatId) &&
    String(admin.user_id) === String(userId));
}

async function showHome(db, env, chatId, message = null, welcome = false) {
  const text = welcome
    ? "✅ <b>ربات مدیریت فعال شد.</b>\nاز این منو برای مدیریت دسترسی‌ها و وضعیت سرویس استفاده کن."
    : "🤖 <b>مدیریت Telegram Bot MCP</b>\nیک بخش را انتخاب کن:";
  if (message) await editMessage(env, message, text, homeKeyboard());
  else await sendMessage(env, chatId, text, homeKeyboard());
}

async function createMenuAction(db, action, target = null) {
  const id = randomToken(8);
  const now = nowSeconds();
  await createTelegramMenuAction(db, {
    id, action, target, createdAt: now, expiresAt: now + MENU_ACTION_TTL,
  });
  return "act:" + id;
}

function requestData(row) {
  try { return JSON.parse(row.request_json); }
  catch { return null; }
}

function requestTitle(validated) {
  return validated?.client?.display_name || validated?.client?.client_id || "برنامه ناشناس";
}

function requestText(validated, expiresAt) {
  const client = validated.client;
  const name = requestTitle(validated);
  const scopeText = validated.scopes.map((scope) =>
    "<code>" + escapeHtml(scope) + "</code>: " +
    escapeHtml(SCOPE_DESCRIPTIONS[scope] ?? "No description available.")
  ).join("\n");
  return [
    "🔐 <b>درخواست دسترسی جدید</b>",
    "",
    "<b>برنامه:</b> " + escapeHtml(name),
    "<b>شناسه:</b> <code>" + escapeHtml(client.client_id) + "</code>",
    "<b>دسترسی‌ها:</b>\n" + scopeText,
    "<b>مقصد:</b> <code>" + escapeHtml(validated.redirectUri) + "</code>",
    "<b>منبع:</b> <code>" + escapeHtml(validated.resource) + "</code>",
    "<b>اعتبار درخواست:</b> " + escapeHtml(new Date(expiresAt * 1000).toLocaleString("en-GB", { timeZone: "UTC", hour12: false })) + " UTC",
    "",
    "این برنامه اجازه دسترسی به ربات تلگرام را می‌خواهد.",
    "تصمیم خودت را انتخاب کن:",
  ].join("\n");
}

export async function requestAuthorizationApproval(db, env, validated, issuer) {
  const admin = await getTelegramAdmin(db);
  if (!admin) throw new Error("ربات مدیریت هنوز فعال نشده است؛ ابتدا در گفت‌وگوی خصوصی با ربات /start را بزن.");

  const id = randomToken(16);
  const now = nowSeconds();
  const expiresAt = now + ADMIN_REQUEST_TTL;
  const request = { ...validated, issuer };
  const created = await createPendingAuthorization(db, {
    id,
    requestJson: JSON.stringify(request),
    createdAt: now,
    expiresAt,
  }, MAX_PENDING_AUTHORIZATIONS);
  if (!created) {
    const error = new Error("The authorization approval queue is full.");
    error.code = "AUTHORIZATION_QUEUE_FULL";
    throw error;
  }

  try {
    await sendMessage(env, admin.chat_id, requestText(request, expiresAt), keyboard([[
      { text: "✅ تأیید دسترسی", callback_data: "oa:a:" + id },
      { text: "❌ رد درخواست", callback_data: "oa:d:" + id },
    ]]));
  } catch (error) {
    await db.prepare(
      "UPDATE oauth_pending_authorizations SET status = 'delivery_failed', resolved_at = ? WHERE id = ? AND status = 'pending'",
    ).bind(nowSeconds(), id).run();
    throw error;
  }
  return id;
}

async function showPending(db, env, chatId, message) {
  const rows = await listPendingAuthorizations(db, nowSeconds(), 10);
  if (!rows.length) {
    await editMessage(env, message, "⏳ <b>درخواست در انتظاری وجود ندارد.</b>", backKeyboard());
    return;
  }
  const buttons = [];
  for (const row of rows) {
    const data = requestData(row);
    const label = (data ? requestTitle(data) : row.id).slice(0, 40);
    buttons.push([{ text: "🔐 " + label, callback_data: "oa:v:" + row.id }]);
  }
  buttons.push([{ text: "⬅️ منوی اصلی", callback_data: "menu:home" }]);
  await editMessage(env, message, "⏳ <b>درخواست‌های در انتظار</b>\nبرای دیدن جزئیات و تصمیم‌گیری انتخاب کن:", keyboard(buttons));
}

async function showClients(db, env, chatId, message) {
  const clients = await listClients(db, 15);
  if (!clients.length) {
    await editMessage(env, message, "🧩 <b>کلاینتی ثبت نشده است.</b>", backKeyboard());
    return;
  }
  const rows = [];
  for (const client of clients) {
    const action = await createMenuAction(db, "revoke_client", client.client_id);
    const label = (client.display_name || client.client_id).slice(0, 38);
    rows.push([{ text: "🗑 لغو " + label, callback_data: action }]);
  }
  rows.push([{ text: "⬅️ منوی اصلی", callback_data: "menu:home" }]);
  const summary = clients.map((c) =>
    "• <b>" + escapeHtml(c.display_name || "بدون نام") + "</b>\n  <code>" + escapeHtml(c.client_id.slice(0, 120)) + "</code>"
  ).join("\n");
  await editMessage(env, message, "🧩 <b>کلاینت‌ها</b>\n\n" + summary + "\n\nبرای حذف یک کلاینت، دکمهٔ مربوط به آن را بزن.", keyboard(rows));
}

async function showGrants(db, env, chatId, message) {
  const grants = await listActiveGrants(db, 15);
  if (!grants.length) {
    await editMessage(env, message, "🔑 <b>دسترسی فعالی وجود ندارد.</b>", backKeyboard());
    return;
  }
  const rows = [];
  for (const grant of grants) {
    const action = await createMenuAction(db, "revoke_grant", grant.id);
    rows.push([{ text: "⛔ لغو " + grant.client_id.slice(0, 38), callback_data: action }]);
  }
  rows.push([{ text: "⬅️ منوی اصلی", callback_data: "menu:home" }]);
  const summary = grants.map((g) =>
    "• <code>" + escapeHtml(g.client_id.slice(0, 100)) + "</code>\n  " +
    escapeHtml(g.scopes) + " · " + escapeHtml(new Date(g.consented_at * 1000).toISOString())
  ).join("\n");
  await editMessage(env, message, "🔑 <b>دسترسی‌های فعال</b>\n\n" + summary + "\n\nبرای لغو دسترسی، دکمهٔ مربوط را بزن.", keyboard(rows));
}

async function showChats(db, env, message) {
  const chats = await listChats(db, 12);
  const summary = chats.map((chat) =>
    "• <b>" + escapeHtml(chat.title || chat.username || chat.chat_id) + "</b> · " +
    escapeHtml(chat.type || "unknown") + " · <code>" + escapeHtml(chat.chat_id) + "</code>"
  ).join("\n");
  await editMessage(env, message,
    "💬 <b>چت‌های مشاهده‌شده</b>\n\n" + (summary || "هنوز چتی ثبت نشده است."),
    backKeyboard());
}

async function showUpdates(db, env, message) {
  const updates = await listUpdates(db, 12);
  const summary = updates.map((item) =>
    "• <code>" + escapeHtml(String(item.update_id)) + "</code> · " +
    escapeHtml(item.update_type) + " · " + escapeHtml(item.status)
  ).join("\n");
  await editMessage(env, message,
    "📥 <b>آخرین آپدیت‌ها</b>\n\n" + (summary || "هنوز آپدیتی دریافت نشده است."),
    backKeyboard());
}

async function showAudit(db, env, message) {
  const events = await listAuditEvents(db, 12);
  const summary = events.map((item) =>
    "• " + escapeHtml(new Date(item.created_at * 1000).toISOString()) + " · " +
    escapeHtml(item.event_type) + " · " + escapeHtml(item.outcome)
  ).join("\n");
  await editMessage(env, message,
    "🧾 <b>رویدادهای اخیر</b>\n\n" + (summary || "رویدادی ثبت نشده است."),
    backKeyboard());
}

// The MCP endpoint clients connect to. Prefer an explicit WORKER_URL
// variable; otherwise derive it from the registered webhook URL
// (<worker>/webhook/telegram). Nothing is cached in the database.
export function mcpUrlFromWebhook(webhookUrl) {
  if (typeof webhookUrl !== "string") return null;
  const match = webhookUrl.match(/^(https:\/\/[^/]+)\/webhook\/telegram\/?$/u);
  return match ? match[1] + "/mcp" : null;
}

async function resolveMcpUrl(env) {
  if (env.WORKER_URL) {
    return String(env.WORKER_URL).replace(/\/+$/u, "") + "/mcp";
  }
  try {
    const webhook = await telegramRequest(
      env, "getWebhookInfo", {}, telegramFetch(env));
    return mcpUrlFromWebhook(webhook?.url);
  } catch {
    return null;
  }
}

async function mcpLinkText(env) {
  const url = await resolveMcpUrl(env);
  return url
    ? "🔗 <b>لینک سرور MCP</b> (همین را در کلاینت MCP وارد کن):\n<code>" +
      escapeHtml(url) + "</code>"
    : "🔗 <b>لینک سرور MCP</b>\nنشانی Worker را از نصب‌کننده بگیر و " +
      "<code>/mcp</code> را به انتهای آن اضافه کن.";
}

async function showMcp(env, message) {
  await editMessage(env, message, await mcpLinkText(env), backKeyboard());
}

async function showStatus(db, env, message) {
  try {
    const [me, webhook] = await Promise.all([
      telegramRequest(env, "getMe", {}, telegramFetch(env)),
      telegramRequest(env, "getWebhookInfo", {}, telegramFetch(env)),
    ]);
    const text = [
      "📊 <b>وضعیت ربات</b>",
      "",
      "<b>نام:</b> " + escapeHtml(me.first_name || "نامشخص"),
      "<b>شناسه:</b> <code>" + escapeHtml(String(me.id)) + "</code>",
      "<b>نام کاربری:</b> " + escapeHtml(me.username ? "@" + me.username : "ندارد"),
      "<b>وبهوک:</b> " + (webhook.url ? "فعال" : "غیرفعال"),
      "<b>آپدیت‌های معطل:</b> " + escapeHtml(String(webhook.pending_update_count ?? 0)),
      webhook.last_error_message ? "<b>آخرین خطا:</b> " + escapeHtml(webhook.last_error_message) : "",
    ].filter(Boolean).join("\n");
    await editMessage(env, message, text, backKeyboard());
  } catch {
    await editMessage(env, message, "📊 <b>وضعیت نامشخص است.</b> ارتباط با Telegram Bot API برقرار نشد.", backKeyboard());
  }
}


function otaKeyboard(state, env) {
  const rows = [[{ text: "🔍 بررسی آپدیت", callback_data: "ota:check" }]];
  if (state.latestVersion &&
      isNewerVersion(state.latestVersion, installedVersion(env))) {
    rows.push([{ text: "⬆️ نصب آپدیت " + state.latestVersion, callback_data: "ota:install" }]);
  }
  rows.push([{
    text: state.autoUpdate
      ? "⏸️ غیرفعال‌سازی آپدیت خودکار"
      : "▶️ فعال‌سازی آپدیت خودکار",
    callback_data: "ota:toggle",
  }]);
  rows.push([{ text: "⬅️ منوی اصلی", callback_data: "menu:home" }]);
  return keyboard(rows);
}

async function showOta(db, env, message, note = null) {
  const state = await getUpdateState(db, env);
  const configured = Boolean(selfUpdateConfig(env));
  const lines = [
    "🔄 <b>مرکز آپدیت</b>",
    "",
    "<b>نسخهٔ نصب‌شده:</b> <code>" + escapeHtml(installedVersion(env)) + "</code>",
    "<b>آخرین نسخهٔ شناخته‌شده:</b> " +
      (state.latestVersion ? "<code>" + escapeHtml(state.latestVersion) + "</code>" : "هنوز بررسی نشده"),
    "<b>آپدیت خودکار:</b> " + (state.autoUpdate ? "فعال ✅" : "غیرفعال ⏸️"),
    "<b>آخرین بررسی:</b> " + (state.lastCheckedAt
      ? escapeHtml(new Date(state.lastCheckedAt * 1000).toISOString()) : "—"),
  ];
  if (state.lastResult) {
    lines.push("<b>آخرین نتیجه:</b> <code>" + escapeHtml(state.lastResult) + "</code>");
  }
  if (state.lastError) {
    lines.push("<b>آخرین خطا:</b> " + escapeHtml(state.lastError.slice(0, 300)));
  }
  if (!configured) {
    lines.push("", "⚠️ آپدیت خودکار برای این نصب پیکربندی نشده است؛ " +
      "برای فعال‌سازی، نصب موجود را از طریق Installer به‌روزرسانی (Adopt) کن.");
  }
  if (note) lines.push("", note);
  await editMessage(env, message, lines.join("\n"), otaKeyboard(state, env));
}

async function handleOtaAction(db, env, callback, action) {
  const fetchFn = env.__updateFetch ?? ((...args) => fetch(...args));
  try {
    if (action === "toggle") {
      const state = await getUpdateState(db, env);
      await setUpdateState(db, env, { autoUpdate: !state.autoUpdate });
      await showOta(db, env, callback.message,
        !state.autoUpdate ? "✅ آپدیت خودکار فعال شد." : "⏸️ آپدیت خودکار غیرفعال شد.");
      return;
    }
    if (action === "check") {
      const check = await checkForUpdate(db, env, fetchFn);
      await showOta(db, env, callback.message, check.available
        ? "🆕 نسخهٔ جدید <code>" + escapeHtml(check.latest) + "</code> موجود است."
        : "✅ آخرین نسخه نصب شده است.");
      return;
    }
    if (action === "install") {
      await editMessage(env, callback.message,
        "⬆️ <b>در حال نصب آپدیت…</b>\nممکن است پاسخ تأیید از نسخهٔ جدید بیاید؛ " +
        "نتیجه در پایگاه داده ثبت می‌شود.", backKeyboard());
      const outcome = await performUpdate(db, env, fetchFn);
      await showOta(db, env, callback.message, outcome.updated
        ? "✅ آپدیت به نسخهٔ <code>" + escapeHtml(outcome.latest) + "</code> نصب و منتشر شد."
        : "✅ آخرین نسخه از قبل نصب بود.");
      return;
    }
  } catch (error) {
    await showOta(db, env, callback.message,
      "❌ عملیات ناموفق بود: " + escapeHtml(String(error?.message ?? error).slice(0, 300)));
  }
}

async function showMaintenance(db, env, message) {
  const deleteAction = await createMenuAction(db, "delete_observed");
  const clearAction = await createMenuAction(db, "clear_audit");
  await editMessage(env, message, "🧹 <b>پاکسازی داده‌ها</b>\nیکی از عملیات زیر را انتخاب کن:", keyboard([
    [{ text: "حذف چت‌ها و آپدیت‌های ثبت‌شده", callback_data: deleteAction }],
    [{ text: "پاک‌کردن تاریخچه رویدادها", callback_data: clearAction }],
    [{ text: "⬅️ منوی اصلی", callback_data: "menu:home" }],
  ]));
}

async function showOAuthRequest(db, env, callback, id) {
  const row = await getPendingAuthorization(db, id);
  if (!row || row.status !== "pending" || row.expires_at <= nowSeconds()) {
    await answerCallback(env, callback, "این درخواست منقضی شده یا قبلاً تعیین تکلیف شده است.");
    if (callback.message) await editMessage(env, callback.message, "⌛ این درخواست دیگر فعال نیست.", backKeyboard());
    return;
  }
  const data = requestData(row);
  if (!data) {
    await answerCallback(env, callback, "اطلاعات درخواست قابل خواندن نیست.", true);
    return;
  }
  await answerCallback(env, callback);
  await editMessage(env, callback.message, requestText(data, row.expires_at), keyboard([[
    { text: "✅ تأیید دسترسی", callback_data: "oa:a:" + id },
    { text: "❌ رد درخواست", callback_data: "oa:d:" + id },
  ], [{ text: "⬅️ درخواست‌های دیگر", callback_data: "menu:pending" }]]));
}

async function decideOAuthRequest(db, env, callback, id, action) {
  const row = await getPendingAuthorization(db, id);
  if (!row || row.expires_at <= nowSeconds()) {
    await db.prepare(
      "UPDATE oauth_pending_authorizations SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'pending'",
    ).bind(nowSeconds(), id).run();
    await answerCallback(env, callback, "این درخواست منقضی شده است.");
    if (callback.message) await editMessage(env, callback.message, "⌛ درخواست منقضی شده است.", backKeyboard());
    return;
  }

  const claimed = await claimPendingAuthorization(db, id, action, nowSeconds());
  if (!claimed) {
    const latest = await getPendingAuthorization(db, id);
    const result = latest?.status === "approved" ? "قبلاً تأیید شده است."
      : latest?.status === "denied" ? "قبلاً رد شده است."
        : "این درخواست دیگر قابل تصمیم‌گیری نیست.";
    await answerCallback(env, callback, result);
    if (callback.message) await editMessage(env, callback.message, result, backKeyboard());
    return;
  }

  try {
    const data = requestData(row);
    if (!data) throw new Error("Pending authorization data is invalid.");
    let redirectUrl;
    let finalStatus;
    if (action === "approve") {
      const issued = await issueAuthorizationCode(db, data);
      const redirect = new URL(data.redirectUri);
      redirect.searchParams.set("code", issued.code);
      redirect.searchParams.set("state", data.state);
      redirect.searchParams.set("iss", data.issuer);
      redirectUrl = redirect.toString();
      finalStatus = "approved";
    } else {
      const denied = authorizeErrorRedirect(
        data.redirectUri, "access_denied", data.state, undefined, data.issuer,
      );
      redirectUrl = denied.headers.get("location");
      finalStatus = "denied";
      await logAudit(db, {
        eventType: "oauth.consent",
        actor: "telegram_admin",
        target: data.client.client_id,
        outcome: "denied",
        createdAt: nowSeconds(),
      });
    }
    await finishPendingAuthorization(db, id, finalStatus, redirectUrl, nowSeconds());
    const message = action === "approve"
      ? "✅ <b>دسترسی تأیید شد.</b>\nبرنامه می‌تواند فرایند اتصال را ادامه دهد."
      : "❌ <b>درخواست رد شد.</b>\nهیچ دسترسی‌ای صادر نشد.";
    await answerCallback(env, callback, action === "approve" ? "تأیید شد ✅" : "رد شد ❌");
    if (callback.message) await editMessage(env, callback.message, message, backKeyboard());
  } catch {
    await resetPendingAuthorization(db, id);
    await answerCallback(env, callback, "عملیات انجام نشد. دوباره تلاش کن.", true);
  }
}

async function runMenuAction(db, env, callback, id) {
  const action = await getTelegramMenuAction(db, id);
  if (!action || action.expires_at <= nowSeconds()) {
    await deleteTelegramMenuAction(db, id);
    await answerCallback(env, callback, "این دکمه منقضی شده است.");
    return;
  }
  await deleteTelegramMenuAction(db, id);
  if (action.action === "revoke_client") {
    await deleteClientAndRevoke(db, action.target, nowSeconds());
    await logAudit(db, { eventType: "dashboard.client_revoked", actor: "telegram_admin", target: action.target, outcome: "success", createdAt: nowSeconds() });
    await answerCallback(env, callback, "کلاینت و دسترسی‌هایش لغو شد.");
    if (callback.message) await editMessage(env, callback.message, "✅ کلاینت و تمام دسترسی‌های وابسته لغو شدند.", backKeyboard());
  } else if (action.action === "revoke_grant") {
    await revokeGrant(db, action.target, nowSeconds());
    await logAudit(db, { eventType: "dashboard.grant_revoked", actor: "telegram_admin", target: action.target, outcome: "success", createdAt: nowSeconds() });
    await answerCallback(env, callback, "دسترسی لغو شد.");
    if (callback.message) await editMessage(env, callback.message, "✅ دسترسی لغو شد.", backKeyboard());
  } else if (action.action === "delete_observed") {
    await deleteObservedData(db);
    await answerCallback(env, callback, "داده‌های مشاهده‌شده حذف شدند.");
    if (callback.message) await editMessage(env, callback.message, "✅ چت‌ها، مخاطبین و آپدیت‌های ثبت‌شده حذف شدند.", backKeyboard());
  } else if (action.action === "clear_audit") {
    await clearAuditEvents(db);
    await answerCallback(env, callback, "تاریخچه پاک شد.");
    if (callback.message) await editMessage(env, callback.message, "✅ تاریخچهٔ رویدادها پاک شد.", backKeyboard());
  } else {
    await answerCallback(env, callback, "عملیات ناشناخته است.", true);
  }
}

async function handleCallback(db, env, callback) {
  const chatId = callback.message?.chat?.id;
  const userId = callback.from?.id;
  if (chatId === undefined || userId === undefined ||
      !(await isAdmin(db, chatId, userId))) {
    await answerCallback(env, callback, "این ربات برای حساب دیگری تنظیم شده است.", true);
    return;
  }

  const data = typeof callback.data === "string" ? callback.data : "";
  if (data.startsWith("oa:a:") || data.startsWith("oa:d:")) {
    // Dismiss Telegram's loading spinner before D1 lookups and OAuth code issuance.
    await answerCallback(env, callback, "در حال بررسی درخواست…");
    const parts = data.split(":");
    if (parts.length === 3) await decideOAuthRequest(db, env, callback, parts[2], parts[1] === "a" ? "approve" : "deny");
    return;
  }
  if (data.startsWith("oa:v:")) {
    await showOAuthRequest(db, env, callback, data.slice(5));
    return;
  }
  if (data.startsWith("ota:")) {
    await answerCallback(env, callback, "در حال انجام…");
    await handleOtaAction(db, env, callback, data.slice(4));
    return;
  }
  if (data.startsWith("act:")) {
    await runMenuAction(db, env, callback, data.slice(4));
    return;
  }

  if (!data.startsWith("menu:")) return;
  await answerCallback(env, callback);
  const section = data.slice(5);
  switch (section) {
    case "home": await showHome(db, env, chatId, callback.message); break;
    case "pending": await showPending(db, env, chatId, callback.message); break;
    case "clients": await showClients(db, env, chatId, callback.message); break;
    case "grants": await showGrants(db, env, chatId, callback.message); break;
    case "chats": await showChats(db, env, callback.message); break;
    case "updates": await showUpdates(db, env, callback.message); break;
    case "audit": await showAudit(db, env, callback.message); break;
    case "status": await showStatus(db, env, callback.message); break;
    case "ota": await showOta(db, env, callback.message); break;
    case "mcp": await showMcp(env, callback.message); break;
    case "maintenance": await showMaintenance(db, env, callback.message); break;
    default: await showHome(db, env, chatId, callback.message); break;
  }
}

async function handleStart(db, env, message) {
  const chat = message.chat;
  const from = message.from;
  if (chat?.type !== "private" || chat.id === undefined || from?.id === undefined) return;
  let admin = await getTelegramAdmin(db);
  if (!admin && env.TELEGRAM_ADMIN_ID &&
      String(env.TELEGRAM_ADMIN_ID) !== String(from.id)) {
    await sendMessage(env, chat.id,
      "این ربات برای مدیر مشخصی تنظیم شده است و فقط همان حساب می‌تواند آن را فعال کند.");
    return;
  }
  if (!admin) {
    admin = await claimTelegramAdmin(db, {
      chatId: String(chat.id),
      userId: String(from.id),
      createdAt: nowSeconds(),
    });
  }
  if (String(admin.chat_id) !== String(chat.id) || String(admin.user_id) !== String(from.id)) {
    await sendMessage(env, chat.id, "این ربات قبلاً برای مدیر دیگری فعال شده است.");
    return;
  }
  await sendMessage(env, chat.id,
    "✅ <b>ربات مدیریت آماده است.</b>\nتمام درخواست‌های اتصال و مدیریت سرویس از همین گفت‌وگو انجام می‌شود.\n\n" +
    await mcpLinkText(env),
    homeKeyboard());
}

export async function handleBotUpdate(db, env, update) {
  if (update.callback_query) {
    const callback = update.callback_query;
    const chatId = callback.message?.chat?.id;
    const userId = callback.from?.id;
    if (chatId === undefined || userId === undefined ||
        !(await isAdmin(db, chatId, userId))) {
      if (typeof callback.data === "string" && callback.data.startsWith("mcp:")) return "observed";
      await handleCallback(db, env, callback);
      return "handled";
    }
    await handleCallback(db, env, callback);
    return "handled";
  }
  const message = update.message;
  if (!message?.chat?.id) return "observed";
  const text = typeof message.text === "string" ? message.text : "";
  const command = text.trim().split(/\s+/u, 1)[0].split("@", 1)[0].toLowerCase();

  if (command === "/start") {
    await handleStart(db, env, message);
    return "handled";
  }
  if (command === "/id" || command === "/fileid") {
    const target = message.reply_to_message ?? message;
    if (message.chat.type !== "private" && !message.reply_to_message) {
      await sendMessage(env, message.chat.id,
        "برای دریافت اطلاعات پیام در گروه، دستور /id یا /fileid را در پاسخ به همان پیام بفرست.",
        null, message.message_id);
      return "handled";
    }
    await sendMessage(env, message.chat.id, messageInspection(target), null, message.message_id);
    return "handled";
  }
  if (command === "/menu" || command === "/help") {
    const chatId = message.chat?.id;
    const userId = message.from?.id;
    if (chatId === undefined || userId === undefined ||
        !(await isAdmin(db, chatId, userId))) {
      await sendMessage(env, chatId, "ابتدا در گفت‌وگوی خصوصی با ربات /start را بزن.");
      return "handled";
    }
    await showHome(db, env, chatId, null);
    return "handled";
  }

  // In private chats, automatically return metadata for incoming text and media.
  // Group traffic stays quiet unless the user explicitly invokes /id or /fileid.
  if (message.chat.type === "private") {
    await sendMessage(env, message.chat.id, messageInspection(message), null, message.message_id);
    return "handled";
  }
  return "observed";
}
