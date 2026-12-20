// Typed Telegram Bot API adapter. Only allowlisted methods may be called;
// there is no generic method proxy. The bot token never appears in error
// messages, logs, or tool results. Timeouts bound every call and Telegram
// 429 responses surface retry_after instead of being blindly retried.
const TELEGRAM_API = "https://api.telegram.org";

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

export async function telegramRequest(env, method, payload = {}, fetchFn = fetch) {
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
      throw new Error("Telegram request timed out.");
    }
    throw new Error("Telegram request failed: network error.");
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
    throw new Error(
      "Telegram rate limit exceeded." +
        (retryAfter !== null ? " Retry after " + retryAfter + " seconds." : ""),
    );
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Telegram returned an unreadable response.");
  }

  if (!response.ok || result?.ok !== true) {
    const description = typeof result?.description === "string"
      ? result.description
      : "Unknown Telegram API error.";
    // Strip any echoed token-like material defensively.
    const safeDescription = description.split(env.TELEGRAM_BOT_TOKEN).join("[redacted]");
    throw new Error("Telegram " + method + " failed: " + safeDescription);
  }

  return result.result;
}

// Media arguments accept Telegram file_id values only. URLs are rejected
// so tools cannot turn the bot into an arbitrary file fetcher.
export function validateFileId(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024) {
    return "A Telegram file_id is required (maximum 1024 characters).";
  }
  if (/^https?:\/\//iu.test(value)) return "URLs are not accepted; use a Telegram file_id.";
  return null;
}

export async function telegramUpload(env, method, fields, file, fetchFn = fetch) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  if (!["sendDocument"].includes(method)) throw new Error("Telegram upload method is not allowed.");
  if (!file || !(file.bytes instanceof Uint8Array) || file.bytes.byteLength === 0) {
    throw new Error("A non-empty upload is required.");
  }
  const form = new FormData();
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (value === undefined || value === null) continue;
    form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  form.append("document", new Blob([file.bytes], { type: file.contentType || "application/octet-stream" }), file.filename);
  let response;
  try {
    response = await fetchFn(TELEGRAM_API + "/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") throw new Error("Telegram upload timed out.");
    throw new Error("Telegram upload failed: network error.");
  }
  let result;
  try { result = await response.json(); }
  catch { throw new Error("Telegram returned an unreadable upload response."); }
  if (response.status === 429) {
    const retry = result?.parameters?.retry_after;
    throw new Error("Telegram rate limit exceeded." + (typeof retry === "number" ? " Retry after " + retry + " seconds." : ""));
  }
  if (!response.ok || result?.ok !== true) {
    const description = typeof result?.description === "string" ? result.description : "Unknown Telegram API error.";
    throw new Error("Telegram " + method + " failed: " + description.split(env.TELEGRAM_BOT_TOKEN).join("[redacted]"));
  }
  return result.result;
}

export async function telegramDownload(env, filePath, fetchFn = fetch, maxBytes = 4 * 1024 * 1024) {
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
