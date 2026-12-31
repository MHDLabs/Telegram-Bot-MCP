import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { TestDb } from "./helpers.js";

const ORIGIN = "https://example.workers.dev";
const SECRET = "test-install-verify-secret";

function makeRequest(env, { method = "POST", secret = SECRET } = {}) {
  return worker.fetch(new Request(ORIGIN + "/internal/verify-installation", {
    method,
    headers: secret ? { "x-telegram-setup-secret": secret } : {},
  }), env, {});
}

test("installer verification applies migrations and checks the actual D1 registry", async () => {
  const db = new TestDb();
  const env = {
    DB: db,
    TELEGRAM_WEBHOOK_SECRET: SECRET,
  };

  const response = await makeRequest(env);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body, {
    ok: true,
    schema: 12,
    applied: 12,
    pending: 0,
  });

  const rows = await db.prepare(
    "SELECT version FROM _migrations ORDER BY version",
  ).all();
  assert.deepEqual(rows.results.map((row) => row.version),
    Array.from({ length: 12 }, (_, index) => index + 1));
  db.close();
});

test("installer verification rejects missing and incorrect secrets before touching D1", async () => {
  const db = new TestDb();
  const env = {
    DB: db,
    TELEGRAM_WEBHOOK_SECRET: SECRET,
  };

  const missing = await makeRequest(env, { secret: "" });
  const incorrect = await makeRequest(env, { secret: "wrong-secret" });

  assert.equal(missing.status, 401);
  assert.equal(incorrect.status, 401);
  const migrationTable = await db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_migrations'",
  ).first();
  assert.equal(migrationTable, null);
  db.close();
});

test("installer verification rejects unsupported methods", async () => {
  const db = new TestDb();
  const response = await makeRequest({
    DB: db,
    TELEGRAM_WEBHOOK_SECRET: SECRET,
  }, { method: "GET" });
  assert.equal(response.status, 405);
  db.close();
});

test("installer verification refuses a database with unknown future migrations", async () => {
  const db = new TestDb();
  await db.prepare(
    "CREATE TABLE _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
  ).run();
  await db.prepare(
    "INSERT INTO _migrations (version, applied_at) VALUES (?, ?)",
  ).bind(99, 1).run();

  const response = await makeRequest({
    DB: db,
    TELEGRAM_WEBHOOK_SECRET: SECRET,
  });
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.equal(body.ok, false);
  assert.ok(body.unexpected_versions.includes(99));
  db.close();
});
