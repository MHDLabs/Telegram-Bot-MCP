-- 0004: retain short-lived callback-query metadata for MCP callbacks.
CREATE TABLE IF NOT EXISTS telegram_callback_queries (
  callback_query_id TEXT PRIMARY KEY,
  chat_id TEXT,
  user_id TEXT,
  message_id INTEGER,
  callback_data TEXT,
  received_at INTEGER NOT NULL,
  answered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_callback_queries_pending
  ON telegram_callback_queries (answered_at, received_at);
