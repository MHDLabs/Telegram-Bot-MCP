import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { executeTool, clearRateLimits } from "../src/mcp.js";
import { testEnv } from "./helpers.js";
import { listContacts, upsertContact } from "../src/store.js";
import { nowSeconds } from "../src/db.js";

const sendAuth = {
  grantId: "phase-one-send",
  clientId: "phase-one-client",
  scopes: ["telegram:read", "telegram:send"],
};

function telegramStub(calls, webhookState = null) {
  return async (url, init) => {
    const method = String(url).split("/").pop();
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ method, body });
    let result = { message_id: 42 };
    if (method === "getWebhookInfo") {
      result = {
        url: "https://example.workers.dev/webhook/telegram",
        allowed_updates: webhookState?.allowedUpdates ?? ["message", "callback_query"],
        pending_update_count: 0,
      };
    } else if (method === "setWebhook") {
      webhookState.allowedUpdates = body.allowed_updates;
      result = true;
    }
    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

test("media accepts file_id alias and long opaque identifiers", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const fileId = "F".repeat(300);
  const photo = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123",
    file_id: fileId,
  }, telegramStub(calls));
  const video = await executeTool("send_video", env, sendAuth, {
    chat_id: "123",
    file_id: fileId,
  }, telegramStub(calls));
  assert.equal(photo.isError, undefined);
  assert.equal(video.isError, undefined);
  assert.deepEqual(calls.map((call) => call.body), [
    { chat_id: "123", photo: fileId },
    { chat_id: "123", video: fileId },
  ]);
});

test("media captions enforce Telegram's 1024 Unicode code-point limit", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const stub = telegramStub(calls);
  const accepted = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123",
    photo: "file-id",
    caption: "🙂".repeat(1024),
  }, stub);
  assert.equal(accepted.isError, undefined);
  const rejected = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123",
    photo: "file-id",
    caption: "🙂".repeat(1025),
  }, stub);
  assert.equal(rejected.isError, true);
  assert.match(rejected.content[0].text, /1024-character limit/u);
  assert.equal(calls.length, 1);
});

test("observed contacts support bounded search and offset pagination", async () => {
  clearRateLimits();
  const env = await testEnv();
  const now = nowSeconds();
  await upsertContact(env.DB, {
    userId: "101", firstName: "Alice", lastName: "Able", username: "alice",
    source: "webhook",
  }, now);
  await upsertContact(env.DB, {
    userId: "102", firstName: "Alicia", lastName: "Bee", username: "alicia",
    source: "webhook",
  }, now + 1);
  await upsertContact(env.DB, {
    userId: "103", firstName: "Bob", username: "bobby",
    source: "webhook",
  }, now + 2);

  const firstPage = await listContacts(env.DB, "ali", 1, 0);
  const secondPage = await listContacts(env.DB, "ali", 1, 1);
  assert.equal(firstPage.length, 1);
  assert.equal(secondPage.length, 1);
  assert.notEqual(firstPage[0].user_id, secondPage[0].user_id);
  assert.equal((await listContacts(env.DB, "not-found", 10, 0)).length, 0);
});

test("deployment webhook setup preserves custom allowed update types", async () => {
  const env = await testEnv();
  const state = {
    allowedUpdates: ["message", "callback_query", "chat_member", "message_reaction"],
  };
  const calls = [];
  env.__telegramFetch = telegramStub(calls, state);
  const response = await worker.fetch(new Request(
    "https://example.workers.dev/internal/setup-telegram",
    {
      method: "POST",
      headers: { "x-telegram-setup-secret": "test-webhook-secret" },
    },
  ), env, {});
  assert.equal(response.status, 200);
  assert.deepEqual(state.allowedUpdates, [
    "message", "callback_query", "chat_member", "message_reaction",
  ]);
  assert.equal(calls[0].method, "getWebhookInfo");
  assert.equal(calls[1].method, "setWebhook");
});

test("scheduled handler executes daily retention cleanup", async () => {
  const env = await testEnv();
  const staleId = 987654;
  await env.DB.prepare(
    "INSERT INTO telegram_updates (update_id, update_type, received_at, processed_at, status, chat_id, user_id, source) VALUES (?, ?, ?, NULL, 'observed', NULL, NULL, 'webhook')",
  ).bind(staleId, "message", nowSeconds() - 2592001).run();

  let pending;
  worker.scheduled({ scheduledTime: Date.now() }, env, {
    waitUntil(promise) { pending = promise; },
  });
  await pending;
  const stale = await env.DB.prepare(
    "SELECT update_id FROM telegram_updates WHERE update_id = ?",
  ).bind(staleId).first();
  assert.equal(stale, null);
});
