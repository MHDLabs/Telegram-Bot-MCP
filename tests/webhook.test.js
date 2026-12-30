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
    chat: { id: 123, type: "group", title: "Test group", username: "ada" },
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
  const response = await send(env, { update_id: 104, future_update: { opaque: true } });
  assert.equal(response.status, 200);
  const row = await env.DB.prepare("SELECT * FROM telegram_updates WHERE update_id = 104").first();
  assert.equal(row.status, "unsupported");
});

test("member updates persist actor and changed-member contacts", async () => {
  const env = await testEnv();
  const response = await send(env, {
    update_id: 106,
    chat_member: {
      chat: { id: -10, type: "supergroup", title: "Test group" },
      from: { id: 5, first_name: "Admin" },
      old_chat_member: { user: { id: 9, first_name: "Old" }, status: "left" },
      new_chat_member: { user: { id: 9, first_name: "New", username: "member" }, status: "member" },
    },
  });
  assert.equal(response.status, 200);
  const actor = await env.DB.prepare("SELECT * FROM telegram_contacts WHERE user_id = '5'").first();
  const member = await env.DB.prepare("SELECT * FROM telegram_contacts WHERE user_id = '9'").first();
  assert.equal(actor.first_name, "Admin");
  assert.equal(member.username, "member");
  const chat = await env.DB.prepare("SELECT * FROM telegram_chats WHERE chat_id = '-10'").first();
  assert.equal(chat.title, "Test group");
});

test("new Bot API update families are recognized and observed", async () => {
  const env = await testEnv();
  const cases = [
    { update_id: 107, business_message: { chat: { id: 1, type: "private" }, from: { id: 11, first_name: "Biz" } } },
    { update_id: 108, guest_message: { chat: { id: 2, type: "private" }, from: { id: 12, first_name: "Guest" } } },
    { update_id: 109, message_reaction: { chat: { id: 3, type: "private" }, user: { id: 13, first_name: "React" } } },
    { update_id: 112, widget_query: { from: { id: 14, first_name: "Widget" }, query_id: "widget-1" } },
    { update_id: 113, shared_widget_query: { from: { id: 15, first_name: "Shared" }, query_id: "widget-2" } },
  ];
  for (const item of cases) assert.equal((await send(env, item)).status, 200);
  const rows = await env.DB.prepare("SELECT status FROM telegram_updates WHERE update_id IN (107, 108, 109, 112, 113) ORDER BY update_id").all();
  assert.deepEqual(rows.results.map((row) => row.status), [
    "observed", "observed", "observed", "observed", "observed",
  ]);
});

test("partial webhook processing failures can be retried", async () => {
  const env = await testEnv();
  env.DB.exec("CREATE TRIGGER fail_contact BEFORE INSERT ON telegram_contacts BEGIN SELECT RAISE(FAIL, 'injected'); END;");
  const first = await send(env, messageUpdate(110));
  assert.equal(first.status, 503);
  const failed = await env.DB.prepare("SELECT status, attempts FROM telegram_updates WHERE update_id = 110").first();
  assert.equal(failed.status, "failed");
  assert.equal(failed.attempts, 1);
  env.DB.exec("DROP TRIGGER fail_contact");
  const retry = await send(env, messageUpdate(110));
  assert.equal(retry.status, 200);
  const completed = await env.DB.prepare("SELECT status, attempts FROM telegram_updates WHERE update_id = 110").first();
  assert.equal(completed.status, "observed");
  assert.equal(completed.attempts, 2);
  const audits = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE target = '110' AND event_type = 'telegram.update_received'").first();
  assert.equal(audits.n, 1);
});

test("stale webhook lease holders cannot fail or complete a newer claim", async () => {
  const env = await testEnv();
  const {
    insertTelegramUpdate, claimTelegramUpdate,
    failTelegramUpdate, completeTelegramUpdate,
  } = await import("../src/store.js");
  await insertTelegramUpdate(env.DB, {
    updateId: 111, updateType: "message", receivedAt: 100, source: "webhook",
  });
  const firstAttempt = await claimTelegramUpdate(env.DB, 111, 100, 60);
  const secondAttempt = await claimTelegramUpdate(env.DB, 111, 161, 60);
  assert.equal(firstAttempt, 1);
  assert.equal(secondAttempt, 2);
  assert.equal(await failTelegramUpdate(env.DB, 111, firstAttempt), false);
  assert.equal(await completeTelegramUpdate(env.DB, 111, "processed", 162, firstAttempt), false);
  const stillProcessing = await env.DB.prepare("SELECT status, attempts FROM telegram_updates WHERE update_id = 111").first();
  assert.equal(stillProcessing.status, "processing");
  assert.equal(stillProcessing.attempts, 2);
  assert.equal(await completeTelegramUpdate(env.DB, 111, "processed", 163, secondAttempt), true);
  const completed = await env.DB.prepare("SELECT status FROM telegram_updates WHERE update_id = 111").first();
  assert.equal(completed.status, "processed");
});

test("webhook without a configured secret fails closed", async () => {
  const env = await testEnv({ TELEGRAM_WEBHOOK_SECRET: "" });
  const response = await send(env, messageUpdate(105));
  assert.equal(response.status, 503);
});

test("callback query metadata is stored without callback payload", async () => {
  const env = await testEnv();
  const response = await send(env, {
    update_id: 114,
    callback_query: {
      id: "cb-sensitive-1",
      from: { id: 44, first_name: "User" },
      message: { message_id: 7, chat: { id: 123, type: "private" } },
      data: "mcp:action:1",
    },
  });
  assert.equal(response.status, 200);
  const row = await env.DB.prepare("SELECT * FROM telegram_callback_queries WHERE callback_query_id = 'cb-sensitive-1'").first();
  assert.equal(row.chat_id, "123");
  assert.equal(row.user_id, "44");
  assert.equal(row.message_id, 7);
  assert.equal(row.answered_at, null);
  assert.equal(row.callback_data, "mcp:action:1");
});


test("payment and unknown update types remain unsupported and are not dispatched as supported", async () => {
  const env = await testEnv();
  for (const [offset, updateType] of ["shipping_query", "pre_checkout_query", "future_unknown_update"].entries()) {
    const updateId = 130 + offset;
    const response = await send(env, {
      update_id: updateId,
      [updateType]: { id: "unsupported-query-" + updateId, from: { id: 700 + offset } },
    });
    assert.equal(response.status, 200);
    const stored = await env.DB.prepare("SELECT update_type, status FROM telegram_updates WHERE update_id = ?")
      .bind(updateId).first();
    assert.equal(stored.update_type, updateType);
    assert.equal(stored.status, "unsupported");
  }
  env.DB.close();
});

test("webhook archives message text and indexes every photo file_id", async () => {
  const env = await testEnv();
  const response = await send(env, {
    update_id: 115,
    message: {
      message_id: 51,
      date: 1700000000,
      text: "archived text",
      chat: { id: -10051, type: "supergroup", title: "Archive test" },
      reply_markup: {
        inline_keyboard: [[{ text: "Open", callback_data: "mcp:archive:51" }]],
      },
      photo: [
        { file_id: "photo-small", file_unique_id: "small-unique", width: 90, height: 90, file_size: 1000 },
        { file_id: "photo-medium", file_unique_id: "medium-unique", width: 640, height: 480, file_size: 12000 },
        { file_id: "photo-large", file_unique_id: "large-unique", width: 1280, height: 960, file_size: 48000 },
      ],
      rich_message: { blocks: [{ type:"photo",photo:[{file_id:"rich-block-photo",file_unique_id:"rich-block-photo-unique",width:960,height:640}] }] },
    },
  });
  assert.equal(response.status, 200);
  const row = await env.DB.prepare(
    "SELECT * FROM telegram_messages WHERE chat_id = ? AND message_id = ?",
  ).bind("-10051", 51).first();
  assert.equal(row.text, "archived text");
  assert.equal(row.file_id, "photo-large");
  const content = JSON.parse(row.content_json);
  assert.equal(content.media_items.length, 3);
  assert.equal(content.media.file_id, "photo-large");
  assert.equal(content.rich_message.blocks[0].photo[0].file_id, "rich-block-photo");
  assert.equal(content.reply_markup.inline_keyboard[0][0].callback_data, "mcp:archive:51");
  const indexed = await env.DB.prepare(
    "SELECT file_id FROM telegram_message_files WHERE chat_id = ? AND message_id = ? ORDER BY ordinal",
  ).bind("-10051", 51).all();
  assert.deepEqual(indexed.results.map((item) => item.file_id), [
    "photo-small", "photo-medium", "photo-large", "rich-block-photo",
  ]);
  const { findTelegramMessageByFileId } = await import("../src/store.js");
  const foundRichBlockMedia = await findTelegramMessageByFileId(env.DB, "rich-block-photo");
  assert.equal(foundRichBlockMedia.message_id, 51);
  const foundBySmall = await findTelegramMessageByFileId(env.DB, "photo-small");
  const foundByLarge = await findTelegramMessageByFileId(env.DB, "photo-large");
  assert.equal(foundBySmall.message_id, 51);
  assert.equal(foundByLarge.message_id, 51);
});

test("edited messages create immutable revisions and retain historical media IDs", async () => {
  const env = await testEnv();
  const first = await send(env, {
    update_id: 116,
    message: {
      message_id: 52, date: 1700000000, text: "before edit",
      chat: { id: -10052, type: "supergroup" },
      document: { file_id: "before-file", file_unique_id: "before-unique" },
    },
  });
  assert.equal(first.status, 200);
  const edited = await send(env, {
    update_id: 117,
    edited_message: {
      message_id: 52, date: 1700000000, edit_date: 1700000100, text: "after edit",
      chat: { id: -10052, type: "supergroup" },
      video: { file_id: "after-file", file_unique_id: "after-unique" },
    },
  });
  assert.equal(edited.status, 200);
  const current = await env.DB.prepare(
    "SELECT text, revision, file_id FROM telegram_messages WHERE chat_id = ? AND message_id = ?",
  ).bind("-10052", 52).first();
  assert.deepEqual({ ...current }, { text: "after edit", revision: 2, file_id: "after-file" });
  const versions = await env.DB.prepare(
    "SELECT revision, content_json FROM telegram_message_versions WHERE chat_id = ? AND message_id = ?",
  ).bind("-10052", 52).all();
  assert.equal(versions.results.length, 1);
  assert.equal(versions.results[0].revision, 1);
  assert.equal(JSON.parse(versions.results[0].content_json).text, "before edit");
  const oldFile = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM telegram_message_files WHERE file_id = 'before-file'",
  ).first();
  const newFile = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM telegram_message_files WHERE file_id = 'after-file'",
  ).first();
  assert.equal(oldFile.n, 1, "the previous file_id remains searchable in the archived revision");
  assert.equal(newFile.n, 1);
});

test("channel posts and edited channel posts are archived", async () => {
  const env = await testEnv();
  const first = await send(env, {
    update_id: 118,
    channel_post: {
      message_id: 53, date: 1700000000, text: "channel original",
      chat: { id: -10053, type: "channel", title: "Public archive" },
    },
  });
  assert.equal(first.status, 200);
  const edited = await send(env, {
    update_id: 119,
    edited_channel_post: {
      message_id: 53, date: 1700000000, edit_date: 1700000200, text: "channel revised",
      chat: { id: -10053, type: "channel", title: "Public archive" },
    },
  });
  assert.equal(edited.status, 200);
  const row = await env.DB.prepare(
    "SELECT text, revision FROM telegram_messages WHERE chat_id = ? AND message_id = ?",
  ).bind("-10053", 53).first();
  assert.deepEqual({ ...row }, { text: "channel revised", revision: 2 });
});


test("webhook archive retains inline keyboard data for a later safe review preview", async () => {
  const env = await testEnv();
  const replyMarkup = {
    inline_keyboard: [[
      { text: "Open", callback_data: "mcp:open:1" },
      { text: "Docs", url: "https://example.com/docs" },
    ]],
  };
  const response = await send(env, {
    update_id: 120,
    message: {
      message_id: 54,
      date: 1700000000,
      text: "message with buttons",
      chat: { id: -10054, type: "supergroup", title: "Keyboard archive" },
      reply_markup: replyMarkup,
    },
  });
  assert.equal(response.status, 200);
  const row = await env.DB.prepare(
    "SELECT content_json FROM telegram_messages WHERE chat_id = ? AND message_id = ?",
  ).bind("-10054", 54).first();
  assert.deepEqual(JSON.parse(row.content_json).reply_markup, replyMarkup);
});
