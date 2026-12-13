import test from "node:test";
import assert from "node:assert/strict";
import {
  escapeHtml,
  htmlResponse,
  isValidRedirectUri,
  parseCookies,
  readBodyBytes,
} from "../src/http.js";

test("HTML escaping covers all markup-significant characters", () => {
  assert.equal(escapeHtml(`<&>"'`), "&lt;&amp;&gt;&quot;&#39;");
  assert.equal(escapeHtml(null), "");
});

test("HTML responses set restrictive security and cache headers", () => {
  const response = htmlResponse("<p>ok</p>");
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'/u);
  assert.match(response.headers.get("content-security-policy"), /form-action 'self'/u);
  assert.match(response.headers.get("referrer-policy"), /no-referrer/u);
});

test("cookie parsing decodes valid values and ignores malformed encodings", () => {
  const request = new Request("https://example.test/", {
    headers: { cookie: "session=valid_token; display=hello%20world; broken=%E0%A4%A" },
  });
  assert.deepEqual(parseCookies(request), {
    session: "valid_token",
    display: "hello world",
  });
});

test("redirect URI validation permits HTTPS and loopback HTTP only", () => {
  assert.equal(isValidRedirectUri("https://client.example/callback"), true);
  assert.equal(isValidRedirectUri("http://localhost:3000/callback"), true);
  assert.equal(isValidRedirectUri("http://127.0.0.1:8080/callback"), true);
  assert.equal(isValidRedirectUri("http://[::1]:8080/callback"), true);
  for (const value of [
    "http://client.example/callback",
    "javascript:alert(1)",
    "https://user:pass@client.example/callback",
    "https://client.example/callback#fragment",
    "https://*.example.com/callback",
    "not a URL",
  ]) {
    assert.equal(isValidRedirectUri(value), false, value);
  }
});

test("request bodies are bounded by byte length, including UTF-8 content", async () => {
  const exact = new Request("https://example.test/", { method: "POST", body: "😀" });
  assert.equal((await readBodyBytes(exact, 4)).byteLength, 4);

  const oversized = new Request("https://example.test/", { method: "POST", body: "😀" });
  assert.equal(await readBodyBytes(oversized, 3), null);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("1234"));
      controller.enqueue(new TextEncoder().encode("5678"));
      controller.close();
    },
  });
  const chunked = new Request("https://example.test/", { method: "POST", body: stream, duplex: "half" });
  assert.equal(await readBodyBytes(chunked, 5), null);
});
