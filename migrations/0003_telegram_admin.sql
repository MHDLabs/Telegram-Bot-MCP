-- 0003: move owner control into the Telegram bot.
-- Existing OAuth clients and grants are preserved. Web-panel credentials and
-- sessions are no longer part of the application.
CREATE TABLE IF NOT EXISTS telegram_admin (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_pending_authorizations (
  id TEXT PRIMARY KEY,
  request_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  redirect_url TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_oauth_pending_status_expiry
  ON oauth_pending_authorizations (status, expires_at);

CREATE TABLE IF NOT EXISTS telegram_menu_actions (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  target TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

DROP TABLE IF EXISTS login_attempts;
DROP TABLE IF EXISTS owner_sessions;
DROP TABLE IF EXISTS owner;
