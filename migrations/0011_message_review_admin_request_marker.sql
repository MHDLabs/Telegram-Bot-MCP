-- 0011: record that a browser review request has been handed to the registered Telegram admin.
ALTER TABLE message_review_requests ADD COLUMN admin_requested_at INTEGER;
