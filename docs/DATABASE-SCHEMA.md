# Database schema

## Principles

Cloudflare D1 is the persistent source of truth. Use versioned SQL migrations committed to the repository. Do not add KV, R2, Queues or Durable Objects without a documented requirement and owner approval.

Use integer UTC Unix timestamps or a single consistent ISO-8601 UTC representation; choose one convention and apply it to every table. Prefer integer Unix seconds for indexed expiry comparisons. Enable foreign keys and define indexes for every lookup and cleanup path.

Never store the Telegram bot token, raw session token, raw access token or raw refresh token in D1.

## Initial logical tables

The exact SQL names may follow the existing code style, but the schema must cover these records:

| Table | Required purpose and fields |
| --- | --- |
| `owner` | Single owner ID, password verifier, created/updated timestamps, setup-complete state |
| `owner_sessions` | Session token hash, created/last-seen/idle-expiry/absolute-expiry, revoked timestamp |
| `oauth_clients` | Client ID, display name, exact redirect URI set, client type, created/updated/last-used timestamps |
| `oauth_authorization_codes` | Code hash, client ID, redirect URI, PKCE challenge, resource, approved scopes, expiry, consumed timestamp |
| `oauth_grants` | Grant ID, client ID, scopes, consent timestamp, revoked timestamp |
| `oauth_access_tokens` | Token hash, grant/client IDs, audience, scopes, issued/expiry/revocation timestamps |
| `oauth_refresh_tokens` | Token hash, grant/client IDs, family ID, rotation/reuse metadata, expiry and revocation |
| `telegram_updates` | Telegram update ID, update type, received/processed timestamps, bounded payload or normalized fields, processing status |
| `telegram_chats` | Chat ID, type, title/username when observed, source, first/last-seen timestamps |
| `telegram_contacts` | User ID and only supported observed profile fields, source and first/last-seen timestamps |
| `audit_events` | Event type, actor category/ID, target, timestamp, outcome and redacted metadata |

Do not create a speculative messages archive. Store message content only if a concrete feature requires it, the owner can understand the privacy impact, and retention/deletion behavior is defined.

## Constraints and indexes

- Enforce one owner row.
- Enforce unique hashes for session and OAuth tokens.
- Enforce unique Telegram update IDs for deduplication.
- Enforce foreign keys from codes/tokens/grants to clients and grants.
- Index session expiry, authorization-code expiry, token expiry, grant/client lookups, update processing status and audit chronology.
- Use transactions for one-time setup, code consumption, refresh rotation and grant revocation.
- Delete expired transient records with bounded cleanup jobs.
- Keep audit retention bounded and configurable only where necessary.

## Migration policy

- Migrations are append-only and numbered.
- Never edit a migration that may have been applied to a deployed database.
- Every migration must have a test against a fresh database and an upgrade path from the previous schema.
- Back up D1 before destructive schema changes.
- Deploy additive schema changes before code that depends on them.
- Document rollback limitations; do not promise rollback where data transformations are irreversible.

## Data lifecycle

Document purpose, collection source, retention and deletion for every table. Provide owner controls to revoke clients, clear observed metadata and delete event history. Deleting a client or grant must revoke its active tokens and authorization codes. Telegram updates are observations, not a complete record of Telegram activity.
