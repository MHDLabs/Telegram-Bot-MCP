import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { executeTool, clearRateLimits } from "../src/mcp.js";
import { testEnv } from "./helpers.js";
import { listContacts, upsertContact } from "../src/store.js";
import { SUPPORTED_TYPES } from "../src/webhook.js";
import { nowSeconds } from "../src/db.js";

const sendAuth = {
  grantId: "phase-one-send",
  clientId: "phase-one-client",
  scopes: ["telegram:read", "telegram:send"],
};

function telegramStub(calls, webhookState = null) {
  return async (url, init) => {
    const method = String(url).split("/").pop();
    let body = {};
    if (init?.body instanceof FormData) {
      for (const [key, value] of init.body.entries()) {
        if (typeof value === "string") {
          const trimmed = value.trim();
          if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            try { body[key] = JSON.parse(value); } catch { body[key] = value; }
          } else {
            body[key] = value;
          }
        }
      }
    } else {
      try { body = JSON.parse(init?.body ?? "{}"); } catch {}
    }
    calls.push({ method, body });
    let result = {
      message_id: 42,
      chat: { id: Number(body.chat_id), type: "private" },
      date: 1700000000,
      text: body.text ?? null,
      caption: body.caption ?? null,
    };
    if (method === "getWebhookInfo") {
      result = {
        url: "https://example.workers.dev/webhook/telegram",
        allowed_updates: webhookState?.allowedUpdates ?? ["message", "callback_query"],
        pending_update_count: 0,
      };
    } else if (method === "setWebhook") {
      webhookState.allowedUpdates = body.allowed_updates;
      result = true;
    } else if (method === "sendMediaGroup") {
      result = [1, 2].map((id) => ({
        message_id: 41 + id,
        chat: { id: Number(body.chat_id), type: "private" },
        date: 1700000000,
      }));
    } else if (method === "copyMessage") {
      result = { message_id: 42 };
    }
    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

test("media accepts file_id alias and sends photo/video immediately", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const fileId = "F".repeat(300);
  const photo = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123", file_id: fileId,
  }, telegramStub(calls));
  const video = await executeTool("send_video", env, sendAuth, {
    chat_id: "123", file_id: fileId,
  }, telegramStub(calls));
  assert.equal(photo.isError, undefined, photo.content?.[0]?.text);
  assert.equal(video.isError, undefined, video.content?.[0]?.text);
  assert.deepEqual(calls.map((item) => item.method), ["sendPhoto", "sendVideo"]);
  assert.deepEqual(calls.map((item) => item.body.photo ?? item.body.video), [fileId, fileId]);
  env.DB.close();
});
test("media captions enforce Telegram's 1024 Unicode code-point limit before delivery", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const stub = telegramStub(calls);
  const accepted = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123", photo: "file-id", caption: "🙂".repeat(1024),
  }, stub);
  assert.equal(accepted.isError, undefined, accepted.content?.[0]?.text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.caption, "🙂".repeat(1024));
  const rejected = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123", photo: "file-id", caption: "🙂".repeat(1025),
  }, stub);
  assert.equal(rejected.isError, true);
  assert.equal(calls.length, 1);
  env.DB.close();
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
    ...new Set(["message", "callback_query", "chat_member", "message_reaction", ...SUPPORTED_TYPES]),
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

 
test("15-minute scheduled cleanup removes legacy review uploads left by older versions", async () => {
  const env = await testEnv();
  const now = nowSeconds();
  await env.DB.prepare(
    "INSERT INTO message_review_requests (token_hash, grant_id, required_scope, action, payload_json, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)",
  ).bind(
    "legacy-expired-review", "test-grant", "telegram:send", "upload_document",
    JSON.stringify({ telegram: { uploads: [{ field: "document", chunk_count: 1 }] } }),
    now - 1300, now - 1,
  ).run();
  await env.DB.prepare(
    "INSERT INTO message_review_upload_chunks (token_hash, upload_index, chunk_index, content_base64, created_at) VALUES (?, 0, 0, ?, ?)",
  ).bind("legacy-expired-review", "AQID", now - 1300).run();

  await env.DB.prepare(
    "INSERT INTO message_review_requests (token_hash, grant_id, required_scope, action, payload_json, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)",
  ).bind(
    "legacy-active-review", "test-grant", "telegram:send", "upload_document",
    JSON.stringify({ telegram: { uploads: [{ field: "document", chunk_count: 1 }] } }),
    now - 300, now + 900,
  ).run();
  await env.DB.prepare(
    "INSERT INTO message_review_upload_chunks (token_hash, upload_index, chunk_index, content_base64, created_at) VALUES (?, 0, 0, ?, ?)",
  ).bind("legacy-active-review", "BAUG", now - 300).run();

  let pending;
  await worker.scheduled({ cron: "*/15 * * * *", scheduledTime: Date.now() }, env, {
    waitUntil(promise) { pending = promise; },
  });
  await pending;

  const expired = await env.DB.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("legacy-expired-review").first();
  const expiredChunks = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("legacy-expired-review").first();
  const active = await env.DB.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("legacy-active-review").first();
  const activeChunks = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("legacy-active-review").first();

  assert.equal(expired.status, "expired");
  assert.equal(expiredChunks.n, 0);
  assert.equal(active.status, "pending");
  assert.equal(activeChunks.n, 1);
  env.DB.close();
});