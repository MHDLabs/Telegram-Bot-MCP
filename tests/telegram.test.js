import test from "node:test";
import assert from "node:assert/strict";
import { telegramRequest, validateFileId } from "../src/telegram.js";

const TOKEN = "test-bot-token";

test("Telegram requests fail closed without a token or for non-allowlisted methods", async () => {
  let calls = 0;
  const stub = async () => {
    calls += 1;
    return new Response("{}");
  };
  await assert.rejects(telegramRequest({}, "sendMessage", {}, stub), /not configured/u);
  await assert.rejects(
    telegramRequest({ TELEGRAM_BOT_TOKEN: TOKEN }, "getUpdates", {}, stub),
    /not allowed/u,
  );
  assert.equal(calls, 0);
});

test("Telegram API error descriptions redact the bot token", async () => {
  const stub = async () => new Response(
    JSON.stringify({ ok: false, description: "Rejected request for token " + TOKEN }),
    { status: 400, headers: { "content-type": "application/json" } },
  );
  await assert.rejects(
    telegramRequest({ TELEGRAM_BOT_TOKEN: TOKEN }, "sendMessage", {}, stub),
    (error) => {
      assert.match(error.message, /\[redacted\]/u);
      assert.equal(error.message.includes(TOKEN), false);
      return true;
    },
  );
});

test("Telegram network errors are mapped without exposing request details", async () => {
  const stub = async () => {
    throw new Error("https://api.telegram.org/bot" + TOKEN + "/sendMessage failed");
  };
  await assert.rejects(
    telegramRequest({ TELEGRAM_BOT_TOKEN: TOKEN }, "sendMessage", {}, stub),
    (error) => {
      assert.match(error.message, /network error/u);
      assert.equal(error.message.includes(TOKEN), false);
      return true;
    },
  );
});

test("Telegram 429 responses expose retry_after without retrying", async () => {
  let calls = 0;
  const stub = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({ ok: false, parameters: { retry_after: 11 } }),
      { status: 429, headers: { "content-type": "application/json" } },
    );
  };
  await assert.rejects(
    telegramRequest({ TELEGRAM_BOT_TOKEN: TOKEN }, "sendMessage", {}, stub),
    /Retry after 11 seconds/u,
  );
  assert.equal(calls, 1);
});

test("unreadable Telegram responses fail with a generic error", async () => {
  await assert.rejects(
    telegramRequest(
      { TELEGRAM_BOT_TOKEN: TOKEN },
      "getMe",
      {},
      async () => new Response("not JSON"),
    ),
    /unreadable response/u,
  );
});

test("media file IDs reject URLs and values outside the allowed length", () => {
  assert.equal(validateFileId("AgACAgQAAxkB"), null);
  assert.match(validateFileId("https://example.com/image.jpg"), /URLs are not accepted/u);
  assert.notEqual(validateFileId(""), null);
  assert.notEqual(validateFileId("x".repeat(1025)), null);
});
