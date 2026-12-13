import test from "node:test";
import assert from "node:assert/strict";
import {
  hashPassword,
  verifyPassword,
  pkceChallenge,
  verifyPkce,
  randomToken,
  sha256Hex,
  timingSafeEqual,
  PASSWORD_ITERATIONS,
} from "../src/crypto.js";

test("password hashing verifies the right password and rejects others", async () => {
  const hash = await hashPassword("correct horse battery staple");
  assert.equal(hash.split("$")[1], String(PASSWORD_ITERATIONS));
  assert.equal(await verifyPassword("correct horse battery staple", hash), true);
  assert.equal(await verifyPassword("wrong password", hash), false);
  assert.equal(await verifyPassword("correct horse battery staple", "garbage"), false);
  assert.equal(
    await verifyPassword("correct horse battery staple", "pbkdf2$100001$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
    false,
  );
  // Two hashes of the same password differ (random salt).
  const other = await hashPassword("correct horse battery staple");
  assert.notEqual(hash, other);
  assert.equal(await verifyPassword("correct horse battery staple", other), true);
});

test("PKCE S256 challenge matches the RFC 7636 example", async () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const expected = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  assert.equal(await pkceChallenge(verifier), expected);
  assert.equal(await verifyPkce(verifier, expected), true);
  assert.equal(await verifyPkce("wrong-verifier-that-is-long-enough-to-pass-length", expected), false);
  assert.equal(await verifyPkce("short", expected), false);
});

test("random tokens are unique and URL-safe", () => {
  const a = randomToken();
  const b = randomToken();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9\-_]+$/u);
});

test("token hashes are stable SHA-256 hex", async () => {
  const hash = await sha256Hex("abc");
  assert.equal(hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(await sha256Hex("abc"), hash);
});

test("timing-safe comparison", () => {
  assert.equal(timingSafeEqual("secret", "secret"), true);
  assert.equal(timingSafeEqual("secret", "secrex"), false);
  assert.equal(timingSafeEqual("secret", "short"), false);
});
