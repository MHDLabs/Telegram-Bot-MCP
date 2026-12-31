import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { executeTool, clearRateLimits, TOOL_DEFS } from "../src/mcp.js";
import { TOOL_GUIDANCE } from "../src/tool-guidance.js";
import { testEnv } from "./helpers.js";
import { isAllowedTelegramMethod } from "../src/telegram.js";
import { listTelegramMessageVersions, upsertTelegramMessage } from "../src/store.js";

function telegramStub(calls, resultOverride = null) {
  return async (url, options) => {
    const method = String(url).split("/").pop();
    let body = {};
    const files = [];
    if (options?.body instanceof FormData) {
      for (const [key, value] of options.body.entries()) {
        if (typeof value === "string") {
          const trimmed = value.trim();
          if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            try { body[key] = JSON.parse(value); } catch { body[key] = value; }
          } else {
            body[key] = value;
          }
        } else {
          files.push({ field: key, name: value.name, type: value.type, size: value.size });
        }
      }
    } else {
      try { body = JSON.parse(options?.body ?? "{}"); } catch {}
    }
    calls.push({ method, body, files });
    if (method === "getMe") {
      return new Response(JSON.stringify({ ok: true, result: { id: 1, is_bot: true, first_name: "Bot", username: "testbot" } }), { headers: { "content-type": "application/json" } });
    }
    if (method === "getWebhookInfo") {
      return new Response(JSON.stringify({ ok: true, result: { url: "https://example.workers.dev/webhook/telegram", pending_update_count: 0 } }), { headers: { "content-type": "application/json" } });
    }
    let result = resultOverride;
    if (result === null) {
      if (method === "setWebhook" || method === "deleteWebhook" ||
          method === "deleteMessage" || method === "pinChatMessage" ||
          method === "unpinChatMessage" || method === "editMessageText" ||
          method === "editMessageCaption" || method === "editMessageReplyMarkup") {
        result = true;
      } else if (method === "copyMessage") {
        result = { message_id: 42 };
      } else if (method === "sendMediaGroup") {
        result = [1, 2].map((id) => ({
          message_id: 41 + id,
          chat: { id: Number(body.chat_id), type: "private" },
          date: 1700000000,
          caption: body.media[id - 1]?.caption ?? null,
        }));
      } else {
        result = {
          message_id: 42,
          chat: { id: Number(body.chat_id), type: "private" },
          date: 1700000000,
          text: body.text ?? null,
          caption: body.caption ?? null,
          reply_markup: body.reply_markup ?? null,
          rich_message: body.rich_message ?? null,
        };
        const mediaField = {
          sendPhoto: "photo",
          sendVideo: "video",
          sendDocument: "document",
          sendAudio: "audio",
          sendVoice: "voice",
          sendAnimation: "animation",
          sendSticker: "sticker",
        }[method];
        if (mediaField) {
          const mediaId = body[mediaField] ?? "uploaded-" + mediaField;
          result[mediaField] = mediaField === "photo"
            ? [{ file_id: mediaId, file_unique_id: "unique-" + mediaId, file_size: 100 }]
            : { file_id: mediaId, file_unique_id: "unique-" + mediaId };
        }
      }
    }
    return new Response(JSON.stringify({ ok: true, result }), { headers: { "content-type": "application/json" } });
  };
}

const readAuth = { grantId: "g1", clientId: "c1", scopes: ["telegram:read"] };
const archiveAuth = { grantId: "g5", clientId: "c1", scopes: ["telegram:archive"] };
const sendAuth = { grantId: "g2", clientId: "c1", scopes: ["telegram:read", "telegram:send"] };
const manageAuth = { grantId: "g3", clientId: "c1", scopes: ["telegram:manage"] };
const adminAuth = { grantId: "g4", clientId: "c1", scopes: ["telegram:admin"] };

async function seedTelegramAdmin(env, chatId = "777", userId = "888") {
  await env.DB.prepare(
    "INSERT INTO telegram_admin (id, chat_id, user_id, created_at) VALUES (1, ?, ?, ?)",
  ).bind(String(chatId), String(userId), Math.floor(Date.now() / 1000)).run();
}

async function seedArchivedMessage(env, chatId = "456", messageId = 10) {
  const content = {
    message_id: messageId,
    chat: { id: Number(chatId), type: "private" },
    date: 1700000000,
    text: "Original text",
    caption: "Original caption",
    reply_markup: { inline_keyboard: [[{ text: "Old", callback_data: "old:1" }]] },
    media_type: "photo",
    media: { file_id: "archived-photo", file_unique_id: "archived-photo-unique" },
    media_items: [{ type: "photo", file_id: "archived-photo", file_unique_id: "archived-photo-unique" }],
  };
  await upsertTelegramMessage(env.DB, {
    chat_id: chatId, message_id: messageId, chat_type: "private",
    message_date: 1700000000, text: content.text, caption: content.caption,
    content, file_id: "archived-photo", file_unique_id: "archived-photo-unique", media_type: "photo",
  }, Math.floor(Date.now() / 1000));
}


test("the tool set has 40 typed tools with declared scopes", () => {
  assert.equal(TOOL_DEFS.length, 40);
  const names = new Set(TOOL_DEFS.map((d) => d.name));
  for (const expected of [
    "get_bot_info", "get_admin_info", "get_webhook_info", "get_chat_info",
    "list_archived_messages", "get_archived_message", "find_archived_message_by_file_id", "list_archived_message_versions",
    "resolve_username_to_id", "list_public_channel_posts", "get_chat_member_count",
    "list_observed_chats", "search_observed_contacts", "send_message", "send_rich_message", "send_photo",
    "send_video", "send_document", "send_location", "send_poll", "forward_message",
    "edit_message_text", "delete_message", "pin_message", "unpin_message", "set_webhook", "delete_webhook",
    "send_audio", "send_voice", "send_animation", "send_sticker", "send_media_group",
    "copy_message", "edit_message_caption", "edit_message_reply_markup",
    "list_observed_callback_queries", "answer_callback_query", "get_file_info", "download_file", "upload_document",
  ]) {
    assert.ok(names.has(expected), "missing tool " + expected);
  }
  assert.ok(TOOL_DEFS.every((d) => d.scope && d.inputSchema));
});

test("all 40 tools have self-contained runtime guidance", () => {
  assert.equal(TOOL_DEFS.length, 40);
  const names = TOOL_DEFS.map((def) => def.name);
  assert.equal(new Set(names).size, 40);
  assert.deepEqual(Object.keys(TOOL_GUIDANCE).sort(), [...names].sort());
  for (const def of TOOL_DEFS) {
    assert.ok(TOOL_GUIDANCE[def.name].length >= 80, "missing or short guidance for " + def.name);
  }
  assert.match(TOOL_GUIDANCE.send_rich_message, /skip_entity_detection/u);
  assert.match(TOOL_GUIDANCE.send_rich_message, /tg-button-row/u);
  assert.match(TOOL_GUIDANCE.send_rich_message, /8 MiB/u);
  assert.match(TOOL_GUIDANCE.send_animation, /content_base64/u);
  assert.doesNotMatch(TOOL_GUIDANCE.send_message, /browser review|approval by the registered admin/u);
  assert.doesNotMatch(TOOL_GUIDANCE.send_rich_message, /pending browser review|review-page renderer/u);
  assert.match(TOOL_GUIDANCE.send_video, /file_id-only and has no base64 upload path/u);
});


test("get_admin_info reports configured and unconfigured admin state without Telegram requests", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const empty = await executeTool("get_admin_info", env, readAuth, {}, telegramStub(calls));
  assert.equal(empty.isError, undefined, empty.content?.[0]?.text);
  assert.deepEqual(JSON.parse(empty.content[0].text), {
    configured: false, admin: null, default_destination: null,
  });
  await seedTelegramAdmin(env, "777", "888");
  const present = await executeTool("get_admin_info", env, readAuth, {}, telegramStub(calls));
  assert.equal(present.isError, undefined, present.content?.[0]?.text);
  assert.deepEqual(JSON.parse(present.content[0].text), {
    configured: true,
    admin: { user_id: "888", chat_id: "777" },
    default_destination: { chat_id: "777", type: "private" },
  });
  assert.equal(calls.length, 0);
  env.DB.close();
});

test("legacy browser message-review routes are no longer exposed", async () => {
  const env = await testEnv();
  const response = await worker.fetch(new Request("https://example.workers.dev/review/legacy-token"), env, {});
  assert.equal(response.status, 404);
  const decision = await worker.fetch(new Request("https://example.workers.dev/review/legacy-token/decision", {
    method: "POST",
    headers: { origin: "https://example.workers.dev", "content-type": "application/json" },
    body: JSON.stringify({ decision: "approve" }),
  }), env, {});
  assert.equal(decision.status, 404);
  env.DB.close();
});

test("all 15 outbound tools send directly to the registered admin unless another destination is explicit", async () => {
  clearRateLimits();
  const env = await testEnv();
  await seedTelegramAdmin(env, "777", "888");
  await seedArchivedMessage(env, "456", 10);
  const calls = [];
  const cases = [
    ["send_message", { text: "Hello" }, "sendMessage"],
    ["send_rich_message", { html: "<p>Hello</p>" }, "sendRichMessage"],
    ["send_photo", { photo: "telegram-photo-file-id-0001" }, "sendPhoto"],
    ["send_video", { video: "telegram-video-file-id-0001" }, "sendVideo"],
    ["send_document", { document: "telegram-document-file-id-0001" }, "sendDocument"],
    ["send_audio", { audio: "telegram-audio-file-id-0001" }, "sendAudio"],
    ["send_voice", { voice: "telegram-voice-file-id-0001" }, "sendVoice"],
    ["send_animation", { animation: "telegram-animation-file-id-0001" }, "sendAnimation"],
    ["send_sticker", { sticker: "telegram-sticker-file-id-0001" }, "sendSticker"],
    ["send_media_group", { media: [
      { type: "photo", media: "telegram-album-photo-0001" },
      { type: "photo", media: "telegram-album-photo-0002" },
    ] }, "sendMediaGroup"],
    ["send_location", { latitude: 35.7, longitude: 51.4 }, "sendLocation"],
    ["send_poll", { question: "Choose?", options: ["A", "B"] }, "sendPoll"],
    ["forward_message", { from_chat_id: "456", message_id: 10 }, "forwardMessage"],
    ["copy_message", { from_chat_id: "456", message_id: 10 }, "copyMessage"],
    ["upload_document", { filename: "note.txt", content_base64: "aGVsbG8=" }, "sendDocument"],
  ];
  for (const [tool, args, method] of cases) {
    const result = await executeTool(tool, env, sendAuth, args, telegramStub(calls));
    assert.equal(result.isError, undefined, result.content?.[0]?.text);
    const response = JSON.parse(result.content[0].text);
    assert.equal(response.ok, true, tool);
    assert.equal(response.method, method, tool);
    assert.equal(calls.at(-1).method, method);
    assert.equal(String(calls.at(-1).body.chat_id), "777", tool + " destination");
  }
  const explicit = await executeTool("send_message", env, sendAuth, {
    chat_id: "999", text: "Explicit recipient",
  }, telegramStub(calls));
  assert.equal(explicit.isError, undefined, explicit.content?.[0]?.text);
  assert.equal(calls.at(-1).body.chat_id, "999");
  assert.equal(calls.length, 16);
  env.DB.close();
});
test("omitted destination fails without a registered admin and never calls Telegram", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const result = await executeTool("send_message", env, sendAuth, {
    text: "No configured destination",
  }, telegramStub(calls));
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /No Telegram admin is configured/u);
  assert.equal(calls.length, 0);
  env.DB.close();
});
test("list_archived_messages returns bounded chat-scoped pages from the 30-day archive", async () => {
  clearRateLimits();
  const env = await testEnv();
  for (const messageId of [10, 11, 12, 13]) {
    await seedArchivedMessage(env, "456", messageId);
  }
  await seedArchivedMessage(env, "789", 99);
  const calls = [];

  const first = await executeTool("list_archived_messages", env, archiveAuth, {
    chat_id: "456", limit: 2,
  }, telegramStub(calls));
  assert.equal(first.isError, undefined, first.content?.[0]?.text);
  const firstPage = JSON.parse(first.content[0].text);
  assert.deepEqual(firstPage.messages.map((item) => item.message_id), [13, 12]);
  assert.equal(firstPage.chat_id, "456");
  assert.equal(firstPage.has_more, true);
  assert.equal(firstPage.next_offset, 2);
  assert.equal("content_json" in firstPage.messages[0], false);

  const second = await executeTool("list_archived_messages", env, archiveAuth, {
    chat_id: "456", limit: 2, offset: firstPage.next_offset,
  }, telegramStub(calls));
  assert.equal(second.isError, undefined, second.content?.[0]?.text);
  const secondPage = JSON.parse(second.content[0].text);
  assert.deepEqual(secondPage.messages.map((item) => item.message_id), [11, 10]);
  assert.equal(secondPage.has_more, false);
  assert.equal(secondPage.next_offset, null);

  const denied = await executeTool("list_archived_messages", env, readAuth, {
    chat_id: "456",
  }, telegramStub(calls));
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /telegram:archive/u);

  const invalid = await executeTool("list_archived_messages", env, archiveAuth, {
    chat_id: "456", limit: 101,
  }, telegramStub(calls));
  assert.equal(invalid.isError, true);
  assert.match(invalid.content[0].text, /limit/u);
  assert.equal(calls.length, 0);
  env.DB.close();
});

test("read-only scope cannot send, and send scope cannot manage", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const denied = await executeTool("send_message", env, readAuth, { chat_id: "123", text: "hi" }, telegramStub(calls));
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /telegram:send/u);
  assert.equal(calls.length, 0);

  const manageDenied = await executeTool("delete_message", env, sendAuth, { chat_id: "123", message_id: 1, confirm: true }, telegramStub(calls));
  assert.equal(manageDenied.isError, true);
  assert.equal(calls.length, 0);
});

test("send_message calls Telegram immediately and archives the returned Message", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const result = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "Hello",
  }, telegramStub(calls));
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  assert.deepEqual(calls.map((item) => item.method), ["sendMessage"]);
  assert.deepEqual(calls[0].body, { chat_id: "123", text: "Hello" });
  const response = JSON.parse(result.content[0].text);
  assert.equal(response.ok, true);
  assert.equal(response.method, "sendMessage");
  assert.equal(response.message_id, 42);
  const archived = await env.DB.prepare(
    "SELECT text, source FROM telegram_messages WHERE chat_id = ? AND message_id = ?",
  ).bind("123", 42).first();
  assert.equal(archived.text, "Hello");
  assert.equal(archived.source, "mcp");
  env.DB.close();
});
test("invalid tool arguments are rejected before any Telegram call", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const bad = await executeTool("send_message", env, sendAuth, { chat_id: "@someone", text: "hi" }, telegramStub(calls));
  assert.equal(bad.isError, true);
  assert.equal(calls.length, 0);
});

test("destructive tools require confirm: true", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const unconfirmed = await executeTool("delete_message", env, manageAuth, { chat_id: "123", message_id: 1, confirm: false }, telegramStub(calls));
  assert.equal(unconfirmed.isError, true);
  assert.equal(calls.length, 0);
  const confirmed = await executeTool("delete_message", env, manageAuth, { chat_id: "123", message_id: 1, confirm: true }, telegramStub(calls));
  assert.equal(confirmed.isError, undefined);
  assert.equal(calls.length, 1);
});

test("unpin_message requires confirmation and only unpins the requested message", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const unconfirmed = await executeTool("unpin_message", env, manageAuth, {
    chat_id: "-100123", message_id: 60883, confirm: false,
  }, telegramStub(calls));
  assert.equal(unconfirmed.isError, true);
  assert.equal(calls.length, 0);

  const missingMessageId = await executeTool("unpin_message", env, manageAuth, {
    chat_id: "-100123", confirm: true,
  }, telegramStub(calls));
  assert.equal(missingMessageId.isError, true);
  assert.equal(calls.length, 0);

  const result = await executeTool("unpin_message", env, manageAuth, {
    chat_id: "-100123", message_id: 60883, confirm: true,
  }, telegramStub(calls));
  assert.equal(result.isError, undefined);
  assert.match(result.content[0].text, /unpinned successfully/u);
  assert.deepEqual(calls[0], {
    method: "unpinChatMessage",
    body: { chat_id: "-100123", message_id: 60883 },
    files: [],
  });
});

test("set_webhook requires HTTPS and the /webhook/telegram route", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const http = await executeTool("set_webhook", env, adminAuth, { url: "http://example.com/webhook/telegram", confirm: true }, telegramStub(calls));
  assert.equal(http.isError, true);
  const wrongPath = await executeTool("set_webhook", env, adminAuth, { url: "https://example.com/other", confirm: true }, telegramStub(calls));
  assert.equal(wrongPath.isError, true);
  assert.equal(calls.length, 0);
  const foreignHost = await executeTool("set_webhook", env, adminAuth, {
    url: "https://attacker.example/webhook/telegram", confirm: true,
  }, telegramStub(calls), { origin: "https://example.workers.dev" });
  assert.equal(foreignHost.isError, true);
  const paymentUpdates = await executeTool("set_webhook", env, adminAuth, {
    url: "https://example.workers.dev/webhook/telegram",
    allowed_updates: ["message", "pre_checkout_query"],
    confirm: true,
  }, telegramStub(calls), { origin: "https://example.workers.dev" });
  assert.equal(paymentUpdates.isError, true);
  assert.equal(calls.length, 0);
  const unknownUpdates = await executeTool("set_webhook", env, adminAuth, {
    url: "https://example.workers.dev/webhook/telegram",
    allowed_updates: ["message", "future_unknown_update"],
    confirm: true,
  }, telegramStub(calls), { origin: "https://example.workers.dev" });
  assert.equal(unknownUpdates.isError, true);
  assert.equal(calls.length, 0);
  const ok = await executeTool("set_webhook", env, adminAuth, {
    url: "https://example.workers.dev/webhook/telegram", confirm: true,
  }, telegramStub(calls), { origin: "https://example.workers.dev" });
  assert.equal(ok.isError, undefined);
  assert.equal(calls[0].body.secret_token, "test-webhook-secret");
  assert.ok(calls[0].body.allowed_updates.includes("message"));
  assert.ok(!calls[0].body.allowed_updates.includes("shipping_query"));
  assert.ok(!calls[0].body.allowed_updates.includes("pre_checkout_query"));
  const noSecret = await executeTool("set_webhook", { ...env, TELEGRAM_WEBHOOK_SECRET: "" },
    adminAuth, { url: "https://example.workers.dev/webhook/telegram", confirm: true },
    telegramStub(calls), { origin: "https://example.workers.dev" });
  assert.equal(noSecret.isError, true);
  assert.equal(calls.length, 1);
});

test("set_webhook can enable every supported Bot API update family", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const { SUPPORTED_TYPES } = await import("../src/webhook.js");
  const allowedUpdates = [...SUPPORTED_TYPES];
  assert.ok(allowedUpdates.length > 20);
  assert.ok(allowedUpdates.length <= 30);
  assert.ok(!allowedUpdates.includes("shipping_query"));
  assert.ok(!allowedUpdates.includes("pre_checkout_query"));
  const result = await executeTool("set_webhook", env, adminAuth, {
    url: "https://example.workers.dev/webhook/telegram",
    allowed_updates: allowedUpdates,
    confirm: true,
  }, telegramStub(calls), { origin: "https://example.workers.dev" });
  assert.equal(result.isError, undefined);
  assert.deepEqual(calls[0].body.allowed_updates, allowedUpdates);
});


test("send_message preserves HTML parse mode in the direct Telegram request", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const html = '<b>Important</b> <a href="https://example.com">details</a>';
  const result = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: html, parse_mode: "HTML",
  }, telegramStub(calls));
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.parse_mode, "HTML");
  assert.equal(calls[0].body.text, html);
  const archived = await env.DB.prepare(
    "SELECT text FROM telegram_messages WHERE chat_id = '123' AND message_id = 42",
  ).first();
  assert.equal(archived.text, html);
  env.DB.close();
});
test("media tools reject URLs and send reusable file IDs immediately", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const rejected = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123", photo: "https://example.com/cat.jpg",
  }, telegramStub(calls));
  assert.equal(rejected.isError, true);
  assert.equal(calls.length, 0);
  const ok = await executeTool("send_photo", env, sendAuth, {
    chat_id: "123", photo: "AgACAgQAAxkB",
  }, telegramStub(calls));
  assert.equal(ok.isError, undefined, ok.content?.[0]?.text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.photo, "AgACAgQAAxkB");
  assert.equal(JSON.parse(ok.content[0].text).message_id, 42);
  const archived = await env.DB.prepare(
    "SELECT media_type, file_id FROM telegram_messages WHERE chat_id = '123' AND message_id = 42",
  ).first();
  assert.equal(archived.media_type, "photo");
  assert.equal(archived.file_id, "AgACAgQAAxkB");
  env.DB.close();
});
test("get_bot_info and get_webhook_info never expose secrets", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const me = await executeTool("get_bot_info", env, readAuth, {}, telegramStub(calls));
  assert.equal(me.isError, undefined);
  assert.equal(me.content[0].text.includes("test-bot-token"), false);
  const hook = await executeTool("get_webhook_info", env, readAuth, {}, telegramStub(calls));
  assert.equal(hook.isError, undefined);
  assert.equal(hook.content[0].text.includes("example.workers.dev/webhook"), false);
  assert.match(hook.content[0].text, /has_url/u);
});

test("send rate limiting is shared per OAuth grant and charges every media-group item", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  for (let i = 0; i < 20; i += 1) {
    const result = await executeTool("send_message", env, sendAuth, {
      chat_id: "123", text: "hi",
    }, telegramStub(calls));
    assert.equal(result.isError, undefined, result.content?.[0]?.text);
  }
  const album = await executeTool("send_media_group", env, sendAuth, {
    chat_id: "123",
    media: Array.from({ length: 10 }, (_, index) => ({
      type: "photo", media: "file-" + index,
    })),
  }, telegramStub(calls));
  assert.equal(album.isError, undefined, album.content?.[0]?.text);
  assert.equal(calls.length, 21);

  const blockedPoll = await executeTool("send_poll", env, sendAuth, {
    chat_id: "123", question: "Choose?", options: ["A", "B"],
  }, telegramStub(calls));
  assert.equal(blockedPoll.isError, true);
  assert.match(blockedPoll.content[0].text, /rate limit/i);
  assert.equal(calls.length, 21);
  env.DB.close();
});
test("write tools return delivery_status unknown and do not retry after network or HTTP 5xx failures", async () => {
  clearRateLimits();
  const env = await testEnv();
  let networkAttempts = 0;
  const network = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "network uncertain",
  }, async () => {
    networkAttempts += 1;
    throw new Error("socket closed");
  });
  assert.equal(network.isError, true);
  const networkResult = JSON.parse(network.content[0].text);
  assert.equal(networkResult.delivery_status, "unknown");
  assert.match(networkResult.retry_guidance, /Do not retry automatically/u);
  assert.equal(networkAttempts, 1);

  let serverAttempts = 0;
  const serverError = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "server uncertain",
  }, async () => {
    serverAttempts += 1;
    return new Response(JSON.stringify({
      ok: false, description: "Internal server error",
    }), { status: 500, headers: { "content-type": "application/json" } });
  });
  assert.equal(serverError.isError, true);
  assert.equal(JSON.parse(serverError.content[0].text).delivery_status, "unknown");
  assert.equal(serverAttempts, 1);

  let uploadAttempts = 0;
  const upload = await executeTool("upload_document", env, sendAuth, {
    chat_id: "123", filename: "note.txt", content_base64: "SGk=",
  }, async () => {
    uploadAttempts += 1;
    throw new Error("socket closed");
  });
  assert.equal(upload.isError, true);
  assert.equal(JSON.parse(upload.content[0].text).delivery_status, "unknown");
  assert.equal(uploadAttempts, 1);
  env.DB.close();
});

test("write tools report a definitive failed delivery for Telegram 4xx responses", async () => {
  clearRateLimits();
  const env = await testEnv();
  const result = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "rejected",
  }, async () => new Response(JSON.stringify({
    ok: false, description: "Bad Request: chat not found",
  }), { status: 400, headers: { "content-type": "application/json" } }));
  assert.equal(result.isError, true);
  assert.equal(JSON.parse(result.content[0].text).delivery_status, "failed");
  env.DB.close();
});

test("arbitrary Telegram methods are not allowlisted", () => {
  assert.equal(isAllowedTelegramMethod("sendMessage"), true);
  assert.equal(isAllowedTelegramMethod("getMe"), true);
  assert.equal(isAllowedTelegramMethod("unpinChatMessage"), true);
  assert.equal(isAllowedTelegramMethod("arbitraryMethod"), false);
  assert.equal(isAllowedTelegramMethod("getUpdates"), false);
});

test("send_message returns Telegram rate-limit errors and does not retry an uncertain send", async () => {
  clearRateLimits();
  const env = await testEnv();
  let attempts = 0;
  const stub = async () => {
    attempts += 1;
    return new Response(
      JSON.stringify({ ok: false, description: "Too Many Requests", parameters: { retry_after: 7 } }),
      { status: 429, headers: { "content-type": "application/json" } },
    );
  };
  const result = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "hi",
  }, stub);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Retry after 7 seconds/u);
  assert.equal(attempts, 1);
  env.DB.close();
});
test("unknown tools fail closed", async () => {
  clearRateLimits();
  const env = await testEnv();
  const result = await executeTool("execute_arbitrary_method", env, adminAuth, {}, telegramStub([]));
  assert.equal(result.isError, true);
});


test("send_message sends inline keyboards, reply parameters and forum topics unchanged", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const result = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "Choose",
    message_thread_id: 77,
    reply_parameters: { message_id: 12, allow_sending_without_reply: true },
    reply_markup: { inline_keyboard: [[{ text: "Open", callback_data: "open:1" }]] },
  }, telegramStub(calls));
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  assert.deepEqual(calls[0].body.reply_markup.inline_keyboard[0][0], { text: "Open", callback_data: "open:1" });
  assert.equal(calls[0].body.message_thread_id, 77);
  assert.equal(calls[0].body.reply_parameters.message_id, 12);
  const invalid = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "Bad",
    reply_markup: { inline_keyboard: [[{ text: "No action" }]] },
  }, telegramStub(calls));
  assert.equal(invalid.isError, true);
  assert.equal(calls.length, 1);
  env.DB.close();
});
test("inline keyboard callback data obeys Telegram's 64-byte UTF-8 limit", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const result = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "Choose",
    reply_markup: { inline_keyboard: [[{ text: "Emoji payload", callback_data: "😀".repeat(17) }]] },
  }, telegramStub(calls));
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});

test("advanced file-id media methods send the exact Telegram payloads", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  for (const [tool, field, method] of [
    ["send_audio", "audio", "sendAudio"],
    ["send_voice", "voice", "sendVoice"],
    ["send_animation", "animation", "sendAnimation"],
    ["send_sticker", "sticker", "sendSticker"],
  ]) {
    const args = { chat_id: "123", [field]: "AgACAgQAAxkB" };
    const result = await executeTool(tool, env, sendAuth, args, telegramStub(calls));
    assert.equal(result.isError, undefined, result.content?.[0]?.text);
    assert.equal(calls.at(-1).method, method);
    assert.equal(calls.at(-1).body[field], "AgACAgQAAxkB");
  }
  const stickerCaption = await executeTool("send_sticker", env, sendAuth, {
    chat_id: "123", sticker: "AgACAgQAAxkB", caption: "not supported",
  }, telegramStub(calls));
  assert.equal(stickerCaption.isError, true);
  assert.equal(calls.length, 4);
  env.DB.close();
});
test("media groups validate file IDs and archive every returned Message", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const invalid = await executeTool("send_media_group", env, sendAuth, {
    chat_id: "123", media: [
      { type: "document", media: "doc-id" },
      { type: "photo", media: "photo-id" },
    ],
  }, telegramStub(calls));
  assert.equal(invalid.isError, true);
  const badUrl = await executeTool("send_media_group", env, sendAuth, {
    chat_id: "123", media: [
      { type: "photo", media: "https://example.com/a.jpg" },
      { type: "photo", media: "photo-id" },
    ],
  }, telegramStub(calls));
  assert.equal(badUrl.isError, true);
  const ok = await executeTool("send_media_group", env, sendAuth, {
    chat_id: "123", media: [
      { type: "photo", media: "photo-a" },
      { type: "photo", media: "photo-b", caption: "Second" },
    ], message_thread_id: 8,
  }, telegramStub(calls));
  assert.equal(ok.isError, undefined, ok.content?.[0]?.text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "sendMediaGroup");
  assert.equal(calls[0].body.message_thread_id, 8);
  assert.equal(JSON.parse(ok.content[0].text).message_ids.length, 2);
  const archived = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM telegram_messages WHERE chat_id = '123' AND message_id IN (42, 43)",
  ).first();
  assert.equal(archived.n, 2);
  env.DB.close();
});
test("copy and edit tools execute directly and preserve partial-copy and pre-edit archive history", async () => {
  clearRateLimits();
  const env = await testEnv();
  await seedArchivedMessage(env, "456", 10);
  const calls = [];
  const copied = await executeTool("copy_message", env, sendAuth, {
    chat_id: "123", from_chat_id: "456", message_id: 10, message_thread_id: 9,
  }, telegramStub(calls));
  assert.equal(copied.isError, undefined, copied.content?.[0]?.text);
  assert.equal(calls.at(-1).method, "copyMessage");
  const copyResult = JSON.parse(copied.content[0].text);
  assert.equal(copyResult.message_id, 42);
  assert.equal(copyResult.archive_partial, true);
  const copiedRow = await env.DB.prepare(
    "SELECT content_json, media_type, file_id FROM telegram_messages WHERE chat_id = '123' AND message_id = 42",
  ).first();
  const copyContent = JSON.parse(copiedRow.content_json);
  assert.equal(copyContent.copy_snapshot_partial, true);
  assert.equal(copyContent.copied_from.chat_id, "456");
  assert.equal(copiedRow.file_id, null);
  assert.equal(copiedRow.media_type, null);

  const replacementMarkup = { inline_keyboard: [[{ text: "New", callback_data: "mcp:new:1" }]] };
  const copiedWithOptions = await executeTool("copy_message", env, sendAuth, {
    chat_id: "123", from_chat_id: "456", message_id: 10,
    caption: "New caption",
    caption_entities: [{ type: "bold", offset: 0, length: 3 }],
    reply_markup: replacementMarkup,
  }, telegramStub(calls));
  assert.equal(copiedWithOptions.isError, undefined, copiedWithOptions.content?.[0]?.text);
  assert.deepEqual(calls.at(-1).body.caption_entities, [{ type: "bold", offset: 0, length: 3 }]);

  const edited = await executeTool("edit_message_caption", env, manageAuth, {
    chat_id: "456", message_id: 10, caption: "New caption", confirm: true,
  }, telegramStub(calls));
  assert.equal(edited.isError, undefined, edited.content?.[0]?.text);
  assert.equal(calls.at(-1).method, "editMessageCaption");
  const versions = await listTelegramMessageVersions(env.DB, "456", 10);
  assert.ok(versions.some((version) => JSON.parse(version.content_json).caption === "Original caption"));
  const editedRow = await env.DB.prepare(
    "SELECT caption FROM telegram_messages WHERE chat_id = '456' AND message_id = 10",
  ).first();
  assert.equal(editedRow.caption, "New caption");

  const markup = await executeTool("edit_message_reply_markup", env, manageAuth, {
    chat_id: "456", message_id: 10,
    reply_markup: replacementMarkup,
    confirm: true,
  }, telegramStub(calls));
  assert.equal(markup.isError, undefined, markup.content?.[0]?.text);
  assert.equal(calls.at(-1).method, "editMessageReplyMarkup");
  const updated = await env.DB.prepare(
    "SELECT content_json FROM telegram_messages WHERE chat_id = '456' AND message_id = 10",
  ).first();
  assert.deepEqual(JSON.parse(updated.content_json).reply_markup, replacementMarkup);
  env.DB.close();
});
test("direct message edits preserve existing markup when omitted and snapshot every original version", async () => {
  clearRateLimits();
  const env = await testEnv();
  await seedArchivedMessage(env, "456", 11);
  await seedArchivedMessage(env, "456", 12);
  await seedArchivedMessage(env, "456", 13);
  const calls = [];
  const originalKeyboard = { inline_keyboard: [[{ text: "Old", callback_data: "old:1" }]] };
  const proposedKeyboard = { inline_keyboard: [[{ text: "New", callback_data: "new:1" }]] };

  const textEdit = await executeTool("edit_message_text", env, manageAuth, {
    chat_id: "456", message_id: 11, text: "New text",
    reply_markup: proposedKeyboard, confirm: true,
  }, telegramStub(calls));
  assert.equal(textEdit.isError, undefined, textEdit.content?.[0]?.text);
  assert.deepEqual(calls.at(-1).body.reply_markup, proposedKeyboard);

  const captionEdit = await executeTool("edit_message_caption", env, manageAuth, {
    chat_id: "456", message_id: 12, caption: "New caption", confirm: true,
  }, telegramStub(calls));
  assert.equal(captionEdit.isError, undefined, captionEdit.content?.[0]?.text);
  assert.equal(Object.hasOwn(calls.at(-1).body, "reply_markup"), false);
  const captionArchived = await env.DB.prepare(
    "SELECT content_json FROM telegram_messages WHERE chat_id = '456' AND message_id = 12",
  ).first();
  assert.deepEqual(JSON.parse(captionArchived.content_json).reply_markup, originalKeyboard);

  const markupEdit = await executeTool("edit_message_reply_markup", env, manageAuth, {
    chat_id: "456", message_id: 13, reply_markup: { inline_keyboard: [] }, confirm: true,
  }, telegramStub(calls));
  assert.equal(markupEdit.isError, undefined, markupEdit.content?.[0]?.text);
  assert.deepEqual(calls.at(-1).body.reply_markup, { inline_keyboard: [] });

  for (const messageId of [11, 12, 13]) {
    const versions = await listTelegramMessageVersions(env.DB, "456", messageId);
    assert.ok(versions.length >= 1, "missing pre-edit snapshot for " + messageId);
  }
  env.DB.close();
});
test("all three message edit tools reject confirm:false before any Telegram call", async () => {
  clearRateLimits();
  const env = await testEnv();
  await seedArchivedMessage(env, "456", 20);
  await seedArchivedMessage(env, "456", 21);
  await seedArchivedMessage(env, "456", 22);
  const calls = [];
  const cases = [
    ["edit_message_text", { chat_id: "456", message_id: 20, text: "Changed", confirm: false }],
    ["edit_message_caption", { chat_id: "456", message_id: 21, caption: "Changed", confirm: false }],
    ["edit_message_reply_markup", { chat_id: "456", message_id: 22, reply_markup: { inline_keyboard: [] }, confirm: false }],
  ];
  for (const [tool, args] of cases) {
    const result = await executeTool(tool, env, manageAuth, args, telegramStub(calls));
    assert.equal(result.isError, true, tool + " must reject confirm:false");
    assert.match(result.content[0].text, /confirm: true/u);
  }
  assert.equal(calls.length, 0);
  env.DB.close();
});
test("callback query metadata is discoverable and acknowledgement is persisted", async () => {
  clearRateLimits();
  const env = await testEnv();
  const { recordCallbackQuery } = await import("../src/store.js");
  await recordCallbackQuery(env.DB, {
    id: "callback-123", data: "mcp:button:1", from: { id: 77 },
    message: { message_id: 9, chat: { id: 123 } },
  }, Math.floor(Date.now() / 1000));
  const calls = [];
  const listed = await executeTool("list_observed_callback_queries", env, readAuth, {}, telegramStub(calls));
  assert.equal(listed.isError, undefined);
  assert.match(listed.content[0].text, /callback-123/u);
  assert.match(listed.content[0].text, /mcp:button:1/u);
  const answered = await executeTool("answer_callback_query", env, sendAuth, {
    callback_query_id: "callback-123", text: "Done",
  }, telegramStub(calls));
  assert.equal(answered.isError, undefined);
  assert.equal(calls.at(-1).method, "answerCallbackQuery");
  const remaining = await executeTool("list_observed_callback_queries", env, readAuth, {}, telegramStub(calls));
  assert.doesNotMatch(remaining.content[0].text, /callback-123/u);
});

test("file info and bounded download never expose a tokenized URL", async () => {
  clearRateLimits();
  const env = await testEnv();
  const stub = async (url, options) => {
    if (String(url).includes("/file/bot")) {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "application/octet-stream" } });
    }
    const method = String(url).split("/").pop();
    assert.equal(method, "getFile");
    return new Response(JSON.stringify({ ok: true, result: {
      file_id: "file-1", file_unique_id: "unique-1", file_size: 3, file_path: "documents/a.bin",
    }}), { headers: { "content-type": "application/json" } });
  };
  const info = await executeTool("get_file_info", env, readAuth, { file_id: "file-1" }, stub);
  assert.equal(info.isError, undefined);
  assert.match(info.content[0].text, /unique-1/u);
  assert.doesNotMatch(info.content[0].text, /test-bot-token|documents\/a.bin/u);
  const downloaded = await executeTool("download_file", env, readAuth, { file_id: "file-1" }, stub);
  assert.equal(downloaded.isError, undefined);
  assert.match(downloaded.content[0].text, /AQID/u);
  assert.doesNotMatch(downloaded.content[0].text, /test-bot-token/u);
});

test("upload_document sends bounded bytes directly as multipart without persisting an approval payload", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const result = await executeTool("upload_document", env, sendAuth, {
    chat_id: "123", filename: "note.txt", content_base64: "aGVsbG8=", content_type: "text/plain",
  }, telegramStub(calls));
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "sendDocument");
  assert.equal(String(calls[0].body.chat_id), "123");
  assert.equal(calls[0].files[0].field, "document");
  assert.equal(calls[0].files[0].name, "note.txt");
  assert.equal(calls[0].files[0].type, "text/plain");
  assert.equal(calls[0].files[0].size, 5);
  const tooLarge = await executeTool("upload_document", env, sendAuth, {
    chat_id: "123", filename: "large.bin", content_base64: "A".repeat(11184812),
  }, telegramStub(calls));
  assert.equal(tooLarge.isError, true);
  assert.equal(calls.length, 1);
  env.DB.close();
});
test("send_location and send_poll execute directly with validated Telegram payloads", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const location = await executeTool("send_location", env, sendAuth, {
    chat_id: "123", latitude: 35.7, longitude: 51.4,
  }, telegramStub(calls));
  assert.equal(location.isError, undefined, location.content?.[0]?.text);
  assert.deepEqual(calls[0].body, {
    chat_id: "123", latitude: 35.7, longitude: 51.4,
  });

  const poll = await executeTool("send_poll", env, sendAuth, {
    chat_id: "123", question: "Choose?", options: ["A", "B"],
  }, telegramStub(calls));
  assert.equal(poll.isError, undefined, poll.content?.[0]?.text);
  assert.equal(calls[1].method, "sendPoll");
  assert.deepEqual(calls[1].body, {
    chat_id: "123",
    question: "Choose?",
    options: [{ text: "A" }, { text: "B" }],
  });
  assert.equal(calls.length, 2);
  env.DB.close();
});
test("send_animation and send_sticker upload validated multipart files immediately", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const cases = [
    ["send_animation", "animation", "clip.mp4", "video/mp4", "AAAA", "sendAnimation"],
    ["send_sticker", "sticker", "sticker.webp", "image/webp", "AQID", "sendSticker"],
  ];
  for (const [tool, field, filename, content_type, content_base64, method] of cases) {
    const result = await executeTool(tool, env, sendAuth, {
      chat_id: "123", filename, content_type, content_base64,
    }, telegramStub(calls));
    assert.equal(result.isError, undefined, result.content?.[0]?.text);
    assert.equal(calls.at(-1).method, method);
    assert.equal(calls.at(-1).body[field], "attach://" + field);
    assert.equal(calls.at(-1).files[0].field, field);
    assert.equal(calls.at(-1).files[0].name, filename);
  }

  const invalidMime = await executeTool("send_animation", env, sendAuth, {
    chat_id: "123", filename: "clip.bin", content_type: "application/octet-stream", content_base64: "AQID",
  }, telegramStub(calls));
  assert.equal(invalidMime.isError, true);
  const invalidBase64 = await executeTool("send_sticker", env, sendAuth, {
    chat_id: "123", filename: "sticker.webp", content_type: "image/webp", content_base64: "%%%",
  }, telegramStub(calls));
  assert.equal(invalidBase64.isError, true);
  assert.equal(calls.length, 2);
  env.DB.close();
});
test("Rich Message sends structured HTML and bounded media uploads directly", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const result = await executeTool("send_rich_message", env, sendAuth, {
    chat_id: "123",
    html: "<p>Gallery</p>",
    media: [
      { id: "cover", type: "photo", filename: "cover.jpg", content_type: "image/jpeg", content_base64: "/9j/" },
      { id: "clip", type: "animation", file_id: "telegram-animation-id" },
      { id: "voice-file", type: "voice", file_id: "telegram-voice-note-id" },
      { id: "voice-upload", type: "voice", filename: "voice.ogg", content_type: "audio/ogg", content_base64: "T2dnUw==" },
    ],
  }, telegramStub(calls));
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  assert.equal(calls.length, 1);
  const rich = calls[0].body.rich_message;
  assert.equal(calls[0].method, "sendRichMessage");
  assert.equal(rich.media[0].media.media, "attach://rich_cover");
  assert.equal(rich.media[1].media.media, "telegram-animation-id");
  assert.equal(rich.media[2].media.type, "voice_note");
  assert.equal(rich.media[2].media.media, "telegram-voice-note-id");
  assert.equal(rich.media[3].media.type, "voice_note");
  assert.equal(rich.media[3].media.media, "attach://rich_voice-upload");
  assert.deepEqual(calls[0].files.map((item) => item.field), ["rich_cover", "rich_voice-upload"]);
  assert.deepEqual(calls[0].files.map((item) => item.name), ["cover.jpg", "voice.ogg"]);

  const badFileId = await executeTool("send_rich_message", env, sendAuth, {
    chat_id: "123", html: "<p>Bad</p>",
    media: [{ id: "bad", type: "photo", file_id: "https://example.com/image.jpg" }],
  }, telegramStub(calls));
  assert.equal(badFileId.isError, true);
  assert.equal(calls.length, 1);
  env.DB.close();
});
test("message archive tools require telegram:archive instead of telegram:read", async () => {
  clearRateLimits();
  const env = await testEnv();
  await seedArchivedMessage(env, "456", 10);
  const cases = [
    ["list_archived_messages", { chat_id: "456" }],
    ["get_archived_message", { chat_id: "456", message_id: 10 }],
    ["find_archived_message_by_file_id", { file_id: "archived-photo" }],
    ["list_archived_message_versions", { chat_id: "456", message_id: 10 }],
  ];
  for (const [name, args] of cases) {
    const denied = await executeTool(name, env, readAuth, args, telegramStub([]));
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /telegram:archive/u);
    const allowed = await executeTool(name, env, archiveAuth, args, telegramStub([]));
    assert.doesNotMatch(allowed.content[0].text, /Insufficient scope/u);
  }
  env.DB.close();
});

test("archive read tools expose latest state, historical media references and prior revisions", async () => {
  clearRateLimits();
  const env = await testEnv();
  await seedArchivedMessage(env, "456", 10);
  const now = Math.floor(Date.now() / 1000);
  const latestContent = {
    message_id: 10,
    chat: { id: 456, type: "private" },
    date: 1700000000,
    edit_date: 1700000100,
    text: "Updated archived text",
    caption: "Updated archived caption",
    reply_markup: { inline_keyboard: [[{ text: "New", callback_data: "new:1" }]] },
    media_type: "document",
    media: { file_id: "new-archive-document", file_unique_id: "new-archive-document-unique" },
    media_items: [
      { type: "document", file_id: "new-archive-document", file_unique_id: "new-archive-document-unique" },
    ],
  };
  await upsertTelegramMessage(env.DB, {
    chat_id: "456",
    message_id: 10,
    chat_type: "private",
    message_date: 1700000000,
    edit_date: 1700000100,
    text: latestContent.text,
    caption: latestContent.caption,
    content: latestContent,
    file_id: "new-archive-document",
    file_unique_id: "new-archive-document-unique",
    media_type: "document",
  }, now + 1);
  const calls = [];
  const stub = telegramStub(calls);

  const current = await executeTool("get_archived_message", env, archiveAuth, {
    chat_id: "456", message_id: 10,
  }, stub);
  assert.equal(current.isError, undefined, current.content?.[0]?.text);
  const currentMessage = JSON.parse(current.content[0].text);
  assert.equal(currentMessage.text, "Updated archived text");
  assert.equal(currentMessage.revision, 2);
  assert.equal(currentMessage.content.reply_markup.inline_keyboard[0][0].text, "New");
  assert.equal(currentMessage.content.reply_markup.inline_keyboard[0][0].callback_data, "new:1");

  const oldMedia = await executeTool("find_archived_message_by_file_id", env, archiveAuth, {
    file_id: "archived-photo",
  }, stub);
  assert.equal(oldMedia.isError, undefined, oldMedia.content?.[0]?.text);
  const oldMediaMessage = JSON.parse(oldMedia.content[0].text);
  assert.equal(oldMediaMessage.message_id, 10);
  assert.equal(oldMediaMessage.text, "Updated archived text");
  assert.equal(oldMediaMessage.revision, 2);

  const currentMedia = await executeTool("find_archived_message_by_file_id", env, archiveAuth, {
    file_id: "new-archive-document",
  }, stub);
  assert.equal(currentMedia.isError, undefined, currentMedia.content?.[0]?.text);
  assert.equal(JSON.parse(currentMedia.content[0].text).media_type, "document");

  const versions = await executeTool("list_archived_message_versions", env, archiveAuth, {
    chat_id: "456", message_id: 10, limit: 5,
  }, stub);
  assert.equal(versions.isError, undefined, versions.content?.[0]?.text);
  const revisions = JSON.parse(versions.content[0].text);
  assert.equal(revisions.length, 1);
  assert.equal(revisions[0].revision, 1);
  assert.equal(revisions[0].content.text, "Original text");
  assert.equal(calls.length, 0);
  env.DB.close();
});

test("resolve_username_to_id uses Telegram getChat then falls back to exact observed chat usernames", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const success = await executeTool("resolve_username_to_id", env, readAuth, {
    username: "@sample_channel",
  }, telegramStub(calls, {
    id: -1001234567890,
    type: "channel",
    title: "Sample Channel",
    username: "sample_channel",
  }));
  assert.equal(success.isError, undefined, success.content?.[0]?.text);
  const resolved = JSON.parse(success.content[0].text);
  assert.equal(resolved.id, "-1001234567890");
  assert.equal(resolved.username, "sample_channel");
  assert.equal(resolved.source, "telegram_getChat");
  assert.equal(calls[0].method, "getChat");
  assert.equal(calls[0].body.chat_id, "@sample_channel");

  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    "INSERT INTO telegram_chats (chat_id, type, title, username, source, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind("-1009876543210", "channel", "Observed Channel", "observed_channel", "webhook", now, now).run();
  const fallback = await executeTool("resolve_username_to_id", env, readAuth, {
    username: "observed_channel",
  }, async () => new Response(JSON.stringify({
    ok: false,
    description: "Bad Request: chat not found",
  }), { status: 400, headers: { "content-type": "application/json" } }));
  assert.equal(fallback.isError, undefined, fallback.content?.[0]?.text);
  const observed = JSON.parse(fallback.content[0].text);
  assert.equal(observed.length, 1);
  assert.equal(observed[0].id, "-1009876543210");
  assert.equal(observed[0].source, "observed_webhook");
  env.DB.close();
});

test("list_public_channel_posts passes the bounded preview request through the injected fetch", async () => {
  clearRateLimits();
  const env = await testEnv();
  const html = `
    <div class="tgme_widget_message" data-post="sample_channel/42">
      <div class="tgme_widget_message_text js-message_text">Hello &amp; welcome<br/>second line</div>
      <time datetime="2026-12-29T12:00:00+00:00"></time>
      <span class="tgme_widget_message_views">1.2K</span>
      <div class="tgme_widget_message_photo"></div>
    </div>
    <div class="tgme_widget_message" data-post="sample_channel/41">
      <div class="tgme_widget_message_text">Older post</div>
      <time datetime="2026-12-28T12:00:00+00:00"></time>
    </div>`;
  let request;
  const fetchStub = async (url, options) => {
    request = { url: String(url), options };
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  };
  const result = await executeTool("list_public_channel_posts", env, readAuth, {
    channel_username: "sample_channel",
    limit: 2,
    before_message_id: 43,
  }, fetchStub);
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.channel_username, "sample_channel");
  assert.deepEqual(payload.posts.map((post) => post.message_id), [42, 41]);
  assert.equal(payload.posts[0].text, "Hello & welcome\nsecond line");
  assert.equal(payload.posts[0].views, "1.2K");
  assert.equal(payload.posts[0].has_media, true);
  assert.equal(payload.posts[0].url, "https://t.me/sample_channel/42");
  assert.equal(payload.next_before_message_id, 41);
  assert.equal(request.url, "https://t.me/s/sample_channel?before=43");
  assert.equal(request.options.method, "GET");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.headers.accept, "text/html");
  env.DB.close();
});


test("resolve_username_to_id preserves rate-limit and network errors instead of treating them as not found", async () => {
  clearRateLimits();
  const env = await testEnv();
  const rateLimited = await executeTool("resolve_username_to_id", env, readAuth, {
    username: "public_name",
  }, async () => new Response(JSON.stringify({
    ok: false,
    description: "Too Many Requests",
    parameters: { retry_after: 12 },
  }), { status: 429, headers: { "content-type": "application/json" } }));
  assert.equal(rateLimited.isError, true);
  assert.match(rateLimited.content[0].text, /rate limit/i);
  assert.match(rateLimited.content[0].text, /12 seconds/i);

  const networkFailure = await executeTool("resolve_username_to_id", env, readAuth, {
    username: "public_name",
  }, async () => { throw new Error("socket failure"); });
  assert.equal(networkFailure.isError, true);
  assert.match(networkFailure.content[0].text, /network error/i);

  const notFound = await executeTool("resolve_username_to_id", env, readAuth, {
    username: "public_name",
  }, async () => new Response(JSON.stringify({
    ok: false,
    description: "Bad Request: chat not found",
  }), { status: 400, headers: { "content-type": "application/json" } }));
  assert.equal(notFound.isError, true);
  assert.match(notFound.content[0].text, /Not found as a public channel/u);
  env.DB.close();
});

test("audio and voice runtime descriptions match their file_id-only schemas", () => {
  for (const name of ["send_audio", "send_voice"]) {
    const definition = TOOL_DEFS.find(item => item.name === name);
    assert.ok(definition);
    assert.match(definition.description, /file_id only/u);
    assert.match(definition.description, /does not accept content_base64 uploads/u);
    assert.doesNotMatch(definition.description, /bounded base64 upload/u);
  }
  for (const name of ["send_animation", "send_sticker"]) {
    const definition = TOOL_DEFS.find(item => item.name === name);
    assert.match(definition.description, /bounded base64 upload/u);
  }
});

test("Telegram send success remains explicit when local archive persistence fails", async () => {
  clearRateLimits();
  const env = await testEnv();
  env.DB.exec(`CREATE TRIGGER reject_telegram_archive BEFORE INSERT ON telegram_messages
    BEGIN SELECT RAISE(FAIL, 'archive storage unavailable'); END;`);
  const calls = [];
  const result = await executeTool("send_message", env, sendAuth, {
    chat_id: "123", text: "Accepted by Telegram",
  }, telegramStub(calls));
  assert.equal(result.isError, undefined);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.ok, true);
  assert.equal(payload.delivery_status, "sent");
  assert.equal(payload.archived, false);
  assert.match(payload.archive_error, /D1 archival failed/u);
  assert.match(payload.retry_guidance, /Do not retry automatically/u);
  assert.equal(calls.length, 1);
  env.DB.close();
});
