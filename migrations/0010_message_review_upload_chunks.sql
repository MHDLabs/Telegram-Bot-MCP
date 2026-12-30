-- 0010: store review upload bytes in bounded chunks instead of the request JSON row.
CREATE TABLE IF NOT EXISTS message_review_upload_chunks (
  token_hash TEXT NOT NULL,
  upload_index INTEGER NOT NULL CHECK (upload_index >= 0),
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  content_base64 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (token_hash, upload_index, chunk_index)
);
