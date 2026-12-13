-- 0002: recoverable webhook processing and idempotent webhook audit.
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
