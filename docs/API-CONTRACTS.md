# HTTP and MCP API contracts

This document describes the v2.3.1 Telegram Bot MCP service: 40 typed MCP tools and D1 schema version 12. It does not define the removed browser-owner dashboard or bootstrap routes. The separate installation/Deployer API is documented in [Self-Service](SELF-SERVICE.md).

## General HTTP behavior

- Use HTTPS in production.
- Route by exact path and allowed method. Reject unsupported methods with 405 and an Allow header.
- Return application/json; charset=utf-8 for JSON responses.
- Apply Cache-Control: no-store to authentication, OAuth, MCP and owner data.
- Apply request-body size limits before parsing.
- Validate content type, JSON shape and all user-controlled values.
- Return stable, non-sensitive error codes. Never include secrets, stack traces or raw Telegram error payloads.
- Set appropriate security headers on waiting-page responses, including a restrictive Content Security Policy, X-Content-Type-Options, Referrer-Policy and frame protection.
- CORS is disabled by default. If MCP interoperability requires CORS, allow only the required headers/methods and never combine credentialed CORS with wildcard origins.

## Public and discovery endpoints

| Route | Method | Contract |
| --- | --- | --- |
| / | GET | Minimal service information; no secrets or private account data |
| /health | GET | Service identity, configured versions and source schema constant. Does not run or inspect D1 migrations. |
| /internal/verify-installation | POST | Installer-only route; requires `x-telegram-setup-secret` to match `TELEGRAM_WEBHOOK_SECRET`, applies pending migrations and verifies the actual D1 `_migrations` registry. Added on the unreleased fix branch; requires a compatible Worker release. |
| /.well-known/oauth-authorization-server | GET | OAuth authorization-server metadata, including supported scopes and client registration capabilities |
| /.well-known/oauth-protected-resource | GET | Protected-resource metadata and canonical MCP resource identifier |
| /oauth/authorize | GET | Validate an OAuth authorization request and begin Telegram owner consent |
| /oauth/poll/{id} | GET | Return the state of one short-lived pending Telegram approval |
| /oauth/token | POST | Authorization-code exchange or refresh-token grant |
| /oauth/revoke | POST | Authenticate the requesting client and revoke only its own access or refresh token |
| /oauth/register | POST | Dynamic Client Registration fallback |
| /webhook/telegram | POST | Secret-validated Telegram updates and bot-menu callbacks |
| /mcp | POST, GET, DELETE | OAuth-protected Streamable HTTP MCP transport, subject to transport-specific method rules |

## OAuth and consent behavior

- Authorization Code with PKCE S256 is required.
- Redirect URIs, client identity, state and MCP resource audience are validated.
- Consent is sent to the registered Telegram admin. The browser waiting page polls the pending request and redirects after approval or denial.
- The consent message explains each requested scope. Archive-content tools require telegram:archive, separate from telegram:read.
- Existing grants do not receive new scopes silently; a client must request the scope and the owner must approve it.
- Access-token revocation is client-authenticated and client-bound. Foreign or unknown tokens do not disclose token existence after client authentication.
- Revoking a refresh token also revokes access tokens issued under the same grant.

## MCP endpoint

- /mcp is protected by OAuth access-token validation.
- Unauthenticated requests must not reach tool handlers.
- Validate issuer, audience, expiry, revocation, client grant and tool scope on every request.
- Use protocol-compliant errors and metadata challenges.
- Expose only typed tools with explicit schemas. Never proxy arbitrary Telegram Bot API method names or arbitrary request bodies.
- The current stable v2.3.1 release exposes 40 typed tools. Archive-content tools require the dedicated `telegram:archive` scope.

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

When Telegram accepts a write but local D1 archive persistence fails, return a structured result stating that delivery succeeded while archival failed. Clients must not automatically retry that operation, because doing so could duplicate the Telegram message.

## Health contract

Health output reports the service identity, configured service/app versions and the application's source schema constant. The current `/health` handler does not execute D1 migrations or query the live `_migrations` table; migrations run when a D1-backed route or scheduled handler invokes `applyMigrations`. Do not interpret a successful public health response as proof of D1 data integrity, migration completion or backup/restore capability. Health must not report whether a secret is present in a way that helps an attacker, reveal account IDs, expose database content or call Telegram with credentials on every public request. Detailed diagnostics belong behind owner authentication.
