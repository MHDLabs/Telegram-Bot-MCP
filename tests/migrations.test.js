import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TestDb, freshDb } from "./helpers.js";
import { applyMigrations, splitSqlStatements, SCHEMA_VERSION } from "../src/db.js";
import { MIGRATION_SQL, MIGRATION_2_SQL, MIGRATION_3_SQL, MIGRATION_4_SQL, MIGRATION_5_SQL, MIGRATION_6_SQL, MIGRATION_7_SQL, MIGRATION_8_SQL, MIGRATION_9_SQL, MIGRATION_10_SQL, MIGRATION_11_SQL, MIGRATION_12_SQL } from "../src/migrations.js";

const here = path.dirname(fileURLToPath(import.meta.url));

test("migration SQL splitter ignores comments and semicolons inside quoted values", () => {
  const sql = [
    "-- a comment with a semicolon; it is not a statement",
    "CREATE TABLE sample (value TEXT DEFAULT 'alpha;beta'); /* another ; comment */",
    "INSERT INTO sample (value) VALUES ('-- not a comment; still text');",
  ].join("\n");
  const statements = splitSqlStatements(sql);
  assert.equal(statements.length, 2);
  assert.match(statements[0], /^CREATE TABLE sample/u);
  assert.match(statements[1], /'-- not a comment; still text'/u);
});

test("migration SQL rejects unterminated quotes and block comments", () => {
  assert.throws(() => splitSqlStatements("SELECT 'unfinished"), /unterminated quoted/u);
  assert.throws(() => splitSqlStatements("SELECT 1 /* unfinished"), /unterminated block comment/u);
});

test("migrations apply to a fresh database and are idempotent", async () => {
  const db = await freshDb();
  const tables = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all();
  const names = new Set(tables.results.map((r) => r.name));
  for (const expected of [
    "telegram_admin",
    "oauth_pending_authorizations",
    "telegram_menu_actions",
    "telegram_callback_queries",
    "rate_limits",
    "oauth_clients",
    "oauth_grants",
    "oauth_authorization_codes",
    "oauth_access_tokens",
    "oauth_refresh_tokens",
    "telegram_updates",
    "telegram_chats",
    "telegram_contacts",
    "audit_events",
    "telegram_messages",
    "telegram_message_versions",
    "message_review_requests",
    "telegram_message_edit_locks",
    "telegram_message_files",
    "message_review_upload_chunks",
    "update_state",
    "_migrations",
  ]) {
    assert.ok(names.has(expected), "missing table " + expected);
  }
  await applyMigrations(db);
  const columns = await db.prepare("PRAGMA table_info(telegram_updates)").all();
  assert.ok(columns.results.some((column) => column.name === "attempts"));
  assert.ok(columns.results.some((column) => column.name === "processing_at"));
  const reviewColumns = await db.prepare("PRAGMA table_info(message_review_requests)").all();
  assert.ok(reviewColumns.results.some((column) => column.name === "admin_requested_at"));
  const versions = await db.prepare("SELECT version FROM _migrations ORDER BY version").all();
  assert.deepEqual(versions.results.map((r) => r.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(names.has("owner"), false);
  assert.equal(names.has("owner_sessions"), false);
  assert.equal(names.has("login_attempts"), false);
  db.close();
});

test("migration 5 upgrades an existing v4 callback table without losing rows", async () => {
  const db = new TestDb();
  db.exec(`
    CREATE TABLE _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO _migrations (version, applied_at) VALUES
      (1, 1), (2, 2), (3, 3), (4, 4);
    CREATE TABLE telegram_callback_queries (
      callback_query_id TEXT PRIMARY KEY,
      chat_id TEXT,
      user_id TEXT,
      message_id INTEGER,
      received_at INTEGER NOT NULL,
      answered_at INTEGER
    );
    INSERT INTO telegram_callback_queries
      (callback_query_id, chat_id, user_id, message_id, received_at)
    VALUES ('existing-callback', '123', '44', 7, 100);
  `);

  await applyMigrations(db);

  const row = await db.prepare(
    "SELECT callback_query_id, chat_id, user_id, message_id, callback_data FROM telegram_callback_queries WHERE callback_query_id = ?",
  ).bind("existing-callback").first();
  assert.deepEqual({ ...row }, {
    callback_query_id: "existing-callback",
    chat_id: "123",
    user_id: "44",
    message_id: 7,
    callback_data: null,
  });
  const versions = await db.prepare("SELECT version FROM _migrations ORDER BY version").all();
  assert.deepEqual(versions.results.map((item) => item.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  db.close();
});

test("runtime migration execution does not pass multi-line scripts to D1 exec", async () => {
  const db = new TestDb();
  db.exec = () => {
    throw new Error("D1 exec must not be used for migration scripts.");
  };
  await applyMigrations(db);
  const versions = await db.prepare("SELECT version FROM _migrations").all();
  assert.deepEqual(versions.results.map((r) => r.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  db.close();
});

test("bundled migration SQL matches migrations/0001_initial.sql", () => {
  const onDisk = fs.readFileSync(
    path.join(here, "..", "migrations", "0001_initial.sql"),
    "utf8",
  );
  assert.equal(MIGRATION_SQL, onDisk);
  const migration2OnDisk = fs.readFileSync(
    path.join(here, "..", "migrations", "0002_webhook_reliability.sql"),
    "utf8",
  );
  assert.equal(MIGRATION_2_SQL, migration2OnDisk);
});

test("bundled migration 3 matches migrations/0003_telegram_admin.sql", () => {
  const onDisk = fs.readFileSync(
    path.join(here, "..", "migrations", "0003_telegram_admin.sql"),
    "utf8",
  );
  assert.equal(MIGRATION_3_SQL, onDisk);
});

test("update_id uniqueness enforces webhook deduplication at the database level", async () => {
  const db = await freshDb();
  await db
    .prepare(
      "INSERT INTO telegram_updates (update_id, update_type, received_at, status) VALUES (7, 'message', 100, 'processed')",
    )
    .run();
  await assert.rejects(
    db
      .prepare(
        "INSERT INTO telegram_updates (update_id, update_type, received_at, status) VALUES (7, 'message', 101, 'processed')",
      )
      .run(),
  );
  db.close();
});


test("bundled migration 4 matches migrations/0004_callback_queries.sql", () => {
  const onDisk = fs.readFileSync(
    path.join(here, "..", "migrations", "0004_callback_queries.sql"),
    "utf8",
  );
  assert.equal(MIGRATION_4_SQL, onDisk);
});

test("bundled migration 5 matches migrations/0005_callback_data.sql", () => {
  const onDisk = fs.readFileSync(
    path.join(here, "..", "migrations", "0005_callback_data.sql"),
    "utf8",
  );
  assert.equal(MIGRATION_5_SQL, onDisk);
});


test("schema version and bundled migrations include archive locks and media index", () => {
  assert.equal(SCHEMA_VERSION, 12);
  for (const [filename, bundled] of [
    ["0006_message_archive.sql", MIGRATION_6_SQL],
    ["0007_message_reviews.sql", MIGRATION_7_SQL],
    ["0008_message_edit_locks.sql", MIGRATION_8_SQL],
    ["0009_message_file_index.sql", MIGRATION_9_SQL],
    ["0010_message_review_upload_chunks.sql", MIGRATION_10_SQL],
    ["0011_message_review_admin_request_marker.sql", MIGRATION_11_SQL],
  ]) {
    const onDisk = fs.readFileSync(path.join(here, "..", "migrations", filename), "utf8");
    assert.equal(bundled.trimEnd(), onDisk.trimEnd(), filename + " must match its bundled SQL");
  }
});

test("bundled migration 12 matches migrations/0012_update_state.sql", () => {
  const onDisk = fs.readFileSync(
    path.join(here, "..", "migrations", "0012_update_state.sql"), "utf8");
  assert.equal(MIGRATION_12_SQL.trimEnd(), onDisk.trimEnd());
});
