import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TestDb, freshDb } from "./helpers.js";
import { applyMigrations, splitSqlStatements } from "../src/db.js";
import { MIGRATION_SQL, MIGRATION_2_SQL } from "../src/migrations.js";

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
    "owner",
    "owner_sessions",
    "login_attempts",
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
    "_migrations",
  ]) {
    assert.ok(names.has(expected), "missing table " + expected);
  }
  await applyMigrations(db);
  const columns = await db.prepare("PRAGMA table_info(telegram_updates)").all();
  assert.ok(columns.results.some((column) => column.name === "attempts"));
  assert.ok(columns.results.some((column) => column.name === "processing_at"));
  const versions = await db.prepare("SELECT version FROM _migrations").all();
  assert.deepEqual(versions.results.map((r) => r.version), [1, 2]);
  db.close();
});

test("runtime migration execution does not pass multi-line scripts to D1 exec", async () => {
  const db = new TestDb();
  db.exec = () => {
    throw new Error("D1 exec must not be used for migration scripts.");
  };
  await applyMigrations(db);
  const versions = await db.prepare("SELECT version FROM _migrations").all();
  assert.deepEqual(versions.results.map((r) => r.version), [1, 2]);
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

test("a second owner row is rejected", async () => {
  const db = new TestDb();
  await applyMigrations(db);
  await db
    .prepare("INSERT INTO owner (id, password_hash, created_at, updated_at) VALUES (1, 'x', 1, 1)")
    .run();
  await assert.rejects(
    db
      .prepare("INSERT INTO owner (id, password_hash, created_at, updated_at) VALUES (1, 'y', 1, 1)")
      .run(),
  );
  db.close();
});
