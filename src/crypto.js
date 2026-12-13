// Cryptographic helpers built only on Web Crypto / platform randomness.
// No token, secret, or password value is ever logged by these helpers.

const encoder = new TextEncoder();

export function base64UrlEncode(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + chunk),
    );
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

export function base64UrlDecode(text) {
  const normalized = String(text).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomToken(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Constant-time comparison for secret-derived strings.
// Returns false (not an error) when lengths differ, without early exit on
// the first differing byte.
export function timingSafeEqual(a, b) {
  const left = String(a);
  const right = String(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

// Cloudflare Workers Web Crypto currently rejects PBKDF2 requests above
// 100,000 iterations. Use the highest supported count so setup/login work
// in the production runtime instead of throwing NotSupportedError.
export const PASSWORD_ITERATIONS = 100000;
const PASSWORD_KEY_BITS = 256;

function encodePasswordHash(saltBytes, keyBytes) {
  return (
    "pbkdf2$" +
    PASSWORD_ITERATIONS +
    "$" +
    base64UrlEncode(saltBytes) +
    "$" +
    base64UrlEncode(keyBytes)
  );
}

export async function hashPassword(password) {
  const salt = new Uint8Array(32);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PASSWORD_ITERATIONS, hash: "SHA-256" },
    key,
    PASSWORD_KEY_BITS,
  );
  return encodePasswordHash(salt, new Uint8Array(bits));
}

export async function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
    const iterations = Number.parseInt(parts[1], 10);
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > PASSWORD_ITERATIONS) return false;
    const salt = base64UrlDecode(parts[2]);
    const expected = base64UrlDecode(parts[3]);
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      key,
      expected.length * 8,
    );
    const actual = new Uint8Array(bits);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i += 1) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}

// PKCE S256: challenge = BASE64URL(SHA-256(ASCII verifier)).
export async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(verifier),
  );
  return base64UrlEncode(new Uint8Array(digest));
}

export async function verifyPkce(verifier, challenge) {
  if (typeof verifier !== "string" || typeof challenge !== "string") {
    return false;
  }
  if (verifier.length < 43 || verifier.length > 128) return false;
  if (!/^[A-Za-z0-9\-._~]+$/u.test(verifier)) return false;
  const computed = await pkceChallenge(verifier);
  return timingSafeEqual(computed, challenge);
}
