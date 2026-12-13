// Test-only D1 adapter backed by node:sqlite. It implements the same
// prepare/bind/first/all/run/exec interface the Worker code uses against
// a real D1 binding, so migrations and storage code execute real SQL in
// tests. This file is never imported by src/ code.
import { DatabaseSync } from "node:sqlite";

class Statement {
  constructor(stmt) {
    this.stmt = stmt;
    this.params = [];
  }

  bind(...params) {
    this.params = params;
    return this;
  }

  async first() {
    const found = this.stmt.get(...this.params);
    return found === undefined ? null : found;
  }

  async all() {
    return { results: this.stmt.all(...this.params) };
  }

  async run() {
    const result = this.stmt.run(...this.params);
    return {
      success: true,
      meta: {
        changes: result.changes,
        last_row_id: Number(result.lastInsertRowid),
      },
    };
  }
}

export class TestDb {
  constructor() {
    this.db = new DatabaseSync(":memory:");
    this.db.exec("PRAGMA foreign_keys = ON");
  }

  prepare(sql) {
    return new Statement(this.db.prepare(sql));
  }

  exec(sql) {
    this.db.exec(sql);
  }

  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close() {
    this.db.close();
  }
}

export async function freshDb() {
  const { applyMigrations } = await import("../src/db.js");
  const db = new TestDb();
  await applyMigrations(db);
  return db;
}

// Builds an env object for handler tests: D1-backed, test-only secrets,
// and a stubbed Telegram API (global fetch is left untouched; callers
// pass a fetch stub through env.__telegramFetch when they need one).
export async function testEnv(overrides = {}) {
  const db = await freshDb();
  return {
    DB: db,
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    OWNER_BOOTSTRAP_SECRET: "test-bootstrap-secret",
    OWNER_RECOVERY_SECRET: "test-recovery-secret",
    TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret",
    // Dashboard Telegram calls use this stub by default so tests never
    // touch the real Telegram API. Override per test when live bot
    // status is the subject under test.
    __telegramFetch: async () => {
      throw new Error("Telegram request failed: network error.");
    },
    ...overrides,
  };
}

export function bearerHeader(token) {
  return { authorization: "Bearer " + token };
}
