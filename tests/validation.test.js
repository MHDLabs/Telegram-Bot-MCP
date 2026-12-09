import test from "node:test";
import assert from "node:assert/strict";
import { validateTelegramText } from "../src/validation.js";

test("accepts non-empty text", () => {
  assert.equal(validateTelegramText("Hello"), null);
});

test("rejects empty or whitespace-only text", () => {
  assert.match(validateTelegramText(""), /cannot be empty/u);
  assert.match(validateTelegramText("   "), /cannot be empty/u);
});

test("accepts exactly 4096 Unicode code points", () => {
  assert.equal(validateTelegramText("a".repeat(4096)), null);
});

test("rejects more than 4096 Unicode code points", () => {
  assert.match(validateTelegramText("a".repeat(4097)), /4096/u);
});

test("counts emoji as Unicode code points rather than UTF-16 code units", () => {
  assert.equal(validateTelegramText("😀".repeat(4096)), null);
  assert.match(validateTelegramText("😀".repeat(4097)), /4096/u);
});
