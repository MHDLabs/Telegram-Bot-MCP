// Validate the configured D1 database before migrations are applied.
// This script never creates a database or silently switches the deployment
// to another database. Provisioning and database selection are owner actions.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACEHOLDER_DATABASE_ID = "00000000-0000-0000-0000-000000000000";
const EXPECTED_DATABASE_NAME = "telegram-bot-mcp";

export function parseListOutput(text) {
  const parsed = JSON.parse(text);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.result)) return parsed.result;
  if (Array.isArray(parsed.databases)) return parsed.databases;
  throw new Error("unexpected `wrangler d1 list --json` output shape");
}

export function resolveDatabaseId({ config, databases }) {
  const entries = (config.d1_databases ?? []).filter(
    (db) => db.binding === "DB",
  );
  if (entries.length !== 1) {
    throw new Error(
      "expected exactly one D1 entry bound as DB; refusing to create or switch databases",
    );
  }

  const entry = entries[0];
  if (entry.database_name !== EXPECTED_DATABASE_NAME) {
    throw new Error(
      `configured D1 database name must be '${EXPECTED_DATABASE_NAME}'; refusing to switch databases`,
    );
  }

  const matches = databases.filter((db) => db.name === entry.database_name);
  if (matches.length === 0) {
    throw new Error(
      `D1 database '${entry.database_name}' was not found; refusing to create or switch databases`,
    );
  }
  if (matches.length !== 1) {
    throw new Error(
      `multiple D1 databases named '${entry.database_name}' were returned; refusing an ambiguous selection`,
    );
  }

  const found = matches[0];
  if (typeof found.uuid !== "string" || !UUID_RE.test(found.uuid)) {
    throw new Error(
      `D1 database '${entry.database_name}' returned an invalid UUID; refusing to update configuration`,
    );
  }

  if (
    entry.database_id !== PLACEHOLDER_DATABASE_ID &&
    (!UUID_RE.test(String(entry.database_id ?? "")) ||
      entry.database_id !== found.uuid)
  ) {
    throw new Error(
      `configured D1 database_id does not match the existing '${entry.database_name}' database; refusing to switch databases`,
    );
  }

  return { entry, found };
}

function runWrangler(args, env) {
  return execFileSync("npx", ["wrangler", ...args], {
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 10 * 1024 * 1024,
  });
}

export function ensureD1({ cwd = process.cwd(), env = process.env, run = runWrangler } = {}) {
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
    if (!env[name]) {
      throw new Error(`missing required environment variable: ${name}`);
    }
  }

  const configPath = path.join(cwd, "wrangler.jsonc");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const databases = parseListOutput(run(["d1", "list", "--json"], env));
  const { entry, found } = resolveDatabaseId({ config, databases });

  if (entry.database_id === PLACEHOLDER_DATABASE_ID) {
    entry.database_id = found.uuid;
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
    console.log("wrangler.jsonc placeholder database_id resolved to the existing D1 database.");
  } else {
    console.log(`D1 database '${entry.database_name}' matches its configured id.`);
  }

  return found.uuid;
}

function main() {
  try {
    ensureD1();
  } catch (error) {
    console.error(`ensure-d1: ${error.message}`);
    process.exit(1);
  }
}

const invokedAsScript =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (invokedAsScript) main();
