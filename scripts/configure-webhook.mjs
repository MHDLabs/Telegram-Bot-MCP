import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function deriveWebhookSecret(botToken) {
  if (typeof botToken !== "string" || botToken.length === 0) {
    throw new Error("TELEGRAM_BOT_TOKEN is required to derive the webhook secret.");
  }
  return createHash("sha256").update(botToken, "utf8").digest("hex");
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

  const endpoint = new URL("/internal/setup-telegram", worker);
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "x-telegram-setup-secret": deriveWebhookSecret(botToken),
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    const code = String(error?.cause?.code ?? error?.name ?? "network error").slice(0, 80);
    throw new Error("Worker webhook setup request failed (" + code + ").");
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("Worker webhook setup returned invalid JSON (HTTP " + response.status + ").");
  }
  if (!response.ok || body?.ok !== true) {
    const description = String(body?.error_description ?? "request rejected").slice(0, 240);
    throw new Error("Worker webhook setup failed (HTTP " + response.status + "): " + description);
  }

  console.log("Telegram webhook configured and verified by the Worker.");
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
