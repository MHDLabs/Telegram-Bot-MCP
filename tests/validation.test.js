import test from "node:test";
import assert from "node:assert/strict";
import { validateTelegramText, validateTelegramChatId } from "../src/validation.js";

test("accepts numeric Telegram user and chat IDs", () => {
  assert.equal(validateTelegramChatId("123456789"), true);
  assert.equal(validateTelegramChatId("-1001234567890"), true);
});

test("rejects malformed Telegram chat IDs", () => {
  for (const value of ["", "abc", "@username", "12 34", "+123", "--123"]) {
    assert.equal(validateTelegramChatId(value), false);
  }
});

test("validates Telegram message text", () => {
  assert.equal(validateTelegramText("Hello"), null);
  assert.notEqual(validateTelegramText("  "), null);
  assert.notEqual(validateTelegramText("x".repeat(4097)), null);
});
