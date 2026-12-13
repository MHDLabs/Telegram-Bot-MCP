# Security requirements

## Security objective

A public installation must not allow an unauthenticated visitor or an unapproved MCP client to operate the owner's Telegram bot. Security is a release gate, not a roadmap enhancement that may be deferred after public deployment.

## Required protections

- Owner-only one-time bootstrap; no public registration.
- Secure password verifier, server-side sessions, cookie protections, CSRF and operator-controlled recovery.
- OAuth authorization code with PKCE S256, exact redirect URI validation and explicit owner consent.
- Access-token audience, expiry, revocation, client, active grant and scope validation on every MCP request.
- Deny unauthenticated MCP access by default.
- Keep the Telegram bot token exclusively in Worker secrets.
- Validate the webhook secret before accepting updates.
- Enforce input validation and request-size limits at every trust boundary.
- Use safe error mapping and redact secrets from errors and logs.
- Keep read tools separate from write tools; never expose an unrestricted Telegram Bot API proxy.
- Require explicit confirmation for destructive, bulk and administrative actions.

## OAuth security

- PKCE S256, state binding and exact redirect URI matching.
- Single-use authorization codes with short expiry.
- Exact resource/audience binding.
- Short access-token lifetime and rotating refresh tokens.
- Revocation and refresh-token replay detection.
- Strict scope checks at the tool handler boundary.
- No open redirects, wildcard redirect URIs or arbitrary client metadata fetching without the documented network restrictions.

## Browser security

- Secure, HttpOnly, SameSite cookies.
- CSRF token and same-origin Origin validation for state changes.
- Restrict post-login navigation to same-origin paths.
- Escape untrusted values before rendering HTML.
- Restrictive Content Security Policy.
- No secrets in localStorage, sessionStorage or client-side bundles.
- Re-authentication or explicit confirmation for high-impact owner actions.

## Telegram safety

- Typed allowlisted Bot API operations only.
- Validate destination IDs and method-specific payloads.
- Respect bot permissions and Telegram rate limits.
- Never infer a recipient ID or send to an unconfirmed destination.
- Confirm destructive, broadcast and administrative actions.
- Do not retry non-idempotent operations blindly after ambiguous network failures.

## Operational requirements

- Pull requests run checks without production credentials.
- Production deploys automatically on every push to `main` and can also be started manually with `workflow_dispatch`. Protect `main` with required reviews and CI checks; no separate production approval environment is configured.
- Configure a GitHub Environment with required reviewers before treating production deploys as protected.
- Keep a known-good deployment and document rollback.
- Back up D1 before risky migrations.
- Do not publish a release or tag without owner approval.

## Security test gate

Automated tests cover anonymous MCP access, token audience/expiry/revocation, scopes, redirect validation, CSRF, session expiry, webhook spoofing, duplicate updates, secret redaction, request limits and rate limits. A passing unit suite is not a substitute for a focused security review or live verification.
