// D1 access and migrations. Storage code uses only the D1 prepared-
// statement interface (prepare/bind/first/all/run), so the same code runs
// against a real D1 binding in Workers and the node:sqlite test adapter.
// The canonical SQL also lives in migrations/0001_initial.sql for
// `wrangler d1 migrations apply`; tests assert the two copies stay in sync.
import { MIGRATION_SQL, MIGRATION_2_SQL, MIGRATION_3_SQL, MIGRATION_4_SQL, MIGRATION_5_SQL, MIGRATION_6_SQL, MIGRATION_7_SQL, MIGRATION_8_SQL, MIGRATION_9_SQL, MIGRATION_10_SQL, MIGRATION_11_SQL, MIGRATION_12_SQL } from "./migrations.js";

export const SCHEMA_VERSION = 12;

const MIGRATIONS = [
  { version: 1, sql: MIGRATION_SQL },
  { version: 2, sql: MIGRATION_2_SQL },
  { version: 3, sql: MIGRATION_3_SQL },
  { version: 4, sql: MIGRATION_4_SQL },
  { version: 5, sql: MIGRATION_5_SQL },
  { version: 6, sql: MIGRATION_6_SQL },
  { version: 7, sql: MIGRATION_7_SQL },
  { version: 8, sql: MIGRATION_8_SQL },
  { version: 9, sql: MIGRATION_9_SQL },
  { version: 10, sql: MIGRATION_10_SQL },
  { version: 11, sql: MIGRATION_11_SQL },
  { version: 12, sql: MIGRATION_12_SQL },
];

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

// D1's exec() splits multi-line scripts in a way that can submit comment-
// only lines or partial SQL statements. Parse the migration into individual
// SQLite statements and execute each through prepare().run() instead.
// Quoted strings/identifiers and both SQL comment forms are handled so a
// semicolon inside a value or comment never splits a statement.
export function splitSqlStatements(sql) {
  if (typeof sql !== "string") {
    throw new TypeError("Migration SQL must be a string.");
  }

  const statements = [];
  let statement = "";
  let quote = null;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    const next = sql[i + 1];

    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
        statement += " ";
      }
      continue;
    }

    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        statement += " ";
        i += 1;
      }
      continue;
    }

    if (quote !== null) {
      statement += char;
      const closing = quote === "[" ? "]" : quote;
      if (char === closing) {
        if (next === closing && quote !== "[") {
          statement += next;
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }

    if (char === "-" && next === "-") {
      lineComment = true;
      i += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      i += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === "`" || char === "[") {
      quote = char;
      statement += char;
      continue;
    }
    if (char === ";") {
      const trimmed = statement.trim();
      if (trimmed) statements.push(trimmed);
      statement = "";
      continue;
    }

    statement += char;
  }

  if (quote !== null) {
    throw new Error("Migration SQL contains an unterminated quoted value or identifier.");
  }
  if (blockComment) {
    throw new Error("Migration SQL contains an unterminated block comment.");
  }

  const trailing = statement.trim();
  if (trailing) statements.push(trailing);
  return statements;
}

// Applies every migration that has not been applied yet. Each statement is
// sent separately because D1 prepared statements accept exactly one SQL
// statement. DDL uses IF NOT EXISTS, so a partially applied migration can be
// safely retried; its version row is written only after every statement works.
export async function applyMigrations(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
    )
    .run();

  const rows = await db
    .prepare("SELECT version FROM _migrations ORDER BY version")
    .all();
  const applied = new Set((rows.results ?? []).map((r) => r.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;

    const statements = splitSqlStatements(migration.sql);
    if (statements.length === 0) {
      throw new Error("Migration " + migration.version + " contains no SQL statements.");
    }

    for (const statement of statements) {
      try {
        await db.prepare(statement).run();
      } catch (error) {
        if (
          /^ALTER TABLE\s+\w+\s+ADD COLUMN\s+/iu.test(statement) &&
          /duplicate column name/iu.test(String(error?.message ?? error))
        ) continue;
        throw error;
      }
    }
    await db.prepare("INSERT OR IGNORE INTO _migrations (version, applied_at) VALUES (?, ?)")
      .bind(migration.version, nowSeconds()).run();
  }

  return applied.size + MIGRATIONS.filter((m) => !applied.has(m.version)).length;
}

export function requireDb(env) {
  if (!env || !env.DB) return null;
  return env.DB;
}
