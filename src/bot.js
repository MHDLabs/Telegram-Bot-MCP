import { deriveSecret, constantTimeEqual } from "./security.js";
import { approveAuthorization } from "./oauth.js";
import { sendAdminMessage, telegramRequest } from "./telegram.js";

const BOT_COMMANDS = [
  { command: "start", description: "شروع و راهنمای ربات" },
  { command: "help", description: "نمایش راهنما" },
  { command: "status", description: "وضعیت ربات و وب‌هوک" },
  { command: "mcp", description: "دریافت آدرس اتصال MCP" },
  { command: "approve", description: "تأیید درخواست اتصال OAuth" },
  { command: "deny", description: "رد درخواست اتصال OAuth" },
  { command: "refresh", description: "تنظیم دوباره وب‌هوک" },
  { command: "ping", description: "بررسی پاسخ‌گویی ربات" },
];

function getCommand(text) {
  const match = text.trim().match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s|$)/iu);
  return match?.[1]?.toLowerCase() ?? null;
}

function getCommandArgument(text) {
  return text.trim().split(/\s+/u)[1] ?? "";
}

async function registerTelegramWebhook(env, origin) {
  const webhookSecret = await deriveSecret(
    env.TELEGRAM_BOT_TOKEN,
    "webhook",
  );

  await telegramRequest(env, "setWebhook", {
    url: origin + "/telegram/webhook",
    secret_token: webhookSecret,
    allowed_updates: ["message"],
  });

  await telegramRequest(env, "setMyCommands", {
    commands: BOT_COMMANDS,
  });
}

async function handleCommand(message, request, env) {
  const command = getCommand(message.text);
  const origin = new URL(request.url).origin;

  switch (command) {
    case "start":
    case "help":
      await sendAdminMessage(
        env,
        "سلام! ربات شخصی Telegram Bot MCP آماده است.\n\n" +
          "دستورات:\n" +
          "/status - وضعیت ربات و Webhook\n" +
          "/mcp - دریافت آدرس اتصال MCP\n" +
          "/approve CODE - تأیید اتصال ChatGPT\n" +
          "/deny CODE - رد اتصال ChatGPT\n" +
          "/refresh - تنظیم دوباره Webhook\n" +
          "/ping - بررسی پاسخ‌گویی\n" +
          "/help - راهنما\n\n" +
          "برای اتصال، ChatGPT از OAuth استفاده می‌کند و هر درخواست اتصال باید در همین چت تأیید شود.",
      );
      return;

    case "ping":
      await sendAdminMessage(env, "Pong! ربات در دسترس است. ✅");
      return;

    case "mcp":
      await sendAdminMessage(
        env,
        "آدرس سرور MCP:\n" +
          origin +
          "/mcp\n\n" +
          "در ChatGPT این آدرس را به‌عنوان Custom MCP Server اضافه کن و روش احراز هویت را روی OAuth قرار بده.\n" +
          "بعد از شروع اتصال، درخواست تأیید به همین چت تلگرام می‌آید. دیگر نیازی به کپی‌کردن Bearer Token نیست.",
      );
      return;

    case "approve":
    case "deny": {
      const code = getCommandArgument(message.text);
      if (!code) {
        await sendAdminMessage(
          env,
          "کد درخواست را هم وارد کن. نمونه:\n/" + command + " ABC123",
        );
        return;
      }

      const accepted = await approveAuthorization(
        env,
        code,
        command === "approve" ? "approve" : "deny",
      );

      if (!accepted) {
        await sendAdminMessage(
          env,
          "این کد معتبر نیست، منقضی شده یا قبلاً استفاده شده است.",
        );
        return;
      }

      await sendAdminMessage(
        env,
        command === "approve"
          ? "درخواست اتصال OAuth تأیید شد. به صفحه اتصال ChatGPT برگرد. ✅"
          : "درخواست اتصال OAuth رد شد.",
      );
      return;
    }

    case "status": {
      const [webhook, bot] = await Promise.all([
        telegramRequest(env, "getWebhookInfo"),
        telegramRequest(env, "getMe"),
      ]);

      const webhookState = webhook.url ? "فعال" : "تنظیم نشده";
      const pending = Number(webhook.pending_update_count ?? 0);
      const lastError = webhook.last_error_message
        ? String(webhook.last_error_message).slice(0, 400)
        : "ندارد";

      await sendAdminMessage(
        env,
        "وضعیت ربات\n\n" +
          "ربات: @" +
          (bot.username ?? "unknown") +
          "\nWebhook: " +
          webhookState +
          "\nآدرس: " +
          (webhook.url || "ندارد") +
          "\nپیام‌های در انتظار: " +
          pending +
          "\nآخرین خطای Webhook: " +
          lastError +
          "\nMCP OAuth: " +
          origin +
          "/.well-known/oauth-protected-resource",
      );
      return;
    }

    case "refresh":
      await registerTelegramWebhook(env, origin);
      await sendAdminMessage(
        env,
        "Webhook و فهرست دستورات ربات با موفقیت دوباره تنظیم شدند. ✅",
      );
      return;

    default:
      if (command) {
        await sendAdminMessage(
          env,
          "این دستور شناخته‌شده نیست. برای راهنما /help را بفرست.",
        );
      }
  }
}

export async function handleTelegramWebhook(request, env) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  if (!env.TELEGRAM_BOT_TOKEN || !env.ADMIN_ID) {
    return new Response("Service is not configured", { status: 503 });
  }

  const expectedSecret = await deriveSecret(
    env.TELEGRAM_BOT_TOKEN,
    "webhook",
  );
  const suppliedSecret = request.headers.get(
    "X-Telegram-Bot-Api-Secret-Token",
  );

  if (!constantTimeEqual(suppliedSecret ?? "", expectedSecret)) {
    return new Response("Forbidden", { status: 403 });
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  const message = update?.message;
  const senderId = String(message?.from?.id ?? "");
  const chatId = String(message?.chat?.id ?? "");
  const chatType = message?.chat?.type;

  if (
    senderId !== String(env.ADMIN_ID) ||
    chatId !== String(env.ADMIN_ID) ||
    chatType !== "private" ||
    typeof message?.text !== "string"
  ) {
    return new Response("OK");
  }

  try {
    await handleCommand(message, request, env);
  } catch (error) {
    const detail =
      error instanceof Error ? error.message : "Unknown bot command error.";
    console.error("Telegram command failed:", detail);

    try {
      await sendAdminMessage(
        env,
        "اجرای دستور با خطا روبه‌رو شد. اگر مشکل ادامه داشت /refresh را اجرا کن.",
      );
    } catch {
      // Do not cause Telegram to retry an already handled update indefinitely.
    }
  }

  return new Response("OK");
}
