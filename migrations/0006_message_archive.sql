-- 0006: bounded message archive and immutable pre-edit snapshots.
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
  ON telegram_message_versions (expires_at);
