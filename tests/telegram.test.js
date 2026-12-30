import test from "node:test";
import assert from "node:assert/strict";
import { telegramRequest, validateFileId, decodeBase64Upload, MAX_UPLOAD_BASE64_LENGTH, MAX_UPLOAD_BYTES } from "../src/telegram.js";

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
      assert.equal(error.deliveryStatus, "failed");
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
      assert.equal(error.deliveryStatus, "unknown");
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

test("Telegram HTTP 5xx responses carry an indeterminate delivery status", async () => {
  await assert.rejects(
    telegramRequest(
      { TELEGRAM_BOT_TOKEN: TOKEN },
      "sendMessage",
      {},
      async () => new Response(JSON.stringify({
        ok: false, description: "Internal server error",
      }), { status: 500, headers: { "content-type": "application/json" } }),
    ),
    (error) => {
      assert.equal(error.deliveryStatus, "unknown");
      return true;
    },
  );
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


test("base64 uploads are decoded linearly and reject malformed or oversized content", () => {
  const valid = btoa(String.fromCharCode(1, 2, 3));
  assert.deepEqual([...decodeBase64Upload(valid)], [1, 2, 3]);
  assert.throws(() => decodeBase64Upload("%%%"), /canonical base64|valid base64/u);
  assert.throws(() => decodeBase64Upload("A".repeat(12), 4), /canonical base64|oversized/u);

  // The maximum accepted encoded length is handled without a whole-string regex.
  const maximumLengthInput = "A".repeat(MAX_UPLOAD_BASE64_LENGTH);
  assert.equal(maximumLengthInput.length, MAX_UPLOAD_BASE64_LENGTH);
  assert.throws(() => decodeBase64Upload(maximumLengthInput, MAX_UPLOAD_BYTES), /oversized/u);
});
