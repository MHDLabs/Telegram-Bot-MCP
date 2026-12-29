import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEMA_VERSION } from "../src/db.js";
import { parseListOutput } from "./ensure-d1.mjs";

const BACKUP_FORMAT = "mhdlabs.d1-backup/v1";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const DATABASE_OBJECTS_SQL = [
  "SELECT type, name FROM sqlite_schema",
  "WHERE type IN ('table', 'index')",
  "AND name NOT LIKE 'sqlite_%' AND name <> '_cf_KV'",
  "ORDER BY type, name;",
].join(" ");

function runWrangler(args, env, cwd) {
  return execFileSync("npx", ["--no-install", "wrangler", ...args], {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 8 * 1024 * 1024,
  });
}

function requireCloudflareCredentials(env) {
  for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
    if (!env[name]) {
      throw new Error("Missing required environment variable: " + name);
    }
  }
}

function requireUuid(value, label) {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new Error(label + " must be a valid D1 database UUID.");
  }
  return value.toLowerCase();
}

function isPathInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(".." + path.sep) &&
      !path.isAbsolute(relative));
}

function readProjectConfig(cwd) {
  const configPath = path.join(cwd, "wrangler.jsonc");
  const lockPath = path.join(cwd, "package-lock.json");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  const matches = (config.d1_databases ?? []).filter((entry) => entry.binding === "DB");
  if (matches.length !== 1 || !matches[0].database_name) {
    throw new Error("wrangler.jsonc must contain exactly one DB binding with a database_name.");
  }
  const wranglerVersion = lock.packages?.["node_modules/wrangler"]?.version;
  if (!wranglerVersion) {
    throw new Error("package-lock.json does not pin the Wrangler version.");
  }
  return { databaseName: matches[0].database_name, wranglerVersion };
}

function assertWranglerVersion(expected, run, env, cwd) {
  const output = run(["--version"], env, cwd);
  const match = String(output).match(/\b\d+\.\d+\.\d+\b/u);
  if (!match || match[0] !== expected) {
    throw new Error(
      "Installed Wrangler version does not match package-lock.json (expected " +
      expected + ", received " + (match?.[0] ?? "unknown") + ").",
    );
  }
}

export function parseWranglerRows(output, label = "D1 query") {
  let payload;
  try {
    payload = JSON.parse(String(output).trim());
  } catch {
    throw new Error(label + " did not return valid JSON.");
  }
  if (payload?.error) {
    throw new Error(label + " failed: " + String(payload.error.text ?? payload.error.message ?? "unknown Wrangler error"));
  }
  const entries = Array.isArray(payload) ? payload : [payload];
  const rows = [];
  for (const entry of entries) {
    if (entry?.error) {
      throw new Error(label + " failed: " + String(entry.error.text ?? entry.error.message ?? "unknown Wrangler error"));
    }
    if (entry?.success === false) {
      throw new Error(label + " reported an unsuccessful query.");
    }
    if (!Array.isArray(entry?.results)) {
      throw new Error(label + " returned an unexpected result shape.");
    }
    rows.push(...entry.results);
  }
  return rows;
}

export function validateMigrationVersions(versions, expectedVersion = SCHEMA_VERSION) {
  const actual = versions.map((value) => Number(value));
  const expected = Array.from({ length: expectedVersion }, (_, index) => index + 1);
  if (
    actual.length !== expected.length ||
    actual.some((value, index) => !Number.isInteger(value) || value !== expected[index])
  ) {
    throw new Error(
      "D1 migration history must contain every version from 1 through " +
      expectedVersion + " in order; received [" + actual.join(", ") + "].",
    );
  }
  return actual;
}

function queryRows(databaseName, sql, run, env, cwd, label) {
  const output = run(
    ["d1", "execute", databaseName, "--remote", "--json", "--yes", "--command", sql],
    env,
    cwd,
  );
  return parseWranglerRows(output, label);
}

function getSchemaObjects(databaseName, run, env, cwd) {
  return queryRows(databaseName, DATABASE_OBJECTS_SQL, run, env, cwd, "D1 schema inspection")
    .map((row) => ({ type: String(row.type), name: String(row.name) }));
}

function countQuery(tableNames) {
  return tableNames.map((name) => {
    const identifier = name.replaceAll('"', '""');
    const literal = name.replaceAll("'", "''");
    return "SELECT '" + literal + "' AS table_name, " +
      "CAST(COUNT(*) AS TEXT) AS row_count FROM \"" + identifier + "\"";
  }).join(" UNION ALL ");
}

function inspectDatabase(databaseName, run, env, cwd) {
  const objects = getSchemaObjects(databaseName, run, env, cwd);
  const tables = objects.filter((object) => object.type === "table").map((object) => object.name).sort();
  if (!tables.includes("_migrations")) {
    throw new Error("The D1 database does not contain the application _migrations table.");
  }

  const migrationRows = queryRows(
    databaseName,
    "SELECT version FROM _migrations ORDER BY version;",
    run,
    env,
    cwd,
    "D1 migration inspection",
  );
  const migrations = validateMigrationVersions(migrationRows.map((row) => row.version));

  const countRows = queryRows(
    databaseName,
    countQuery(tables),
    run,
    env,
    cwd,
    "D1 row-count inspection",
  );
  if (countRows.length !== tables.length) {
    throw new Error("D1 did not return a row count for every table.");
  }
  const rowCounts = {};
  for (const row of countRows) {
    const name = String(row.table_name);
    const count = String(row.row_count);
    if (!tables.includes(name) || !/^\d+$/u.test(count)) {
      throw new Error("D1 returned an invalid table row count.");
    }
    rowCounts[name] = count;
  }
  for (const table of tables) {
    if (!Object.hasOwn(rowCounts, table)) {
      throw new Error("D1 omitted the row count for table " + table + ".");
    }
  }

  const foreignKeyIssues = queryRows(
    databaseName,
    "PRAGMA foreign_key_check;",
    run,
    env,
    cwd,
    "D1 foreign-key check",
  );
  if (foreignKeyIssues.length > 0) {
    throw new Error("D1 contains " + foreignKeyIssues.length + " foreign-key violation(s).");
  }

  const sortedRowCounts = Object.fromEntries(Object.entries(rowCounts).sort(([a], [b]) => a.localeCompare(b)));
  return { schemaVersion: SCHEMA_VERSION, migrations, objects, rowCounts: sortedRowCounts };
}

function compareSnapshots(before, after) {
  return JSON.stringify(before) === JSON.stringify(after);
}

function resolveOutputRoot(outputDir, cwd) {
  if (typeof outputDir !== "string" || outputDir.trim() === "") {
    throw new Error("An output directory outside the repository is required.");
  }
  const repoRoot = fs.realpathSync(cwd);
  const requested = path.resolve(cwd, outputDir);
  let existingAncestor = requested;
  while (!fs.existsSync(existingAncestor)) {
    const parent = path.dirname(existingAncestor);
    if (parent === existingAncestor) break;
    existingAncestor = parent;
  }
  const realAncestor = fs.realpathSync(existingAncestor);
  const resolvedCandidate = path.resolve(realAncestor, path.relative(existingAncestor, requested));
  if (isPathInside(repoRoot, resolvedCandidate)) {
    throw new Error("D1 backups must be written outside the Git repository.");
  }
  fs.mkdirSync(requested, { recursive: true, mode: 0o700 });
  const realOutputRoot = fs.realpathSync(requested);
  if ((fs.statSync(realOutputRoot).mode & 0o077) !== 0) {
    throw new Error("The backup output directory must not be accessible to group or other users (mode 0700 or stricter).");
  }
  if (isPathInside(repoRoot, realOutputRoot)) {
    throw new Error("The resolved backup directory must be outside the Git repository.");
  }
  return realOutputRoot;
}

async function hashFile(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

function timestampDirectoryName(date) {
  return date.toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
}

function readRegularFile(filePath, label) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(label + " must be a regular file, not a symlink.");
  }
  if ((stat.mode & 0o077) !== 0) {
    throw new Error(label + " must not be accessible to group or other users (mode 0600 or stricter).");
  }
  return stat;
}

function loadBackupManifest(backupDir) {
  const directory = fs.realpathSync(backupDir);
  if ((fs.statSync(directory).mode & 0o077) !== 0) {
    throw new Error("The backup directory must not be accessible to group or other users (mode 0700 or stricter).");
  }
  const manifestPath = path.join(directory, "manifest.json");
  readRegularFile(manifestPath, "Backup manifest");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (
    manifest.format !== BACKUP_FORMAT ||
    manifest.artifact?.file !== "backup.sql" ||
    manifest.schemaVersion !== SCHEMA_VERSION ||
    !Array.isArray(manifest.migrations) ||
    !Array.isArray(manifest.objects) ||
    !manifest.rowCounts ||
    typeof manifest.rowCounts !== "object" ||
    manifest.retention?.policyDays !== 14 ||
    typeof manifest.retention?.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(manifest.retention.expiresAt))
  ) {
    throw new Error("Backup manifest format or schema version is not supported by this source tree.");
  }
  validateMigrationVersions(manifest.migrations);
  requireUuid(manifest.database?.id, "Backup source database ID");
  const sqlPath = path.join(directory, "backup.sql");
  const stat = readRegularFile(sqlPath, "SQL backup");
  return { directory, manifest, manifestPath, sqlPath, stat };
}

export async function verifyBackupArtifact(backupDir) {
  const loaded = loadBackupManifest(backupDir);
  const digest = await hashFile(loaded.sqlPath);
  if (loaded.stat.size !== loaded.manifest.artifact.sizeBytes ||
      digest !== loaded.manifest.artifact.sha256) {
    throw new Error("Backup SQL checksum or file size does not match manifest.json.");
  }
  return loaded;
}

export async function createBackup({
  databaseId,
  outputDir,
  confirmRemoteExport = false,
  cwd = process.cwd(),
  env = process.env,
  run = runWrangler,
  now = () => new Date(),
} = {}) {
  if (!confirmRemoteExport) {
    throw new Error("Refusing remote export without --confirm-remote-export.");
  }
  requireCloudflareCredentials(env);
  const outputRoot = resolveOutputRoot(outputDir, cwd);
  const expectedDatabaseId = requireUuid(databaseId, "Source database ID");
  const project = readProjectConfig(cwd);
  assertWranglerVersion(project.wranglerVersion, run, env, cwd);

  const databases = parseListOutput(run(["d1", "list", "--json"], env, cwd));
  const source = databases.find(
    (database) => database.name === project.databaseName && String(database.uuid).toLowerCase() === expectedDatabaseId,
  );
  if (!source) {
    throw new Error("The supplied database ID does not match the configured D1 database name in this Cloudflare account.");
  }

  const before = inspectDatabase(project.databaseName, run, env, cwd);
  const createdAt = now().toISOString();
  const backupDir = path.join(outputRoot, "telegram-bot-mcp-" + timestampDirectoryName(new Date(createdAt)));
  fs.mkdirSync(backupDir, { mode: 0o700 });
  const sqlPath = path.join(backupDir, "backup.sql");
  try {
    run(
      ["d1", "export", project.databaseName, "--remote", "--output", sqlPath],
      env,
      cwd,
    );
    fs.chmodSync(sqlPath, 0o600);
    const stat = readRegularFile(sqlPath, "SQL backup");
    if (stat.size === 0) {
      throw new Error("Wrangler produced an empty D1 export.");
    }

    const after = inspectDatabase(project.databaseName, run, env, cwd);
    if (!compareSnapshots(before, after)) {
      throw new Error("D1 schema, migration history or table row counts changed during export; backup was not accepted.");
    }

    const manifest = {
      format: BACKUP_FORMAT,
      createdAt,
      retention: {
        policyDays: 14,
        expiresAt: new Date(Date.parse(createdAt) + 14 * 24 * 60 * 60 * 1000).toISOString(),
      },
      sourceCommit: env.GITHUB_SHA ?? null,
      database: { name: project.databaseName, id: expectedDatabaseId },
      schemaVersion: SCHEMA_VERSION,
      migrations: before.migrations,
      objects: before.objects,
      rowCounts: before.rowCounts,
      artifact: {
        file: "backup.sql",
        sizeBytes: stat.size,
        sha256: await hashFile(sqlPath),
      },
      tooling: {
        wranglerVersion: project.wranglerVersion,
        nodeVersion: process.version,
      },
    };
    fs.writeFileSync(
      path.join(backupDir, "manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
      { encoding: "utf8", flag: "wx", mode: 0o600 },
    );
    fs.chmodSync(path.join(backupDir, "manifest.json"), 0o600);
    return { backupDirectory: backupDir, manifest };
  } catch (error) {
    fs.rmSync(backupDir, { recursive: true, force: true });
    throw error;
  }
}

export async function restoreAndVerify({
  backupDir,
  productionDatabaseId,
  targetDatabaseId,
  targetDatabaseName,
  confirmIsolatedRestore = false,
  cwd = process.cwd(),
  env = process.env,
  run = runWrangler,
} = {}) {
  if (!confirmIsolatedRestore) {
    throw new Error("Refusing remote restore without --confirm-isolated-restore.");
  }
  requireCloudflareCredentials(env);
  const loaded = await verifyBackupArtifact(backupDir);
  const repoRoot = fs.realpathSync(cwd);
  if (isPathInside(repoRoot, loaded.directory)) {
    throw new Error("D1 backups must be stored outside the Git repository.");
  }
  const productionId = requireUuid(productionDatabaseId, "Production database ID");
  const targetId = requireUuid(targetDatabaseId, "Isolated target database ID");
  if (loaded.manifest.database.id !== productionId) {
    throw new Error("The backup source ID does not match the explicitly supplied production database ID.");
  }
  if (targetId === productionId || targetDatabaseName === loaded.manifest.database.name) {
    throw new Error("The restore target must be a different D1 database from the backup source.");
  }
  if (typeof targetDatabaseName !== "string" || !/^[A-Za-z0-9_-]{1,63}$/u.test(targetDatabaseName)) {
    throw new Error("The isolated target database name is invalid.");
  }

  const project = readProjectConfig(cwd);
  assertWranglerVersion(project.wranglerVersion, run, env, cwd);
  const databases = parseListOutput(run(["d1", "list", "--json"], env, cwd));
  const target = databases.find(
    (database) => database.name === targetDatabaseName &&
      String(database.uuid).toLowerCase() === targetId,
  );
  if (!target) {
    throw new Error("The isolated target name and ID do not match a D1 database in this Cloudflare account.");
  }

  const existingObjects = getSchemaObjects(targetDatabaseName, run, env, cwd);
  if (existingObjects.length > 0) {
    throw new Error("The isolated restore target is not empty. Use a newly created disposable D1 database.");
  }

  run(
    ["d1", "execute", targetDatabaseName, "--remote", "--yes", "--file", loaded.sqlPath],
    env,
    cwd,
  );

  const restored = inspectDatabase(targetDatabaseName, run, env, cwd);
  const expected = {
    schemaVersion: loaded.manifest.schemaVersion,
    migrations: loaded.manifest.migrations,
    objects: loaded.manifest.objects,
    rowCounts: loaded.manifest.rowCounts,
  };
  if (!compareSnapshots(expected, restored)) {
    throw new Error(
      "Restored D1 does not match the backup manifest. Keep this database isolated; do not route Worker traffic to it.",
    );
  }

  return {
    targetDatabase: { name: targetDatabaseName, id: targetId },
    schemaVersion: restored.schemaVersion,
    tableCount: restored.objects.filter((object) => object.type === "table").length,
    indexCount: restored.objects.filter((object) => object.type === "index").length,
    rowCounts: restored.rowCounts,
  };
}

export function parseArgs(argv) {
  const mode = argv[0];
  if (mode !== "backup" && mode !== "restore-verify") {
    throw new Error("Usage: d1-recovery.mjs <backup|restore-verify> [options]");
  }
  const values = { mode };
  const flags = new Set(
    mode === "backup" ? ["--confirm-remote-export"] : ["--confirm-isolated-restore"],
  );
  const valueOptions = new Set(
    mode === "backup"
      ? ["--database-id", "--output-dir"]
      : ["--backup-dir", "--production-database-id", "--target-database-id", "--target-database-name"],
  );
  for (let index = 1; index < argv.length; index += 1) {
    const option = argv[index];
    if (flags.has(option)) {
      const key = mode === "backup" ? "confirmRemoteExport" : "confirmIsolatedRestore";
      if (values[key]) throw new Error("Duplicate option: " + option);
      values[key] = true;
      continue;
    }
    if (!valueOptions.has(option)) {
      throw new Error("Unknown option: " + option);
    }
    const key = option.slice(2).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
    if (values[key] !== undefined || !argv[index + 1] || argv[index + 1].startsWith("--")) {
      throw new Error("Option " + option + " requires exactly one value.");
    }
    values[key] = argv[index + 1];
    index += 1;
  }
  for (const option of valueOptions) {
    const key = option.slice(2).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
    if (!values[key]) throw new Error("Missing required option: " + option);
  }
  if (!values[mode === "backup" ? "confirmRemoteExport" : "confirmIsolatedRestore"]) {
    throw new Error("The explicit confirmation flag is required for " + mode + ".");
  }
  return values;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === "backup") {
    const result = await createBackup({ ...options, cwd: process.cwd(), env: process.env });
    console.log(JSON.stringify({
      status: "success",
      backupDirectory: result.backupDirectory,
      schemaVersion: result.manifest.schemaVersion,
      sizeBytes: result.manifest.artifact.sizeBytes,
      sha256: result.manifest.artifact.sha256,
    }, null, 2));
    return;
  }
  const result = await restoreAndVerify({ ...options, cwd: process.cwd(), env: process.env });
  console.log(JSON.stringify({ status: "success", ...result }, null, 2));
}

const invokedAsScript = process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedAsScript) {
  main().catch((error) => {
    console.error("d1-recovery: " + error.message);
    process.exitCode = 1;
  });
}
