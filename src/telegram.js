const TELEGRAM_API = "https://api.telegram.org";

export async function telegramRequest(env, method, payload = {}) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  }

  const response = await fetch(
    TELEGRAM_API + "/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Telegram returned an unreadable response.");
  }

  if (!response.ok || result?.ok !== true) {
    const description =
      typeof result?.description === "string"
        ? result.description
        : "Unknown Telegram API error.";

    throw new Error("Telegram " + method + " failed: " + description);
  }

  return result.result;
}

export async function sendAdminMessage(env, text) {
  return telegramRequest(env, "sendMessage", {
    chat_id: env.ADMIN_ID,
    text,
  });
}
