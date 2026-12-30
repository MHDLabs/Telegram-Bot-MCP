import test from "node:test";
import assert from "node:assert/strict";
import { freshDb } from "./helpers.js";
import {
  claimMessageEditLock,
  releaseMessageEditLock,
  upsertTelegramMessage,
  findTelegramMessageByFileId,
  listTelegramMessageVersions,
  createMessageReviewRequest,
  finishMessageReviewRequest,
  cleanupExpiredMessageReviewUploads,
  cleanupExpired,
  deleteObservedData,
} from "../src/store.js";

test("message edit locks are exclusive, owner-bound and recover after expiry", async () => {
  const db = await freshDb();
  assert.equal(await claimMessageEditLock(db, "-1001", 42, "token-a", "grant-a", 100, 120), true);
  assert.equal(await claimMessageEditLock(db, "-1001", 42, "token-b", "grant-b", 101), false);
  assert.equal(await releaseMessageEditLock(db, "-1001", 42, "token-b"), false);
  assert.equal(await releaseMessageEditLock(db, "-1001", 42, "token-a"), true);
  assert.equal(await claimMessageEditLock(db, "-1001", 42, "token-b", "grant-b", 102, 120), true);
  assert.equal(await claimMessageEditLock(db, "-1001", 42, "token-c", "grant-c", 223, 120), true);
  assert.equal(await releaseMessageEditLock(db, "-1001", 42, "token-b"), false);
  assert.equal(await releaseMessageEditLock(db, "-1001", 42, "token-c"), true);
  db.close();
});

test("observed-data cleanup removes archive, media index, locks and pending reviews", async () => {
  const db = await freshDb();
  const original = {
    chat_id: "-1002",
    message_id: 7,
    chat_type: "supergroup",
    message_date: 100,
    text: "original",
    content: {
      text: "original",
      media_items: [
        { type: "photo", file_id: "photo-one", file_unique_id: "photo-unique" },
        { type: "document", file_id: "document-one", file_unique_id: "document-unique" },
      ],
    },
    file_id: "photo-one",
    media_type: "photo",
  };
  await upsertTelegramMessage(db, original, 100);
  await upsertTelegramMessage(db, {
    ...original,
    text: "edited",
    content: { ...original.content, text: "edited" },
  }, 101);
  assert.equal(await claimMessageEditLock(db, "-1002", 7, "lock-token", "grant", 101), true);
  await createMessageReviewRequest(db, {
    tokenHash: "review-token-hash",
    grantId: "grant",
    requiredScope: "telegram:send",
    action: "send_message",
    payload: { method: "sendMessage", payload: { chat_id: "-1002", text: "pending" } },
    createdAt: 101,
    expiresAt: 1000,
  });

  await deleteObservedData(db);

  for (const table of [
    "telegram_messages",
    "telegram_message_versions",
    "telegram_message_files",
    "telegram_message_edit_locks",
    "message_review_requests",
  ]) {
    const row = await db.prepare("SELECT COUNT(*) AS n FROM " + table).first();
    assert.equal(row.n, 0, table + " should be empty");
  }
  db.close();
});

 
test("Rich Message nested block media file IDs are retained in the archive index", async () => {
  const db = await freshDb();
  const now = Math.floor(Date.now() / 1000);
  const content = { rich_message: { blocks: [
    { type: "photo", photo: [
      { file_id:"rich-photo-small",file_unique_id:"rich-photo-small-unique" },
      { file_id:"rich-photo-large",file_unique_id:"rich-photo-large-unique" },
    ] },
    { type:"list",items:[{label:"Voice",blocks:[
      {type:"voice_note",voice_note:{file_id:"rich-voice-note",file_unique_id:"rich-voice-note-unique"}},
    ]}] },
    { type:"audio",audio:{file_id:"rich-audio",file_unique_id:"rich-audio-unique"} },
  ] } };
  await upsertTelegramMessage(db,{chat_id:"-1008",message_id:18,chat_type:"supergroup",message_date:now,content},now);
  for (const fileId of ["rich-photo-small","rich-photo-large","rich-voice-note","rich-audio"]) {
    assert.equal((await findTelegramMessageByFileId(db,fileId))?.message_id,18,fileId);
  }
  const indexed=await db.prepare("SELECT file_id, media_type FROM telegram_message_files WHERE chat_id = ? AND message_id = ? ORDER BY file_id").bind("-1008",18).all();
  assert.deepEqual(indexed.results.map((row) => ({
    file_id: row.file_id,
    media_type: row.media_type,
  })),[
    {file_id:"rich-audio",media_type:"audio"},
    {file_id:"rich-photo-large",media_type:"photo"},
    {file_id:"rich-photo-small",media_type:"photo"},
    {file_id:"rich-voice-note",media_type:"voice_note"},
  ]);
  db.close();
});

test("message media history keeps every file_id across edits and media removal", async () => {
  const db = await freshDb();
  const now = Math.floor(Date.now() / 1000);
  const base = {
    chat_id: "-1003",
    message_id: 8,
    chat_type: "supergroup",
    message_date: now,
    text: "original",
    content: {
      text: "original",
      media_items: [{ type: "photo", file_id: "old-file-id", file_unique_id: "old-unique" }],
    },
    file_id: "old-file-id",
    file_unique_id: "old-unique",
    media_type: "photo",
  };

  await upsertTelegramMessage(db, base, now);
  assert.equal((await findTelegramMessageByFileId(db, "old-file-id"))?.message_id, 8);

  await upsertTelegramMessage(db, {
    ...base,
    text: "edited with new file",
    content: {
      text: "edited with new file",
      media_items: [{ type: "document", file_id: "new-file-id", file_unique_id: "new-unique" }],
    },
    file_id: "new-file-id",
    file_unique_id: "new-unique",
    media_type: "document",
  }, now + 1);

  assert.equal((await findTelegramMessageByFileId(db, "old-file-id"))?.message_id, 8);
  assert.equal((await findTelegramMessageByFileId(db, "new-file-id"))?.message_id, 8);

  await upsertTelegramMessage(db, {
    ...base,
    text: "edited without media",
    content: { text: "edited without media", media_items: [] },
    file_id: null,
    file_unique_id: null,
    media_type: null,
  }, now + 2);

  assert.equal((await findTelegramMessageByFileId(db, "old-file-id"))?.message_id, 8);
  assert.equal((await findTelegramMessageByFileId(db, "new-file-id"))?.message_id, 8);
  const indexRows = await db.prepare(
    "SELECT file_id FROM telegram_message_files WHERE chat_id = ? AND message_id = ? ORDER BY file_id",
  ).bind("-1003", 8).all();
  assert.deepEqual(indexRows.results.map((item) => item.file_id), ["new-file-id", "old-file-id"]);
  db.close();
});

test("expired message revisions are excluded even before scheduled row cleanup", async () => {
  const db = await freshDb();
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(
    "INSERT INTO telegram_message_versions (chat_id, message_id, revision, content_json, snapshot_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind("-1004", 9, 1, JSON.stringify({ text: "expired" }), now - 60, now - 1).run();
  await db.prepare(
    "INSERT INTO telegram_message_versions (chat_id, message_id, revision, content_json, snapshot_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind("-1004", 9, 2, JSON.stringify({ text: "current" }), now, now + 60).run();

  const versions = await listTelegramMessageVersions(db, "-1004", 9, 20, now);
  assert.deepEqual(versions.map((item) => item.revision), [2]);
  db.close();
});

test("review upload chunks are deleted atomically at final decision", async () => {
  const db = await freshDb();
  const now = Math.floor(Date.now() / 1000);
  await createMessageReviewRequest(db, {
    tokenHash: "terminal-review-token",
    grantId: "grant",
    requiredScope: "telegram:send",
    action: "upload_document",
    payload: { telegram: { uploads: [{ field: "document", chunk_count: 1 }] } },
    createdAt: now,
    expiresAt: now + 1200,
    uploadChunks: [{ uploadIndex: 0, chunkIndex: 0, contentBase64: "AQID" }],
  });

  const before = await db.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("terminal-review-token").first();
  assert.equal(before.n, 1);

  assert.equal(await finishMessageReviewRequest(db, "terminal-review-token", "rejected", now + 1), true);

  const after = await db.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("terminal-review-token").first();
  assert.equal(after.n, 0);

  const request = await db.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("terminal-review-token").first();
  assert.equal(request.status, "rejected");
  db.close();
});

test("general retention preserves in-flight reviews until the processing lease expires", async () => {
  const db = await freshDb();
  const now = Math.floor(Date.now() / 1000);
  await createMessageReviewRequest(db, {
    tokenHash: "in-flight-review-token",
    grantId: "grant",
    requiredScope: "telegram:send",
    action: "upload_document",
    payload: { telegram: { uploads: [{ field: "document", chunk_count: 1 }] } },
    createdAt: now - 1800,
    expiresAt: now - 600,
    uploadChunks: [{ uploadIndex: 0, chunkIndex: 0, contentBase64: "AQID" }],
  });
  await db.prepare(
    "UPDATE message_review_requests SET status = 'processing', decided_at = ? WHERE token_hash = ?",
  ).bind(now - 60, "in-flight-review-token").run();

  await cleanupExpired(db, now);
  const processing = await db.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("in-flight-review-token").first();
  const chunks = await db.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("in-flight-review-token").first();
  assert.equal(processing.status, "processing");
  assert.equal(chunks.n, 1);

  await cleanupExpiredMessageReviewUploads(db, now + 1801);
  const expired = await db.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("in-flight-review-token").first();
  const cleanedChunks = await db.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("in-flight-review-token").first();
  assert.equal(expired.status, "failed");
  assert.equal(cleanedChunks.n, 0);
  db.close();
});

test("scheduled review cleanup expires abandoned pending uploads and preserves active ones", async () => {
  const db = await freshDb();
  const now = Math.floor(Date.now() / 1000);
  const create = (tokenHash, expiresAt) => createMessageReviewRequest(db, {
    tokenHash,
    grantId: "grant",
    requiredScope: "telegram:send",
    action: "upload_document",
    payload: { telegram: { uploads: [{ field: "document", chunk_count: 1 }] } },
    createdAt: now - 1800,
    expiresAt,
    uploadChunks: [{ uploadIndex: 0, chunkIndex: 0, contentBase64: "AQID" }],
  });
  await create("expired-pending", now - 1);
  await create("active-pending", now + 600);

  const removed = await cleanupExpiredMessageReviewUploads(db, now);
  assert.equal(removed, 1);

  const expired = await db.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("expired-pending").first();
  assert.equal(expired.status, "expired");

  const expiredChunks = await db.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("expired-pending").first();
  assert.equal(expiredChunks.n, 0);

  const active = await db.prepare(
    "SELECT status FROM message_review_requests WHERE token_hash = ?",
  ).bind("active-pending").first();
  assert.equal(active.status, "pending");
  const activeChunks = await db.prepare(
    "SELECT COUNT(*) AS n FROM message_review_upload_chunks WHERE token_hash = ?",
  ).bind("active-pending").first();
  assert.equal(activeChunks.n, 1);
  db.close();
});
