# Specification notes

This document records the protocol basis of the shipped implementation,
the decisions taken where specifications leave a choice, and the
limitations that follow from those decisions. It is a companion to
`docs/OAUTH-ARCHITECTURE.md`, `docs/API-CONTRACTS.md` and
`docs/SECURITY-MODEL.md`, which describe the intended design; this
file records what the code actually does.

## Protocol basis

- **MCP Authorization:** Model Context Protocol specification,
  revision **2026-07-28**
  (`https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization`),
  verified from the official specification site. OAuth 2.1, RFC 8414
  authorization-server metadata, RFC 9728 OAuth 2.0 Protected Resource
  Metadata, and RFC 8707 resource indicators. CIMD is the preferred
  registration path; DCR remains available for backwards compatibility
  although the 2026-07-28 MCP specification deprecates it. PKCE S256
  is mandatory; plain PKCE is rejected.
- **OAuth 2.0 / OpenID Connect core:** RFC 6749, RFC 7636 (PKCE),
  RFC 7009 (revocation), RFC 8414, RFC 9728, RFC 7591.
- **Token lifetimes:** access tokens 600 seconds, refresh tokens
  30 days, authorization codes 120 seconds and single-use.
- **Owner password hashing:** PBKDF2-HMAC-SHA256 uses 100,000 iterations
  because Cloudflare Workers Web Crypto rejects larger values. This is
  below OWASP's current 600,000-iteration recommendation. Workers Free
  also imposes a 10 ms CPU budget per request, so increasing the cost
  without a real production CPU measurement risks breaking owner login.
  Use a long, unique passphrase; do not describe this setting as meeting
  OWASP's recommended PBKDF2 work factor.
- **OAuth issuer identification:** metadata advertises
  `authorization_response_iss_parameter_supported: true`; successful
  and redirectable error responses include the server's `iss` value.
- **Issuer and resource:** the issuer is the Worker origin
  (`https://<worker-domain>`); the protected resource is
  `{origin}/mcp`. Access tokens are bound to that audience; a token
  issued for any other audience is rejected.
- **Storage:** only SHA-256 hashes of session tokens, authorization
  codes, access tokens and refresh tokens are stored in D1. Plain
  token values exist only in transit (cookies, request bodies,
  response bodies) and are never written to D1, logs or error
  messages.

## Dynamic Client Registration and Client ID Metadata Documents

Both registration paths are supported:

1. **Dynamic Client Registration (RFC 7591)** at
   `POST /oauth/register`. Registration is open (no initial access
   token), rate-limited to 10 requests per hour per IP in D1.
   Registration alone grants nothing: a client still needs explicit
   owner consent and a grant before any token is issued.
2. **Client ID Metadata Documents (CIMD):** the Worker advertises
   `client_id_metadata_document_supported: true` and accepts a public
   HTTPS metadata URL as `client_id`. CIMD is the preferred MCP client
   registration method; DCR remains available as a compatibility fallback.

CIMD fetching is constrained: public HTTPS only, default HTTPS port,
no credentials/fragments/private literal hosts, no redirects, 5 second
timeout, streaming 64 KiB response cap, JSON content type, mandatory
client_name, exact client_id URL match, strict redirect URI validation,
and public-client token authentication. An authenticated owner session
is required before first-use fetch, and per-IP D1 rate limiting applies.
The Worker enables Cloudflare's `global_fetch_strictly_public` flag so
global outbound fetches use public-Internet routing instead of private
origin routing. DNS names are not resolved in application code; this
platform routing is an additional boundary, not a custom DNS allowlist.

## CIMD DNS-rebinding limitation

The Worker rejects private, loopback, link-local, reserved and special-use
literal hosts, requires a public HTTPS URL and refuses redirects, query
strings, fragments, credentials and dot-segment paths. It also enables
Cloudflare's `global_fetch_strictly_public` compatibility flag, which
routes global fetch requests as public-Internet traffic instead of private
origin routing. The application does not resolve or pin DNS answers to
specific IP addresses, so this is not an application-level DNS allowlist
or a formal DNS-rebinding guarantee. Treat DNS resolution as a residual
platform-level SSRF boundary. Fetched metadata never grants access by
itself: explicit owner consent is still required, and fetched content is
never executed.

## D1-backed rate limits

MCP per-grant/per-tool limits (send tools 30/min, other tools 120/min),
DCR and CIMD per-IP registration/fetch limits, and owner login throttling
(5 attempts per 15 minutes per IP) use a single conditional D1 UPSERT.
Reservations are atomic across concurrent Worker isolates. Expired
rate-limit and login-attempt rows are pruned opportunistically.

## Session, token and observed-data retention

Expired tokens/codes, expired or revoked sessions, old rate-limit/login
rows, audit events older than 90 days, webhook updates older than 30 days,
and chats/contacts not seen for 180 days are pruned opportunistically.
Client and active grant records are retained for owner visibility.
There is no scheduled cleanup job; cleanup runs on registration and
token endpoints. Every authorization decision independently checks
expiry and revocation.

## Unimplemented Telegram features

The following are explicitly **not** implemented, even though parts
of the Telegram Bot API support them. They are not reachable from
any MCP tool:

- Sending audio, voice, animation (GIF), stickers, or media groups.
  The adapter allowlist names `sendAudio`, `sendVoice`,
  `sendAnimation`, `sendMediaGroup` and `copyMessage` as a ceiling
  for future tools, but no current tool invokes them.
- Inline keyboards, reply markup, and message reply threading.
- Uploading files or sending media by URL. Media is accepted by
  Telegram `file_id` only.
- Polling with `getUpdates` (the webhook is the only inbound path),
  chat member administration beyond `getChatMemberCount`, file
  download, and Bot API methods outside the allowlist in
  `src/telegram.js`.
- Message editing beyond `edit_message_text`, and message deletion
  beyond `delete_message`.

`send_photo`, `send_video` and `send_document` accept `file_id`
only and are the only media tools. See `docs/MCP-TOOLS.md` for the
full tool surface.

## Free-tier constraint

The implementation uses only Cloudflare Workers (free tier) and D1
(free tier). No paid binding or feature is required: no KV, no
Durable Objects, no Queues, no R2, no Workers AI. See
`docs/OPERATIONS.md` for the deployment statement.
