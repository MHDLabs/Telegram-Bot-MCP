# Specification notes

This document records the protocol basis of the shipped implementation,
the decisions taken where specifications leave a choice, and the
limitations that follow from those decisions. It is a companion to
`docs/OAUTH-ARCHITECTURE.md`, `docs/API-CONTRACTS.md` and
`docs/SECURITY-MODEL.md`, which describe the intended design; this
file records what the code actually does.

## Protocol basis

- **MCP Authorization:** Model Context Protocol specification,
  revision **2025-06-18**
  (`https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization`),
  verified from the official specification site. OAuth 2.1, RFC 8414
  authorization-server metadata, RFC 7591 Dynamic Client
  Registration, RFC 9728 OAuth 2.0 Protected Resource Metadata, and
  RFC 8707 resource indicators. PKCE S256 is mandatory; plain PKCE
  is rejected.
- **OAuth 2.0 / OpenID Connect core:** RFC 6749, RFC 7636 (PKCE),
  RFC 7009 (revocation), RFC 8414, RFC 9728, RFC 7591.
- **Token lifetimes:** access tokens 600 seconds, refresh tokens
  30 days, authorization codes 120 seconds and single-use.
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
2. **Client ID Metadata Documents (CIMD):** a `client_id` that is an
   HTTPS URL is fetched as a metadata document. This supports MCP
   clients that default to CIMD (a later MCP specification revision
   makes CIMD the default; the 2025-06-18 basis does not require it).

CIMD fetching is constrained: HTTPS only, 5 second timeout, 64 KB
response cap, no fragment, and the document's `client_id` must equal
the fetched URL exactly. Redirect URIs from a CIMD document must pass
the same strict validation as registered clients.

## CIMD DNS-rebinding limitation

In Cloudflare Workers there is no DNS resolver API, so the CIMD
fetcher cannot resolve a hostname to an address and compare it
against private ranges before connecting. The implementation rejects
only **literal** private, loopback, link-local and unspecified hosts
in the URL (`isLoopbackOrPrivateLiteral`), and rejects non-HTTPS
schemes. A hostname that resolves to a private address through DNS
(DNS rebinding) is therefore **not** blocked by this code. The
practical exposure is limited: a fetched document only supplies
client metadata (name, redirect URIs, logo); it grants no token and
no access without owner consent, and fetched content is never
executed. An owner who is concerned about SSRF-style fetching can
block CIMD-only clients by requiring Dynamic Client Registration,
but no configuration switch for that exists today. This limitation
is inherent to the Workers runtime and is recorded here rather than
hidden.

## In-memory rate limits

Per-grant, per-tool MCP rate limits (send tools 30/min, others
120/min) and the DCR/IP throttling counters that live outside D1
are **per-isolate in-memory** state. Cloudflare Workers isolates are
ephemeral and the platform may route requests to different isolates,
so a limit can be looser than configured under load or after an
isolate restart. The D1-backed login throttling (5 failures per
15 minutes per IP) is durable and is the authoritative control for
login abuse. The in-memory limits are a backstop, not a guarantee.

## Session and token expiry cleanup

Expired sessions, codes, tokens and throttling rows are removed
opportunistically (`cleanupExpired`) on requests that already touch
the store. There is no scheduled cleanup job, because scheduled
Workers (cron triggers) were not added: they are unnecessary for
correctness, since every validation checks expiry before use.
Stale rows therefore persist until the next relevant request, which
is a storage-tidiness matter, not a security one.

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
