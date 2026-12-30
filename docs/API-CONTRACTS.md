# HTTP and MCP API contracts

This document defines the route families and behavior expected from the completed product. Exact implementation details must remain compatible with the current MCP authorization specification and Telegram Bot API.

## General HTTP behavior

- Use HTTPS in production.
- Route by exact path and allowed method. Reject unsupported methods with `405` and an `Allow` header.
- Return `application/json; charset=utf-8` for JSON responses.
- Apply `Cache-Control: no-store` to authentication, OAuth, MCP and owner data.
- Apply request-body size limits before parsing.
- Validate content type, JSON shape and all user-controlled values.
- Return stable, non-sensitive error codes. Never include secrets, stack traces or raw Telegram error payloads.
- Set appropriate security headers on panel responses, including a restrictive Content Security Policy, `X-Content-Type-Options`, `Referrer-Policy` and frame protection.
- CORS must be disabled by default. If MCP interoperability requires CORS, allow only the required headers/methods and never combine credentialed CORS with wildcard origins.

## Public endpoints

| Route | Method | Contract |
| --- | --- | --- |
| `/health` | GET | Minimal service status; no token, owner, chat or configuration secret disclosure |
| `/.well-known/oauth-authorization-server` | GET | OAuth authorization server metadata |
| `/.well-known/oauth-protected-resource` | GET | Protected resource metadata |
| `/setup` | GET, POST | One-time bootstrap only while setup is incomplete |
| `/login` | GET, POST | Owner login |
| `/oauth/authorize` | GET, POST | Validate authorization request, render consent, issue one-time code after owner approval |
| `/oauth/token` | POST | Authorization-code exchange and refresh-token grant |
| `/oauth/revoke` | POST | Token revocation |
| `/webhook/telegram` | POST | Secret-validated Telegram updates |

## Owner-only endpoints

The dashboard API must require a valid owner session and CSRF protection on mutations. It covers:

- Owner status and bot identity.
- Webhook configuration and health.
- Registered OAuth clients, redirect URIs, grants and revocation.
- Observed chats and contacts with provenance.
- Event and audit history with redaction.
- Safe bot configuration supported by the Bot API.

Do not return the bot token or raw OAuth/session credentials in any owner API response.

## MCP endpoint

- `/mcp` is protected by OAuth access-token validation.
- Unauthenticated requests must not reach tool handlers.
- Validate token issuer, audience, expiry, revocation, client grant and tool scope on every request.
- Use protocol-compliant errors and metadata challenges.
- Expose only typed tools with explicit schemas. Never proxy arbitrary Telegram Bot API method names or arbitrary request bodies.

## Tool contract rules

Every tool specification must document:

1. Stable tool name and purpose.
2. Required OAuth scope.
3. Input schema, limits and defaults.
4. Whether it reads or mutates Telegram state.
5. Whether confirmation is required.
6. Telegram Bot API method and required bot permissions.
7. Idempotency and retry behavior.
8. Safe output shape and redaction rules.
9. Focused positive and negative tests.

Read-only tools must not cause side effects. Write tools must use explicit destinations and validated payloads. Ordinary user-requested sends execute directly after explicit user intent. Broadcast, destructive and administrative operations require an explicit target and their applicable confirmation controls; destructive/admin tools keep confirm=true where declared.

## Health contract

Health output may report service availability, schema version and coarse dependency status. It must not report whether a secret is present in a way that helps an attacker, reveal account IDs, expose database content or call Telegram with credentials on every public health request. Detailed diagnostics belong behind owner authentication.
