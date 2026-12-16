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
  "sendAudio",
  "sendVoice",
  "sendAnimation",
  "sendLocation",
  "sendPoll",
  "sendMediaGroup",
  "editMessageText",
  "deleteMessage",
  "copyMessage",
  "forwardMessage",
  "pinChatMessage",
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
