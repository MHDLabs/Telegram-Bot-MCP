import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const TELEGRAM_API = "https://api.telegram.org";

export function deriveWebhookSecret(botToken) {
  if (typeof botToken !== "string" || botToken.length === 0) {
    throw new Error("TELEGRAM_BOT_TOKEN is required to derive the webhook secret.");
  }
  return createHash("sha256").update(botToken, "utf8").digest("hex");
}

async function telegramRequest(botToken, method, payload = {}) {
  let response;
  try {
    response = await fetch(TELEGRAM_API + "/bot" + botToken + "/" + method, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error("Telegram " + method + " request failed before a response was received.");
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("Telegram " + method + " returned invalid JSON (HTTP " + response.status + ").");
  }

  if (!response.ok || body?.ok !== true) {
    const description = String(body?.description ?? "request rejected")
      .split(botToken).join("[redacted]")
      .slice(0, 200);
    throw new Error("Telegram " + method + " failed (HTTP " + response.status + "): " + description);
  }
  return body.result;
}

async function main() {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const workerValue = process.env.WORKER_URL;
  if (!botToken) throw new Error("TELEGRAM_BOT_TOKEN is required.");
  if (!workerValue) throw new Error("WORKER_URL is required.");

  const worker = new URL(workerValue);
  if (worker.protocol !== "https:" || worker.pathname !== "/" || worker.search || worker.hash ||
      worker.username || worker.password) {
    throw new Error("WORKER_URL must be an HTTPS origin without a path, query or fragment.");
  }

  const webhookUrl = new URL("/webhook/telegram", worker).toString();
  const webhookSecret = deriveWebhookSecret(botToken);

  await telegramRequest(botToken, "setWebhook", {
    url: webhookUrl,
    secret_token: webhookSecret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
  });

  const info = await telegramRequest(botToken, "getWebhookInfo");
  if (info?.url !== webhookUrl) {
    throw new Error("Telegram did not retain the expected webhook URL.");
  }
  const allowed = Array.isArray(info.allowed_updates) ? info.allowed_updates : [];
  if (!allowed.includes("message") || !allowed.includes("callback_query")) {
    throw new Error("Telegram webhook is missing required message or callback_query updates.");
  }

  console.log("Telegram webhook configured and verified.");
  console.log("Webhook host: " + worker.host);
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  main().catch((error) => {
    console.error(error?.message ?? "Telegram webhook configuration failed.");
    process.exitCode = 1;
  });
}
