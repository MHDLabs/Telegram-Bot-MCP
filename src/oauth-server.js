// OAuth authorization server: dynamic client registration, Client ID
// Metadata Documents, authorization + consent, token issuance with
// refresh rotation and replay detection, and revocation. Token
// validation and metadata documents live in oauth.js.
import {
  randomToken,
  sha256Hex,
  timingSafeEqual,
  verifyPkce,
} from "./crypto.js";
import { nowSeconds } from "./db.js";
import {
  canonicalOrigin,
  errorResponse,
  isLoopbackOrPrivateLiteral,
  isValidRedirectUri,
  jsonResponse,
  readBodyBytes,
  readStreamBytes,
} from "./http.js";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTHORIZATION_CODE_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  normalizeScopes,
  scopesToString,
} from "./oauth.js";
import {
  checkRateLimit,
  consumeAuthorizationCode,
  getAuthorizationCode,
  restoreAuthorizationCode,
  createAccessToken,
  createAuthorizationCode,
  createTokenPair,
  createClient,
  createGrant,
  createRefreshToken,
  findActiveGrant,
  getAccessToken,
  getClient,
  getGrant,
  getRefreshToken,
  logAudit,
  markRefreshTokenReused,
  rotateRefreshToken,
  revokeAccessToken,
  revokeAccessTokensForGrant,
  revokeGrant,
  revokeRefreshTokenFamily,
  touchClient,
  cleanupExpired,
} from "./store.js";

const MAX_CIMD_BYTES = 65536;
const AUTHORIZE_RATE_LIMIT_WINDOW_SECONDS = 3600;
const AUTHORIZE_IP_RATE_LIMIT = 20;
const AUTHORIZE_CLIENT_RATE_LIMIT = 5;

function oauthError(error, status, description) {
  return errorResponse(error, status, description);
}

async function ipHashFor(request) {
  const forwarded = request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : "unknown";
  return sha256Hex(ip);
}

export async function registerClient(db, request) {
  const now = nowSeconds();
  await cleanupExpired(db, now);
  const ipHash = await ipHashFor(request);
  if (!(await checkRateLimit(db, "dcr:" + ipHash, 10, 3600, now))) {
    return oauthError("temporarily_unavailable", 429, "Registration rate limit exceeded.");
  }
  const bytes = await readBodyBytes(request, 32768);
  if (bytes === null) {
    return oauthError("invalid_request", 413, "Request body is too large.");
  }
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return oauthError("invalid_request", 400, "Request body must be valid JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return oauthError("invalid_request", 400, "Request body must be a JSON object.");
  }
  const redirectUris = body.redirect_uris;
  if (
    !Array.isArray(redirectUris) || redirectUris.length === 0 ||
    redirectUris.length > 10 ||
    !redirectUris.every((u) => typeof u === "string" && isValidRedirectUri(u))
  ) {
    return oauthError("invalid_redirect_uri", 400, "redirect_uris must be a non-empty list of valid redirect URIs.");
  }
  const uniqueRedirectUris = [...new Set(redirectUris)];
  if (body.grant_types !== undefined) {
    const grants = body.grant_types;
    if (
      !Array.isArray(grants) ||
      !grants.includes("authorization_code") ||
      !grants.every((g) => g === "authorization_code" || g === "refresh_token")
    ) {
      return oauthError("invalid_client_metadata", 400, "Unsupported or missing authorization grant type.");
    }
  }
  if (body.response_types !== undefined) {
    const responses = body.response_types;
    if (
      !Array.isArray(responses) ||
      !responses.includes("code") ||
      !responses.every((r) => r === "code")
    ) {
      return oauthError("invalid_client_metadata", 400, "Only the code response type is supported.");
    }
  }
  const authMethod = body.token_endpoint_auth_method ?? "none";
  if (!["none", "client_secret_basic", "client_secret_post"].includes(authMethod)) {
    return oauthError("invalid_client_metadata", 400, "Unsupported token endpoint authentication method.");
  }
  const displayName = typeof body.client_name === "string"
    ? body.client_name.slice(0, 100)
    : null;
  const clientId = "client_" + randomToken(18);
  let secret = null;
  let secretHash = null;
  if (authMethod !== "none") {
    secret = randomToken(32);
    secretHash = await sha256Hex(secret);
  }
  await createClient(db, {
    clientId,
    displayName,
    redirectUris: uniqueRedirectUris,
    clientType: "public",
    secretHash,
    createdAt: now,
  });
  await logAudit(db, {
    eventType: "oauth.client_registered",
    actor: "anonymous",
    target: clientId,
    outcome: "success",
    createdAt: now,
  });
  const response = {
    client_id: clientId,
    redirect_uris: uniqueRedirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: authMethod,
  };
  if (displayName) response.client_name = displayName;
  if (secret) response.client_secret = secret;
  if (secret) response.client_secret_expires_at = 0;
  return jsonResponse(response, 201);
}

// Fetch and validate CIMD without following redirects or buffering an unbounded body.
export async function fetchClientMetadata(documentUrl, fetchFn = (...args) => fetch(...args)) {
  if (typeof documentUrl !== "string" || documentUrl.length > 2048) {
    return { error: "Client ID must be a valid HTTPS URL." };
  }
  let url;
  try { url = new URL(documentUrl); }
  catch { return { error: "Client ID must be a valid HTTPS URL." }; }
  const authorityStart = documentUrl.indexOf("://") + 3;
  const suffixStart = documentUrl.slice(authorityStart).search(/[/?#]/u);
  const authority = suffixStart < 0
    ? documentUrl.slice(authorityStart)
    : documentUrl.slice(authorityStart, authorityStart + suffixStart);
  const rawSuffix = suffixStart < 0 ? "" : documentUrl.slice(authorityStart + suffixStart);
  const rawPath = rawSuffix.split(/[?#]/u, 1)[0];
  const rawSegments = rawPath.split("/").slice(1);
  let hasDotSegment = false;
  try {
    hasDotSegment = rawSegments.some((segment) => {
      const decoded = decodeURIComponent(segment);
      return decoded === "." || decoded === "..";
    });
  } catch {
    return { error: "Client ID metadata URL contains an invalid path encoding." };
  }
  if (!/^https:\/\//iu.test(documentUrl) ||
      url.protocol !== "https:" || url.pathname === "/" ||
      documentUrl.includes("#") || authority.includes("@") ||
      rawPath === "" || url.search !== "" || hasDotSegment || url.username || url.password ||
      isLoopbackOrPrivateLiteral(url.hostname)) {
    return { error: "Client ID metadata URL must be a public HTTPS URL with a document path." };
  }

  let response;
  try {
    response = await fetchFn(documentUrl, {
      method: "GET", headers: { accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
  } catch { return { error: "Could not fetch the client metadata document." }; }
  if (!response.ok || response.redirected || (response.status >= 300 && response.status < 400)) {
    return { error: "Client metadata redirects and unsuccessful responses are not accepted." };
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!/^application\/json(?:\s*;|$)/iu.test(contentType)) {
    return { error: "Client metadata document must use application/json." };
  }
  let bytes;
  try { bytes = await readStreamBytes(response.body, MAX_CIMD_BYTES); }
  catch { return { error: "Could not read the client metadata document." }; }
  if (bytes === null) return { error: "Client metadata document is too large." };

  let doc;
  try { doc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { return { error: "Client metadata document is not valid UTF-8 JSON." }; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || doc.client_id !== documentUrl) {
    return { error: "Client metadata document client_id must match its URL." };
  }
  if (typeof doc.client_name !== "string" || !doc.client_name.trim() || doc.client_name.length > 100) {
    return { error: "Client metadata document must include a client_name of at most 100 characters." };
  }
  if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0 ||
      doc.redirect_uris.length > 10 ||
      !doc.redirect_uris.every((u) => typeof u === "string" && isValidRedirectUri(u))) {
    return { error: "Client metadata document has no valid redirect_uris." };
  }
  if (doc.grant_types !== undefined) {
    const grants = doc.grant_types;
    // CIMD describes the client's capabilities, not a demand that this
    // authorization server implement every grant the client supports.
    // Require a well-formed authorization-code flow, but tolerate additional
    // registered grant identifiers (for example Claude's jwt-bearer entry).
    // The token endpoint remains authoritative and rejects unsupported grants.
    if (!Array.isArray(grants) || grants.length === 0 || grants.length > 10 ||
        !grants.includes("authorization_code") ||
        !grants.every((grant) => typeof grant === "string" && grant.trim())) {
      return { error: "Client metadata document must include authorization_code and only non-empty grant type strings." };
    }
  }
  if (doc.response_types !== undefined) {
    const responses = doc.response_types;
    if (!Array.isArray(responses) || !responses.includes("code") || !responses.every((r) => r === "code")) {
      return { error: "Client metadata document must support the code response type." };
    }
  }
  // CIMD clients can advertise several public-client authentication
  // methods. The singular token_endpoint_auth_method is a legacy preference;
  // it is not a requirement that the authorization server implement that
  // preference when another advertised method is mutually supported.
  const methods = doc.token_endpoint_auth_methods_supported;
  const preferred = doc.token_endpoint_auth_method;
  let clientMethods;
  if (methods !== undefined) {
    if (!Array.isArray(methods) || methods.length === 0 ||
        methods.some((method) => typeof method !== "string" || !method.trim())) {
      return { error: "Client metadata has an invalid token_endpoint_auth_methods_supported value." };
    }
    if (preferred !== undefined &&
        (typeof preferred !== "string" || !methods.includes(preferred))) {
      return { error: "Client metadata token_endpoint_auth_method must be included in token_endpoint_auth_methods_supported." };
    }
    clientMethods = methods;
  } else if (preferred !== undefined) {
    if (typeof preferred !== "string" || !preferred.trim()) {
      return { error: "Client metadata has an invalid token_endpoint_auth_method." };
    }
    clientMethods = [preferred];
  } else {
    // CIMD's default is a public client with no token-endpoint authentication.
    clientMethods = ["none"];
  }

  // This Worker deliberately supports the public-client "none" method for
  // CIMD. It does not advertise or pretend to implement private_key_jwt.
  // Ignore other methods in the client's choice set and select the common
  // method when one exists.
  if (!clientMethods.includes("none")) {
    return { error: "No mutually supported CIMD token endpoint authentication method." };
  }
  return {
    clientId: documentUrl, displayName: doc.client_name.trim(),
    redirectUris: [...new Set(doc.redirect_uris)], authMethod: "none",
  };
}

// ChatGPT's production CIMD document is hosted on chatgpt.com. Fetches
// from Cloudflare Workers can receive a Cloudflare 403 challenge even though
// the same public document is reachable from ordinary clients. Pin only the
// documented first-party URL shapes and their exact callback mapping so the
// OAuth flow does not depend on Worker-to-ChatGPT egress.
function trustedChatGPTClientMetadata(clientId) {
  if (clientId === "https://chatgpt.com/oauth/client.json") {
    return {
      clientId,
      displayName: "ChatGPT",
      redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    };
  }
  const callback = /^https:\/\/chatgpt\.com\/oauth\/([A-Za-z0-9_-]{1,128})\/client\.json$/u.exec(clientId);
  if (!callback) return null;
  return {
    clientId,
    displayName: "ChatGPT",
    redirectUris: ["https://chatgpt.com/connector/oauth/" + callback[1]],
  };
}

// Resolves a client_id to a registered client. Unknown HTTPS URLs are
// treated as Client ID Metadata Documents and registered on first use.
export async function resolveClient(db, clientId, fetchFn = (...args) => fetch(...args)) {
  if (typeof clientId !== "string" || !clientId) return null;
  const existing = await getClient(db, clientId);
  if (existing) return existing;
  if (!/^https:\/\//iu.test(clientId)) return null;

  // Use a narrowly pinned local representation for ChatGPT's public CIMD.
  // Never generalize this bypass to arbitrary hosts, paths, or redirect URIs.
  const doc = trustedChatGPTClientMetadata(clientId) ??
    await fetchClientMetadata(clientId, fetchFn);
  if (doc.error) return null;

  const now = nowSeconds();
  try {
    await createClient(db, {
      clientId: doc.clientId, displayName: doc.displayName,
      redirectUris: doc.redirectUris, clientType: "cimd",
      secretHash: null, cimdUrl: clientId, createdAt: now,
    });
  } catch {
    const raced = await getClient(db, clientId);
    if (raced) return raced;
    throw new Error("CIMD client could not be stored.");
  }
  return getClient(db, clientId);
}

function clientRedirectUris(client) {
  try {
    const parsed = JSON.parse(client.redirect_uris);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function redirectUriMatches(client, redirectUri) {
  return clientRedirectUris(client).includes(redirectUri);
}

// Validates an authorization request. Returns the resolved parameters,
// or an error descriptor. `redirectable` means the error may be returned
// through the redirect URI; otherwise the error must be shown in-page
// (the redirect URI itself is untrusted).
export async function validateAuthorizeParams(db, params, origin, fetchFn = (...args) => fetch(...args), request = null) {
  const resource = params.resource ?? origin + "/mcp";
  const clientId = params.client_id;
  if (typeof clientId !== "string" || !clientId) {
    return { error: "invalid_request", description: "client_id is required." };
  }
  const now = nowSeconds();
  let ipHash = null;
  if (request) {
    ipHash = await ipHashFor(request);
    if (!(await checkRateLimit(
      db, "authorize:ip:" + ipHash, AUTHORIZE_IP_RATE_LIMIT,
      AUTHORIZE_RATE_LIMIT_WINDOW_SECONDS, now,
    ))) {
      return {
        error: "temporarily_unavailable",
        description: "Authorization request rate limit exceeded.",
        status: 429,
      };
    }
  }
  const clientHash = await sha256Hex(clientId);
  if (!(await checkRateLimit(
    db, "authorize:client:" + clientHash, AUTHORIZE_CLIENT_RATE_LIMIT,
    AUTHORIZE_RATE_LIMIT_WINDOW_SECONDS, now,
  ))) {
    return {
      error: "temporarily_unavailable",
      description: "Client authorization request rate limit exceeded.",
      status: 429,
    };
  }

  let client = await getClient(db, clientId);
  if (!client && /^https:\/\//iu.test(clientId)) {
    if (request && !(await checkRateLimit(
      db, "cimd:" + ipHash, 10, AUTHORIZE_RATE_LIMIT_WINDOW_SECONDS, now,
    ))) {
      return { error: "temporarily_unavailable", description: "CIMD lookup rate limit exceeded.", status: 429 };
    }
    client = await resolveClient(db, clientId, fetchFn);
  }
  if (!client) {
    return { error: "invalid_client", description: "Unknown client." };
  }
  const redirectUri = params.redirect_uri;
  if (typeof redirectUri !== "string" || !redirectUriMatches(client, redirectUri)) {
    return {
      error: "invalid_request",
      description: "redirect_uri does not match a registered redirect URI.",
      client,
    };
  }
  const fail = (error, description) => ({
    error,
    description,
    redirectable: true,
    redirectUri,
    state: params.state,
    client,
  });
  if (params.response_type !== "code") {
    return fail("unsupported_response_type", "Only the code response type is supported.");
  }
  if (typeof params.state !== "string" || !params.state || params.state.length > 512) {
    return fail("invalid_request", "state is required.");
  }
  if (params.code_challenge_method !== "S256") {
    return fail("invalid_request", "code_challenge_method must be S256.");
  }
  if (
    typeof params.code_challenge !== "string" ||
    params.code_challenge.length < 43 ||
    params.code_challenge.length > 128 ||
    !/^[A-Za-z0-9\-_]+$/u.test(params.code_challenge)
  ) {
    return fail("invalid_request", "A valid PKCE code_challenge is required.");
  }
  if (resource !== origin + "/mcp" && resource !== origin) {
    return fail("invalid_target", "The resource parameter must identify this MCP server.");
  }
  const requestedScopes = normalizeScopes(params.scope);
  const rawScopes = String(params.scope ?? "").split(/\s+/u).filter(Boolean);
  if (rawScopes.length !== requestedScopes.length) {
    return fail("invalid_scope", "One or more requested scopes are unknown.");
  }
  if (requestedScopes.length === 0) {
    return fail("invalid_scope", "At least one scope is required.");
  }
  return {
    client,
    redirectUri,
    scopes: requestedScopes,
    resource: origin + "/mcp",
    state: params.state,
    codeChallenge: params.code_challenge,
  };
}

export function authorizeErrorRedirect(redirectUri, error, state, description, issuer) {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  if (description) url.searchParams.set("error_description", description);
  if (state) url.searchParams.set("state", state);
  if (issuer) url.searchParams.set("iss", issuer);
  return Response.redirect(url.toString(), 302);
}

async function authenticateClient(db, request, body) {
  const authHeader = request.headers.get("authorization") ?? "";
  let clientId = body.client_id;
  let clientSecret = body.client_secret;
  let usedBasic = false;

  if (authHeader) {
    // Do not silently ignore unsupported client-authentication schemes.
    if (!authHeader.startsWith("Basic ")) return { error: "invalid_client" };
    try {
      const decoded = atob(authHeader.slice("Basic ".length).trim());
      const idx = decoded.indexOf(":");
      if (idx <= 0) return { error: "invalid_client" };
      const basicClientId = decoded.slice(0, idx);
      if (typeof clientId === "string" && clientId && clientId !== basicClientId) {
        return { error: "invalid_client" };
      }
      clientId = basicClientId;
      clientSecret = decoded.slice(idx + 1);
      usedBasic = true;
    } catch {
      return { error: "invalid_client" };
    }
  }

  if (typeof clientId !== "string" || !clientId) return { error: "invalid_client" };
  const client = await getClient(db, clientId);
  if (!client) return { error: "invalid_client" };

  const hasClientAssertion =
    body.client_assertion !== undefined ||
    body.client_assertion_type !== undefined;

  if (!client.secret_hash) {
    // CIMD and other public clients using "none" must not authenticate with
    // a secret or a signed assertion. Accepting and ignoring such credentials
    // can make clients believe a stronger method was negotiated than it was.
    if (authHeader || body.client_secret !== undefined || hasClientAssertion) {
      return { error: "invalid_client" };
    }
    return { client };
  }

  if (hasClientAssertion) return { error: "invalid_client" };
  if (!usedBasic && (typeof clientSecret !== "string" || !clientSecret)) {
    return { error: "invalid_client" };
  }
  if (usedBasic && body.client_secret !== undefined) {
    return { error: "invalid_client" };
  }
  const ok = timingSafeEqual(
    await sha256Hex(clientSecret),
    client.secret_hash,
  );
  if (!ok) return { error: "invalid_client" };
  return { client };
}

async function issueTokens(db, { grantId, clientId, audience, scopes, now }) {
  const accessToken = randomToken(32), refreshToken = randomToken(32), familyId = randomToken(16);
  await createTokenPair(db, {
    tokenHash: await sha256Hex(accessToken), grantId, clientId, audience,
    scopes: scopesToString(scopes), issuedAt: now, expiresAt: now + ACCESS_TOKEN_TTL_SECONDS,
  }, {
    tokenHash: await sha256Hex(refreshToken), grantId, clientId, familyId, audience,
    scopes: scopesToString(scopes), issuedAt: now, expiresAt: now + REFRESH_TOKEN_TTL_SECONDS,
  }, {
    eventType: "oauth.token_issued", actor: "client:" + clientId,
    target: grantId, outcome: "success", createdAt: now,
  });
  return { accessToken, refreshToken, familyId };
}

export async function handleTokenRequest(db, request) {
  const now = nowSeconds();
  await cleanupExpired(db, now);
  const contentType = request.headers.get("content-type") ?? "";
  const bytes = await readBodyBytes(request, 65536);
  if (bytes === null) return oauthError("invalid_request", 413, "Request body is too large.");
  let body = {};
  if (contentType.includes("application/json")) {
    try { body = JSON.parse(new TextDecoder().decode(bytes)); }
    catch { return oauthError("invalid_request", 400, "Request body must be valid JSON."); }
  } else {
    body = Object.fromEntries(new URLSearchParams(new TextDecoder().decode(bytes)));
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return oauthError("invalid_request", 400, "Request body must be a JSON object or form.");
  }

  const grantType = body.grant_type;
  if (grantType !== "authorization_code" && grantType !== "refresh_token") {
    return oauthError("unsupported_grant_type", 400, "Only authorization_code and refresh_token grants are supported.");
  }

  const auth = await authenticateClient(db, request, body);
  if (auth.error) {
    return oauthError("invalid_client", 401, "Client authentication failed.");
  }
  const client = auth.client;
  await touchClient(db, client.client_id, now);

  if (grantType === "authorization_code") {
    const { code, redirect_uri: redirectUri, code_verifier: verifier, resource } = body;
    if (typeof code !== "string" || !code || typeof redirectUri !== "string" || !redirectUri) {
      return oauthError("invalid_request", 400, "code and redirect_uri are required.");
    }
    const codeHash = await sha256Hex(code);
    const record = await getAuthorizationCode(db, codeHash);
    if (!record || (record.consumed_at !== null && record.consumed_at !== undefined) || record.expires_at <= now) {
      return oauthError("invalid_grant", 400, "The authorization code is invalid, expired, or already used.");
    }
    if (record.client_id !== client.client_id) {
      return oauthError("invalid_grant", 400, "The authorization code was issued to a different client.");
    }
    if (record.redirect_uri !== redirectUri) {
      return oauthError("invalid_grant", 400, "redirect_uri does not match the authorization request.");
    }
    if (resource !== undefined && resource !== record.resource && resource !== canonicalOrigin(request)) {
      return oauthError("invalid_grant", 400, "resource does not match the authorization request.");
    }
    if (!(await verifyPkce(verifier, record.code_challenge))) {
      return oauthError("invalid_grant", 400, "PKCE verification failed.");
    }
    const grant = await getGrant(db, record.grant_id);
    if (!grant || (grant.revoked_at !== null && grant.revoked_at !== undefined)) {
      return oauthError("invalid_grant", 400, "The grant is no longer active.");
    }
    const consumed = await consumeAuthorizationCode(db, codeHash, now);
    if (!consumed) return oauthError("invalid_grant", 400, "The authorization code was already used.");
    const scopes = normalizeScopes(record.scopes);
    let issued;
    try {
      issued = await issueTokens(db, {
        grantId: grant.id, clientId: client.client_id,
        audience: record.resource, scopes, now,
      });
    } catch (error) {
      await restoreAuthorizationCode(db, codeHash, now).catch(() => {});
      throw error;
    }
    return jsonResponse({
      access_token: issued.accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: issued.refreshToken,
      scope: scopesToString(scopes),
    });
  }

  // Refresh-token grant with rotation and replay detection.
  const { refresh_token: presented, scope: requestedScope, resource } = body;
  if (typeof presented !== "string" || !presented) {
    return oauthError("invalid_request", 400, "refresh_token is required.");
  }
  const record = await getRefreshToken(db, await sha256Hex(presented));
  if (!record) {
    return oauthError("invalid_grant", 400, "The refresh token is invalid.");
  }
  if (record.client_id !== client.client_id) {
    return oauthError("invalid_grant", 400, "The refresh token was issued to a different client.");
  }
  if (record.reused_at !== null && record.reused_at !== undefined) {
    await revokeRefreshTokenFamily(db, record.family_id, now);
    await revokeGrant(db, record.grant_id, now);
    await logAudit(db, {
      eventType: "oauth.refresh_replay",
      actor: "client:" + client.client_id,
      target: record.grant_id,
      outcome: "failure",
      createdAt: now,
    });
    return oauthError("invalid_grant", 400, "The refresh token was already used.");
  }
  if (record.revoked_at !== null && record.revoked_at !== undefined) {
    // A replaced token presented again is a replay: revoke the family.
    if (record.replaced_by_hash) {
      await markRefreshTokenReused(db, await sha256Hex(presented), now);
      await revokeRefreshTokenFamily(db, record.family_id, now);
      await revokeGrant(db, record.grant_id, now);
      await logAudit(db, {
        eventType: "oauth.refresh_replay",
        actor: "client:" + client.client_id,
        target: record.grant_id,
        outcome: "failure",
        createdAt: now,
      });
    }
    return oauthError("invalid_grant", 400, "The refresh token is no longer valid.");
  }
  if (record.expires_at <= now) {
    return oauthError("invalid_grant", 400, "The refresh token has expired.");
  }
  if (resource !== undefined && resource !== record.audience && resource !== canonicalOrigin(request)) {
    return oauthError("invalid_grant", 400, "resource does not match the issued token.");
  }
  let scopes = normalizeScopes(record.scopes);
  if (requestedScope !== undefined) {
    const requested = normalizeScopes(requestedScope);
    const raw = String(requestedScope).split(/\s+/u).filter(Boolean);
    if (raw.length !== requested.length || !requested.every((s) => scopes.includes(s))) {
      return oauthError("invalid_scope", 400, "Requested scopes exceed the granted scopes.");
    }
    scopes = requested;
  }
  const grant = await getGrant(db, record.grant_id);
  if (!grant || grant.revoked_at !== null && grant.revoked_at !== undefined) {
    return oauthError("invalid_grant", 400, "The grant is no longer active.");
  }
  const newAccessToken = randomToken(32);
  const newRefreshToken = randomToken(32);
  const oldHash = await sha256Hex(presented);
  const newRefreshHash = await sha256Hex(newRefreshToken);
  const rotated = await rotateRefreshToken(db, {
    oldHash, newHash: newRefreshHash, now,
    access: {
      tokenHash: await sha256Hex(newAccessToken), grantId: record.grant_id,
      clientId: client.client_id, audience: record.audience,
      scopes: scopesToString(scopes), issuedAt: now,
      expiresAt: now + ACCESS_TOKEN_TTL_SECONDS,
    },
    refresh: {
      tokenHash: newRefreshHash, grantId: record.grant_id,
      clientId: client.client_id, familyId: record.family_id,
      audience: record.audience, scopes: scopesToString(scopes),
      issuedAt: now, expiresAt: now + REFRESH_TOKEN_TTL_SECONDS,
    },
    audit: {
      eventType: "oauth.token_refreshed", actor: "client:" + client.client_id,
      target: record.grant_id, outcome: "success", createdAt: now,
    },
  });
  if (!rotated) {
    const latest = await getRefreshToken(db, oldHash);
    if (latest?.replaced_by_hash) {
      await markRefreshTokenReused(db, oldHash, now);
      await revokeRefreshTokenFamily(db, record.family_id, now);
      await revokeGrant(db, record.grant_id, now);
      await logAudit(db, {
        eventType: "oauth.refresh_replay", actor: "client:" + client.client_id,
        target: record.grant_id, outcome: "failure", createdAt: now,
      });
    }
    return oauthError("invalid_grant", 400, "The refresh token was already used or is no longer valid.");
  }
  return jsonResponse({
    access_token: newAccessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: newRefreshToken,
    scope: scopesToString(scopes),
  });
}

export async function handleRevokeRequest(db, request) {
  const now = nowSeconds();
  const contentType = request.headers.get("content-type") ?? "";
  const bytes = await readBodyBytes(request, 65536);
  if (bytes === null) return oauthError("invalid_request", 413, "Request body is too large.");
  let body = {};
  if (contentType.includes("application/json")) {
    try { body = JSON.parse(new TextDecoder().decode(bytes)); }
    catch { return oauthError("invalid_request", 400, "Request body must be valid JSON."); }
  } else {
    body = Object.fromEntries(new URLSearchParams(new TextDecoder().decode(bytes)));
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return oauthError("invalid_request", 400, "Request body must be a JSON object or form.");
  }
  const token = body.token;
  if (typeof token !== "string" || !token) {
    return oauthError("invalid_request", 400, "token is required.");
  }
  // Every revocation request must identify and authenticate its client.
  // Public clients authenticate with client_id; confidential clients must
  // present the credential configured at registration. Unknown or foreign
  // tokens still return 200 after authentication to avoid leaking existence.
  const auth = await authenticateClient(db, request, body);
  if (auth.error) {
    return oauthError("invalid_client", 401, "Client authentication failed.");
  }
  const clientId = auth.client.client_id;
  const tokenHash = await sha256Hex(token);
  const hint = body.token_type_hint;
  const tryAccessFirst = hint !== "refresh_token";
  if (tryAccessFirst) {
    const access = await getAccessToken(db, tokenHash);
    if (access) {
      if (access.client_id !== clientId) return jsonResponse({});
      await revokeAccessToken(db, tokenHash, now);
      await logAudit(db, {
        eventType: "oauth.token_revoked",
        actor: "client:" + clientId,
        target: access.grant_id,
        outcome: "success",
        createdAt: now,
      });
      return jsonResponse({});
    }
  }
  const refresh = await getRefreshToken(db, tokenHash);
  if (refresh) {
    if (refresh.client_id !== clientId) return jsonResponse({});
    await revokeRefreshTokenFamily(db, refresh.family_id, now);
    await revokeAccessTokensForGrant(db, refresh.grant_id, now);
    await logAudit(db, {
      eventType: "oauth.token_revoked",
      actor: "client:" + clientId,
      target: refresh.grant_id,
      outcome: "success",
      createdAt: now,
    });
  } else if (!tryAccessFirst) {
    const access = await getAccessToken(db, tokenHash);
    if (access && access.client_id === clientId) {
      await revokeAccessToken(db, tokenHash, now);
    }
  }
  return jsonResponse({});
}

export async function issueAuthorizationCode(db, validated) {
  const { client, redirectUri, scopes, resource, codeChallenge } = validated;
  const now = nowSeconds();
  let grant = await findActiveGrant(db, client.client_id, scopesToString(scopes), resource);
  let grantId;
  if (grant) {
    grantId = grant.id;
  } else {
    grantId = "grant_" + randomToken(16);
    await createGrant(db, {
      id: grantId,
      clientId: client.client_id,
      scopes: scopesToString(scopes),
      resource,
      consentedAt: now,
    });
  }
  const code = randomToken(32);
  await createAuthorizationCode(db, {
    codeHash: await sha256Hex(code),
    clientId: client.client_id,
    grantId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod: "S256",
    resource,
    scopes: scopesToString(scopes),
    createdAt: now,
    expiresAt: now + AUTHORIZATION_CODE_TTL_SECONDS,
  });
  await logAudit(db, {
    eventType: "oauth.consent",
    actor: "telegram_admin",
    target: grantId,
    outcome: "success",
    metadata: { client_id: client.client_id, scopes: scopesToString(scopes) },
    createdAt: now,
  });
  return { code, grantId };
}

export { clientRedirectUris };
