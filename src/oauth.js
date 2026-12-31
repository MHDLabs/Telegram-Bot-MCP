// OAuth token validation and metadata. Token issuance (registration,
// authorization, exchange, revocation) lives in the same module and is
// added with M2; this file already defines the scopes, the resource
// identifier, and the validation every MCP request must pass.
import { sha256Hex } from "./crypto.js";
import { getAccessToken, getGrant } from "./store.js";

export const SCOPES = [
  "telegram:read",
  "telegram:archive",
  "telegram:send",
  "telegram:manage",
  "telegram:admin",
];

export const SCOPE_DESCRIPTIONS = {
  "telegram:read":
    "Read bot identity, webhook status, observed chats, and event summaries.",
  "telegram:archive":
    "Read locally archived message content, retained media references, and pre-edit snapshots.",
  "telegram:send": "Send messages and supported media to explicit destinations.",
  "telegram:manage":
    "Edit, delete, and pin messages and perform other non-broadcast management operations.",
  "telegram:admin":
    "Change bot and webhook settings and perform high-impact administrative actions.",
};

export const ACCESS_TOKEN_TTL_SECONDS = 600;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3600;
export const AUTHORIZATION_CODE_TTL_SECONDS = 120;

export function normalizeScopes(scopes) {
  const list = Array.isArray(scopes)
    ? scopes
    : String(scopes ?? "").split(/\s+/u).filter(Boolean);
  const unique = [...new Set(list)];
  return unique.filter((s) => SCOPES.includes(s));
}

export function scopesToString(scopes) {
  return normalizeScopes(scopes).join(" ");
}

export function hasScope(grantedScopes, required) {
  return normalizeScopes(grantedScopes).includes(required);
}

// Validates a presented bearer token against D1. Returns the validated
// authorization context, or an object with `error` set. The audience must
// be exactly this installation's MCP resource identifier.
export async function validateAccessToken(db, resource, token, now) {
  if (!token || typeof token !== "string") return { error: "invalid_token" };
  const tokenHash = await sha256Hex(token);
  const record = await getAccessToken(db, tokenHash);
  if (!record) return { error: "invalid_token" };
  if (record.revoked_at !== null && record.revoked_at !== undefined) {
    return { error: "invalid_token" };
  }
  if (record.expires_at <= now) return { error: "invalid_token" };
  if (record.audience !== resource) return { error: "invalid_token" };
  const grant = await getGrant(db, record.grant_id);
  if (!grant || grant.revoked_at !== null && grant.revoked_at !== undefined) {
    return { error: "invalid_token" };
  }
  return {
    grantId: record.grant_id,
    clientId: record.client_id,
    audience: record.audience,
    scopes: normalizeScopes(record.scopes),
    expiresAt: record.expires_at,
  };
}

export function authorizationServerMetadata(origin) {
  return {
    issuer: origin,
    authorization_endpoint: origin + "/oauth/authorize",
    token_endpoint: origin + "/oauth/token",
    revocation_endpoint: origin + "/oauth/revoke",
    registration_endpoint: origin + "/oauth/register",
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    revocation_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    scopes_supported: [...SCOPES],
  };
}

export function protectedResourceMetadata(origin) {
  const resource = origin + "/mcp";
  return {
    resource,
    authorization_servers: [origin],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ["header"],
  };
}

export function wwwAuthenticateChallenge(origin) {
  return (
    'Bearer resource_metadata="' +
    origin +
    '/.well-known/oauth-protected-resource"'
  );
}
