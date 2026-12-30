import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ensureD1,
  parseListOutput,
  resolveDatabaseId,
} from "../scripts/ensure-d1.mjs";

const UUID = "11111111-2222-3333-4444-555555555555";
const OTHER_UUID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const PLACEHOLDER = "00000000-0000-0000-0000-000000000000";

function tempConfig(databaseId = PLACEHOLDER) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ensure-d1-"));
  fs.writeFileSync(
    path.join(dir, "wrangler.jsonc"),
    JSON.stringify({
      name: "telegram-bot-mcp",
      d1_databases: [
        {
          binding: "DB",
          database_name: "telegram-bot-mcp",
          database_id: databaseId,
        },
      ],
    }),
  );
  return dir;
}

function readConfig(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, "wrangler.jsonc"), "utf8"));
}

function readId(dir) {
  return readConfig(dir).d1_databases[0].database_id;
}

const credentials = {
  CLOUDFLARE_API_TOKEN: "test-token",
  CLOUDFLARE_ACCOUNT_ID: "test-account",
};

test("resolves a placeholder only to the uniquely named existing database", () => {
  const dir = tempConfig();
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return JSON.stringify([{ uuid: UUID, name: "telegram-bot-mcp" }]);
  };

  const id = ensureD1({ cwd: dir, env: credentials, run });

  assert.equal(id, UUID);
  assert.equal(readId(dir), UUID);
  assert.deepEqual(calls, [["d1", "list", "--json"]]);
});

test("accepts an existing configured database id without rewriting it", () => {
  const dir = tempConfig(UUID);
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return JSON.stringify([{ uuid: UUID, name: "telegram-bot-mcp" }]);
  };

  const id = ensureD1({ cwd: dir, env: credentials, run });

  assert.equal(id, UUID);
  assert.equal(readId(dir), UUID);
  assert.deepEqual(calls, [["d1", "list", "--json"]]);
});

test("fails closed when the database is missing and never creates it", () => {
  const dir = tempConfig();
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return "[]";
  };

  assert.throws(
    () => ensureD1({ cwd: dir, env: credentials, run }),
    /was not found; refusing to create or switch databases/u,
  );
  assert.equal(readId(dir), PLACEHOLDER);
  assert.deepEqual(calls, [["d1", "list", "--json"]]);
});

test("refuses to switch when the configured id differs from the discovered database", () => {
  const dir = tempConfig(OTHER_UUID);
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return JSON.stringify([{ uuid: UUID, name: "telegram-bot-mcp" }]);
  };

  assert.throws(
    () => ensureD1({ cwd: dir, env: credentials, run }),
    /does not match the existing/u,
  );
  assert.equal(readId(dir), OTHER_UUID);
  assert.deepEqual(calls, [["d1", "list", "--json"]]);
});

test("rejects ambiguous database names and invalid database UUIDs", () => {
  const config = readConfig(tempConfig());

  assert.throws(
    () => resolveDatabaseId({
      config,
      databases: [
        { uuid: UUID, name: "telegram-bot-mcp" },
        { uuid: OTHER_UUID, name: "telegram-bot-mcp" },
      ],
    }),
    /multiple D1 databases/u,
  );

  assert.throws(
    () => resolveDatabaseId({
      config,
      databases: [{ uuid: "not-a-uuid", name: "telegram-bot-mcp" }],
    }),
    /invalid UUID/u,
  );
});

test("requires exactly one DB binding and the expected database name", () => {
  const config = readConfig(tempConfig());
  assert.throws(
    () => resolveDatabaseId({
      config: { d1_databases: [] },
      databases: [{ uuid: UUID, name: "telegram-bot-mcp" }],
    }),
    /exactly one D1 entry/u,
  );
  assert.throws(
    () => resolveDatabaseId({
      config: {
        d1_databases: [{
          binding: "DB",
          database_name: "another-database",
          database_id: PLACEHOLDER,
        }],
      },
      databases: [{ uuid: UUID, name: "another-database" }],
    }),
    /database name must be/u,
  );
});

test("fails clearly on missing credentials and malformed Wrangler list output", () => {
  const dir = tempConfig();

  assert.throws(
    () => ensureD1({ cwd: dir, env: {}, run: () => "[]" }),
    /CLOUDFLARE_API_TOKEN/u,
  );
  assert.throws(
    () => ensureD1({ cwd: dir, env: credentials, run: () => "not json" }),
    /JSON/u,
  );
  assert.throws(
    () => parseListOutput('{"unexpected": true}'),
    /unexpected/u,
  );
});
