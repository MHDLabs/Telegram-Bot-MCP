import { sendAdminMessage } from "./telegram.js";

const SCOPE = "telegram:send";
const OFFLINE_SCOPE = "offline_access";
const APPROVAL_TTL_SECONDS = 300;
const AUTH_CODE_TTL_SECONDS = 90;
const ACCESS_TOKEN_TTL_SECONDS = 3600;
const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;
const encoder = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      pragma: "no-cache",
    },
  });
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function randomToken(byteLength = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function sha256Base64url(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return base64url(new Uint8Array(digest));
}

export async function verifyPkce(verifier, challenge) {
  if (
    typeof verifier !== "string" ||
    verifier.length < 43 ||
    verifier.length > 128 ||
    !/^[A-Za-z0-9._~-]+$/u.test(verifier)
  ) {
    return false;
  }

  return (await sha256Base64url(verifier)) === challenge;
}

export function normalizeScopes(scope) {
  const requested = [...new Set(scope.split(/\s+/u).filter(Boolean))];
  if (
    !requested.includes(SCOPE) ||
    requested.some((item) => item !== SCOPE && item !== OFFLINE_SCOPE)
  ) {
    return null;
  }

  return requested.includes(OFFLINE_SCOPE)
    ? SCOPE + " " + OFFLINE_SCOPE
    : SCOPE;
}

function formBody(request) {
  return request.text().then((body) => new URLSearchParams(body));
}

function metadataUrlAllowed(clientId) {
  try {
    const url = new URL(clientId);
    const host = url.hostname.toLowerCase();
    const trustedHost =
      host === "chatgpt.com" ||
      host.endsWith(".chatgpt.com") ||
      host === "openai.com" ||
      host.endsWith(".openai.com");

    return (
      url.protocol === "https:" &&
      trustedHost &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash
    );
  } catch {
    return false;
  }
}

async function loadClientMetadata(clientId) {
  if (!metadataUrlAllowed(clientId)) {
    throw new Error("Unsupported OAuth client metadata URL.");
  }

  const response = await fetch(clientId, {
    headers: { accept: "application/json" },
    redirect: "error",
  });

  if (!response.ok) {
    throw new Error("OAuth client metadata could not be loaded.");
  }

  const metadata = await response.json();
  if (
    !metadata ||
    !Array.isArray(metadata.redirect_uris) ||
    metadata.redirect_uris.length === 0 ||
    metadata.redirect_uris.length > 20
  ) {
    throw new Error("OAuth client metadata has no valid redirect_uris.");
  }

  return metadata;
}

function issuerResponse(url, issuer) {
  url.searchParams.set("iss", issuer);
  return url;
}

function oauthError(error, description, status = 400) {
  return json({ error, error_description: description }, status);
}

function authorizationPage(requestId) {
  const safeId = JSON.stringify(requestId);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Authorize Telegram Bot MCP</title>
<style>
:root{color-scheme:dark;font-family:system-ui,sans-serif;background:#090b0d;color:#eef3f0}
body{min-height:100vh;margin:0;display:grid;place-items:center;padding:24px;box-sizing:border-box}
main{width:min(100%,440px);padding:28px;border:1px solid #26332c;border-radius:18px;background:#101613;box-sizing:border-box}
h1{font-size:1.35rem;margin:0 0 12px}p{line-height:1.6;color:#b8c5bd}
code{display:block;padding:12px;border-radius:10px;background:#080d0a;color:#83f5a8;overflow-wrap:anywhere}
#status{margin-top:20px;color:#83f5a8}
</style>
</head>
<body>
<main>
<h1>Connect Telegram Bot MCP</h1>
<p>To authorize ChatGPT to send messages to your private Telegram chat, approve this connection using your Telegram bot.</p>
<p>Open your private Telegram chat with the bot and send this command:</p>
<code id="approval">/approve …</code>
<p id="status" role="status">Waiting for approval…</p>
<p>You can close this page. The pending request expires automatically after five minutes.</p>
</main>
<script>
const requestId = ${safeId};
const approval = document.getElementById("approval");
const status = document.getElementById("status");
approval.textContent = "Check your Telegram bot for the approval command.";
async function poll() {
  try {
    const response = await fetch("/oauth/approval-status?id=" + encodeURIComponent(requestId), {cache:"no-store"});
    const result = await response.json();
    if (result.status === "approved" && result.redirect_url) {
      status.textContent = "Approved. Returning to ChatGPT…";
      location.replace(result.redirect_url);
      return;
    }
    if (result.status === "denied" || result.status === "expired") {
      status.textContent = result.status === "denied" ? "Authorization was denied." : "This request expired. Start again in ChatGPT.";
      return;
    }
    if (result.status === "completed") {
      status.textContent = "Authorization completed. Return to ChatGPT.";
      return;
    }
  } catch {
    status.textContent = "Connection interrupted. Retrying…";
  }
  setTimeout(poll, 1800);
}
poll();
</script>
</body>
</html>`;

  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

async function authorize(request, env, origin) {
  if (request.method !== "GET") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const params = new URL(request.url).searchParams;
  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const responseType = params.get("response_type");
  const state = params.get("state") ?? "";
  const challenge = params.get("code_challenge") ?? "";
  const challengeMethod = params.get("code_challenge_method");
  const resource = params.get("resource") ?? "";
  const scope = params.get("scope") ?? SCOPE;
  const issuer = origin;
  const expectedResource = origin + "/mcp";

  let client;
  try {
    client = await loadClientMetadata(clientId);
  } catch (error) {
    return oauthError("invalid_client", error.message);
  }

  const redirectAllowed =
    typeof redirectUri === "string" &&
    client.redirect_uris.includes(redirectUri) &&
    (() => {
      try {
        return new URL(redirectUri).protocol === "https:";
      } catch {
        return false;
      }
    })();

  if (!redirectAllowed) {
    return oauthError("invalid_request", "The redirect_uri is not registered for this client.");
  }

  const redirect = new URL(redirectUri);
  const fail = (error, description) => {
    redirect.searchParams.set("error", error);
    redirect.searchParams.set("error_description", description);
    if (state) redirect.searchParams.set("state", state);
    issuerResponse(redirect, issuer);
    return Response.redirect(redirect.toString(), 302);
  };

  if (responseType !== "code") {
    return fail("unsupported_response_type", "Only the authorization code flow is supported.");
  }

  if (!state || state.length > 1024) {
    return fail("invalid_request", "A valid state parameter is required.");
  }

  if (
    challengeMethod !== "S256" ||
    !/^[A-Za-z0-9_-]{43,128}$/u.test(challenge)
  ) {
    return fail("invalid_request", "PKCE with the S256 method is required.");
  }

  if (resource !== expectedResource) {
    return fail("invalid_target", "The resource parameter must identify this MCP server.");
  }

  const grantedScope = normalizeScopes(scope);
  if (!grantedScope) {
    return fail(
      "invalid_scope",
      "Supported scopes are " + SCOPE + " and optional " + OFFLINE_SCOPE + ".",
    );
  }

  if (!env.DB) {
    return new Response("OAuth storage is not configured.", { status: 503 });
  }

  const requestId = randomToken(24);
  const approvalCode = randomToken(9);
  const now = Math.floor(Date.now() / 1000);

  await env.DB.batch([
    env.DB.prepare("DELETE FROM oauth_authorizations WHERE expires_at < ?").bind(now - 86400),
    env.DB.prepare("DELETE FROM oauth_codes WHERE expires_at < ? OR used_at IS NOT NULL").bind(now - 86400),
    env.DB.prepare("DELETE FROM oauth_tokens WHERE expires_at < ? OR revoked_at IS NOT NULL").bind(now - 86400),
  ]);

  await env.DB.prepare(
    `INSERT INTO oauth_authorizations
      (id, client_id, redirect_uri, state, code_challenge, resource, scope,
       approval_hash, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  )
    .bind(
      requestId,
      clientId,
      redirectUri,
      state,
      challenge,
      resource,
      grantedScope,
      await sha256Base64url(approvalCode),
      now + APPROVAL_TTL_SECONDS,
      now,
    )
    .run();

  try {
    await sendAdminMessage(
      env,
      "درخواست اتصال OAuth برای Telegram Bot MCP دریافت شد.\n\n" +
        "برای اجازه دسترسی ChatGPT به ابزار ارسال پیام، این دستور را در همین چت خصوصی بفرست:\n" +
        "/approve " +
        approvalCode +
        "\n\n" +
        "برای رد درخواست:\n/deny " +
        approvalCode +
        "\n\n" +
        "این کد فقط ۵ دقیقه اعتبار دارد.",
    );
  } catch (error) {
    await env.DB.prepare(
      "UPDATE oauth_authorizations SET status = 'denied' WHERE id = ?",
    ).bind(requestId).run();
    return new Response("Could not request owner approval through Telegram.", {
      status: 503,
    });
  }

  return authorizationPage(requestId);
}

async function approvalStatus(request, env) {
  if (request.method !== "GET") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[A-Za-z0-9_-]{32}$/u.test(id) || !env.DB) {
    return json({ status: "expired" }, 404);
  }

  const now = Math.floor(Date.now() / 1000);
  const authorization = await env.DB.prepare(
    "SELECT * FROM oauth_authorizations WHERE id = ?",
  ).bind(id).first();

  if (!authorization || authorization.expires_at <= now) {
    return json({ status: "expired" });
  }

  if (authorization.status === "denied") {
    return json({ status: "denied" });
  }

  if (authorization.status === "pending") {
    return json({ status: "pending" });
  }

  if (authorization.status === "completed") {
    return json({ status: "completed" });
  }

  const claimed = await env.DB.prepare(
    `UPDATE oauth_authorizations
       SET status = 'completed'
     WHERE id = ? AND status = 'approved' AND expires_at > ?
     RETURNING client_id, redirect_uri, state, code_challenge, resource, scope`,
  ).bind(id, now).first();

  if (!claimed) {
    return json({ status: "pending" });
  }

  const code = randomToken(32);
  try {
    await env.DB.prepare(
      `INSERT INTO oauth_codes
        (code_hash, client_id, redirect_uri, code_challenge, resource, scope, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        await sha256Base64url(code),
        claimed.client_id,
        claimed.redirect_uri,
        claimed.code_challenge,
        claimed.resource,
        claimed.scope,
        now + AUTH_CODE_TTL_SECONDS,
      )
      .run();
  } catch {
    await env.DB.prepare(
      "UPDATE oauth_authorizations SET status = 'approved' WHERE id = ? AND status = 'completed'",
    ).bind(id).run();
    return json({ status: "pending" }, 503);
  }

  const redirect = new URL(claimed.redirect_uri);
  redirect.searchParams.set("code", code);
  redirect.searchParams.set("state", claimed.state);
  redirect.searchParams.set("iss", new URL(request.url).origin);

  return json({ status: "approved", redirect_url: redirect.toString() });
}

async function issueTokens(env, codeRow, clientId, resource) {
  const now = Math.floor(Date.now() / 1000);
  const accessToken = randomToken(32);
  const refreshToken = randomToken(48);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO oauth_tokens
        (token_hash, token_type, client_id, resource, scope, expires_at, created_at)
       VALUES (?, 'access', ?, ?, ?, ?, ?)`,
    ).bind(
      await sha256Base64url(accessToken),
      clientId,
      resource,
      codeRow.scope,
      now + ACCESS_TOKEN_TTL_SECONDS,
      now,
    ),
    env.DB.prepare(
      `INSERT INTO oauth_tokens
        (token_hash, token_type, client_id, resource, scope, expires_at, created_at)
       VALUES (?, 'refresh', ?, ?, ?, ?, ?)`,
    ).bind(
      await sha256Base64url(refreshToken),
      clientId,
      resource,
      codeRow.scope,
      now + REFRESH_TOKEN_TTL_SECONDS,
      now,
    ),
  ]);

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: codeRow.scope,
  };
}

async function tokenEndpoint(request, env) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  if (!env.DB) {
    return oauthError("server_error", "OAuth storage is not configured.", 503);
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/x-www-form-urlencoded")) {
    return oauthError("invalid_request", "Use application/x-www-form-urlencoded.");
  }

  const params = await formBody(request);
  const grantType = params.get("grant_type");
  const clientId = params.get("client_id") ?? "";
  const resource = params.get("resource") ?? "";
  const now = Math.floor(Date.now() / 1000);

  if (!clientId || !resource) {
    return oauthError("invalid_request", "client_id and resource are required.");
  }

  if (grantType === "authorization_code") {
    const code = params.get("code") ?? "";
    const redirectUri = params.get("redirect_uri") ?? "";
    const verifier = params.get("code_verifier") ?? "";

    if (!code || !redirectUri || !verifier) {
      return oauthError("invalid_request", "code, redirect_uri and code_verifier are required.");
    }

    const codeHash = await sha256Base64url(code);
    const codeRow = await env.DB.prepare(
      "SELECT * FROM oauth_codes WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?",
    ).bind(codeHash, now).first();

    if (
      !codeRow ||
      codeRow.client_id !== clientId ||
      codeRow.redirect_uri !== redirectUri ||
      codeRow.resource !== resource ||
      !(await verifyPkce(verifier, codeRow.code_challenge))
    ) {
      return oauthError("invalid_grant", "The authorization code is invalid or expired.");
    }

    const consumed = await env.DB.prepare(
      "UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?",
    ).bind(now, codeHash, now).run();

    if (consumed.meta?.changes !== 1) {
      return oauthError("invalid_grant", "The authorization code has already been used.");
    }

    return json(await issueTokens(env, codeRow, clientId, resource));
  }

  if (grantType === "refresh_token") {
    const refreshToken = params.get("refresh_token") ?? "";
    if (!refreshToken) {
      return oauthError("invalid_request", "refresh_token is required.");
    }

    const refreshHash = await sha256Base64url(refreshToken);
    const token = await env.DB.prepare(
      `SELECT * FROM oauth_tokens
       WHERE token_hash = ? AND token_type = 'refresh'
         AND revoked_at IS NULL AND expires_at > ?`,
    ).bind(refreshHash, now).first();

    if (!token || token.client_id !== clientId || token.resource !== resource) {
      return oauthError("invalid_grant", "The refresh token is invalid or expired.");
    }

    const rotated = await env.DB.prepare(
      "UPDATE oauth_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    ).bind(now, refreshHash).run();

    if (rotated.meta?.changes !== 1) {
      return oauthError("invalid_grant", "The refresh token has already been rotated.");
    }

    return json(
      await issueTokens(
        env,
        { scope: token.scope },
        clientId,
        resource,
      ),
    );
  }

  return oauthError("unsupported_grant_type", "Only authorization_code and refresh_token are supported.");
}

async function revokeEndpoint(request, env) {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  if (!env.DB) return new Response(null, { status: 200 });
  const params = await formBody(request);
  const token = params.get("token") ?? "";
  if (token) {
    await env.DB.prepare(
      "UPDATE oauth_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    ).bind(
      Math.floor(Date.now() / 1000),
      await sha256Base64url(token),
    ).run();
  }

  return new Response(null, {
    status: 200,
    headers: { "cache-control": "no-store" },
  });
}

export async function approveAuthorization(env, approvalCode, decision) {
  if (!env.DB || typeof approvalCode !== "string" || approvalCode.length < 8) {
    return false;
  }

  const now = Math.floor(Date.now() / 1000);
  const result = await env.DB.prepare(
    `UPDATE oauth_authorizations
       SET status = ?, approved_at = ?
     WHERE approval_hash = ? AND status = 'pending' AND expires_at > ?`,
  )
    .bind(
      decision === "approve" ? "approved" : "denied",
      now,
      await sha256Base64url(approvalCode),
      now,
    )
    .run();

  return result.meta?.changes === 1;
}

export async function validateAccessToken(request, env, expectedResource) {
  const authorization = request.headers.get("authorization") ?? "";
  const match = authorization.match(/^Bearer\s+([^\s]+)$/iu);
  if (!match || !env.DB) return null;

  const now = Math.floor(Date.now() / 1000);
  const tokenHash = await sha256Base64url(match[1]);
  const token = await env.DB.prepare(
    `SELECT client_id, resource, scope, expires_at
     FROM oauth_tokens
     WHERE token_hash = ? AND token_type = 'access'
       AND revoked_at IS NULL AND expires_at > ?`,
  ).bind(tokenHash, now).first();

  if (
    !token ||
    token.resource !== expectedResource ||
    !token.scope.split(/\s+/u).includes(SCOPE)
  ) {
    return null;
  }

  return {
    clientId: token.client_id,
    resource: token.resource,
    scope: token.scope,
    expiresAt: token.expires_at,
  };
}

export async function handleOAuthRequest(request, env) {
  const url = new URL(request.url);
  const origin = url.origin;
  const resource = origin + "/mcp";

  if (url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname === "/.well-known/oauth-protected-resource/mcp") {
    return json({
      resource,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: [SCOPE, OFFLINE_SCOPE],
    });
  }

  if (url.pathname === "/.well-known/oauth-authorization-server") {
    return json({
      issuer: origin,
      authorization_endpoint: origin + "/authorize",
      token_endpoint: origin + "/token",
      revocation_endpoint: origin + "/revoke",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: [SCOPE, OFFLINE_SCOPE],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  }

  if (url.pathname === "/authorize") {
    return authorize(request, env, origin);
  }

  if (url.pathname === "/oauth/approval-status") {
    return approvalStatus(request, env);
  }

  if (url.pathname === "/token") {
    return tokenEndpoint(request, env);
  }

  if (url.pathname === "/revoke") {
    return revokeEndpoint(request, env);
  }

  return new Response("Not Found", { status: 404 });
}
