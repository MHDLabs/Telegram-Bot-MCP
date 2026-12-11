import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";

const ORIGIN = "https://example.workers.dev";
const SECRET = "test-webhook-secret";

async function send(env, update, options) {
  const method = options?.method ?? "POST";
  const request = new Request(ORIGIN + "/webhook/telegram", {
    method,
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": options?.secret ?? SECRET,
    },
    body: method === "GET" || method === "HEAD"
      ? undefined
      : typeof update === "string" ? update : JSON.stringify(update),
  });
  return worker.fetch(request, env, {});
}

const messageUpdate = (id) => ({
  update_id: id,
  message: {
    message_id: 10,
    date: 1700000000,
    text: "hello, this text must not be stored",
    chat: { id: 123, type: "private", first_name: "Ada", username: "ada" },
    from: { id: 123, first_name: "Ada", username: "ada" },
  },
});

test("valid webhook update is persisted without message text", async () => {
  const env = await testEnv();
  const response = await send(env, messageUpdate(100));
  assert.equal(response.status, 200);
  const row = await env.DB.prepare("SELECT * FROM telegram_updates WHERE update_id = 100").first();
  assert.equal(row.update_type, "message");
  assert.equal(row.chat_id, "123");
  const chats = await env.DB.prepare("SELECT * FROM telegram_chats WHERE chat_id = '123'").first();
  assert.equal(chats.username, "ada");
  assert.equal(chats.source, "webhook");
  const contacts = await env.DB.prepare("SELECT * FROM telegram_contacts WHERE user_id = '123'").first();
  assert.equal(contacts.first_name, "Ada");
  // No table stores message text.
  const dumped = JSON.stringify(await env.DB.prepare("SELECT * FROM telegram_updates").all());
  assert.equal(dumped.includes("hello, this text"), false);
});

test("duplicate deliveries are acknowledged once", async () => {
  const env = await testEnv();
  const first = await send(env, messageUpdate(101));
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true });
  const second = await send(env, messageUpdate(101));
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true, duplicate: true });
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM telegram_updates").first();
  assert.equal(count.n, 1);
  const audit = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE event_type = 'telegram.update_received'").first();
  assert.equal(audit.n, 1);
});

test("missing or wrong webhook secret is rejected before parsing", async () => {
  const env = await testEnv();
  const missing = await send(env, messageUpdate(102), { secret: "" });
  assert.equal(missing.status, 401);
  const wrong = await send(env, messageUpdate(102), { secret: "wrong-secret" });
  assert.equal(wrong.status, 401);
  const malformed = await send(env, "{not json", { secret: "wrong-secret" });
  assert.equal(malformed.status, 401);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM telegram_updates").first();
  assert.equal(count.n, 0);
});

test("oversized bodies and malformed JSON are rejected", async () => {
  const env = await testEnv();
  const big = await send(env, "x".repeat(256 * 1024 + 1));
  assert.equal(big.status, 413);
  const malformed = await send(env, "{not json");
  assert.equal(malformed.status, 400);
});

test("wrong method and invalid update shape are rejected", async () => {
  const env = await testEnv();
  const get = await send(env, messageUpdate(103), { method: "GET" });
  assert.equal(get.status, 405);
  const noId = await send(env, { message: {} });
  assert.equal(noId.status, 400);
});

test("unsupported update types are acknowledged without side effects", async () => {
  const env = await testEnv();
  const response = await send(env, { update_id: 104, poll_answer: { poll_id: "p1", user: { id: 9 } } });
  assert.equal(response.status, 200);
  const row = await env.DB.prepare("SELECT * FROM telegram_updates WHERE update_id = 104").first();
  assert.equal(row.status, "unsupported");
});

test("webhook without a configured secret fails closed", async () => {
  const env = await testEnv({ TELEGRAM_WEBHOOK_SECRET: "" });
  const response = await send(env, messageUpdate(105));
  assert.equal(response.status, 503);
});
