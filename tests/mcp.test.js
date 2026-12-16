import test from "node:test";
import assert from "node:assert/strict";
import { executeTool, clearRateLimits, TOOL_DEFS } from "../src/mcp.js";
import { testEnv } from "./helpers.js";
import { isAllowedTelegramMethod } from "../src/telegram.js";

function telegramStub(calls, result = { message_id: 42 }) {
  return async (url, options) => {
    const method = String(url).split("/").pop();
    calls.push({ method, body: JSON.parse(options.body) });
    if (method === "getMe") {
      return new Response(JSON.stringify({ ok: true, result: { id: 1, is_bot: true, first_name: "Bot", username: "testbot" } }), { headers: { "content-type": "application/json" } });
    }
    if (method === "getWebhookInfo") {
      return new Response(JSON.stringify({ ok: true, result: { url: "https://example.workers.dev/webhook/telegram", pending_update_count: 0 } }), { headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ ok: true, result }), { headers: { "content-type": "application/json" } });
  };
}

const readAuth = { grantId: "g1", clientId: "c1", scopes: ["telegram:read"] };
const sendAuth = { grantId: "g2", clientId: "c1", scopes: ["telegram:read", "telegram:send"] };
const manageAuth = { grantId: "g3", clientId: "c1", scopes: ["telegram:manage"] };
const adminAuth = { grantId: "g4", clientId: "c1", scopes: ["telegram:admin"] };

test("the tool set has 19 typed tools with declared scopes", () => {
  assert.equal(TOOL_DEFS.length, 19);
  const names = new Set(TOOL_DEFS.map((d) => d.name));
  for (const expected of [
    "get_bot_info", "get_webhook_info", "get_chat_info", "get_chat_member_count",
    "list_observed_chats", "search_observed_contacts", "send_message", "send_rich_message", "send_photo",
    "send_video", "send_document", "send_location", "send_poll", "forward_message",
    "edit_message_text", "delete_message", "pin_message", "set_webhook", "delete_webhook",
  ]) {
    assert.ok(names.has(expected), "missing tool " + expected);
  }
  assert.ok(TOOL_DEFS.every((d) => d.scope && d.inputSchema));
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

test("send_message calls the allowlisted Telegram method with validated input", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const result = await executeTool("send_message", env, sendAuth, { chat_id: "123", text: "Hello" }, telegramStub(calls));
  assert.equal(result.isError, undefined);
  assert.match(result.content[0].text, /Message ID: 42/u);
  assert.deepEqual(calls[0].body, { chat_id: "123", text: "Hello" });
  assert.equal(calls[0].method, "sendMessage");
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
  const ok = await executeTool("set_webhook", env, adminAuth, {
    url: "https://example.workers.dev/webhook/telegram", confirm: true,
  }, telegramStub(calls), { origin: "https://example.workers.dev" });
  assert.equal(ok.isError, undefined);
  assert.equal(calls[0].body.secret_token, "test-webhook-secret");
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
  const result = await executeTool("set_webhook", env, adminAuth, {
    url: "https://example.workers.dev/webhook/telegram",
    allowed_updates: allowedUpdates,
    confirm: true,
  }, telegramStub(calls), { origin: "https://example.workers.dev" });
  assert.equal(result.isError, undefined);
  assert.deepEqual(calls[0].body.allowed_updates, allowedUpdates);
});

test("media tools reject URLs and accept only file_id values", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const rejected = await executeTool("send_photo", env, sendAuth, { chat_id: "123", photo: "https://example.com/cat.jpg" }, telegramStub(calls));
  assert.equal(rejected.isError, true);
  assert.equal(calls.length, 0);
  const ok = await executeTool("send_photo", env, sendAuth, { chat_id: "123", photo: "AgACAgQAAxkB" }, telegramStub(calls));
  assert.equal(ok.isError, undefined);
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

test("send rate limiting blocks excess calls per grant", async () => {
  clearRateLimits();
  const env = await testEnv();
  const calls = [];
  const stub = telegramStub(calls);
  let blocked = 0;
  for (let i = 0; i < 31; i += 1) {
    const result = await executeTool("send_message", env, sendAuth, { chat_id: "123", text: "hi" }, stub);
    if (result.isError) blocked += 1;
  }
  assert.equal(blocked, 1);
  assert.equal(calls.length, 30);
});

test("arbitrary Telegram methods are not allowlisted", () => {
  assert.equal(isAllowedTelegramMethod("sendMessage"), true);
  assert.equal(isAllowedTelegramMethod("getMe"), true);
  assert.equal(isAllowedTelegramMethod("arbitraryMethod"), false);
  assert.equal(isAllowedTelegramMethod("getUpdates"), false);
});

test("Telegram 429 responses surface retry_after without retrying", async () => {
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
  const result = await executeTool("send_message", env, sendAuth, { chat_id: "123", text: "hi" }, stub);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Retry after 7 seconds/u);
  assert.equal(attempts, 1);
});

test("unknown tools fail closed", async () => {
  clearRateLimits();
  const env = await testEnv();
  const result = await executeTool("execute_arbitrary_method", env, adminAuth, {}, telegramStub([]));
  assert.equal(result.isError, true);
});
