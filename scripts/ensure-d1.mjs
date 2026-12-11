// Ensure the D1 database exists before migrations are applied.
//
// The deploy workflow runs this script before `wrangler d1 migrations
// apply`. `wrangler.jsonc` ships with a placeholder database_id, so a
// first deployment would fail with "database could not be found"
// (Cloudflare error 7404) when no database exists yet. This script
// lists the account's D1 databases, creates `telegram-bot-mcp` when it
// is missing (free tier, no credit card required), and writes the real
// database_id into the workspace copy of `wrangler.jsonc` so the
// migration and deploy steps in the same job resolve the database.
// The repository copy of `wrangler.jsonc` is not committed by the
// workflow; the script is idempotent and re-resolves the id on every
// run. Only secret *names* are ever mentioned in output, never values.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function parseListOutput(text) {
  const parsed = JSON.parse(text);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.result)) return parsed.result;
  if (Array.isArray(parsed.databases)) return parsed.databases;
  throw new Error("unexpected `wrangler d1 list --json` output shape");
}

export function extractUuidFromCreateOutput(text) {
  const labelled = text.match(
    /database_id\s*[:=]\s*"?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"?/i,
  );
  if (labelled) return labelled[1];
  const any = text.match(UUID_RE);
  if (any) return any[0];
  throw new Error("could not determine the database_id from `wrangler d1 create` output");
}

export function resolveDatabaseId({ config, databases }) {
  const entry = (config.d1_databases ?? []).find(
    (db) => db.binding === "DB" || db.database_name === "telegram-bot-mcp",
  );
  if (!entry) {
    throw new Error("no D1 database entry found in wrangler.jsonc");
  }
  const found = databases.find((db) => db.name === entry.database_name);
  return { entry, found: found ?? null };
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

  let databaseId;
  if (found?.uuid) {
    databaseId = found.uuid;
    console.log(`D1 database '${entry.database_name}' already exists; using its configured id.`);
  } else {
    console.log(`D1 database '${entry.database_name}' not found; creating it (free tier).`);
    const output = run(["d1", "create", entry.database_name], env);
    databaseId = extractUuidFromCreateOutput(output);
    console.log(`D1 database '${entry.database_name}' created.`);
  }

  if (entry.database_id !== databaseId) {
    entry.database_id = databaseId;
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
    console.log("wrangler.jsonc database_id updated for this run.");
  }
  return databaseId;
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
