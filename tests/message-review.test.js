import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { createMessageReview } from "../src/message-review.js";
import { handleBotUpdate } from "../src/bot.js";
import { getTelegramMessage, upsertTelegramMessage, findTelegramMessageByFileId, getMessageReviewRequest, cleanupExpired, cleanupExpiredMessageReviewUploads } from "../src/store.js";
import { sha256Hex } from "../src/crypto.js";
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
  await env.DB.prepare(
    "INSERT OR REPLACE INTO telegram_admin (id, chat_id, user_id, created_at) VALUES (1, ?, ?, ?)",
  ).bind("777", "888", Math.floor(Date.now() / 1000)).run();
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
  const previousFetch = env.__telegramFetch;
  env.__telegramFetch = async (url, options) => {
    const method = String(url).split("/").pop();
    let payload = {};
    try { payload = JSON.parse(options?.body ?? "{}"); } catch {}
    const isReviewNotice = method === "sendMessage" &&
      String(payload.text ?? "").includes("درخواست بررسی عملیات MCP");
    if (isReviewNotice) {
      return new Response(JSON.stringify({
        ok: true, result: { message_id: 900, chat: { id: 777, type: "private" } },
      }), { headers: { "content-type": "application/json" } });
    }
    if (method === "answerCallbackQuery" ||
        (method === "editMessageText" &&
          String(payload.chat_id) === "777" &&
          Number(payload.message_id) === 900)) {
      return new Response(JSON.stringify({ ok: true, result: true }), {
        headers: { "content-type": "application/json" },
      });
    }
    if (previousFetch) return previousFetch(url, options);
    const result = method === "copyMessage"
      ? { message_id: 501 }
      : { message_id: 88, date: 1700000000, chat: { id: Number(payload.chat_id ?? CHAT_ID), type: "private" } };
    return new Response(JSON.stringify({ ok: true, result }), {
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const response = await worker.fetch(new Request(ORIGIN + "/review/" + token + "/decision", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    }), env, {});
    if (response.status !== 200) return response;

    const tokenHash = await sha256Hex(token);
    const selected = await env.DB.prepare(
      "SELECT id FROM telegram_menu_actions WHERE target = ? AND action = ?",
    ).bind(tokenHash, "message_review_" + decision).first();
    if (!selected) return response;
    await handleBotUpdate(env.DB, env, {
      callback_query: {
        id: "review-admin-" + token.slice(0, 12),
        from: { id: 888 },
        message: { message_id: 900, chat: { id: 777, type: "private" } },
        data: "act:" + selected.id,
      },
    });

    const row = await getMessageReviewRequest(env.DB, tokenHash, false);
    const body = {
      status: row?.status ?? "missing",
      result: row?.result_json ? JSON.parse(row.result_json) : null,
    };
    const statusCode = row?.status === "approved" || row?.status === "rejected" ||
      row?.status === "changes_requested" ? 200
      : row?.status === "failed" && /OAuth grant is no longer active/iu.test(String(row.feedback ?? "")) ? 403
        : row?.status === "failed" && /lock|changed after preview/iu.test(String(row.feedback ?? "")) ? 409
          : row?.status === "failed" ? 502 : 409;
    return new Response(JSON.stringify(body), {
      status: statusCode,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  } finally {
    env.__telegramFetch = previousFetch;
  }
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
  const proposedKeyboard = { inline_keyboard: [[{ text: "جدید", callback_data: "new:1" }]] };
  const original = await seedArchivedMessage(env, "متن فعلی", oldKeyboard);
  const { token } = await makeReview(env, {
    action: "edit_message_text",
    scope: "telegram:manage",
    telegram: { method: "editMessageText", payload: { chat_id: CHAT_ID, message_id: 77, text: "متن جدید" } },
    preview: {
      kind: "text",
      text: "متن جدید",
      media: [{ type: "photo", file_id: "archived-photo", label: "رسانهٔ پیام" }],
      reply_markup: proposedKeyboard,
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
  assert.match(html, /جدید/u);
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


test("approved media groups archive every returned message and report all message IDs", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const album = [
    {
      message_id: 101,
      date: 1700000000,
      media_group_id: "album-101",
      chat: { id: Number(CHAT_ID), type: "private" },
      photo: [{ file_id: "album-photo-a", file_unique_id: "album-photo-a-unique", file_size: 1200, width: 640, height: 480 }],
    },
    {
      message_id: 102,
      date: 1700000001,
      media_group_id: "album-101",
      chat: { id: Number(CHAT_ID), type: "private" },
      photo: [{ file_id: "album-photo-b", file_unique_id: "album-photo-b-unique", file_size: 2400, width: 1280, height: 960 }],
    },
  ];
  const pending = await makeReview(env, {
    action: "send_media_group",
    telegram: {
      method: "sendMediaGroup",
      payload: {
        chat_id: CHAT_ID,
        media: [
          { type: "photo", media: "source-photo-a" },
          { type: "photo", media: "source-photo-b" },
        ],
      },
    },
    preview: {
      kind: "text",
      text: "پیش‌نمایش آلبوم",
      media: [
        { type: "photo", file_id: "source-photo-a" },
        { type: "photo", file_id: "source-photo-b" },
      ],
    },
  });

  const deliveries = [];
  env.__telegramFetch = async (url, init) => {
    deliveries.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: album }), {
      headers: { "content-type": "application/json" },
    });
  };

  const response = await decide(env, pending.token);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "approved");
  assert.deepEqual(body.result.message_ids, [101, 102]);
  assert.equal(body.result.message_id, 101);
  assert.equal(body.result.chat_id, CHAT_ID);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].method, "sendMediaGroup");

  const first = await getTelegramMessage(env.DB, CHAT_ID, 101);
  const second = await getTelegramMessage(env.DB, CHAT_ID, 102);
  assert.ok(first);
  assert.ok(second);
  assert.equal(first.file_id, "album-photo-a");
  assert.equal(second.file_id, "album-photo-b");
  assert.equal(JSON.parse(first.content_json).media_group_id, "album-101");
  assert.equal(JSON.parse(second.content_json).media_group_id, "album-101");

  const duplicate = await decide(env, pending.token);
  assert.equal(duplicate.status, 409);
  assert.equal(deliveries.length, 1);
  env.DB.close();
});

test("HTML message previews render allowlisted Telegram markup and escape unsafe HTML", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const pending = await makeReview(env, {
    action: "send_message",
    telegram: {
      method: "sendMessage",
      payload: { chat_id: Number(CHAT_ID), text: "<b>Bold</b>", parse_mode: "HTML" },
    },
    preview: {
      kind: "html",
      html: '<b>Bold</b> <a href="https://example.com/docs">safe link</a> <script>alert(1)</script> <a href="javascript:alert(1)">unsafe link</a>',
    },
  });

  const page = await getReviewPage(env, pending.token);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.ok(html.includes("<b>Bold</b>"));
  assert.ok(html.includes('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">safe link</a>'));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("&lt;a href=&quot;javascript:alert(1)&quot;&gt;unsafe link&lt;/a&gt;"));
  assert.equal(html.includes("<script>alert(1)</script>"), false);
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


test("uploaded sticker and animation previews stay local until approval, then use Telegram multipart fields", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const cases = [
    {
      action: "send_animation",
      method: "sendAnimation",
      field: "animation",
      type: "animation",
      filename: "loop.mp4",
      contentType: "video/mp4",
      contentBase64: "AQID",
    },
    {
      action: "send_sticker",
      method: "sendSticker",
      field: "sticker",
      type: "sticker",
      filename: "sticker.webp",
      contentType: "image/webp",
      contentBase64: "AQID",
    },
  ];
  const pending = [];
  for (const item of cases) {
    const { token } = await makeReview(env, {
      action: item.action,
      telegram: {
        method: item.method,
        payload: { chat_id: CHAT_ID, [item.field]: "attach://" + item.field },
        uploads: [{
          field: item.field, filename: item.filename,
          content_type: item.contentType, content_base64: item.contentBase64,
        }],
      },
      preview: {
        kind: "text", text: item.filename,
        media: [{
          type: item.type, label: item.filename, upload_index: 0,
          upload_field: item.field, previewable: true,
        }],
      },
    });
    pending.push({ token, item });
  }

  const deliveries = [];
  env.__telegramFetch = async (url, init) => {
    deliveries.push({ method: String(url).split("/").pop(), body: init.body });
    return new Response(JSON.stringify({
      ok: true,
      result: {
        message_id: 88, date: 1700000000,
        chat: { id: Number(CHAT_ID), type: "private" },
      },
    }), { headers: { "content-type": "application/json" } });
  };

  for (const { token, item } of pending) {
    const preview = await worker.fetch(new Request(ORIGIN + "/review/" + token + "/media/0"), env, {});
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.get("content-type"), item.contentType);
    assert.deepEqual([...new Uint8Array(await preview.arrayBuffer())], [1, 2, 3]);
    const page = await getReviewPage(env, token);
    assert.equal(page.status, 200);
    assert.match(await page.text(), new RegExp("/review/" + token + "/media/0"));
  }
  assert.equal(deliveries.length, 0);

  for (const { token, item } of pending) {
    const response = await decide(env, token);
    if (response.status !== 200) {
      const failed = await env.DB.prepare(
        "SELECT feedback FROM message_review_requests WHERE action = ? ORDER BY created_at DESC LIMIT 1",
      ).bind(item.action).first();
      assert.equal(response.status, 200, failed?.feedback ?? await response.text());
    }
    assert.equal((await response.json()).status, "approved");
  }
  assert.equal(deliveries.length, 2);
  for (const delivery of deliveries) {
    const item = cases.find((candidate) => candidate.method === delivery.method);
    assert.ok(item);
    assert.ok(delivery.body instanceof FormData);
    const multipartRequest = new Request("https://upload.example.test/telegram", {
      method: "POST",
      body: delivery.body,
    });
    const multipartBytes = new Uint8Array(await multipartRequest.arrayBuffer());
    const multipartText = new TextDecoder().decode(multipartBytes);
    assert.ok(multipartText.includes('name="' + item.field + '"; filename="' + item.filename + '"'));
    assert.ok(multipartText.includes("Content-Type: " + item.contentType));
    assert.ok(multipartText.includes("\u0001\u0002\u0003"));
  }
  env.DB.close();
});

test("Rich Message multipart uploads are previewed locally and sent only after browser approval", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const uploads = [
    { field: "rich_cover", filename: "cover.jpg", content_type: "image/jpeg", content_base64: "/9j/" },
    { field: "rich_clip", filename: "clip.mp4", content_type: "video/mp4", content_base64: "AAAA" },
  ];
  const { token } = await makeReview(env, {
    action: "send_rich_message",
    telegram: {
      method: "sendRichMessage",
      payload: {
        chat_id: CHAT_ID,
        rich_message: {
          html: "<p>Gallery</p>",
          media: [
            { id: "cover", media: { type: "photo", media: "attach://rich_cover" } },
            { id: "clip", media: { type: "animation", media: "attach://rich_clip" } },
          ],
        },
      },
      uploads,
    },
    preview: {
      kind: "rich", html: "<p>Gallery</p>",
      media: [
        { type: "photo", label: "cover.jpg", upload_index: 0, upload_field: "rich_cover", previewable: true },
        { type: "animation", label: "clip.mp4", upload_index: 1, upload_field: "rich_clip", previewable: true },
      ],
    },
  });

  let calls = 0;
  env.__telegramFetch = async (url, init) => {
    calls += 1;
    assert.equal(String(url).split("/").pop(), "sendRichMessage");
    assert.ok(init.body instanceof FormData);
    const rich = JSON.parse(init.body.get("rich_message"));
    assert.equal(rich.media[0].media.media, "attach://rich_cover");
    assert.equal(rich.media[1].media.media, "attach://rich_clip");
    for (const expected of uploads) {
      const file = init.body.get(expected.field);
      assert.ok(file);
      assert.equal(file.name, expected.filename);
      const expectedBytes = expected.field === "rich_cover" ? [0xff, 0xd8, 0xff] : [0, 0, 0];
      assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], expectedBytes);
    }
    return new Response(JSON.stringify({
      ok: true,
      result: {
        message_id: 90, date: 1700000000,
        chat: { id: Number(CHAT_ID), type: "private" },
      },
    }), { headers: { "content-type": "application/json" } });
  };

  const photoPreview = await worker.fetch(new Request(ORIGIN + "/review/" + token + "/media/0"), env, {});
  const videoPreview = await worker.fetch(new Request(ORIGIN + "/review/" + token + "/media/1"), env, {});
  assert.equal(photoPreview.status, 200);
  assert.equal(photoPreview.headers.get("content-type"), "image/jpeg");
  assert.equal(videoPreview.status, 200);
  assert.equal(videoPreview.headers.get("content-type"), "video/mp4");
  assert.equal(calls, 0);

  const response = await decide(env, token);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "approved");
  assert.equal(calls, 1);
  env.DB.close();
});


test("review upload bytes are chunked below D1 row limits and cleaned after expiry", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const contentBase64 = Buffer.alloc(600 * 1024, 65).toString("base64");
  await makeReview(env, {
    action: "upload_document",
    telegram: {
      method: "sendDocument",
      payload: { chat_id: CHAT_ID },
      uploads: [{
        field: "document", filename: "large.bin",
        content_type: "application/octet-stream", content_base64: contentBase64,
      }],
    },
    preview: { kind: "text", text: "large.bin", media: [{ type: "document", label: "large.bin" }] },
  });

  const raw = await env.DB.prepare(
    "SELECT token_hash, payload_json, expires_at FROM message_review_requests WHERE status = 'pending'",
  ).first();
  assert.ok(raw);
  assert.ok(Buffer.byteLength(raw.payload_json) < 2_000_000);
  assert.doesNotMatch(raw.payload_json, /content_base64/u);

  const chunks = await env.DB.prepare(
    "SELECT chunk_index, content_base64 FROM message_review_upload_chunks WHERE token_hash = ? ORDER BY chunk_index",
  ).bind(raw.token_hash).all();
  assert.equal(chunks.results.length, 2);
  assert.ok(chunks.results.every((chunk) => Buffer.byteLength(chunk.content_base64) < 1_000_000));

  const reconstructed = await getMessageReviewRequest(env.DB, raw.token_hash);
  const restored = JSON.parse(reconstructed.payload_json);
  assert.equal(restored.telegram.uploads[0].content_base64, contentBase64);

  await cleanupExpired(env.DB, raw.expires_at + 1);
  const remaining = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind(raw.token_hash).first();
  assert.equal(remaining.count, 0);
  env.DB.close();
});


test("GIF animations use an image preview instead of an HTML video element", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const { token } = await makeReview(env, {
    action: "send_animation",
    telegram: {
      method: "sendAnimation",
      payload: { chat_id: CHAT_ID, animation: "attach://animation" },
      uploads: [{
        field: "animation", filename: "loop.gif",
        content_type: "image/gif", content_base64: "AQID",
      }],
    },
    preview: {
      kind: "text", text: "loop.gif",
      media: [{
        type: "animation", label: "loop.gif",
        upload_index: 0, upload_field: "animation",
        previewable: true, preview_as: "image",
      }],
    },
  });
  const page = await getReviewPage(env, token);
  const html = await page.text();
  assert.match(html, new RegExp('<img src="/review/' + token + '/media/0"'));
  assert.doesNotMatch(html, new RegExp('<video src="/review/' + token + '/media/0"'));
  env.DB.close();
});


test("review decisions validate origin and body size before loading uploads", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const contentBase64 = Buffer.alloc(600 * 1024, 65).toString("base64");
  const options = {
    action: "upload_document",
    telegram: {
      method: "sendDocument",
      payload: { chat_id: CHAT_ID },
      uploads: [{
        field: "document",
        filename: "large.bin",
        content_type: "application/octet-stream",
        content_base64: contentBase64,
      }],
    },
    preview: {
      kind: "text",
      text: "large.bin",
      media: [{ type: "document", label: "large.bin" }],
    },
  };

  const first = await makeReview(env, options);
  const firstHash = await sha256Hex(first.token);
  await env.DB.prepare(
    "DELETE FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind(firstHash).run();

  const crossOrigin = await worker.fetch(new Request(
    ORIGIN + "/review/" + first.token + "/decision",
    {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "application/json" },
      body: JSON.stringify({ decision: "approve" }),
    },
  ), env, {});
  assert.equal(crossOrigin.status, 403);

  const oversized = await worker.fetch(new Request(
    ORIGIN + "/review/" + first.token + "/decision",
    {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ decision: "approve", feedback: "x".repeat(9000) }),
    },
  ), env, {});
  assert.equal(oversized.status, 413);

  const rejected = await decide(env, first.token, "reject");
  assert.equal(rejected.status, 200);
  assert.equal((await rejected.json()).status, "rejected");

  const second = await makeReview(env, options);
  const secondHash = await sha256Hex(second.token);
  await env.DB.prepare(
    "DELETE FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind(secondHash).run();
  await env.DB.prepare("UPDATE oauth_grants SET revoked_at = ? WHERE id = ?")
    .bind(Math.floor(Date.now() / 1000), GRANT_ID).run();
  const revokedApproval = await decide(env, second.token, "approve");
  assert.equal(revokedApproval.status, 403);
  env.DB.close();
});

test("upload cleanup expires stale processing leases but preserves active approvals", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const contentBase64 = Buffer.alloc(600 * 1024, 66).toString("base64");
  const options = {
    action: "upload_document",
    telegram: {
      method: "sendDocument",
      payload: { chat_id: CHAT_ID },
      uploads: [{
        field: "document",
        filename: "lease.bin",
        content_type: "application/octet-stream",
        content_base64: contentBase64,
      }],
    },
    preview: { kind: "text", text: "lease.bin", media: [{ type: "document", label: "lease.bin" }] },
  };

  const stale = await makeReview(env, options);
  const active = await makeReview(env, options);
  const staleHash = await sha256Hex(stale.token);
  const activeHash = await sha256Hex(active.token);
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE message_review_requests SET status = 'processing', decided_at = ? WHERE token_hash = ?",
    ).bind(now - (30 * 60 + 1), staleHash),
    env.DB.prepare(
      "UPDATE message_review_requests SET status = 'processing', decided_at = ? WHERE token_hash = ?",
    ).bind(now - 60, activeHash),
  ]);

  await cleanupExpiredMessageReviewUploads(env.DB, now);
  const staleRow = await env.DB.prepare(
    "SELECT status, feedback FROM message_review_requests WHERE token_hash = ?",
  ).bind(staleHash).first();
  const activeRow = await env.DB.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind(activeHash).first();
  const staleChunks = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind(staleHash).first();
  const activeChunks = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind(activeHash).first();

  assert.equal(staleRow.status, "failed");
  assert.match(staleRow.feedback, /processing timed out/u);
  assert.equal(activeRow.status, "processing");
  assert.equal(staleChunks.count, 0);
  assert.equal(activeChunks.count, 2);
  env.DB.close();
});


test("browser review token only queues a request; only the registered Telegram admin callback can execute it", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const { token } = await makeReview(env);
  let deliveries = 0;
  env.__telegramFetch = async (url, options) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(options?.body ?? "{}");
    if (method === "sendPhoto") deliveries += 1;
    if (method === "answerCallbackQuery" || method === "editMessageText") {
      return new Response(JSON.stringify({ ok: true, result: true }), {
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({
      ok: true,
      result: { message_id: 901, date: 1700000000, chat: { id: Number(payload.chat_id ?? CHAT_ID), type: "private" } },
    }), { headers: { "content-type": "application/json" } });
  };

  const queued = await worker.fetch(new Request(
    ORIGIN + "/review/" + token + "/decision",
    {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ decision: "approve" }),
    },
  ), env, {});
  assert.equal(queued.status, 200);
  assert.equal((await queued.json()).status, "awaiting_admin");
  const tokenHash = await sha256Hex(token);
  let row = await getMessageReviewRequest(env.DB, tokenHash, false);
  assert.equal(row.status, "pending");
  assert.notEqual(row.admin_requested_at, null);
  assert.equal(deliveries, 0);

  const adminAction = await env.DB.prepare(
    "SELECT id FROM telegram_menu_actions WHERE target = ? AND action = 'message_review_approve'",
  ).bind(tokenHash).first();
  assert.ok(adminAction);

  await handleBotUpdate(env.DB, env, {
    callback_query: {
      id: "untrusted-review-callback",
      from: { id: 999 },
      message: { message_id: 901, chat: { id: 777, type: "private" } },
      data: "act:" + adminAction.id,
    },
  });
  row = await getMessageReviewRequest(env.DB, tokenHash, false);
  assert.equal(row.status, "pending");
  assert.notEqual(row.admin_requested_at, null);
  assert.equal(deliveries, 0);

  await handleBotUpdate(env.DB, env, {
    callback_query: {
      id: "trusted-review-callback",
      from: { id: 888 },
      message: { message_id: 901, chat: { id: 777, type: "private" } },
      data: "act:" + adminAction.id,
    },
  });
  row = await getMessageReviewRequest(env.DB, tokenHash, false);
  assert.equal(row.status, "approved");
  assert.equal(deliveries, 1);
  env.DB.close();
});

test("approved Rich Messages retain their structured content and nested media IDs", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const richMessage = { blocks: [
    { type: "photo", photo: [{ file_id: "approved-rich-photo", file_unique_id: "approved-rich-photo-unique" }] },
    { type: "voice_note", voice_note: { file_id: "approved-rich-voice", file_unique_id: "approved-rich-voice-unique" } },
  ] };
  const { token } = await makeReview(env, {
    action: "send_rich_message",
    telegram: { method:"sendRichMessage", payload:{chat_id:CHAT_ID,rich_message:{html:"<p>Rich archive</p>"}} },
    preview: { kind:"html",html:"<p>Rich archive</p>" },
  });
  env.__telegramFetch = async (url) => {
    const method = String(url).split("/").pop();
    const result = method === "sendRichMessage" ? {
      message_id:88,date:1700000000,chat:{id:Number(CHAT_ID),type:"private"},rich_message:richMessage,
    } : true;
    return new Response(JSON.stringify({ok:true,result}),{headers:{"content-type":"application/json"}});
  };
  const response = await decide(env,token);
  assert.equal(response.status,200);
  assert.equal((await response.json()).status,"approved");
  const archived = await getTelegramMessage(env.DB,CHAT_ID,88);
  assert.ok(archived);
  assert.deepEqual(JSON.parse(archived.content_json).rich_message,richMessage);
  assert.equal((await findTelegramMessageByFileId(env.DB,"approved-rich-photo"))?.message_id,88);
  assert.equal((await findTelegramMessageByFileId(env.DB,"approved-rich-voice"))?.message_id,88);
  env.DB.close();
});

test("copyMessage MessageId responses are archived and summarized with the destination chat", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const source = await seedArchivedMessage(env, "Copied source", {
    inline_keyboard: [[{ text: "Source button", callback_data: "mcp:source:1" }]],
  });
  source.caption = "Original caption";
  source.caption_entities = [{ type:"italic",offset:0,length:8 }];
  source.media_group_id = "source-album";
  source.media_type = "photo";
  source.media = { file_id:"source-copy-media",file_unique_id:"source-copy-media-unique" };
  source.media_items = [{type:"photo",file_id:"source-copy-media",file_unique_id:"source-copy-media-unique"}];
  source.rich_message = {blocks:[{type:"photo",photo:[{file_id:"source-rich-media"}]}]};
  const replacementMarkup = { inline_keyboard: [[{ text:"Destination button",callback_data:"mcp:copy:1" }]] };
  const { token } = await makeReview(env, {
    action:"copy_message",
    telegram:{
      method:"copyMessage",
      payload:{
        chat_id:"9001",from_chat_id:CHAT_ID,message_id:77,
        caption:"Copied caption",
        caption_entities:[{type:"bold",offset:0,length:6}],
        reply_markup:replacementMarkup,
      },
      archive_source:{content:source},
    },
    preview:{kind:"text",text:"Copied caption",reply_markup:replacementMarkup},
  });
  let copyCalls = 0;
  env.__telegramFetch = async (url) => {
    if (String(url).split("/").pop() === "copyMessage") {
      copyCalls += 1;
      return new Response(JSON.stringify({ ok: true, result: { message_id: 501 } }), {
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ ok: true, result: true }), {
      headers: { "content-type": "application/json" },
    });
  };

  const response = await decide(env, token);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "approved");
  assert.deepEqual(body.result, { message_id: 501, chat_id: "9001" });
  assert.equal(copyCalls, 1);
  const copied = await getTelegramMessage(env.DB, "9001", 501);
  assert.ok(copied);
  assert.equal(copied.text, "Copied source");
  const copiedContent = JSON.parse(copied.content_json);
  assert.equal(copiedContent.chat.id, 9001);
  assert.equal(copiedContent.message_id, 501);
  assert.equal(copiedContent.media_group_id, null);
  assert.equal(copiedContent.caption, "Copied caption");
  assert.deepEqual(copiedContent.caption_entities, [{type:"bold",offset:0,length:6}]);
  assert.deepEqual(copiedContent.reply_markup,replacementMarkup);
  assert.equal(copiedContent.copy_snapshot_partial, true);
  assert.deepEqual(copiedContent.copied_from, {
    chat_id: CHAT_ID,
    message_id: 77,
    media_type: "photo",
    media: {file_id:"source-copy-media",file_unique_id:"source-copy-media-unique"},
    media_items: [{type:"photo",file_id:"source-copy-media",file_unique_id:"source-copy-media-unique"}],
    rich_message: {blocks:[{type:"photo",photo:[{file_id:"source-rich-media"}]}]},
  });
  assert.equal(copiedContent.media, null);
  assert.deepEqual(copiedContent.media_items, []);
  assert.equal(copiedContent.rich_message, null);
  assert.equal(copied.file_id, null);
  const destinationFileIds = await env.DB.prepare(
    "SELECT file_id FROM telegram_message_files WHERE chat_id = ? AND message_id = ?",
  ).bind("9001", 501).all();
  assert.deepEqual(destinationFileIds.results.map((row) => row.file_id), []);
  env.DB.close();
});

test("copyMessage with a zero MessageId succeeds without creating an archive row", async () => {
  const env = await testEnv();
  await setupGrant(env);
  const { token } = await makeReview(env, {
    action:"copy_message",
    telegram:{
      method:"copyMessage",
      payload:{chat_id:"9002",from_chat_id:CHAT_ID,message_id:77},
      archive_source:{content:{message_id:77,text:"Scheduled copy"}},
    },
    preview:{kind:"text",text:"Scheduled copy"},
  });
  env.__telegramFetch = async (url) => {
    const method=String(url).split("/").pop();
    const result=method==="copyMessage"?{message_id:0}:true;
    return new Response(JSON.stringify({ok:true,result}),{headers:{"content-type":"application/json"}});
  };
  const response=await decide(env,token);
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.status,"approved");
  assert.deepEqual(body.result,{message_id:0,chat_id:"9002",archived:false});
  assert.equal(await getTelegramMessage(env.DB,"9002",0),null);
  env.DB.close();
});
