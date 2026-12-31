-- 0012: OTA update state for the self-service platform.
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
);
