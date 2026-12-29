-- 0008: short-lived per-message edit locks prevent concurrent approvals.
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
  ON telegram_message_edit_locks (expires_at);
