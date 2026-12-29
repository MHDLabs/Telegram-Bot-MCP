-- 0007: short-lived, one-time browser approval capabilities for message writes.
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
  ON message_review_requests (grant_id, created_at DESC);
