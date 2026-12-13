# Database schema

Cloudflare D1 is the persistent database. Timestamps use integer UTC Unix seconds. Migrations are numbered and append-only.

## Current tables

| Table | Purpose |
| --- | --- |
| `telegram_admin` | The single registered admin chat and Telegram user ID |
| `oauth_clients` | Client ID, name, redirect URIs and last-use metadata |
| `oauth_pending_authorizations` | Short-lived request details, status and callback URL for Telegram approval |
| `telegram_menu_actions` | Short-lived IDs for Telegram menu callbacks |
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

Migration 0003 removes `owner`, `owner_sessions` and `login_attempts`. The old browser-based owner account system is no longer used. OAuth clients and grants are preserved during this migration.

## Pending approvals

An OAuth request is stored for five minutes while the owner chooses Approve or Deny in Telegram. The browser polls the opaque request ID. The final callback URL is retained only with the pending-request record and is removed by bounded cleanup after expiry.

## Migration policy

Never edit an applied migration. Add the next numbered SQL file and mirror it in `src/migrations.js` for runtime migration tests.
