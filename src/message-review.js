import { randomToken, sha256Hex } from "./crypto.js";
import { escapeHtml, readBodyBytes } from "./http.js";
import { telegramRequest, telegramUpload, telegramDownload, validateFileId, decodeBase64Upload, MAX_UPLOAD_BYTES } from "./telegram.js";
import {
  claimMessageEditLock,
  claimMessageReviewRequest,
  createMessageReviewRequest,
  finishMessageReviewRequest,
  getGrant,
  getMessageReviewRequest,
  getTelegramAdmin,
  createTelegramMenuAction,
  deleteMessageReviewMenuActions,
  awaitMessageReviewAdmin,
  resetMessageReviewAdmin,
  getTelegramMessage,
  recordTelegramMessageVersion,
  releaseMessageEditLock,
  upsertTelegramMessage,
} from "./store.js";
import { nowSeconds } from "./db.js";

const REVIEW_TTL_SECONDS = 20 * 60;
const REVIEW_PROCESSING_LOCK_TTL_SECONDS = 30 * 60 + 60;
const REVIEW_DECISION_MAX_BODY_BYTES = 8192;
const REVIEW_UPLOAD_CHUNK_BYTES = 512 * 1024 - 2;

function encodeUploadChunk(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function prepareReviewUploads(payload) {
  const uploads = payload?.telegram?.uploads;
  if (!Array.isArray(uploads) || uploads.length === 0) return { payload, uploadChunks: [] };

  const storedPayload = JSON.parse(JSON.stringify(payload));
  const storedUploads = storedPayload.telegram.uploads;
  const uploadChunks = [];
  let totalBytes = 0;

  for (const [uploadIndex, upload] of storedUploads.entries()) {
    const bytes = decodeBase64Upload(upload.content_base64, MAX_UPLOAD_BYTES);
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_UPLOAD_BYTES) {
      throw new Error("All files in one review request are limited to 8 MiB combined.");
    }

    const chunkCount = Math.ceil(bytes.byteLength / REVIEW_UPLOAD_CHUNK_BYTES);
    delete upload.content_base64;
    upload.chunk_count = chunkCount;
    upload.size_bytes = bytes.byteLength;

    for (let offset = 0, chunkIndex = 0; offset < bytes.byteLength;
      offset += REVIEW_UPLOAD_CHUNK_BYTES, chunkIndex += 1) {
      uploadChunks.push({
        uploadIndex,
        chunkIndex,
        contentBase64: encodeUploadChunk(bytes.subarray(offset, offset + REVIEW_UPLOAD_CHUNK_BYTES)),
      });
    }
  }
  return { payload: storedPayload, uploadChunks };
}

export async function createMessageReview(env, auth, origin, action, requiredScope, telegram, preview, edit = null) {
  if (!env?.DB || !auth?.grantId || !Array.isArray(auth.scopes) || !auth.scopes.includes(requiredScope)) {
    throw new Error("A valid OAuth grant with the required scope is needed to create a review.");
  }
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  let storedPayload;
  let uploadChunks;
  try {
    ({ payload: storedPayload, uploadChunks } = prepareReviewUploads({ telegram, preview, edit }));
  } catch (error) {
    throw new Error("Could not prepare review uploads: " + error.message);
  }
  const createdAt = nowSeconds();
  if (edit) {
    const locked = await claimMessageEditLock(
      env.DB, edit.chat_id, edit.message_id, tokenHash, auth.grantId,
      createdAt, REVIEW_TTL_SECONDS + 60,
    );
    if (!locked) throw new Error("Another review is already pending for this message. Finish it or wait for it to expire.");
  }
  try {
    await createMessageReviewRequest(env.DB, {
      tokenHash,
      grantId: auth.grantId,
      requiredScope,
      action,
      payload: storedPayload,
      uploadChunks,
      createdAt,
      expiresAt: createdAt + REVIEW_TTL_SECONDS,
    });
  } catch (error) {
    if (edit) await releaseMessageEditLock(env.DB, edit.chat_id, edit.message_id, tokenHash).catch(() => {});
    throw error;
  }
  return {
    review_url: new URL("/review/" + token, origin).toString(),
    expires_at: createdAt + REVIEW_TTL_SECONDS,
    action,
    status: "pending_approval",
  };
}

function allowedRichHtml(input) {
  let html = escapeHtml(input);
  html = html.replace(/&lt;(\/?)(b|strong|i|em|u|s|del|code|pre|blockquote|tg-spoiler|p|h[1-6]|ul|ol|li|hr|br)&gt;/giu, (_m, close, tag) => "<" + close + tag.toLowerCase() + ">");
  // Restore only complete anchors with an allowed URL scheme; unsafe or unmatched anchors stay escaped.
  html = html.replace(/&lt;a href=&quot;(https:\/\/[^\r\n]*?|tg:\/\/[A-Za-z0-9_/?=&.-]+|mailto:[^\r\n]*?)&quot;&gt;([\s\S]*?)&lt;\/a&gt;/giu,
    (_m, href, content) => '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + content + "</a>");
  return html.replace(/\n/gu, "<br>");
}

function previewContent(payload) {
  const preview = payload.preview ?? {};
  if (preview.kind === "rich" || preview.kind === "html") return allowedRichHtml(preview.html ?? "");
  return escapeHtml(preview.text ?? "").replace(/\n/gu, "<br>");
}

function mediaSummary(preview, token) {
  const media = Array.isArray(preview.media) ? preview.media : [];
  if (!media.length) return "";
  return '<div class="media-preview">' + media.slice(0, 6).map((item, index) => {
    const type = String(item.type ?? "").toLowerCase();
    const source = "/review/" + encodeURIComponent(token) + "/media/" + index;
    const label = escapeHtml(item.label ?? "پیش‌نمایش رسانه");
    if (item.previewable === false) {
      return '<div class="media">🎞️ <b>' + escapeHtml(type || "media") +
        '</b><span>' + label + '</span></div>';
    }
    if (item.preview_as === "image" || ["photo", "image", "sticker"].includes(type)) {
      return '<figure><img src="' + source + '" alt="' + label + '" loading="lazy"></figure>';
    }
    if (["video", "animation"].includes(type)) {
      return '<figure><video src="' + source + '" controls preload="metadata"></video></figure>';
    }
    return '<div class="media">🎞️ <b>' + escapeHtml(type || "media") +
      '</b><span>' + label + '</span></div>';
  }).join("") + "</div>";
}

function keyboardPreview(replyMarkup, heading) {
  const rows = replyMarkup?.inline_keyboard;
  if (!Array.isArray(rows) || rows.length === 0) {
    return '<div class="keyboard-preview"><h3>' + escapeHtml(heading) +
      '</h3><div class="keyboard-empty">بدون دکمهٔ اینلاین</div></div>';
  }
  return '<div class="keyboard-preview"><h3>' + escapeHtml(heading) + '</h3>' +
    rows.slice(0, 20).map((row) => '<div class="keyboard-row">' +
      (Array.isArray(row) ? row.slice(0, 8).map((button) => {
        const label = escapeHtml(String(button?.text ?? "دکمه"));
        const action = button?.url ? "لینک" :
          button?.callback_data ? "Callback" :
          button?.web_app ? "Web App" :
          button?.login_url ? "Login" :
          button?.switch_inline_query !== undefined ? "Inline" : "دکمه";
        return '<span class="keyboard-button"><b>' + label +
          '</b><small>' + action + '</small></span>';
      }).join("") : "") +
    '</div>').join("") + '</div>';
}

export function messageReviewPage(row, token) {
  let payload = {};
  try { payload = JSON.parse(row.payload_json); } catch {}
  const title = row.action.startsWith("edit") ? "بازبینی ویرایش پیام" : "پیش‌نمایش پیام";
  const target = payload.telegram?.payload?.chat_id ?? payload.edit?.chat_id ?? "نامشخص";
  const before = payload.edit
    ? (payload.edit.original_text ?? payload.edit.original_caption ?? "")
    : undefined;
  const oldCard = !payload.edit ? "" :
    '<section class="version"><h2>نسخهٔ فعلی</h2><div class="bubble">' +
    escapeHtml(String(before)).replace(/\n/gu, "<br>") + '</div>' +
    mediaSummary({ media: payload.preview?.media ?? [] }, token) +
    keyboardPreview(payload.edit.original_reply_markup, "دکمه‌های فعلی") +
    '</section>';
  const content = previewContent(payload);
  const newCard = '<section class="version"><h2>' +
    (payload.edit ? "نسخهٔ پیشنهادی" : "پیش‌نمایش در چت") +
    '</h2><div class="bubble ' + (payload.preview?.kind === "rich" ? "rich" : "") + '">' +
    content + mediaSummary(payload.preview ?? {}, token) +
    (payload.preview?.reply_markup !== undefined
      ? keyboardPreview(payload.preview.reply_markup, "دکمه‌های پیشنهادی")
      : payload.edit ? keyboardPreview(payload.edit.original_reply_markup, "دکمه‌های پیشنهادی") : "") +
    '</div></section>';
  const safeToken = JSON.stringify(token);
  const decisionControls = row.status === "pending" && row.admin_requested_at == null
    ? '<label for="feedback" class="meta">توضیح برای مدیر (اختیاری)</label>' +
      '<textarea id="feedback" maxlength="1000" placeholder="توضیح یا نکته‌ای برای مدیر بنویس…"></textarea>' +
      '<div class="actions"><button id="approve">درخواست تأیید و اجرا</button>' +
      '<button id="changes">درخواست تغییر</button><button id="reject">درخواست رد</button></div>'
    : '<div class="info">درخواست به مدیر ثبت‌شده در تلگرام ارسال شده است. تصمیم نهایی فقط از طریق دکمه‌های گفت‌وگوی خصوصی مدیر ثبت می‌شود.</div>';
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><title>${title}</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,sans-serif;background:#0e1621;color:#e8edf2}
*{box-sizing:border-box}body{margin:0;padding:24px;min-height:100vh}
main{width:min(100%,760px);margin:0 auto}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}
h1{font-size:21px;margin:0}h2{font-size:14px;color:#9fb0c2;margin:0 0 10px}
.meta{color:#8f9daa;font-size:13px;line-height:1.9}
.chat{border:1px solid #293849;border-radius:20px;padding:18px;background:linear-gradient(150deg,#142334,#101a27)}
.version{margin:0 0 18px}.bubble{max-width:640px;margin-inline-start:auto;padding:14px 16px;border-radius:16px 16px 4px 16px;background:#1f3a50;line-height:1.75;overflow-wrap:anywhere;white-space:normal}
.bubble.rich{background:#1b3444}.bubble a{color:#6fc4ff}.bubble pre{white-space:pre-wrap;background:#101a25;padding:10px;border-radius:8px}
.media{display:flex;gap:10px;align-items:center;padding:10px;border-radius:10px;background:#0f2635}.media span{font-size:12px;color:#b9c9d6;overflow-wrap:anywhere}.media-preview{display:grid;gap:10px;margin-top:12px}.media-preview figure{margin:0}.media-preview img,.media-preview video{display:block;width:100%;max-height:420px;object-fit:contain;border-radius:12px;background:#09121b}.keyboard-preview{margin-top:14px;padding-top:12px;border-top:1px solid #34495c}.keyboard-preview h3{margin:0 0 8px;color:#aab8c5;font-size:12px}.keyboard-row{display:flex;gap:6px;margin:6px 0}.keyboard-button{flex:1;min-width:0;padding:8px 6px;border-radius:8px;text-align:center;background:#253e53;border:1px solid #37536a;overflow-wrap:anywhere}.keyboard-button small{display:block;color:#a9bfd0;font-size:10px}.keyboard-empty{font-size:12px;color:#8798a8;padding:8px}
.info{padding:12px 14px;border:1px solid #2b3b4a;border-radius:12px;color:#9eafbf;font-size:13px;margin:14px 0}
textarea{width:100%;min-height:92px;resize:vertical;border-radius:12px;border:1px solid #34495c;background:#101a25;color:#eff5fa;padding:12px;font:inherit}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
button{border:0;border-radius:10px;padding:12px 18px;font:600 14px system-ui;cursor:pointer}
#approve{background:#2ea86b;color:#041c11}#reject{background:#3a4652;color:white}#changes{background:#d59b38;color:#221500}
button:disabled{opacity:.55;cursor:wait}#status{margin-top:16px;padding:12px;border-radius:10px;display:none;background:#1e3040;color:#eaf1f7}
@media(max-width:520px){body{padding:14px}header{align-items:flex-start;flex-direction:column}.actions button{flex:1}}
</style></head>
<body><main>
<header><h1>${title}</h1><div class="meta">Telegram Bot MCP · بازبینی پیش از اجرا</div></header>
<div class="meta">مقصد: <bdi>${escapeHtml(String(target))}</bdi> · شناسهٔ درخواست: <code>${escapeHtml(token.slice(0,8))}…</code></div>
<div class="chat">${oldCard}${newCard}</div>
<div class="info">این پیش‌نمایش شبیه‌سازی مرورگری از محتوای پیام است؛ نتیجهٔ نهایی ممکن است به‌دلیل فونت، نسخهٔ کلاینت Telegram، مجوز چت یا محدودیت‌های API کمی متفاوت باشد. هیچ تغییری تا زمان تأیید انجام نمی‌شود.</div>
${decisionControls}
<div id="status" role="status" aria-live="polite"></div>
</main>
<script>
const token=${safeToken};
const statusNode=document.getElementById("status");
const buttons=[...document.querySelectorAll("button")];
async function decide(decision){
  buttons.forEach(button=>button.disabled=true);
  statusNode.style.display="block";statusNode.textContent="در حال ثبت تصمیم…";
  try{
    const response=await fetch("/review/"+encodeURIComponent(token)+"/decision",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({decision,feedback:document.getElementById("feedback").value})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error_description||"درخواست انجام نشد.");
    statusNode.textContent=data.message||"تصمیم ثبت شد.";
    buttons.forEach(button=>button.hidden=true);
    document.getElementById("feedback").disabled=true;
  }catch(error){
    statusNode.textContent=error.message||"ارتباط برقرار نشد.";
    buttons.forEach(button=>button.disabled=false);
  }
}
document.getElementById("approve")?.addEventListener("click",()=>decide("approve"));
document.getElementById("reject")?.addEventListener("click",()=>decide("reject"));
document.getElementById("changes")?.addEventListener("click",()=>decide("changes"));
</script></body></html>`;
}

function archiveMessage(message) {
  const mediaKeys = ["photo","video","animation","document","audio","voice","video_note","sticker"];
  let mediaType = null, media = null;
  if (Array.isArray(message.photo) && message.photo.length) {
    mediaType = "photo";
    media = [...message.photo].sort((a,b)=>(b.file_size??0)-(a.file_size??0))[0];
  } else {
    for (const key of mediaKeys) {
      if (message[key] && typeof message[key] === "object") { mediaType=key;media=message[key];break; }
    }
  }
  const content = {
    message_id: message.message_id,
    chat: message.chat,
    date: message.date ?? null,
    edit_date: message.edit_date ?? null,
    text: message.text ?? null,
    caption: message.caption ?? null,
    entities: message.entities ?? null,
    caption_entities: message.caption_entities ?? null,
    media_group_id: message.media_group_id ?? null,
    media_type: mediaType,
    media: media ? {
      file_id:media.file_id??null,file_unique_id:media.file_unique_id??null,
      file_size:media.file_size??null,width:media.width??null,height:media.height??null,
    } : null,
    media_items: Array.isArray(message.photo)
      ? message.photo.map((item) => ({ type: "photo", file_id: item.file_id ?? null, file_unique_id: item.file_unique_id ?? null }))
      : media ? [{ type: mediaType, file_id: media.file_id ?? null, file_unique_id: media.file_unique_id ?? null }] : [],
    rich_message: message.rich_message ?? null,
    reply_markup: message.reply_markup ?? null,
    from: message.from ? { id:message.from.id??null,username:message.from.username??null } : null,
  };
  return {
    chat_id:String(message.chat.id),message_id:message.message_id,
    chat_type:message.chat.type??null,message_date:message.date??null,
    edit_date:message.edit_date??null,from_user_id:message.from?.id!==undefined?String(message.from.id):null,
    text:message.text??null,caption:message.caption??null,content,
    file_id:media?.file_id??null,file_unique_id:media?.file_unique_id??null,
    media_type:mediaType,
  };
}

async function archiveCopiedMessage(db, payload, result, now) {
  const telegram = payload?.telegram;
  const destinationChatId = telegram?.payload?.chat_id;
  const sourceContent = telegram?.archive_source?.content;
  const numericDestination = Number(destinationChatId);
  if (typeof destinationChatId !== "string" ||
      !/^-?\d{1,20}$/u.test(destinationChatId) ||
      !Number.isSafeInteger(numericDestination) ||
      !Number.isInteger(result?.message_id) || result.message_id < 0) {
    throw new Error("Telegram returned an invalid MessageId or destination.");
  }
  // MessageId 0 is a valid scheduled result, but cannot yet be addressed.
  if (result.message_id === 0) {
    return { chat: { id: numericDestination }, message_id: 0, archived: false };
  }
  if (!sourceContent || typeof sourceContent !== "object" || Array.isArray(sourceContent)) {
    throw new Error("Telegram returned MessageId, but the source archive snapshot was invalid.");
  }

  const content = JSON.parse(JSON.stringify(sourceContent));
  const sourceMedia = {
    media_type: sourceContent.media_type ?? null,
    media: sourceContent.media ?? null,
    media_items: Array.isArray(sourceContent.media_items) ? sourceContent.media_items : [],
    rich_message: sourceContent.rich_message ?? null,
  };
  content.message_id = result.message_id;
  content.chat = { id: numericDestination, type: null, username: null, title: null };
  content.date = Number.isInteger(result.date) ? result.date : now;
  content.edit_date = null;
  content.from = null;
  content.media_group_id = null;
  content.reply_markup = telegram.payload.reply_markup ?? null;
  // copyMessage returns only MessageId, so Telegram has not supplied the
  // destination media file IDs or a full destination Message. Preserve source
  // media as provenance, not as media belonging to the copied destination.
  content.copy_snapshot_partial = true;
  content.copied_from = {
    chat_id: String(telegram.payload.from_chat_id),
    message_id: telegram.payload.message_id,
    ...sourceMedia,
  };
  content.media = null;
  content.media_items = [];
  content.rich_message = null;
  content.rich_media = [];
  content.file_id = null;
  content.file_unique_id = null;
  if (Object.hasOwn(telegram.payload, "caption")) {
    content.caption = telegram.payload.caption ?? null;
    content.caption_entities = telegram.payload.caption_entities ?? null;
  }

  await upsertTelegramMessage(db, {
    chat_id: destinationChatId,
    message_id: result.message_id,
    chat_type: null,
    message_date: content.date,
    edit_date: null,
    from_user_id: null,
    text: content.text ?? null,
    caption: content.caption ?? null,
    content,
    file_id: null,
    file_unique_id: null,
    media_type: content.media_type ?? null,
  }, now, "mcp_copy");

  return { chat: { id: numericDestination }, message_id: result.message_id };
}

async function releaseReviewEditLock(db, row, tokenHash, suppliedPayload = null) {
  let payload = suppliedPayload;
  if (!payload) {
    try { payload = JSON.parse(row.payload_json); } catch { payload = null; }
  }
  const edit = payload?.edit;
  if (!edit?.chat_id || !Number.isInteger(edit.message_id)) return false;
  return releaseMessageEditLock(db, edit.chat_id, edit.message_id, tokenHash);
}

async function hasActiveReviewGrant(db, row) {
  const grant = await getGrant(db, row.grant_id);
  const scopes = String(grant?.scopes ?? "").split(/\s+/u);
  return Boolean(grant && (grant.revoked_at === null || grant.revoked_at === undefined) &&
    scopes.includes(row.required_scope));
}

const REVIEW_MEDIA_MAX_BYTES = 4 * 1024 * 1024;
const REVIEW_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function mediaResponseError(message, status) {
  return new Response(message, {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
      "cross-origin-resource-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function handleMessageReviewMedia(request, env, token, mediaIndex) {
  if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET" } });
  if (!env?.DB) return mediaResponseError("Not found.", 404);
  if (!/^[A-Za-z0-9_-]{40,60}$/u.test(token) ||
      !Number.isSafeInteger(mediaIndex) || mediaIndex < 0 || mediaIndex > 5) {
    return mediaResponseError("Not found.", 404);
  }
  const tokenHash = await sha256Hex(token);
  const row = await getMessageReviewRequest(env.DB, tokenHash);
  const now = nowSeconds();
  if (!row || row.status !== "pending" || row.expires_at <= now) {
    if (row?.status === "pending" && row.expires_at <= now) {
      await finishMessageReviewRequest(env.DB, tokenHash, "expired", now);
      await releaseReviewEditLock(env.DB, row, tokenHash).catch(() => {});
    }
    return mediaResponseError("Not found.", 404);
  }
  if (!(await hasActiveReviewGrant(env.DB, row))) {
    await finishMessageReviewRequest(env.DB, tokenHash, "failed", now, { feedback: "OAuth grant was revoked while media preview was being accessed." });
    await releaseReviewEditLock(env.DB, row, tokenHash).catch(() => {});
    return mediaResponseError("Not found.", 404);
  }
  let payload;
  try { payload = JSON.parse(row.payload_json); } catch { payload = null; }
  const item = Array.isArray(payload?.preview?.media) ? payload.preview.media[mediaIndex] : null;
  if (!item) return mediaResponseError("Not found.", 404);
  const type = String(item.type ?? "").toLowerCase();
  const isImage = ["photo", "image", "sticker"].includes(type);
  const isVideo = ["video", "animation"].includes(type);
  if (!isImage && !isVideo) return mediaResponseError("Unsupported media preview.", 415);

  if (Number.isInteger(item.upload_index)) {
    const upload = payload?.telegram?.uploads?.[item.upload_index];
    if (!upload || (item.upload_field && item.upload_field !== upload.field) ||
        typeof upload.content_base64 !== "string") {
      return mediaResponseError("Not found.", 404);
    }
    let bytes;
    try { bytes = decodeBase64Upload(upload.content_base64, MAX_UPLOAD_BYTES); }
    catch { return mediaResponseError("Uploaded media is unavailable.", 415); }
    if (bytes.byteLength > REVIEW_MEDIA_MAX_BYTES) return mediaResponseError("Media exceeds the preview limit.", 413);
    const contentType = String(upload.content_type ?? "").split(";")[0].trim().toLowerCase();
    const allowed = isImage
      ? REVIEW_IMAGE_TYPES.has(contentType)
      : contentType === "video/mp4" || contentType === "image/gif";
    if (!allowed) return mediaResponseError("Uploaded media is not previewable.", 415);
    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": contentType,
        "content-length": String(bytes.byteLength),
        "content-disposition": "inline",
        "cache-control": "no-store",
        "cross-origin-resource-policy": "same-origin",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      },
    });
  }
  if (validateFileId(item.file_id)) return mediaResponseError("Not found.", 404);

  try {
    const fetchFn = env.__telegramFetch ?? fetch;
    const file = await telegramRequest(env, "getFile", { file_id: item.file_id }, fetchFn);
    if (!file?.file_path) return mediaResponseError("Media is unavailable.", 404);
    const downloaded = await telegramDownload(env, file.file_path, fetchFn, REVIEW_MEDIA_MAX_BYTES);
    const contentType = String(downloaded.content_type ?? "").split(";")[0].trim().toLowerCase();
    const allowed = isImage
      ? REVIEW_IMAGE_TYPES.has(contentType)
      : contentType === "video/mp4" || contentType === "image/gif";
    if (!allowed) return mediaResponseError("Telegram returned an unsupported media type.", 415);
    const binary = atob(downloaded.base64);
    if (binary.length > REVIEW_MEDIA_MAX_BYTES) return mediaResponseError("Media exceeds the preview limit.", 413);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": contentType,
        "content-length": String(bytes.byteLength),
        "content-disposition": "inline",
        "cache-control": "no-store",
        "cross-origin-resource-policy": "same-origin",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      },
    });
  } catch {
    return mediaResponseError("Media preview could not be loaded.", 502);
  }
}

async function queueMessageReviewForAdmin(request, env, row, tokenHash, requestedDecision, feedback, now) {
  const db = env.DB;
  const admin = await getTelegramAdmin(db);
  if (!admin) {
    return { status: 503, body: { error: "admin_unavailable", error_description: "The registered Telegram admin is not configured; no operation was executed." } };
  }
  if (!(await hasActiveReviewGrant(db, row))) {
    await finishMessageReviewRequest(db, tokenHash, "failed", now, {
      feedback: "OAuth grant was revoked before the owner decision was requested.",
    });
    await releaseReviewEditLock(db, row, tokenHash).catch(() => {});
    return { status: 403, body: { error: "unauthorized", error_description: "The OAuth grant is no longer active." } };
  }
  if (!(await awaitMessageReviewAdmin(db, tokenHash, feedback, now))) {
    return { status: 409, body: { error: "conflict", error_description: "This review request has already expired or has another decision pending." } };
  }

  try {
    const actionIds = {};
    for (const decision of ["approve", "reject", "changes"]) {
      const id = randomToken(8);
      actionIds[decision] = id;
      await createTelegramMenuAction(db, {
        id,
        action: "message_review_" + decision,
        target: tokenHash,
        createdAt: now,
        expiresAt: row.expires_at,
      });
    }
    let payload;
    try { payload = JSON.parse(row.payload_json); } catch { payload = null; }
    if (!payload || !payload.telegram) throw new Error("Stored review payload is invalid.");

    const previewText = String(payload.preview?.text ?? payload.preview?.html ?? "")
      .replace(/<[^>]*>/gu, " ")
      .replace(/&nbsp;/giu, " ")
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 600);
    const target = payload.telegram.payload?.chat_id ?? payload.edit?.chat_id ?? "نامشخص";
    const requestedLabels = {
      approve: "تأیید و اجرا",
      reject: "رد",
      changes: "درخواست تغییر",
    };
    const message = [
      "🔐 <b>درخواست بررسی عملیات MCP</b>",
      "",
      "<b>عملیات:</b> " + escapeHtml(String(row.action ?? "نامشخص")),
      "<b>روش Telegram:</b> <code>" + escapeHtml(String(payload.telegram.method ?? "نامشخص")) + "</code>",
      "<b>مقصد:</b> <code>" + escapeHtml(String(target)) + "</code>",
      "<b>انتخاب اولیه از صفحه:</b> " + escapeHtml(requestedLabels[requestedDecision]),
      previewText ? "<b>پیش‌نمایش:</b> " + escapeHtml(previewText) : "",
      feedback ? "<b>توضیح:</b> " + escapeHtml(feedback) : "",
      "<b>مهلت تصمیم:</b> ۲۰ دقیقه از زمان ساخت درخواست",
      "",
      "انتخاب صفحه به‌تنهایی هیچ عملیاتی را اجرا نمی‌کند. تصمیم نهایی را از همین گفت‌وگوی خصوصی تلگرام انتخاب کن.",
    ].filter(Boolean).join("\n");
    const reviewPath = new URL(request.url).pathname;
    const reviewToken = reviewPath.split("/").filter(Boolean)[1] ?? "";
    const reviewUrl = new URL("/review/" + encodeURIComponent(reviewToken), new URL(request.url).origin).toString();
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: "✅ تأیید و اجرا", callback_data: "act:" + actionIds.approve },
          { text: "✏️ درخواست تغییر", callback_data: "act:" + actionIds.changes },
          { text: "❌ رد", callback_data: "act:" + actionIds.reject },
        ],
        [{ text: "👁 مشاهده پیش‌نمایش", url: reviewUrl }],
      ],
    };

    await telegramRequest(env, "sendMessage", {
      chat_id: admin.chat_id,
      text: message,
      parse_mode: "HTML",
      reply_markup: replyMarkup,
      disable_web_page_preview: true,
    }, env.__telegramFetch ?? fetch);
    return {
      status: 200,
      body: {
        status: "awaiting_admin",
        message: "درخواست برای مدیر ثبت‌شده در تلگرام ارسال شد؛ هیچ عملیاتی هنوز اجرا نشده است.",
      },
    };
  } catch {
    await deleteMessageReviewMenuActions(db, tokenHash).catch(() => {});
    await resetMessageReviewAdmin(db, tokenHash).catch(() => {});
    return {
      status: 502,
      body: {
        error: "admin_notification_failed",
        error_description: "The review request could not be delivered to the registered Telegram admin. No Telegram operation was executed.",
      },
    };
  }
}

export async function handleMessageReviewAdminDecision(db, env, tokenHash, decision, actor) {
  if (!/^[a-f0-9]{64}$/u.test(String(tokenHash)) ||
      !["approve", "reject", "changes"].includes(decision)) {
    return { status: "invalid", message: "درخواست بازبینی معتبر نیست." };
  }
  const admin = await getTelegramAdmin(db);
  if (!admin || !actor ||
      String(actor.chatId) !== String(admin.chat_id) ||
      String(actor.userId) !== String(admin.user_id)) {
    return { status: "forbidden", message: "فقط مدیر ثبت‌شده اجازهٔ تعیین تکلیف این درخواست را دارد." };
  }

  const row = await getMessageReviewRequest(db, tokenHash, false);
  const now = nowSeconds();
  if (!row || row.status !== "pending" || row.admin_requested_at == null || row.expires_at <= now) {
    await deleteMessageReviewMenuActions(db, tokenHash).catch(() => {});
    return { status: "expired", message: "این درخواست منقضی شده یا قبلاً تعیین تکلیف شده است." };
  }
  const claimed = await claimMessageReviewRequest(db, tokenHash, now);
  if (!claimed) {
    await deleteMessageReviewMenuActions(db, tokenHash).catch(() => {});
    return { status: "conflict", message: "این درخواست قبلاً تعیین تکلیف شده است." };
  }

  const feedback = String(row.feedback ?? "").trim();
  let payload = null;
  try { payload = JSON.parse(row.payload_json); } catch { payload = null; }
  try {
    if (decision !== "approve") {
      const status = decision === "reject" ? "rejected" : "changes_requested";
      await finishMessageReviewRequest(db, tokenHash, status, now, { feedback });
      await releaseReviewEditLock(db, row, tokenHash, payload).catch(() => {});
      return {
        status,
        message: status === "rejected"
          ? "❌ درخواست رد شد؛ هیچ پیامی ارسال یا ویرایش نشد."
          : "✏️ درخواست تغییر ثبت شد؛ نسخهٔ جدید را از طریق ابزار MCP ارسال کن.",
      };
    }

    const grant = await getGrant(db, row.grant_id);
    const scopes = String(grant?.scopes ?? "").split(/\s+/u);
    if (!payload || !grant ||
        (grant.revoked_at !== null && grant.revoked_at !== undefined) ||
        !scopes.includes(row.required_scope)) {
      await finishMessageReviewRequest(db, tokenHash, "failed", now, {
        feedback: "OAuth grant is no longer active.",
      });
      await releaseReviewEditLock(db, row, tokenHash, payload).catch(() => {});
      return { status: "unauthorized", message: "مجوز OAuth لغو شده یا دسترسی لازم را ندارد؛ هیچ عملیاتی اجرا نشد." };
    }

    const approvalRow = await getMessageReviewRequest(db, tokenHash, true);
    if (!approvalRow) throw new Error("Review request is unavailable.");
    payload = JSON.parse(approvalRow.payload_json);
    if (!payload || typeof payload !== "object" || !payload.telegram) {
      throw new Error("Stored review payload is invalid.");
    }

    let oldRecord = null;
    if (payload.edit) {
      const locked = await claimMessageEditLock(
        db, payload.edit.chat_id, payload.edit.message_id, tokenHash, row.grant_id,
        now, REVIEW_PROCESSING_LOCK_TTL_SECONDS,
      );
      if (!locked) {
        await finishMessageReviewRequest(db, tokenHash, "failed", now, {
          feedback: "The message edit lock is no longer owned by this review.",
        });
        return { status: "conflict", message: "قفل ویرایش دیگر متعلق به این درخواست نیست؛ پیش‌نمایش تازه بساز." };
      }
      oldRecord = await getTelegramMessage(db, payload.edit.chat_id, payload.edit.message_id);
      if (!oldRecord || oldRecord.content_json !== payload.edit.original_content_json) {
        await finishMessageReviewRequest(db, tokenHash, "failed", now, {
          feedback: "The archived message changed after preview; create a new review.",
        });
        return { status: "conflict", message: "پیام اصلی بعد از پیش‌نمایش تغییر کرده است؛ پیش‌نمایش تازه بساز." };
      }
      await recordTelegramMessageVersion(db, payload.edit.chat_id, payload.edit.message_id, now);
    }

    let result;
    if (payload.telegram.upload || payload.telegram.uploads) {
      const storedUploads = Array.isArray(payload.telegram.uploads)
        ? payload.telegram.uploads
        : [{
            field: payload.telegram.method === "sendDocument" ? "document" : "",
            ...payload.telegram.upload,
          }];
      if (!storedUploads.length || storedUploads.length > 10) throw new Error("Stored upload list is invalid.");
      const files = [];
      let totalBytes = 0;
      for (const upload of storedUploads) {
        const bytes = decodeBase64Upload(upload.content_base64, MAX_UPLOAD_BYTES);
        totalBytes += bytes.byteLength;
        if (totalBytes > MAX_UPLOAD_BYTES) throw new Error("Stored uploads exceed the 8 MiB combined limit.");
        files.push({
          field: upload.field,
          bytes,
          filename: upload.filename,
          contentType: upload.content_type,
        });
      }
      result = await telegramUpload(env, payload.telegram.method, payload.telegram.payload, files, env.__telegramFetch ?? fetch);
    } else {
      result = await telegramRequest(env, payload.telegram.method, payload.telegram.payload, env.__telegramFetch ?? fetch);
    }

    const isMediaGroup = payload.telegram.method === "sendMediaGroup";
    if (isMediaGroup && (
      !Array.isArray(result) ||
      result.length < 2 ||
      result.length > 10 ||
      result.some(message => message?.chat?.id === undefined || !Number.isInteger(message.message_id))
    )) {
      throw new Error("Telegram returned an invalid sendMediaGroup result; the album could not be archived safely.");
    }

    const resultMessages = Array.isArray(result) ? result : [result];
    const archivedResultMessages = [];
    if (payload.telegram.method === "copyMessage") {
      archivedResultMessages.push(await archiveCopiedMessage(db, payload, result, now));
    } else {
      for (const message of resultMessages) {
        if (message?.chat?.id !== undefined && Number.isInteger(message.message_id)) {
          await upsertTelegramMessage(db, archiveMessage(message), now, "mcp");
          archivedResultMessages.push(message);
        }
      }
    }

    if (archivedResultMessages.length === 0 && oldRecord && payload.edit) {
      let content = {};
      try { content = JSON.parse(oldRecord.content_json); } catch { content = {}; }
      const nextMessage = {
        chat: { id: Number(oldRecord.chat_id), type: oldRecord.chat_type },
        message_id: oldRecord.message_id,
        date: oldRecord.message_date,
        edit_date: now,
        text: payload.edit.field === "text" ? payload.edit.new_value : oldRecord.text,
        caption: payload.edit.field === "caption" ? payload.edit.new_value : oldRecord.caption,
        reply_markup: payload.edit.field === "markup" ? payload.edit.new_value : content.reply_markup,
      };
      if (oldRecord.media_type && content.media) {
        nextMessage[oldRecord.media_type] = {
          file_id: content.media.file_id,
          file_unique_id: content.media.file_unique_id,
          file_size: content.media.file_size,
          width: content.media.width,
          height: content.media.height,
        };
      }
      await upsertTelegramMessage(db, archiveMessage(nextMessage), now, "mcp_edit");
    }

    const resultMessageIds = archivedResultMessages.map(message => message.message_id);
    const resultIsNotArchived = archivedResultMessages.some((message) => message.archived === false);
    const resultSummary = {
      message_id: resultMessageIds[0] ?? payload.edit?.message_id ?? null,
      ...(isMediaGroup ? { message_ids: resultMessageIds } : {}),
      chat_id: payload.telegram.payload.chat_id ?? archivedResultMessages[0]?.chat?.id ?? null,
      ...(resultIsNotArchived ? { archived: false } : {}),
    };
    await finishMessageReviewRequest(db, tokenHash, "approved", now, {
      result: resultSummary,
      feedback,
    });
    return {
      status: "approved",
      message: resultIsNotArchived
        ? "✅ Telegram درخواست را پذیرفت، اما هنوز Message ID قابل استفاده‌ای برنگرداند؛ بنابراین نتیجه فعلاً در آرشیو ثبت نشد."
        : "✅ تأیید شد و عملیات با موفقیت به Telegram ارسال شد.",
      result: resultSummary,
    };
  } catch (error) {
    await finishMessageReviewRequest(db, tokenHash, "failed", now, {
      feedback: "Telegram operation failed or its result could not be archived: " +
        String(error?.message ?? "unknown").slice(0, 300),
    });
    return {
      status: "failed",
      message: "Telegram خطا داد یا نتیجه قابل ثبت نبود. برای جلوگیری از ارسال تکراری، این تأیید دوباره قابل استفاده نیست.",
    };
  } finally {
    if (payload?.edit) await releaseReviewEditLock(db, row, tokenHash, payload).catch(() => {});
    await deleteMessageReviewMenuActions(db, tokenHash).catch(() => {});
  }
}

export async function handleMessageReview(request, env, token, decision = false) {
  const db = env?.DB;
  if (!db) return new Response("Database unavailable.", { status: 503 });
  if (!/^[A-Za-z0-9_-]{40,60}$/u.test(token)) return new Response("Not found.", { status: 404 });

  const tokenHash = await sha256Hex(token);
  const row = await getMessageReviewRequest(db, tokenHash, false);
  if (!row) return new Response("Not found.", { status: 404, headers: { "cache-control": "no-store" } });

  const now = nowSeconds();
  const reviewIsOpen = row.status === "pending";
  if (row.expires_at <= now && reviewIsOpen) {
    await finishMessageReviewRequest(db, tokenHash, "expired", now);
    await releaseReviewEditLock(db, row, tokenHash).catch(() => {});
    await deleteMessageReviewMenuActions(db, tokenHash).catch(() => {});
  }

  if (!decision) {
    if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET" } });
    if (!reviewIsOpen || row.expires_at <= now) {
      return new Response("<!doctype html><meta charset=utf-8><title>درخواست پایان‌یافته</title><p>این درخواست دیگر فعال نیست.</p>", {
        status: 410,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "x-frame-options": "DENY",
        },
      });
    }
    if (!(await hasActiveReviewGrant(db, row))) {
      await finishMessageReviewRequest(db, tokenHash, "failed", now, {
        feedback: "OAuth grant was revoked before the review page was opened.",
      });
      await releaseReviewEditLock(db, row, tokenHash).catch(() => {});
      await deleteMessageReviewMenuActions(db, tokenHash).catch(() => {});
      return new Response("<!doctype html><meta charset=utf-8><title>دسترسی لغو شد</title><p>مجوز این درخواست دیگر فعال نیست.</p>", {
        status: 403,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
        },
      });
    }
    return new Response(messageReviewPage(row, token), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
      },
    });
  }

  if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
  const origin = request.headers.get("origin");
  if (origin !== new URL(request.url).origin ||
      (request.headers.get("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) {
    return new Response(JSON.stringify({
      error: "forbidden",
      error_description: "A same-origin browser request is required to request an owner decision.",
    }), { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
  const contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return new Response(JSON.stringify({ error: "invalid_request", error_description: "JSON is required." }), {
      status: 415, headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  const bodyBytes = await readBodyBytes(request, REVIEW_DECISION_MAX_BODY_BYTES);
  if (bodyBytes === null) {
    return new Response(JSON.stringify({ error: "invalid_request", error_description: "Request body is too large." }), {
      status: 413, headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  let body;
  try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes)); }
  catch { body = null; }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      !["approve", "reject", "changes"].includes(body.decision) ||
      (body.feedback !== undefined && (typeof body.feedback !== "string" || body.feedback.length > 1000))) {
    return new Response(JSON.stringify({ error: "invalid_request", error_description: "Invalid review decision." }), {
      status: 400, headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  if (row.status !== "pending" || row.admin_requested_at != null || row.expires_at <= now) {
    return new Response(JSON.stringify({ error: "conflict", error_description: "This review request has already expired or has a decision pending." }), {
      status: 409, headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  const queued = await queueMessageReviewForAdmin(
    request, env, row, tokenHash, body.decision, String(body.feedback ?? "").trim(), now,
  );
  return new Response(JSON.stringify(queued.body), {
    status: queued.status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
