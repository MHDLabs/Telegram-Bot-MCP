import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { testEnv } from "./helpers.js";
import { SUPPORTED_TYPES } from "../src/webhook.js";

const ORIGIN = "https://example.workers.dev";
const SECRET = "test-webhook-secret";

function request(env, { method = "POST", secret = SECRET } = {}) {
  return worker.fetch(new Request(ORIGIN + "/internal/setup-telegram", {
    method,
    headers: secret ? { "x-telegram-setup-secret": secret } : {},
  }), env, {});
}

test("internal webhook setup configures and verifies Telegram webhook", async () => {
  const calls = [];
  let configuredUpdates = ["message", "callback_query", "shipping_query", "pre_checkout_query", "future_unknown_update"];
  const env = await testEnv({
    __telegramFetch: async (url, init) => {
      const method = String(url).split("/").pop();
      const body = JSON.parse(init.body);
      calls.push({ method, body });
      if (method === "setWebhook") configuredUpdates = body.allowed_updates;
      const result = method === "setWebhook" ? true : {
        url: ORIGIN + "/webhook/telegram",
        allowed_updates: configuredUpdates,
      };
      return new Response(JSON.stringify({ ok: true, result }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  const response = await request(env);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.webhook_url, ORIGIN + "/webhook/telegram");
  assert.deepEqual(calls.map((call) => call.method), ["getWebhookInfo", "setWebhook", "getWebhookInfo"]);
  for (const updateType of SUPPORTED_TYPES) {
    assert.ok(calls[1].body.allowed_updates.includes(updateType), "missing allowed update " + updateType);
  }
  assert.ok(!calls[1].body.allowed_updates.includes("shipping_query"));
  assert.ok(!calls[1].body.allowed_updates.includes("pre_checkout_query"));
  assert.ok(!calls[1].body.allowed_updates.includes("future_unknown_update"));
  assert.equal(calls[1].body.secret_token, SECRET);
  assert.equal(calls[1].body.drop_pending_updates, false);
});

test("internal webhook setup rejects missing and incorrect setup secrets", async () => {
  let calls = 0;
  const env = await testEnv({
    __telegramFetch: async () => {
      calls += 1;
      throw new Error("Telegram must not be called");
    },
  });
  const missing = await request(env, { secret: "" });
  const incorrect = await request(env, { secret: "wrong-secret" });
  assert.equal(missing.status, 401);
  assert.equal(incorrect.status, 401);
  assert.equal(calls, 0);
});

test("internal webhook setup verifies the URL returned by Telegram", async () => {
  const env = await testEnv({
    __telegramFetch: async (url, init) => {
      const method = String(url).split("/").pop();
      const result = method === "setWebhook" ? true : {
        url: "https://wrong.example/webhook",
        allowed_updates: ["message", "callback_query"],
      };
      return new Response(JSON.stringify({ ok: true, result }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const response = await request(env);
  assert.equal(response.status, 502);
});

test("internal webhook setup only accepts POST", async () => {
  const env = await testEnv();
  const response = await request(env, { method: "GET" });
  assert.equal(response.status, 405);
});
