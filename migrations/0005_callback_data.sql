-- 0005: persist namespaced callback payloads for MCP callback routing.
ALTER TABLE telegram_callback_queries ADD COLUMN callback_data TEXT;
