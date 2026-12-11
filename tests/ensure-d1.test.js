import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ensureD1,
  extractUuidFromCreateOutput,
  parseListOutput,
} from "../scripts/ensure-d1.mjs";

const UUID = "11111111-2222-3333-4444-555555555555";

function tempConfig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ensure-d1-"));
  fs.writeFileSync(
    path.join(dir, "wrangler.jsonc"),
    JSON.stringify({
      name: "telegram-bot-mcp",
      d1_databases: [
        {
          binding: "DB",
          database_name: "telegram-bot-mcp",
          database_id: "00000000-0000-0000-0000-000000000000",
        },
      ],
    }),
  );
  return dir;
}

function readId(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, "wrangler.jsonc"), "utf8"))
    .d1_databases[0].database_id;
}

test("uses the existing database id without creating anything", () => {
  const dir = tempConfig();
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return JSON.stringify([{ uuid: UUID, name: "telegram-bot-mcp" }]);
  };
  const id = ensureD1({
    cwd: dir,
    env: { CLOUDFLARE_API_TOKEN: "x", CLOUDFLARE_ACCOUNT_ID: "y" },
    run,
  });
  assert.equal(id, UUID);
  assert.equal(readId(dir), UUID);
  assert.deepEqual(calls, [["d1", "list", "--json"]]);
});

test("creates the database when it is missing and writes its id", () => {
  const dir = tempConfig();
  const calls = [];
  const run = (args) => {
    calls.push(args);
    if (args[1] === "list") return "[]";
    return `Successfully created DB 'telegram-bot-mcp'\ndatabase_id = "${UUID}"\n`;
  };
  const id = ensureD1({
    cwd: dir,
    env: { CLOUDFLARE_API_TOKEN: "x", CLOUDFLARE_ACCOUNT_ID: "y" },
    run,
  });
  assert.equal(id, UUID);
  assert.equal(readId(dir), UUID);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ["d1", "create", "telegram-bot-mcp"]);
});

test("fails clearly on missing credentials and on unparseable list output", () => {
  const dir = tempConfig();
  assert.throws(
    () =>
      ensureD1({
        cwd: dir,
        env: {},
        run: () => "[]",
      }),
    /CLOUDFLARE_API_TOKEN/,
  );
  assert.throws(
    () =>
      ensureD1({
        cwd: dir,
        env: { CLOUDFLARE_API_TOKEN: "x", CLOUDFLARE_ACCOUNT_ID: "y" },
        run: () => "not json",
      }),
    /JSON/,
  );
  assert.throws(
    () => parseListOutput('{"unexpected": true}'),
    /unexpected/,
  );
  assert.throws(() => extractUuidFromCreateOutput("no id here"), /database_id/);
});
