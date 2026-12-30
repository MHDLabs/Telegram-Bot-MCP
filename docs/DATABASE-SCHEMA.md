# Database schema

Cloudflare D1 is the persistent database. Timestamps use integer UTC Unix seconds. Migrations are numbered and append-only. The `feat/message-archive-review-ui` branch schema version is **11**. The published `v2.1.0` release remains at schema version 5; later branch migrations are not part of that immutable release.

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
| `message_review_requests` | Short-lived, one-time approval requests for message writes |
| `telegram_message_edit_locks` | Per-message locks preventing concurrent approval of conflicting edits |
| `telegram_message_files` | Index of reusable `file_id` values associated with archived messages |
| `message_review_upload_chunks` | Temporary upload bytes stored as bounded chunks during the review window |

## Removed owner tables

Migration 0003 removes `owner`, `owner_sessions` and `login_attempts`. Migration 0004 adds short-lived callback-query metadata. Migration 0005 adds the `callback_data` column required to persist namespaced MCP callback payloads on databases where migration 0004 was already applied. Migrations 0006–0010 add the bounded message archive and pre-edit snapshots, short-lived message-review requests, per-message edit locks, a reusable media file index, and chunked temporary upload storage. Migration 0011 adds the nullable `admin_requested_at` marker used to record a browser-requested decision without changing the existing review request status constraint. Do not edit already-applied migrations. The old browser-based owner account system is no longer used. OAuth clients and grants are preserved during this migration.

## Message archive and review data

The feature branch retains messages observed through supported webhook updates and messages sent/edited through this MCP server for **30 days**. It is not complete Telegram history. The archive stores text/captions and selected structured message metadata; raw webhook request bodies and unrelated callback payloads are not retained.

Message-review rows contain approval state and a bounded action payload. Upload bodies are stored separately in `message_review_upload_chunks` in chunks to avoid oversized D1 row values. They are temporary, bound to the review token hash and removed with expired/rejected/finished review data by the existing cleanup paths. Treat this content as private operational data.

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
| 0007 | `0007_message_reviews.sql` | One-time browser review capabilities for message writes |
| 0008 | `0008_message_edit_locks.sql` | Per-message edit locks |
| 0009 | `0009_message_file_index.sql` | Reusable media file-ID index |
| 0010 | `0010_message_review_upload_chunks.sql` | Chunked temporary message-review upload storage |
| 0011 | `0011_message_review_admin_request_marker.sql` | Nullable marker for a browser-requested admin decision; review status constraint unchanged |

The runtime migration registry currently reports schema version **11** on this feature branch. Confirm the exact checked-out ref before applying migrations; do not infer a production database's version from this document.

## Migration policy

Never edit an applied migration. Add the next numbered SQL file and mirror it in `src/migrations.js` for runtime migration tests.
