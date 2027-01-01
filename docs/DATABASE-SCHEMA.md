# Database schema

Cloudflare D1 is the persistent database. Timestamps use integer UTC Unix seconds. Migrations are numbered and append-only. The current stable release v2.3.1 uses application schema version **12**. Earlier immutable releases retain their historical schemas; do not infer a deployed database version from the repository's current source alone.

## Current tables

| Table | Purpose |
| --- | --- |
| telegram_admin | The single registered admin chat and Telegram user ID. |
| oauth_clients | Client ID, name, redirect URIs and last-use metadata. |
| oauth_pending_authorizations | Short-lived request details, status and callback URL for Telegram approval. |
| telegram_menu_actions | Short-lived IDs for Telegram menu callbacks. |
| telegram_callback_queries | Callback-query IDs and minimal routing metadata; only mcp:-prefixed routing data is stored for up to 24 hours. |
| oauth_authorization_codes | Hashed one-time authorization codes and PKCE binding. |
| oauth_grants | Approved client scopes and revocation state. |
| oauth_access_tokens | Hashed access tokens, audience, scopes, grant and expiry. |
| oauth_refresh_tokens | Hashed refresh tokens, family rotation state and grant. |
| telegram_updates | Telegram update ID, type, status and processing timestamps. |
| telegram_chats | Observed Telegram chat metadata. |
| telegram_contacts | Observed Telegram user metadata. |
| audit_events | Recent system and OAuth events. |
| rate_limits | Fixed-window counters for registration, metadata lookup and tool operations. |
| telegram_messages | Bounded local archive of supported webhook- and MCP-observed messages. |
| telegram_message_versions | Immutable pre-edit message snapshots retained for the archive window. |
| message_review_requests | Legacy-only pending review records from older deployments; current code creates none. |
| telegram_message_edit_locks | Short-lived per-message edit locks preventing concurrent direct edits. |
| telegram_message_files | Index of reusable file_id values associated with archived messages. |
| message_review_upload_chunks | Legacy-only temporary upload chunks from older deployments; current code writes none. |
| update_state | Single-row OTA state: automatic-update preference, last check, latest known version, notified version and last result/error. |

## Message archive and legacy review compatibility

The current source retains selected messages observed through supported webhook updates and messages sent/edited through this MCP server for up to 30 days. It is not complete Telegram history. Stored fields include text/captions, selected entities, chat/sender identifiers, media IDs/metadata and inline reply_markup, including callback_data. Pre-edit snapshots have their own 30-day expiry. Raw webhook request bodies and unrelated callback payloads are not retained.

The four archive-content tools require the separate telegram:archive OAuth scope. The telegram:read scope does not grant access to archived message contents. Existing OAuth grants do not contain telegram:archive; clients must reconnect and approve the new scope.

The legacy message-review request and upload tables remain only for compatibility with older deployments. Current code does not create new rows in them. A scheduled 15-minute cleanup expires and removes rows left by older versions; preserve that cleanup while legacy rows may exist.

## Pending approvals

An OAuth request is stored for five minutes while the owner chooses Approve or Deny in Telegram. The browser polls the opaque request ID. The final callback URL is retained only with the pending-request record and is removed by bounded cleanup after expiry.

## Callback-query retention

Callback rows store the opaque callback-query ID, chat ID, user ID, message ID, timestamps and, only when it begins with mcp:, callback routing data up to 64 UTF-8 bytes. Other callback payloads and raw update bodies are never persisted. Do not put secrets in callback data. Unacknowledged IDs are exposed to MCP for up to 24 hours; answered or expired rows are removed by scheduled cleanup.

## Migration registry

| Version | File | Purpose |
| ---: | --- | --- |
| 0001 | 0001_initial.sql | Base OAuth, owner, rate-limit, webhook-observation and audit schema. |
| 0002 | 0002_webhook_reliability.sql | Webhook processing attempts, leases and deduplicated audit index. |
| 0003 | 0003_telegram_admin.sql | Telegram-only admin and OAuth approval state; removes legacy browser-owner tables. |
| 0004 | 0004_callback_queries.sql | Short-lived callback-query metadata. |
| 0005 | 0005_callback_data.sql | Namespaced MCP callback payload persistence. |
| 0006 | 0006_message_archive.sql | Message archive and immutable pre-edit snapshots. |
| 0007 | 0007_message_reviews.sql | Legacy schema for browser message-review records; retained unchanged. |
| 0008 | 0008_message_edit_locks.sql | Per-message edit locks. |
| 0009 | 0009_message_file_index.sql | Reusable media file-ID index. |
| 0010 | 0010_message_review_upload_chunks.sql | Legacy schema for bounded temporary message-review uploads; retained unchanged. |
| 0011 | 0011_message_review_admin_request_marker.sql | Legacy marker for browser-requested admin decisions; status constraint unchanged. |
| 0012 | 0012_update_state.sql | OTA update state and automatic-update preference. |

The runtime migration registry in `src/db.js` reports schema version **12** and mirrors SQL migrations 0001–0012 from `migrations/`. The Worker applies pending migrations when a D1-backed route or scheduled handler calls `applyMigrations`. The public `/health` route reports the source schema constant; it does not itself run migrations or inspect the live `_migrations` table. Confirm the exact Worker and D1 identity before any manual remote operation.

## Migration policy

Never edit or delete an applied migration. Add any future schema change as the next numbered SQL file and mirror it in src/migrations.js. Keep migration files and the runtime registry aligned.
