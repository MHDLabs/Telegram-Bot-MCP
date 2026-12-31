// Typed Telegram Bot API adapter. Only allowlisted methods may be called;
// there is no generic method proxy. The bot token never appears in error
// messages, logs, or tool results. Timeouts bound every call and Telegram
// 429 responses surface retry_after instead of being blindly retried.
const TELEGRAM_API = "https://api.telegram.org";

function telegramRequestError(message, deliveryStatus = "failed") {
  const error = new Error(message);
  error.deliveryStatus = deliveryStatus;
  return error;
}

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const MAX_UPLOAD_BASE64_LENGTH = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4;
export function decodeBase64Upload(value, maxBytes = MAX_UPLOAD_BYTES) {
  if (typeof value !== "string" || value.length === 0 ||
      value.length > Math.ceil(maxBytes / 3) * 4 ||
      value.length % 4 !== 0) {
    throw new Error("Upload content must be canonical base64.");
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const dataLength = value.length - padding;
  if ((padding === 2 && dataLength % 4 !== 2) ||
      (padding === 1 && dataLength % 4 !== 3) ||
      (padding === 0 && dataLength % 4 !== 0)) {
    throw new Error("Upload content must be canonical base64.");
  }
  for (let index = 0; index < dataLength; index += 1) {
    const code = value.charCodeAt(index);
    const valid = (code >= 65 && code <= 90) || (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) || code === 43 || code === 47;
    if (!valid) throw new Error("Upload content must be canonical base64.");
  }
  for (let index = dataLength; index < value.length; index += 1) {
    if (value.charCodeAt(index) !== 61) throw new Error("Upload content must be canonical base64.");
  }
  let binary;
  try { binary = atob(value); }
  catch { throw new Error("Upload content must be valid base64."); }
  if (binary.length === 0 || binary.length > maxBytes || btoa(binary) !== value) {
    throw new Error("Upload content is empty, oversized, or invalid base64.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

const ALLOWED_METHODS = new Set([
  "getMe",
  "getWebhookInfo",
  "setWebhook",
  "deleteWebhook",
  "getChat",
  "getChatMemberCount",
  "sendMessage",
  "answerCallbackQuery",
  "sendRichMessage",
  "sendPhoto",
  "sendVideo",
  "sendDocument",
  "sendSticker",
  "sendAudio",
  "sendVoice",
  "sendAnimation",
  "sendLocation",
  "sendPoll",
  "sendMediaGroup",
  "getFile",
  "editMessageText",
  "editMessageCaption",
  "editMessageReplyMarkup",
  "deleteMessage",
  "copyMessage",
  "forwardMessage",
  "pinChatMessage",
  "unpinChatMessage",
]);

export function isAllowedTelegramMethod(method) {
  return ALLOWED_METHODS.has(method);
}

export async function telegramRequest(env, method, payload = {}, fetchFn = (...args) => fetch(...args)) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  }
  if (!ALLOWED_METHODS.has(method)) {
    throw new Error("Telegram method is not allowed.");
  }

  let response;
  try {
    response = await fetchFn(
      TELEGRAM_API + "/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      },
    );
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw telegramRequestError("Telegram request timed out.", "unknown");
    }
    throw telegramRequestError("Telegram request failed: network error.", "unknown");
  }

  if (response.status === 429) {
    let retryAfter = null;
    try {
      const body = await response.json();
      if (typeof body?.parameters?.retry_after === "number") {
        retryAfter = body.parameters.retry_after;
      }
    } catch {
      // Fall through to the generic rate-limit error.
    }
    throw telegramRequestError(
      "Telegram rate limit exceeded." +
        (retryAfter !== null ? " Retry after " + retryAfter + " seconds." : ""),
      "failed",
    );
  }

  let result;
  try {
    result = await response.json();
  } catch {
    const deliveryStatus = response.status >= 400 && response.status < 500 ? "failed" : "unknown";
    throw telegramRequestError("Telegram returned an unreadable response.", deliveryStatus);
  }

  if (!response.ok || result?.ok !== true) {
    const description = typeof result?.description === "string"
      ? result.description
      : "Unknown Telegram API error.";
    // Strip any echoed token-like material defensively.
    const safeDescription = description.split(env.TELEGRAM_BOT_TOKEN).join("[redacted]");
    throw telegramRequestError(
      "Telegram " + method + " failed: " + safeDescription,
      response.status >= 500 ? "unknown" : "failed",
    );
  }

  return result.result;
}

// Media arguments accept Telegram file_id values only. URLs are rejected
// so tools cannot turn the bot into an arbitrary file fetcher.
export function validateFileId(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024) {
    return "A Telegram file_id is required (maximum 1024 characters).";
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(value)) return "URLs are not accepted; upload references are not accepted; use a Telegram file_id.";
  return null;
}

export async function telegramUpload(env, method, fields, files, fetchFn = (...args) => fetch(...args)) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  const uploads = Array.isArray(files) ? files : [files];
  if (!["sendDocument", "sendAnimation", "sendSticker", "sendRichMessage"].includes(method)) {
    throw new Error("Telegram upload method is not allowed.");
  }
  if (!uploads.length || uploads.length > 10) throw new Error("One to ten upload files are required.");
  const seen = new Set();
  let totalBytes = 0;
  for (const file of uploads) {
    if (!file || typeof file.field !== "string" || !/^[A-Za-z0-9_-]{1,80}$/u.test(file.field) ||
        seen.has(file.field) || !(file.bytes instanceof Uint8Array) || file.bytes.byteLength === 0 ||
        typeof file.filename !== "string" || !file.filename || file.filename.length > 128) {
      throw new Error("A valid, non-empty multipart upload is required.");
    }
    totalBytes += file.bytes.byteLength;
    if (totalBytes > MAX_UPLOAD_BYTES) throw new Error("Multipart uploads exceed the 8 MiB combined limit.");
    seen.add(file.field);
  }
  if (method !== "sendRichMessage") {
    const expected = { sendDocument: "document", sendAnimation: "animation", sendSticker: "sticker" }[method];
    if (uploads.length !== 1 || uploads[0].field !== expected) {
      throw new Error("The multipart file field does not match the Telegram method.");
    }
  } else {
    const richMedia = fields?.rich_message?.media;
    const attached = new Set((Array.isArray(richMedia) ? richMedia : [])
      .map((item) => item?.media?.media)
      .filter((value) => typeof value === "string" && value.startsWith("attach://"))
      .map((value) => value.slice("attach://".length)));
    if (attached.size !== uploads.length || uploads.some((file) => !attached.has(file.field))) {
      throw new Error("Rich message upload fields must match its attach:// media references.");
    }
  }
  const form = new FormData();
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (value === undefined || value === null) continue;
    form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  for (const file of uploads) {
    form.append(file.field, new Blob([file.bytes], { type: file.contentType || "application/octet-stream" }), file.filename);
  }
  let response;
  try {
    response = await fetchFn(TELEGRAM_API + "/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw telegramRequestError("Telegram upload timed out.", "unknown");
    }
    throw telegramRequestError("Telegram upload failed: network error.", "unknown");
  }
  let result;
  try { result = await response.json(); }
  catch {
    const deliveryStatus = response.status >= 400 && response.status < 500 ? "failed" : "unknown";
    throw telegramRequestError("Telegram returned an unreadable upload response.", deliveryStatus);
  }
  if (response.status === 429) {
    const retry = result?.parameters?.retry_after;
    throw telegramRequestError(
      "Telegram rate limit exceeded." + (typeof retry === "number" ? " Retry after " + retry + " seconds." : ""),
      "failed",
    );
  }
  if (!response.ok || result?.ok !== true) {
    const description = typeof result?.description === "string" ? result.description : "Unknown Telegram API error.";
    throw telegramRequestError(
      "Telegram " + method + " failed: " + description.split(env.TELEGRAM_BOT_TOKEN).join("[redacted]"),
      response.status >= 500 ? "unknown" : "failed",
    );
  }
  return result.result;
}

export async function telegramDownload(env, filePath, fetchFn = (...args) => fetch(...args), maxBytes = 4 * 1024 * 1024) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  if (typeof filePath !== "string" || !filePath || filePath.startsWith("/") ||
      filePath.includes("..") || !/^[A-Za-z0-9_./-]+$/u.test(filePath)) {
    throw new Error("Telegram returned an invalid file path.");
  }
  let response;
  try {
    response = await fetchFn(TELEGRAM_API + "/file/bot" + env.TELEGRAM_BOT_TOKEN + "/" + filePath, {
      method: "GET",
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
  } catch {
    throw new Error("Telegram file download failed: network error.");
  }
  if (!response.ok) throw new Error("Telegram file download failed with HTTP " + response.status + ".");
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new Error("The requested file exceeds the 4 MiB download limit.");
  const chunks = [];
  let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("The requested file exceeds the 4 MiB download limit.");
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.byteLength; }
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return {
    base64: btoa(binary),
    byte_length: bytes.byteLength,
    content_type: response.headers.get("content-type") ?? "application/octet-stream",
  };
}
