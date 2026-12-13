// Shared HTTP helpers: consistent JSON/HTML responses, security headers,
// bounded bodies, cookies, and HTML escaping. No secrets are logged here.

export const NO_STORE = "no-store";

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": NO_STORE,
      ...extraHeaders,
    },
  });
}

export function errorResponse(error, status, description) {
  const body = { error };
  if (description) body.error_description = description;
  return jsonResponse(body, status);
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; " +
    "font-src 'none'; connect-src 'none'; script-src 'none'; " +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "cache-control": NO_STORE,
};

export function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...SECURITY_HEADERS },
  });
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function parseCookies(request) {
  const header = request.headers.get("cookie") ?? "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      // Ignore malformed cookie values instead of failing the whole request.
    }
  }
  return out;
}

export function sessionCookieHeader(token, maxAgeSeconds) {
  return (
    "session=" +
    encodeURIComponent(token) +
    "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" +
    maxAgeSeconds
  );
}

export function clearSessionCookieHeader() {
  return "session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
}

// Reads the request body as bytes with a hard limit, enforced before any
// parsing. Returns null when the body exceeds the limit.
export async function readBodyBytes(request, maxBytes) {
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > maxBytes) return null;
  return new Uint8Array(buffer);
}

export function parseFormBody(text) {
  const params = new URLSearchParams(text);
  const out = {};
  for (const [key, value] of params) out[key] = value;
  return out;
}

// Client identity for rate limiting and audit: hashed, never stored raw.
export function clientIp(request) {
  const forwarded = request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return "unknown";
}

export function canonicalOrigin(request) {
  return new URL(request.url).origin;
}

export function canonicalResource(request) {
  return canonicalOrigin(request) + "/mcp";
}

// A redirect URI is valid only when it uses HTTPS, or HTTP on a loopback
// host, has no fragment or embedded credentials, and has a real hostname.
export function isValidRedirectUri(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.username || url.password) return false;
  if (!url.hostname) return false;
  if (url.hostname.includes("*")) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" ||
    host === "::1";
}

export function isLoopbackOrPrivateLiteral(hostname) {
  const host = String(hostname).toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  // Literal IPv4 private / link-local / reserved ranges. DNS names are not
  // resolved in Workers, so a hostile DNS name pointing at a private
  // address cannot be detected here; see docs/SPEC-NOTES.md.
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 0 || a === 100) return true;
  }
  if (/^(fc|fd)/i.test(host) || host.startsWith("fe80:")) return true;
  return false;
}
