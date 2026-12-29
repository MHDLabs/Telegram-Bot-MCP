import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { createMessageReview } from "../src/message-review.js";
import { getTelegramMessage, upsertTelegramMessage } from "../src/store.js";
import { testEnv } from "./helpers.js";

const ORIGIN = "https://example.workers.dev";
const CHAT_ID = "12345";
const GRANT_ID = "review-grant";
const auth = { grantId: GRANT_ID, clientId: "review-client", scopes: ["telegram:send", "telegram:manage"] };

async function setupGrant(env, revokedAt = null) {
  await env.DB.prepare(
    "INSERT INTO oauth_clients (client_id, display_name, redirect_uris, client_type, created_at, updated_at) VALUES (?, ?, ?, 'public', ?, ?)",
  ).bind("review-client", "Review Test Client", JSON.stringify(["https://client.example/callback"]), 1, 1).run();
  await env.DB.prepare(
    "INSERT INTO oauth_grants (id, client_id, scopes, resource, consented_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(GRANT_ID, "review-client", "telegram:send telegram:manage", ORIGIN + "/mcp", 1, revokedAt).run();
}

function tokenFrom(review) {
  return new URL(review.review_url).pathname.split("/")[2];
}

async function makeReview(env, options = {}) {
  const review = await createMessageReview(
    env,
    auth,
    ORIGIN,
    options.action ?? "send_photo",
    options.scope ?? "telegram:send",
    options.telegram ?? { method: "sendPhoto", payload: { chat_id: CHAT_ID, photo: "telegram-file-1" } },
    options.preview ?? {
      kind: "text",
      text: "تصویر آزمایشی",
      media: [{ type: "photo", file_id: "telegram-file-1", label: "تصویر" }],
    },
    options.edit ?? null,
  );
  return { review, token: tokenFrom(review) };
}

async function getReviewPage(env, token) {
  return worker.fetch(new Request(ORIGIN + "/review/" + token, { method: "GET" }), env, {});
}

async function decide(env, token, decision = "approve", origin = ORIGIN) {
  return worker.fetch(new Request(ORIGIN + "/review/" + token + "/decision", {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
    },
    body: JSON.stringify({ decision }),
  }), env, {});
}

async function seedArchivedMessage(env, text = "متن اصلی", replyMarkup = null) {
  const content = {
    message_id: 77,
    chat: { id: Number(CHAT_ID), type: "private" },
    date: 1700000000,
    text,
    reply_markup: replyMarkup,
    media_type: "photo",
    media: { file_id: "archived-photo", file_unique_id: "archived-photo-unique" },
    media_items: [{ type: "photo", file_id: "archived-photo", file_unique_id: "archived-photo-unique" }],
  };
  await upsertTelegramMessage(env.DB, {
    chat_id: CHAT_ID,
    message_id: 77,
    chat_type: "private",
    message_date: 1700000000,
    text,
    content,
    file_id: "archived-photo",
    file_unique_id: "archived-photo-unique",
    media_type: "photo",
  }, Math.floor(Date.now() / 1000));
  return content;
}

test("edit preview renders token-scoped media and a non-interactive keyboard comparison", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const oldKeyboard = { inline_keyboard: [[{ text: "قدیمی", callback_data: "old:1" }]] };
  const original = await seedArchivedMessage(env, "متن فعلی", oldKeyboard);
  const { token } = await makeReview(env, {
    action: "edit_message_text",
    scope: "telegram:manage",
    telegram: { method: "editMessageText", payload: { chat_id: CHAT_ID, message_id: 77, text: "متن جدید" } },
    preview: {
      kind: "text",
      text: "متن جدید",
      media: [{ type: "photo", file_id: "archived-photo", label: "رسانهٔ پیام" }],
      reply_markup: oldKeyboard,
    },
    edit: {
      chat_id: CHAT_ID,
      message_id: 77,
      field: "text",
      original_text: "متن فعلی",
      original_reply_markup: original.reply_markup,
      original_content_json: JSON.stringify(original),
      new_value: "متن جدید",
    },
  });
  const response = await getReviewPage(env, token);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, new RegExp("/review/" + token + "/media/0"));
  assert.match(html, /دکمه‌های فعلی/u);
  assert.match(html, /دکمه‌های پیشنهادی/u);
  assert.match(html, /قدیمی/u);
  assert.match(html, /<img/u);
  assert.doesNotMatch(html, /callback_data/u);
  env.DB.close();
});

test("media route streams only allowlisted Telegram image bytes with same-origin policy", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const { token } = await makeReview(env);
  let fileDownloads = 0;
  env.__telegramFetch = async (url, init) => {
    if (String(url).endsWith("/getFile")) {
      assert.deepEqual(JSON.parse(init.body), { file_id: "telegram-file-1" });
      return new Response(JSON.stringify({
        ok: true,
        result: { file_id: "telegram-file-1", file_path: "photos/review.jpg" },
      }), { headers: { "content-type": "application/json" } });
    }
    fileDownloads += 1;
    return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
      status: 200,
      headers: { "content-type": "image/jpeg", "content-length": "3" },
    });
  };
  const response = await worker.fetch(new Request(ORIGIN + "/review/" + token + "/media/0"), env, {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0xff, 0xd8, 0xff]);
  assert.equal(fileDownloads, 1);
  env.DB.close();
});

test("unsupported media types are not fetched by the review media endpoint", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const { token } = await makeReview(env, {
    preview: { kind: "text", text: "فایل", media: [{ type: "document", file_id: "doc-1" }] },
  });
  let calls = 0;
  env.__telegramFetch = async () => { calls += 1; throw new Error("must not fetch"); };
  const response = await worker.fetch(new Request(ORIGIN + "/review/" + token + "/media/0"), env, {});
  assert.equal(response.status, 415);
  assert.equal(calls, 0);
  env.DB.close();
});

test("edit approval holds an exclusive lock, snapshots the old version and runs once", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const original = await seedArchivedMessage(env);
  const originalJson = JSON.stringify(original);
  const options = {
    action: "edit_message_text",
    scope: "telegram:manage",
    telegram: { method: "editMessageText", payload: { chat_id: CHAT_ID, message_id: 77, text: "تغییر تأییدشده" } },
    preview: { kind: "text", text: "تغییر تأییدشده", media: [{ type: "photo", file_id: "archived-photo" }] },
    edit: {
      chat_id: CHAT_ID,
      message_id: 77,
      field: "text",
      original_text: "متن اصلی",
      original_reply_markup: null,
      original_content_json: originalJson,
      new_value: "تغییر تأییدشده",
    },
  };
  const first = await makeReview(env, options);
  await assert.rejects(() => makeReview(env, options), /Another review is already pending/u);
  const calls = [];
  env.__telegramFetch = async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, payload: JSON.parse(init.body) });
    return new Response(JSON.stringify({
      ok: true,
      result: {
        message_id: 77,
        date: 1700000000,
        edit_date: 1700000100,
        chat: { id: Number(CHAT_ID), type: "private" },
        text: "تغییر تأییدشده",
        photo: [{ file_id: "archived-photo", file_unique_id: "archived-photo-unique", file_size: 1000, width: 640, height: 480 }],
        reply_markup: null,
      },
    }), { headers: { "content-type": "application/json" } });
  };
  const response = await decide(env, first.token);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "approved");
  assert.equal(calls.length, 1);
  const current = await getTelegramMessage(env.DB, CHAT_ID, 77);
  assert.equal(current.text, "تغییر تأییدشده");
  assert.equal(current.revision, 2);
  const version = await env.DB.prepare(
    "SELECT revision, content_json FROM telegram_message_versions WHERE chat_id = ? AND message_id = ?",
  ).bind(CHAT_ID, 77).first();
  assert.equal(version.revision, 1);
  assert.equal(JSON.parse(version.content_json).text, "متن اصلی");
  const lock = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM telegram_message_edit_locks WHERE chat_id = ? AND message_id = ?",
  ).bind(CHAT_ID, 77).first();
  assert.equal(lock.n, 0);
  const duplicate = await decide(env, first.token);
  assert.equal(duplicate.status, 409);
  assert.equal(calls.length, 1);
  env.DB.close();
});

test("stale edit is rejected without a Telegram call and releases its lock", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const original = await seedArchivedMessage(env);
  const { token } = await makeReview(env, {
    action: "edit_message_text",
    scope: "telegram:manage",
    telegram: { method: "editMessageText", payload: { chat_id: CHAT_ID, message_id: 77, text: "متن پیشنهادی" } },
    preview: { kind: "text", text: "متن پیشنهادی" },
    edit: {
      chat_id: CHAT_ID,
      message_id: 77,
      field: "text",
      original_text: "متن اصلی",
      original_content_json: JSON.stringify(original),
      new_value: "متن پیشنهادی",
    },
  });
  await upsertTelegramMessage(env.DB, {
    chat_id: CHAT_ID,
    message_id: 77,
    chat_type: "private",
    message_date: 1700000000,
    text: "تغییر از تلگرام",
    content: { ...original, text: "تغییر از تلگرام" },
  }, Math.floor(Date.now() / 1000) + 1);
  let calls = 0;
  env.__telegramFetch = async () => { calls += 1; throw new Error("must not call Telegram"); };
  const response = await decide(env, token);
  assert.equal(response.status, 409);
  assert.equal(calls, 0);
  const lock = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM telegram_message_edit_locks WHERE chat_id = ? AND message_id = ?",
  ).bind(CHAT_ID, 77).first();
  assert.equal(lock.n, 0);
  env.DB.close();
});

test("reject releases the edit lock; revoked grants cannot approve", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const original = await seedArchivedMessage(env);
  const options = {
    action: "edit_message_text",
    scope: "telegram:manage",
    telegram: { method: "editMessageText", payload: { chat_id: CHAT_ID, message_id: 77, text: "نسخهٔ جدید" } },
    preview: { kind: "text", text: "نسخهٔ جدید" },
    edit: {
      chat_id: CHAT_ID,
      message_id: 77,
      field: "text",
      original_text: "متن اصلی",
      original_content_json: JSON.stringify(original),
      new_value: "نسخهٔ جدید",
    },
  };
  const rejected = await makeReview(env, options);
  const rejectedResponse = await decide(env, rejected.token, "reject");
  assert.equal(rejectedResponse.status, 200);
  const next = await makeReview(env, options);
  await env.DB.prepare("UPDATE oauth_grants SET revoked_at = ? WHERE id = ?")
    .bind(Math.floor(Date.now() / 1000), GRANT_ID).run();
  let calls = 0;
  env.__telegramFetch = async () => { calls += 1; throw new Error("must not call Telegram"); };
  const denied = await decide(env, next.token);
  assert.equal(denied.status, 403);
  assert.equal(calls, 0);
  const lock = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM telegram_message_edit_locks WHERE chat_id = ? AND message_id = ?",
  ).bind(CHAT_ID, 77).first();
  assert.equal(lock.n, 0);
  env.DB.close();
});

test("review decision rejects missing or cross-origin Origin headers", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const { token } = await makeReview(env);
  const response = await worker.fetch(new Request(ORIGIN + "/review/" + token + "/decision", {
    method: "POST",
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    body: JSON.stringify({ decision: "approve" }),
  }), env, {});
  assert.equal(response.status, 403);
  const missingOrigin = await worker.fetch(new Request(ORIGIN + "/review/" + token + "/decision", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "approve" }),
  }), env, {});
  assert.equal(missingOrigin.status, 403);
  env.DB.close();
});
