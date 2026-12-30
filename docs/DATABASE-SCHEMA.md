# Database schema

Cloudflare D1 is the persistent database. Timestamps use integer UTC Unix seconds. Migrations are numbered and append-only. The corrective `fix/remove-browser-message-review` branch schema version is **11**. The published `v2.1.0` release remains at schema version 5; later branch migrations are not part of that immutable release.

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
| `telegram_messages` | Bounded local archive of supported webhook and MCP-observed message metadata/content |
| `telegram_message_versions` | Immutable pre-edit message snapshots retained for the archive window |
| `message_review_requests` | Legacy-only pending review records from older deployments; current code creates none |
| `telegram_message_edit_locks` | Short-lived per-message locks preventing concurrent direct edits |
| `telegram_message_files` | Index of reusable `file_id` values associated with archived messages |
| `message_review_upload_chunks` | Legacy-only temporary upload chunks from older deployments; current code writes none |

## Removed owner tables

Migration 0003 removes `owner`, `owner_sessions` and `login_attempts`. Migration 0004 adds short-lived callback-query metadata. Migration 0005 adds the `callback_data` column required to persist namespaced MCP callback payloads on databases where migration 0004 was already applied. Migration 0006 adds the bounded message archive and pre-edit snapshots. Migration 0007 created the legacy message-review request table; migration 0008 adds per-message locks now used for direct edits; migration 0009 adds a reusable media file index; migration 0010 created the legacy temporary-upload table; and migration 0011 adds the nullable legacy `admin_requested_at` marker without changing the existing request status constraint. Do not edit already-applied migrations. The old browser-based owner account system is no longer used. OAuth clients and grants are preserved during this migration.

## Message archive and legacy review compatibility

The feature branch retains messages observed through supported webhook updates and messages sent/edited through this MCP server for **30 days**. It is not complete Telegram history. The archive stores text/captions and selected structured message metadata; raw webhook request bodies and unrelated callback payloads are not retained.

Old deployments may have left `message_review_requests` rows with bounded action payloads and `message_review_upload_chunks` containing upload bytes. The current version no longer creates these records or serves browser review routes. The scheduled compatibility cleanup expires and removes leftover pending records/chunks; treat any existing data as private operational data until cleanup completes.

## Pending approvals

An OAuth request is stored for five minutes while the owner chooses Approve or Deny in Telegram. The browser polls the opaque request ID. The final callback URL is retained only with the pending-request record and is removed by bounded cleanup after expiry.

## Callback-query retention

Callback rows store the opaque callback-query ID, chat ID, user ID, message ID, timestamps and, only when it begins with `mcp:`, callback routing data up to 64 UTF-8 bytes. Other callback payloads and raw update bodies are never persisted. Do not put secrets in callback data. Unacknowledged IDs are exposed to MCP for up to 24 hours; answered or expired rows are removed by scheduled cleanup.

## Migration registry

| Version | File | Purpose |
| ---: | --- | --- |
| 0001 | `0001_initial.sql` | Base OAuth, owner, rate-limit, webhook-observation and audit schema |
| 0002 | `0002_webhook_reliability.sql` | Webhook processing attempts, leases and deduplicated audit index |
| 0003 | `0003_telegram_admin.sql` | Telegram-only admin and OAuth approval state; removes legacy browser-owner tables |
| 0004 | `0004_callback_queries.sql` | Short-lived callback-query metadata |
| 0005 | `0005_callback_data.sql` | Namespaced MCP callback payload persistence |
| 0006 | `0006_message_archive.sql` | Message archive and immutable pre-edit snapshots |
| 0007 | `0007_message_reviews.sql` | Legacy schema for browser message-review records; retained unchanged |
| 0008 | `0008_message_edit_locks.sql` | Per-message edit locks |
| 0009 | `0009_message_file_index.sql` | Reusable media file-ID index |
| 0010 | `0010_message_review_upload_chunks.sql` | Legacy schema for bounded temporary message-review uploads; retained unchanged |
| 0011 | `0011_message_review_admin_request_marker.sql` | Legacy marker for browser-requested admin decisions; status constraint unchanged |

The runtime migration registry currently reports schema version **11** on this feature branch. Confirm the exact checked-out ref before applying migrations; do not infer a production database's version from this document.

## Migration policy

Never edit an applied migration. Add the next numbered SQL file and mirror it in `src/migrations.js` for runtime migration tests.
