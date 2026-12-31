export const MIGRATION_SQL = `-- 0001: Initial schema. D1 is the source of truth.
-- Raw session, access, refresh, and authorization-code values are never
-- stored here; only SHA-256 hashes are stored. The Telegram bot token,
-- bootstrap secret, recovery secret, and webhook secret are Worker secrets
-- and must never be stored in D1.
-- Timestamps are integer UTC Unix seconds.

CREATE TABLE IF NOT EXISTS _migrations (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS owner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  setup_complete INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS owner_sessions (
  token_hash TEXT PRIMARY KEY,
  csrf_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  absolute_expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_owner_sessions_expiry ON owner_sessions (idle_expires_at, absolute_expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash TEXT NOT NULL,
  attempted_at INTEGER NOT NULL,
  succeeded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip_time ON login_attempts (ip_hash, attempted_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  display_name TEXT,
  redirect_uris TEXT NOT NULL,
  client_type TEXT NOT NULL DEFAULT 'public',
  secret_hash TEXT,
  cimd_url TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE TABLE IF NOT EXISTS oauth_grants (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients (client_id),
  scopes TEXT NOT NULL,
  resource TEXT NOT NULL,
  consented_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_oauth_grants_client ON oauth_grants (client_id, revoked_at);

CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients (client_id),
  grant_id TEXT REFERENCES oauth_grants (id),
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL,
  resource TEXT NOT NULL,
  scopes TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_oauth_codes_expiry ON oauth_authorization_codes (expires_at);

CREATE TABLE IF NOT EXISTS oauth_access_tokens (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES oauth_grants (id),
  client_id TEXT NOT NULL REFERENCES oauth_clients (client_id),
  audience TEXT NOT NULL,
  scopes TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_oauth_access_expiry ON oauth_access_tokens (expires_at);

CREATE TABLE IF NOT EXISTS oauth_refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES oauth_grants (id),
  client_id TEXT NOT NULL REFERENCES oauth_clients (client_id),
  family_id TEXT NOT NULL,
  audience TEXT NOT NULL,
  scopes TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  replaced_by_hash TEXT,
  reused_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_oauth_refresh_family ON oauth_refresh_tokens (family_id);
CREATE INDEX IF NOT EXISTS idx_oauth_refresh_expiry ON oauth_refresh_tokens (expires_at);

CREATE TABLE IF NOT EXISTS telegram_updates (
  update_id INTEGER PRIMARY KEY,
  update_type TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  processed_at INTEGER,
  status TEXT NOT NULL,
  chat_id TEXT,
  user_id TEXT,
  source TEXT NOT NULL DEFAULT 'webhook'
);
CREATE INDEX IF NOT EXISTS idx_telegram_updates_status ON telegram_updates (status, received_at);

CREATE TABLE IF NOT EXISTS telegram_chats (
  chat_id TEXT PRIMARY KEY,
  type TEXT,
  title TEXT,
  username TEXT,
  source TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_contacts (
  user_id TEXT PRIMARY KEY,
  first_name TEXT,
  last_name TEXT,
  username TEXT,
  source TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  target TEXT,
  outcome TEXT NOT NULL,
  metadata TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_events_time ON audit_events (created_at);
`;

export const MIGRATION_2_SQL = `-- 0002: recoverable webhook processing and idempotent webhook audit.
ALTER TABLE telegram_updates ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE telegram_updates ADD COLUMN processing_at INTEGER;
DELETE FROM audit_events
WHERE event_type = 'telegram.update_received'
  AND id NOT IN (
    SELECT MIN(id) FROM audit_events
    WHERE event_type = 'telegram.update_received'
    GROUP BY event_type, target
  );
CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_audit_update
  ON audit_events (event_type, target)
  WHERE event_type = 'telegram.update_received';
`;

export const MIGRATION_3_SQL = "-- 0003: move owner control into the Telegram bot.\n-- Existing OAuth clients and grants are preserved. Web-panel credentials and\n-- sessions are no longer part of the application.\nCREATE TABLE IF NOT EXISTS telegram_admin (\n  id INTEGER PRIMARY KEY CHECK (id = 1),\n  chat_id TEXT NOT NULL,\n  user_id TEXT NOT NULL,\n  created_at INTEGER NOT NULL\n);\n\nCREATE TABLE IF NOT EXISTS oauth_pending_authorizations (\n  id TEXT PRIMARY KEY,\n  request_json TEXT NOT NULL,\n  status TEXT NOT NULL DEFAULT 'pending',\n  redirect_url TEXT,\n  created_at INTEGER NOT NULL,\n  expires_at INTEGER NOT NULL,\n  resolved_at INTEGER\n);\nCREATE INDEX IF NOT EXISTS idx_oauth_pending_status_expiry\n  ON oauth_pending_authorizations (status, expires_at);\n\nCREATE TABLE IF NOT EXISTS telegram_menu_actions (\n  id TEXT PRIMARY KEY,\n  action TEXT NOT NULL,\n  target TEXT,\n  created_at INTEGER NOT NULL,\n  expires_at INTEGER NOT NULL\n);\n\nDROP TABLE IF EXISTS login_attempts;\nDROP TABLE IF EXISTS owner_sessions;\nDROP TABLE IF EXISTS owner;\n";

export const MIGRATION_4_SQL = `-- 0004: retain short-lived callback-query metadata for MCP callbacks.
CREATE TABLE IF NOT EXISTS telegram_callback_queries (
  callback_query_id TEXT PRIMARY KEY,
  chat_id TEXT,
  user_id TEXT,
  message_id INTEGER,
  received_at INTEGER NOT NULL,
  answered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_callback_queries_pending
  ON telegram_callback_queries (answered_at, received_at);
`;

export const MIGRATION_5_SQL = `-- 0005: persist namespaced callback payloads for MCP callback routing.
ALTER TABLE telegram_callback_queries ADD COLUMN callback_data TEXT;
`;


export const MIGRATION_6_SQL = `-- 0006: bounded message archive and immutable pre-edit snapshots.
CREATE TABLE IF NOT EXISTS telegram_messages (
  chat_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  chat_type TEXT,
  message_date INTEGER,
  edit_date INTEGER,
  from_user_id TEXT,
  text TEXT,
  caption TEXT,
  content_json TEXT NOT NULL,
  file_id TEXT,
  file_unique_id TEXT,
  media_type TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_telegram_messages_file_id
  ON telegram_messages (file_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_telegram_messages_chat_date
  ON telegram_messages (chat_id, message_date DESC);
CREATE INDEX IF NOT EXISTS idx_telegram_messages_expiry
  ON telegram_messages (expires_at);
CREATE TABLE IF NOT EXISTS telegram_message_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  content_json TEXT NOT NULL,
  snapshot_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE (chat_id, message_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_message_versions_message
  ON telegram_message_versions (chat_id, message_id, revision DESC);
CREATE INDEX IF NOT EXISTS idx_message_versions_expiry
  ON telegram_message_versions (expires_at);`;


export const MIGRATION_7_SQL = `-- 0007: short-lived, one-time browser approval capabilities for message writes.
CREATE TABLE IF NOT EXISTS message_review_requests (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL,
  required_scope TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'approved', 'rejected', 'changes_requested', 'failed', 'expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  feedback TEXT,
  result_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_message_review_status_expiry
  ON message_review_requests (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_message_review_grant
  ON message_review_requests (grant_id, created_at DESC);`;


export const MIGRATION_8_SQL = `-- 0008: short-lived per-message edit locks prevent concurrent approvals.
CREATE TABLE IF NOT EXISTS telegram_message_edit_locks (
  chat_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  grant_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_message_edit_locks_expiry
  ON telegram_message_edit_locks (expires_at);`;

export const MIGRATION_9_SQL = `-- 0009: index every Telegram media file_id associated with an archived message.
CREATE TABLE IF NOT EXISTS telegram_message_files (
  chat_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  file_id TEXT NOT NULL,
  file_unique_id TEXT,
  media_type TEXT,
  ordinal INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id, file_id)
);
CREATE INDEX IF NOT EXISTS idx_message_files_file_id
  ON telegram_message_files (file_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_files_message
  ON telegram_message_files (chat_id, message_id, ordinal);
INSERT OR IGNORE INTO telegram_message_files
  (chat_id, message_id, file_id, file_unique_id, media_type, ordinal, created_at)
SELECT chat_id, message_id, file_id, file_unique_id, media_type, 0, updated_at
FROM telegram_messages
WHERE file_id IS NOT NULL AND file_id <> '';`;

export const MIGRATION_10_SQL = `-- 0010: store review upload bytes in bounded chunks instead of the request JSON row.
CREATE TABLE IF NOT EXISTS message_review_upload_chunks (
  token_hash TEXT NOT NULL,
  upload_index INTEGER NOT NULL CHECK (upload_index >= 0),
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  content_base64 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (token_hash, upload_index, chunk_index)
);`;

export const MIGRATION_11_SQL = `-- 0011: record that a browser review request has been handed to the registered Telegram admin.
ALTER TABLE message_review_requests ADD COLUMN admin_requested_at INTEGER;`;

export const MIGRATION_12_SQL = `-- 0012: OTA update state for the self-service platform.
-- One row (id = 1). No secrets are stored here; the Cloudflare API token
-- stays a Worker secret. Timestamps are integer UTC Unix seconds.
CREATE TABLE IF NOT EXISTS update_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_update INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER,
  latest_version TEXT,
  notified_version TEXT,
  last_result TEXT,
  last_error TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0
);`;
