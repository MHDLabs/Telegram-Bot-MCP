# Security requirements

## Security objective

A public installation must not allow an unauthenticated visitor or an unapproved MCP client to operate the owner's Telegram bot. Security is a release gate, not a roadmap enhancement that may be deferred after public deployment.

## P0 — Required before public MCP access

- Owner-only one-time bootstrap; no public registration.
- Secure owner password verifier, server-side sessions, cookie protections, CSRF and recovery.
- OAuth authorization code with PKCE S256, exact redirect URI validation and explicit owner consent.
- Access-token issuer, audience, expiry, revocation, client and scope validation on every MCP request.
- Deny unauthenticated MCP access by default.
- Until OAuth is live and verified, disable the legacy public MCP route or protect it with Cloudflare Access; do not leave anonymous write access enabled during development.
- Keep Telegram bot token exclusively in Worker secrets.
- Validate webhook secret before accepting updates.
- Input validation and request-size limits at every trust boundary.
- Safe error mapping and secret redaction.
- Explicit production deployment approval and a tested rollback path.

## P1 — Required before feature-complete release

- Per-installation, per-client, per-operation and per-destination rate controls appropriate to the action.
- Refresh-token rotation and replay detection.
- Authorization-code single-use and expiry.
- Audit events for login, recovery, consent, token revocation and sensitive Telegram actions.
- Confirmation for destructive, bulk and administrative actions.
- Idempotent webhook processing and deduplication.
- Bounded retention and owner deletion controls.
- Dependency review, secret scanning and migration tests.
- Content Security Policy and safe rendering of untrusted Telegram/user content.

## Secret handling

Never commit or expose:
- Telegram bot token.
- Owner password or password verifier inputs.
- Bootstrap secret.
- Session, access, refresh or authorization-code values.
- Webhook secret.
- Cloudflare API credentials.

Do not include secrets in URLs, exception messages, debug logs, analytics, screenshots or MCP tool results. Redact Authorization and Cookie headers. Avoid logging message bodies and personally identifying chat content.

## Browser security

- Secure, HttpOnly, SameSite cookies.
- CSRF token and Origin validation for state changes.
- No unsafe HTML rendering of user-controlled content.
- Restrictive Content Security Policy.
- No secrets in localStorage, sessionStorage or client-side bundles.
- Re-authentication or explicit confirmation for high-impact owner actions.

## OAuth security

- PKCE S256, state binding and exact redirect URI matching.
- Single-use authorization codes.
- Exact resource/audience binding.
- Short access-token lifetime and rotating refresh tokens.
- Revocation and refresh-token replay detection.
- Strict scope checks at the tool handler boundary.
- No open redirects, wildcard redirect URIs or arbitrary client metadata fetching.

## Telegram safety

- Typed allowlisted Bot API operations only.
- Validate destination IDs and method-specific payloads.
- Respect bot permissions and Telegram rate limits.
- Never infer a recipient ID or send to an unconfirmed destination.
- Confirm destructive, broadcast and administrative actions.
- Do not retry non-idempotent operations blindly after ambiguous network failures.

## Operational safety

- Pull requests run checks without production credentials.
- Production deploy requires a protected environment or equivalent explicit approval.
- Keep a known-good deployment and documented rollback procedure.
- Back up D1 before risky migrations.
- Do not publish a release or tag without owner approval.

## Security test gate

At minimum, test unauthenticated access, cross-client token use, wrong audience, insufficient scope, expired/revoked tokens, redirect manipulation, CSRF, session fixation, webhook spoofing, replayed updates, secret leakage and rate-limit bypass attempts. A passing unit suite is not a substitute for a focused security review.
