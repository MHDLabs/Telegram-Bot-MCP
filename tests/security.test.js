import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { deriveSecret, constantTimeEqual } from "../src/security.js";

test("derived credentials are stable for the same secret and purpose", async () => {
  const first = await deriveSecret("test-bot-token", "mcp");
  const second = await deriveSecret("test-bot-token", "mcp");

  assert.equal(first, second);
  assert.match(first, /^[A-Za-z0-9_-]{43}$/u);
});

test("derived webhook secret matches the GitHub Actions HMAC implementation", async () => {
  const token = "test-bot-token";
  const expected = createHmac("sha256", token)
    .update("MHDLabs/Telegram-Bot-MCP/webhook/v1")
    .digest("base64url");

  assert.equal(await deriveSecret(token, "webhook"), expected);
});

test("different purposes produce different credentials", async () => {
  const mcp = await deriveSecret("test-bot-token", "mcp");
  const webhook = await deriveSecret("test-bot-token", "webhook");

  assert.notEqual(mcp, webhook);
});

test("different bot tokens produce different credentials", async () => {
  const first = await deriveSecret("first-token", "mcp");
  const second = await deriveSecret("second-token", "mcp");

  assert.notEqual(first, second);
});

test("constantTimeEqual accepts equal strings", () => {
  assert.equal(constantTimeEqual("secret", "secret"), true);
});

test("constantTimeEqual rejects different strings and lengths", () => {
  assert.equal(constantTimeEqual("secret", "secreT"), false);
  assert.equal(constantTimeEqual("secret", "secret-longer"), false);
  assert.equal(constantTimeEqual("", "x"), false);
});
