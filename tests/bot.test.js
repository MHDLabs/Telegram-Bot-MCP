import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";
import { getTelegramAdmin } from "../src/store.js";
import { mcpUrlFromWebhook, requestAuthorizationApproval } from "../src/bot.js";

const ORIGIN = "https://example.workers.dev";
const WEBHOOK_SECRET = "test-webhook-secret";

function telegramStub(calls) {
  return async (url, init) => {
    const method = String(url).split("/").pop();
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    const result = method === "answerCallbackQuery" ? true : {
      message_id: body.message_id ?? 1,
      chat: { id: body.chat_id ?? 12345, type: "private" },
      text: body.text ?? "",
    };
    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

async function sendUpdate(env, update) {
  return worker.fetch(new Request(ORIGIN + "/webhook/telegram", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
    },
    body: JSON.stringify(update),
  }), env, {});
}

test("first private /start claims the Telegram admin and opens the menu", async () => {
  const env = await testEnv();
  const calls = [];
  env.__telegramFetch = telegramStub(calls);

  const started = await sendUpdate(env, {
    update_id: 1,
    message: {
      message_id: 1,
      chat: { id: 12345, type: "private" },
      from: { id: 12345, first_name: "Mahdi" },
      text: "/start",
    },
  });
  assert.equal(started.status, 200);
  const admin = await getTelegramAdmin(env.DB);
  assert.equal(admin.chat_id, "12345");
  assert.equal(admin.user_id, "12345");

  const sent = calls.find((call) => call.method === "sendMessage");
  assert.ok(sent);
  assert.match(sent.body.text, /ربات مدیریت آماده است/u);
  assert.ok(sent.body.reply_markup.inline_keyboard.length >= 4);
});

test("the first Telegram admin cannot be replaced by another account", async () => {
  const env = await testEnv();
  const calls = [];
  env.__telegramFetch = telegramStub(calls);

  await sendUpdate(env, {
    update_id: 2,
    message: {
      message_id: 1,
      chat: { id: 12345, type: "private" },
      from: { id: 12345 },
      text: "/start",
    },
  });
  calls.length = 0;

  const other = await sendUpdate(env, {
    update_id: 3,
    message: {
      message_id: 2,
      chat: { id: 99999, type: "private" },
      from: { id: 99999 },
      text: "/start",
    },
  });
  assert.equal(other.status, 200);
  assert.equal((await getTelegramAdmin(env.DB)).chat_id, "12345");
  assert.match(calls[0].body.text, /مدیر دیگری/u);
});

test("Telegram menu callbacks are accepted only from the registered admin", async () => {
  const env = await testEnv();
  const calls = [];
  env.__telegramFetch = telegramStub(calls);

  await sendUpdate(env, {
    update_id: 4,
    message: {
      message_id: 1,
      chat: { id: 12345, type: "private" },
      from: { id: 12345 },
      text: "/start",
    },
  });
  calls.length = 0;

  const unauthorized = await sendUpdate(env, {
    update_id: 5,
    callback_query: {
      id: "cb-unauthorized",
      from: { id: 99999 },
      message: { message_id: 2, chat: { id: 99999, type: "private" } },
      data: "menu:clients",
    },
  });
  assert.equal(unauthorized.status, 200);
  assert.equal(calls[0].method, "answerCallbackQuery");
  assert.equal(calls[0].body.show_alert, true);
  assert.match(calls[0].body.text, /حساب دیگری/u);
});


test("OAuth approval acknowledges the Telegram callback before issuing the authorization code", async () => {
  const env = await testEnv();
  const calls = [];
  let authorizationCodesAtAcknowledgement = null;
  env.__telegramFetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    if (method === "answerCallbackQuery") {
      const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM oauth_authorization_codes").first();
      authorizationCodesAtAcknowledgement = row.count;
    }
    const result = method === "answerCallbackQuery" ? true : {
      message_id: body.message_id ?? 1,
      chat: { id: body.chat_id ?? 12345, type: "private" },
      text: body.text ?? "",
    };
    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  await sendUpdate(env, {
    update_id: 30,
    message: {
      message_id: 1,
      chat: { id: 12345, type: "private" },
      from: { id: 12345 },
      text: "/start",
    },
  });
  await env.DB.prepare(
    "INSERT INTO oauth_clients (client_id, display_name, redirect_uris, client_type, created_at, updated_at) VALUES (?, ?, ?, 'public', ?, ?)",
  ).bind("test-client", "Test Client", JSON.stringify(["https://client.example/callback"]), 1, 1).run();
  const pendingId = await requestAuthorizationApproval(env.DB, env, {
    client: { client_id: "test-client", display_name: "Test Client" },
    scopes: ["telegram:read"],
    redirectUri: "https://client.example/callback",
    resource: ORIGIN + "/mcp",
    state: "test-state",
    codeChallenge: "a".repeat(43),
  }, ORIGIN);
  calls.length = 0;

  // OAuth consent must remain functional even if optional MCP callback
  // telemetry storage is unavailable.
  env.DB.exec("CREATE TRIGGER fail_callback_telemetry BEFORE INSERT ON telegram_callback_queries BEGIN SELECT RAISE(FAIL, 'injected telemetry failure'); END;");

  const response = await sendUpdate(env, {
    update_id: 31,
    callback_query: {
      id: "cb-oauth-approve",
      from: { id: 12345 },
      message: { message_id: 2, chat: { id: 12345, type: "private" } },
      data: "oa:a:" + pendingId,
    },
  });

  assert.equal(response.status, 200);
  assert.equal(authorizationCodesAtAcknowledgement, 0);
  const codes = await env.DB.prepare("SELECT COUNT(*) AS count FROM oauth_authorization_codes").first();
  assert.equal(codes.count, 1);
  const pending = await env.DB.prepare("SELECT status FROM oauth_pending_authorizations WHERE id = ?").bind(pendingId).first();
  assert.equal(pending.status, "approved");
  assert.equal(calls.filter((call) => call.method === "answerCallbackQuery").length, 1);
  assert.equal(calls.at(-1).method, "editMessageText");
});

test("private incoming text is answered with escaped message and chat metadata", async () => {
  const env = await testEnv();
  const calls = [];
  env.__telegramFetch = telegramStub(calls);

  const response = await sendUpdate(env, {
    update_id: 20,
    message: {
      message_id: 77,
      chat: { id: 12345, type: "private" },
      from: { id: 12345, username: "tester" },
      text: "<hello>",
    },
  });
  assert.equal(response.status, 200);
  const sent = calls.find((call) => call.method === "sendMessage");
  assert.ok(sent);
  assert.match(sent.body.text, /Message ID:<\/b> <code>77<\/code>/u);
  assert.match(sent.body.text, /Chat ID:<\/b> <code>12345<\/code>/u);
  assert.match(sent.body.text, /<pre>&lt;hello&gt;<\/pre>/u);
  assert.deepEqual(sent.body.reply_parameters, {
    message_id: 77,
    allow_sending_without_reply: true,
  });
});

test("private photo returns the largest photo file_id and file_unique_id", async () => {
  const env = await testEnv();
  const calls = [];
  env.__telegramFetch = telegramStub(calls);

  const response = await sendUpdate(env, {
    update_id: 21,
    message: {
      message_id: 78,
      chat: { id: 12345, type: "private" },
      from: { id: 12345 },
      photo: [
        { file_id: "small-file-id", file_unique_id: "small-unique", width: 90, height: 90 },
        { file_id: "large-file-id", file_unique_id: "large-unique", width: 1280, height: 960, file_size: 45678 },
      ],
    },
  });
  assert.equal(response.status, 200);
  const sent = calls.find((call) => call.method === "sendMessage");
  assert.match(sent.body.text, /large-file-id/u);
  assert.match(sent.body.text, /large-unique/u);
  assert.doesNotMatch(sent.body.text, /small-file-id/u);
  assert.match(sent.body.text, /1280 × 960/u);
});

test("group /id inspects the replied-to document without echoing ordinary group messages", async () => {
  const env = await testEnv();
  const calls = [];
  env.__telegramFetch = telegramStub(calls);

  const ordinary = await sendUpdate(env, {
    update_id: 22,
    message: {
      message_id: 80,
      chat: { id: -100123, type: "supergroup", title: "Test group" },
      from: { id: 12345 },
      text: "ordinary group message",
    },
  });
  assert.equal(ordinary.status, 200);
  assert.equal(calls.length, 0);

  const inspected = await sendUpdate(env, {
    update_id: 23,
    message: {
      message_id: 81,
      chat: { id: -100123, type: "supergroup", title: "Test group" },
      from: { id: 12345 },
      text: "/id@MHDLabsMCP_Bot",
      reply_to_message: {
        message_id: 79,
        chat: { id: -100123, type: "supergroup" },
        from: { id: 456, username: "sender" },
        document: {
          file_id: "document-file-id",
          file_unique_id: "document-unique-id",
          file_name: "sample.pdf",
          mime_type: "application/pdf",
          file_size: 9876,
        },
      },
    },
  });
  assert.equal(inspected.status, 200);
  const sent = calls.find((call) => call.method === "sendMessage");
  assert.ok(sent);
  assert.match(sent.body.text, /document-file-id/u);
  assert.match(sent.body.text, /document-unique-id/u);
  assert.match(sent.body.text, /sample\.pdf/u);
  assert.match(sent.body.text, /Message ID:<\/b> <code>79<\/code>/u);
  assert.equal(sent.body.reply_parameters.message_id, 81);
});

test("group /fileid without a replied-to message explains how to use it", async () => {
  const env = await testEnv();
  const calls = [];
  env.__telegramFetch = telegramStub(calls);
  const response = await sendUpdate(env, {
    update_id: 24,
    message: {
      message_id: 82,
      chat: { id: -100123, type: "group" },
      from: { id: 12345 },
      text: "/fileid",
    },
  });
  assert.equal(response.status, 200);
  assert.match(calls[0].body.text, /در پاسخ به همان پیام/u);
});

test("TELEGRAM_ADMIN_ID restricts who can claim an unclaimed bot", async () => {
  const env = await testEnv({ TELEGRAM_ADMIN_ID: "777" });
  const calls = [];
  env.__telegramFetch = telegramStub(calls);
  await sendUpdate(env, {
    update_id: 40,
    message: {
      message_id: 1, chat: { id: 12345, type: "private" },
      from: { id: 12345 }, text: "/start",
    },
  });
  assert.equal(await getTelegramAdmin(env.DB), null);
  assert.match(calls[0].body.text, /مدیر مشخصی/u);

  calls.length = 0;
  await sendUpdate(env, {
    update_id: 41,
    message: {
      message_id: 2, chat: { id: 777, type: "private" },
      from: { id: 777 }, text: "/start",
    },
  });
  assert.equal((await getTelegramAdmin(env.DB)).user_id, "777");
});

test("Telegram Update Center shows versions and toggles auto-update", async () => {
  const env = await testEnv({ APP_VERSION: "2.3.0", AUTO_UPDATE: "0" });
  const calls = [];
  env.__telegramFetch = telegramStub(calls);
  env.__updateFetch = async (url) => {
    assert.match(String(url), /api\.github\.com/u);
    return new Response(JSON.stringify({
      tag_name: "v2.4.0", draft: false, prerelease: false,
      assets: [
        { name: "worker.js", browser_download_url: "https://dl.example/worker.js" },
        { name: "manifest.json", browser_download_url: "https://dl.example/manifest.json" },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  await sendUpdate(env, {
    update_id: 50,
    message: {
      message_id: 1, chat: { id: 12345, type: "private" },
      from: { id: 12345 }, text: "/start",
    },
  });
  const home = calls.find((call) => call.method === "sendMessage");
  const buttons = home.body.reply_markup.inline_keyboard.flat();
  assert.ok(buttons.some((b) => b.callback_data === "menu:ota"));
  assert.ok(buttons.some((b) => b.callback_data === "menu:updates"));
  calls.length = 0;

  await sendUpdate(env, {
    update_id: 51,
    callback_query: {
      id: "cb-ota", from: { id: 12345 },
      message: { message_id: 2, chat: { id: 12345, type: "private" } },
      data: "menu:ota",
    },
  });
  let edit = calls.find((call) => call.method === "editMessageText");
  assert.match(edit.body.text, /مرکز آپدیت/u);
  assert.match(edit.body.text, /2\.3\.0/u);
  calls.length = 0;

  await sendUpdate(env, {
    update_id: 52,
    callback_query: {
      id: "cb-ota-check", from: { id: 12345 },
      message: { message_id: 2, chat: { id: 12345, type: "private" } },
      data: "ota:check",
    },
  });
  edit = calls.find((call) => call.method === "editMessageText");
  assert.match(edit.body.text, /2\.4\.0/u);
  const otaButtons = edit.body.reply_markup.inline_keyboard.flat();
  assert.ok(otaButtons.some((b) => b.callback_data === "ota:install"));
  calls.length = 0;

  await sendUpdate(env, {
    update_id: 53,
    callback_query: {
      id: "cb-ota-toggle", from: { id: 12345 },
      message: { message_id: 2, chat: { id: 12345, type: "private" } },
      data: "ota:toggle",
    },
  });
  const row = await env.DB.prepare(
    "SELECT auto_update, latest_version FROM update_state WHERE id = 1").first();
  assert.equal(row.auto_update, 1);
  assert.equal(row.latest_version, "2.4.0");
});

test("MCP link derives from webhook URL and shows in /start and menu", async () => {
  assert.equal(
    mcpUrlFromWebhook("https://telegram-bot-mcp.example.workers.dev/webhook/telegram"),
    "https://telegram-bot-mcp.example.workers.dev/mcp");
  assert.equal(mcpUrlFromWebhook("https://example.com/other"), null);
  assert.equal(mcpUrlFromWebhook(""), null);
  assert.equal(mcpUrlFromWebhook(undefined), null);

  const env = await testEnv();
  const calls = [];
  env.__telegramFetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    const result = method === "getWebhookInfo"
      ? { url: "https://telegram-bot-mcp.example.workers.dev/webhook/telegram" }
      : method === "answerCallbackQuery" ? true
      : { message_id: body.message_id ?? 1,
          chat: { id: body.chat_id ?? 12345, type: "private" } };
    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };
  await sendUpdate(env, {
    update_id: 60,
    message: {
      message_id: 1, chat: { id: 12345, type: "private" },
      from: { id: 12345 }, text: "/start",
    },
  });
  const sent = calls.find((call) => call.method === "sendMessage");
  assert.match(sent.body.text,
    /<code>https:\/\/telegram-bot-mcp\.example\.workers\.dev\/mcp<\/code>/u);
  const buttons = sent.body.reply_markup.inline_keyboard.flat();
  assert.ok(buttons.some((b) => b.callback_data === "menu:mcp"));
  calls.length = 0;

  await sendUpdate(env, {
    update_id: 61,
    callback_query: {
      id: "cb-mcp", from: { id: 12345 },
      message: { message_id: 2, chat: { id: 12345, type: "private" } },
      data: "menu:mcp",
    },
  });
  const edit = calls.find((call) => call.method === "editMessageText");
  assert.match(edit.body.text, /لینک سرور MCP/u);
  assert.match(edit.body.text,
    /https:\/\/telegram-bot-mcp\.example\.workers\.dev\/mcp/u);
});
