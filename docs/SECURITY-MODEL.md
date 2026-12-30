# Security model

## Product and trust boundaries

This is a single-owner personal installation: one Cloudflare Worker, one D1 database, one Telegram bot and one registered private Telegram admin chat. It is not a multi-tenant SaaS service or a Telegram userbot.

The published `v2.0.0` release (tag `e93689d`) introduced the OAuth-protected architecture and the security baseline described here. The published `v2.1.0` release adds the 33-tool surface and post-release capabilities while retaining this security model; use the exact ref when assessing controls.

## Control boundaries

- **Owner control:** administrative actions are accepted only from the registered Telegram admin chat and user. OAuth approval and denial happen through Telegram inline buttons.
- **MCP access:** the `/mcp` endpoint requires OAuth. Unauthenticated requests are rejected before tool execution.
- **Per-client authorization:** each client has its own grant and approved scopes. Every tool declares and enforces the required scope.
- **High-impact operations:** destructive and administrative tools require an explicit `confirm: true` argument in addition to the required scope.
- **Webhook trust:** Telegram webhook requests are authenticated with the configured secret token before update processing.
- **Secret boundary:** the Telegram bot token and webhook secret remain Worker secrets. They are not returned by tools or exposed in normal responses.
- **API boundary:** Telegram methods are called through a typed allowlist. The MCP server is not an arbitrary Bot API method/body proxy.

## OAuth security controls

The implemented authorization server includes:

- Authorization Code grant with PKCE S256 and required state binding.
- Exact registered redirect URI matching; no wildcard/prefix redirect matching.
- Short-lived, single-use authorization codes bound to client, redirect URI, PKCE challenge, resource audience and approved scopes.
- Audience-bound access tokens with expiry, active-grant and scope validation on every MCP request.
- Cryptographically random opaque tokens; token and authorization-code hashes, not plaintext credentials, are persisted.
- Refresh-token rotation. Reuse of a rotated refresh token revokes its token family and records an audit event.
- Token revocation and owner-controlled client/grant revocation.
- OAuth issuer identification and protocol metadata.
- Client ID Metadata Documents as the preferred supported path where advertised, with Dynamic Client Registration fallback. CIMD retrieval is bounded, HTTPS-only, rejects redirects, enforces document constraints and applies lookup rate limits. The server does not claim unsupported private-key client authentication.

## HTTP and request protections

- Production routes use HTTPS.
- Redirect URIs and canonical origin are validated; arbitrary forwarded host headers are not trusted as the canonical issuer.
- Request bodies and external metadata documents are bounded before parsing/processing.
- Authentication, OAuth, MCP and owner-related responses use no-store behavior where applicable.
- Security headers include content-type protection and a restrictive Content Security Policy on relevant HTML responses.
- CORS is disabled by default for the MCP transport.
- Errors are normalized and sensitive upstream details are not returned as raw responses.

## Telegram and webhook protections

- Webhook secret validation occurs before update parsing.
- Update IDs are deduplicated and processing uses retryable claim leases.
- Ordinary webhook observation telemetry retains metadata/provenance rather than the raw webhook request body. The active feature branch separately archives selected message content under the bounded retention policy documented below.
- Telegram API methods, destinations and method-specific payloads are validated.
- Telegram 429 responses surface `retry_after`; non-idempotent operations are not blindly retried.
- All `telegram:send` tool calls share a 30-unit/60-second fixed window per OAuth grant; media-group requests consume one unit per item.
- Direct writes distinguish definitive Telegram rejections (`delivery_status: failed`) from ambiguous network/timeout/HTTP 5xx outcomes (`delivery_status: unknown`); unknown outcomes explicitly prohibit automatic retries.
- Upload/download sizes are bounded. The current mainline limits document upload to 8 MiB and file download to 4 MiB.
- Callback query records expire after 24 hours. Only callback data prefixed with `mcp:` and no larger than 64 UTF-8 bytes is retained. Secrets must never be placed in callback data.
- Bot tokens are redacted from errors/logging paths.

## Owner administration limitations

There is no web dashboard, password login, owner-password hashing, browser session or browser consent form. The browser waiting page only polls the result of a Telegram approval request.

The first private account to send `/start` during initial bootstrap becomes the admin. This is not a complete admin transfer or account-recovery mechanism. Safe transfer/recovery is explicitly deferred to Phase 6; do not add an unauthenticated takeover path.

## Security assurance still required

The presence of the controls above does not mean the current mainline has completed an independent security audit. The following remain separate Phase 5/6 work:

- Application-code HEAD `e987256376314dd2f732c0a318b30e5199d5e019` passed Push and PR CI (runs 52609283506 and 52609295482): 186 unit tests, 33 compatibility checks, zero `npm audit --audit-level=high` vulnerabilities and no Gitleaks 8.30.0 findings. The follow-up documentation-only HEAD `1c754f108fa21682ae5fb6f496d2c0bd375ee46a` also passed Push and PR CI (runs 52698495194 and 52698500866) with the same results. This is automated verification, not a full security audit.
- The previous feature-branch CI included a browser-review authorization-boundary regression test. That historical message-review flow is removed on fix/remove-browser-message-review; it is not part of the current send path.
- As of 30 December 2026, `main` is protected and requires `Node.js 24 / unit + compatibility`; a separate protected GitHub Environment approval gate for production deployment is not confirmed.
- Review of current OAuth/MCP/Telegram/Worker boundaries and CI/CD permissions.
- The broader security review of OAuth/MCP/Telegram/Worker boundaries and CI/CD permissions remains open.
- A separate production deployment approval gate and required pull-request review policy still require explicit verification.
- Admin recovery/transfer threat model and implementation.
- Verified backup/restore and rollback procedures.

## Feature-branch archive data handling

The active `feat/message-archive-review-ui` branch intentionally stores selected message content for up to 30 days: text/captions, selected entities, chat/sender identifiers, media IDs/metadata and inline `reply_markup` (including its button `callback_data`). Pre-edit snapshots have their own 30-day expiry. This is separate from the 24-hour callback-query telemetry retention.

The message-review tables and temporary upload chunks remain in D1 only for backward-compatible cleanup of rows left by older deployments. Current code does not create new review requests or store new uploads in those tables. The 30-day archive behavior is not part of published v2.1.0. The owner explicitly requested retention of inline-keyboard callback_data in the existing 30-day archive on 29 December 2026.

See [Security Requirements](SECURITY-REQUIREMENTS.md), [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md) and [Verification Evidence](../EVIDENCE.md).
