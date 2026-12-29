import test from "node:test";
import assert from "node:assert/strict";
import { freshDb } from "./helpers.js";
import {
  claimMessageEditLock,
  releaseMessageEditLock,
  upsertTelegramMessage,
  createMessageReviewRequest,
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
