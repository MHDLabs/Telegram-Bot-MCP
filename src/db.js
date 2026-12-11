// D1 access and migrations. Storage code uses only the D1 prepared-
// statement interface (prepare/bind/first/all/run) plus exec, so the same
// code runs against a real D1 binding in Workers and against the
// node:sqlite adapter used by tests (see tests/helpers.js).
// The canonical SQL also lives in migrations/0001_initial.sql for
// `wrangler d1 migrations apply`; tests/migrations.test.js asserts the
// two copies are identical so they cannot drift.
import { MIGRATION_SQL } from "./migrations.js";

export const SCHEMA_VERSION = 1;

const MIGRATIONS = [{ version: 1, sql: MIGRATION_SQL }];

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

// Applies every migration that has not been applied yet. Idempotent:
// re-running it against an applied database is a no-op. The baseline had
// no D1 database at all, so migration 0001 is both the fresh-install and
// the upgrade path.
export async function applyMigrations(db) {
  await db.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const rows = await db
    .prepare("SELECT version FROM _migrations ORDER BY version")
    .all();
  const applied = new Set((rows.results ?? []).map((r) => r.version));
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await db.exec(migration.sql);
    await db
      .prepare("INSERT INTO _migrations (version, applied_at) VALUES (?, ?)")
      .bind(migration.version, nowSeconds())
      .run();
  }
  return applied.size + MIGRATIONS.filter((m) => !applied.has(m.version)).length;
}

export function requireDb(env) {
  if (!env || !env.DB) return null;
  return env.DB;
}
