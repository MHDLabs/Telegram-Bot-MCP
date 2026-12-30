import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { executeTool, clearRateLimits } from "../src/mcp.js";
import { testEnv } from "./helpers.js";
import { listContacts, upsertContact, createMessageReviewRequest } from "../src/store.js";
import { sha256Hex } from "../src/crypto.js";
import { SUPPORTED_TYPES } from "../src/webhook.js";
import { nowSeconds } from "../src/db.js";

const reviewContext = { origin: "https://example.workers.dev" };

async function getPendingReview(env, result) {
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  const review = JSON.parse(result.content[0].text);
  const token = new URL(review.review_url).pathname.split("/")[2];
  const row = await env.DB.prepare(
    "SELECT status, payload_json FROM message_review_requests WHERE token_hash = ?",
  ).bind(await sha256Hex(token)).first();
  assert.ok(row);
  assert.equal(row.status, "pending");
  return JSON.parse(row.payload_json);
}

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

test("media accepts file_id alias and creates browser reviews without Telegram delivery", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const fileId = "F".repeat(300);
  const photo = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123",
    file_id: fileId,
  }, telegramStub(calls), reviewContext);
  const video = await executeTool("send_video", env, sendAuth, {
    chat_id: "123",
    file_id: fileId,
  }, telegramStub(calls), reviewContext);
  const photoPayload = await getPendingReview(env, photo);
  const videoPayload = await getPendingReview(env, video);
  assert.deepEqual(photoPayload.telegram.payload, { chat_id: "123", photo: fileId });
  assert.deepEqual(videoPayload.telegram.payload, { chat_id: "123", video: fileId });
  assert.equal(calls.length, 0);
  env.DB.close();
});

test("media captions enforce Telegram's 1024 Unicode code-point limit before review", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const stub = telegramStub(calls);
  const accepted = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123",
    photo: "file-id",
    caption: "🙂".repeat(1024),
  }, stub, reviewContext);
  const acceptedPayload = await getPendingReview(env, accepted);
  assert.equal(acceptedPayload.telegram.payload.caption, "🙂".repeat(1024));
  const rejected = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123",
    photo: "file-id",
    caption: "🙂".repeat(1025),
  }, stub, reviewContext);
  assert.equal(rejected.isError, true);
  assert.match(rejected.content[0].text, /1024-character limit/u);
  assert.equal(calls.length, 0);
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

 
test("15-minute scheduled trigger expires abandoned review uploads", async () => {
  const env = await testEnv();
  const now = nowSeconds();
  await createMessageReviewRequest(env.DB, {
    tokenHash: "expired-scheduled-review",
    grantId: "test-grant",
    requiredScope: "telegram:send",
    action: "upload_document",
    payload: { telegram: { uploads: [{ field: "document", chunk_count: 1 }] } },
    createdAt: now - 1300,
    expiresAt: now - 1,
    uploadChunks: [{ uploadIndex: 0, chunkIndex: 0, contentBase64: "AQID" }],
  });
  await createMessageReviewRequest(env.DB, {
    tokenHash: "active-scheduled-review",
    grantId: "test-grant",
    requiredScope: "telegram:send",
    action: "upload_document",
    payload: { telegram: { uploads: [{ field: "document", chunk_count: 1 }] } },
    createdAt: now - 300,
    expiresAt: now + 900,
    uploadChunks: [{ uploadIndex: 0, chunkIndex: 0, contentBase64: "BAUG" }],
  });

  let pending;
  await worker.scheduled({ cron: "*/15 * * * *", scheduledTime: Date.now() }, env, {
    waitUntil(promise) { pending = promise; },
  });
  await pending;

  const expired = await env.DB.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("expired-scheduled-review").first();
  const expiredChunks = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("expired-scheduled-review").first();
  const active = await env.DB.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("active-scheduled-review").first();
  const activeChunks = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("active-scheduled-review").first();

  assert.equal(expired.status, "expired");
  assert.equal(expiredChunks.n, 0);
  assert.equal(active.status, "pending");
  assert.equal(activeChunks.n, 1);
  env.DB.close();
});
