import test from "node:test";
import assert from "node:assert/strict";
import { deriveWebhookSecret } from "../scripts/configure-webhook.mjs";

test("webhook secret derivation is deterministic and Telegram-compatible", () => {
  const secret = deriveWebhookSecret("123456:example-token");
  assert.match(secret, /^[a-f0-9]{64}$/u);
  assert.equal(deriveWebhookSecret("123456:example-token"), secret);
});

test("different bot tokens produce different webhook secrets", () => {
  assert.notEqual(
    deriveWebhookSecret("123456:first-token"),
    deriveWebhookSecret("123456:second-token"),
  );
});

test("webhook secret derivation rejects an empty token", () => {
  assert.throws(() => deriveWebhookSecret(""), /TELEGRAM_BOT_TOKEN is required/u);
});
