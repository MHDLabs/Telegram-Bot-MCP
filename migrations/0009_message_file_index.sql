-- 0009: index every Telegram media file_id associated with an archived message.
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
WHERE file_id IS NOT NULL AND file_id <> '';
