import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";
import { getTelegramAdmin } from "../src/store.js";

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
