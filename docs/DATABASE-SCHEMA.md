# Database schema

Cloudflare D1 is the persistent database. Timestamps use integer UTC Unix seconds. Migrations are numbered and append-only. The current mainline schema version is **5**.

## Current tables

| Table | Purpose |
| --- | --- |
| `telegram_admin` | The single registered admin chat and Telegram user ID |
| `oauth_clients` | Client ID, name, redirect URIs and last-use metadata |
| `oauth_pending_authorizations` | Short-lived request details, status and callback URL for Telegram approval |
| `telegram_menu_actions` | Short-lived IDs for Telegram menu callbacks |
| `telegram_callback_queries` | Callback-query IDs and minimal routing metadata; only `mcp:`-prefixed routing data is stored; rows are retained for 24 hours |
| `oauth_authorization_codes` | Hashed one-time authorization codes and PKCE binding |
| `oauth_grants` | Approved client scopes and revocation state |
| `oauth_access_tokens` | Hashed access tokens, audience, scopes and expiry |
| `oauth_refresh_tokens` | Hashed refresh tokens and rotation state |
| `telegram_updates` | Telegram update ID, type, status and processing timestamps |
| `telegram_chats` | Observed Telegram chat metadata |
| `telegram_contacts` | Observed Telegram user metadata |
| `audit_events` | Recent system and OAuth events |
| `rate_limits` | Small fixed-window counters for registration and metadata lookup |

## Removed owner tables

Migration 0003 removes `owner`, `owner_sessions` and `login_attempts`. Migration 0004 adds short-lived callback-query metadata. Migration 0005 adds the `callback_data` column required to persist namespaced MCP callback payloads on databases where migration 0004 was already applied. Do not edit already-applied migrations. The old browser-based owner account system is no longer used. OAuth clients and grants are preserved during this migration.

## Pending approvals

An OAuth request is stored for five minutes while the owner chooses Approve or Deny in Telegram. The browser polls the opaque request ID. The final callback URL is retained only with the pending-request record and is removed by bounded cleanup after expiry.

## Callback-query retention

Callback rows store the opaque callback-query ID, chat ID, user ID, message ID, timestamps and, only when it begins with `mcp:`, callback routing data up to 64 UTF-8 bytes. Other callback payloads and raw update bodies are never persisted. Do not put secrets in callback data. Unacknowledged IDs are exposed to MCP for up to 24 hours; answered or expired rows are removed by scheduled cleanup.

## Migration policy

Never edit an applied migration. Add the next numbered SQL file and mirror it in `src/migrations.js` for runtime migration tests.
