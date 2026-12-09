import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sha256Base64url, verifyPkce } from "../src/oauth.js";

function base64url(buffer) {
  return buffer.toString("base64url");
}

test("SHA-256 hashes are stable base64url values", async () => {
  const expected = createHash("sha256").update("oauth-test").digest("base64url");
  assert.equal(await sha256Base64url("oauth-test"), expected);
});

test("PKCE S256 verifier is accepted when the challenge matches", async () => {
  const verifier = "a".repeat(43);
  const challenge = base64url(
    createHash("sha256").update(verifier).digest(),
  );

  assert.equal(await verifyPkce(verifier, challenge), true);
});

test("PKCE rejects an incorrect challenge", async () => {
  assert.equal(await verifyPkce("a".repeat(43), "b".repeat(43)), false);
});

test("PKCE rejects malformed verifiers", async () => {
  assert.equal(await verifyPkce("short", "x"), false);
  assert.equal(await verifyPkce("a".repeat(129), "x"), false);
  assert.equal(await verifyPkce("a".repeat(42), "x"), false);
});
