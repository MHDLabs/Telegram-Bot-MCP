import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createBackup,
  parseArgs,
  parseWranglerRows,
  restoreAndVerify,
  validateMigrationVersions,
  verifyBackupArtifact,
} from "../scripts/d1-recovery.mjs";

const SOURCE_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_ID = "22222222-2222-4222-8222-222222222222";
const MIGRATIONS = Array.from({ length: 11 }, (_, index) => ({ version: index + 1 }));
const OBJECTS = [
  { type: "index", name: "idx_oauth_grants_client" },
  { type: "table", name: "_migrations" },
  { type: "table", name: "oauth_clients" },
];
const COUNTS = [
  { table_name: "_migrations", row_count: "11" },
  { table_name: "oauth_clients", row_count: "2" },
];
const SQL_DUMP = "CREATE TABLE example (id INTEGER PRIMARY KEY);\nINSERT INTO example VALUES (1);\n";

function result(rows) {
  return JSON.stringify([{ results: rows, success: true }]);
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "d1-recovery-test-"));
  const repo = path.join(root, "repo");
  const output = path.join(root, "encrypted-backups");
  fs.mkdirSync(repo);
  fs.writeFileSync(
    path.join(repo, "wrangler.jsonc"),
    JSON.stringify({
      d1_databases: [{
        binding: "DB",
        database_name: "telegram-bot-mcp",
        database_id: "00000000-0000-0000-0000-000000000000",
      }],
    }),
  );
  fs.writeFileSync(
    path.join(repo, "package-lock.json"),
    JSON.stringify({ packages: { "node_modules/wrangler": { version: "4.172.1" } } }),
  );

  let imported = false;
  let targetHasData = false;
  let migrationVersions = MIGRATIONS;
  let rowCounts = COUNTS;
  const calls = [];
  const databases = [
    { name: "telegram-bot-mcp", uuid: SOURCE_ID },
    { name: "telegram-bot-mcp-recovery", uuid: TARGET_ID },
  ];
  const run = (args) => {
    calls.push([...args]);
    if (args[0] === "--version") return "wrangler 4.172.1";
    if (args[0] !== "d1") throw new Error("unexpected Wrangler command");
    if (args[1] === "list") return JSON.stringify(databases);
    if (args[1] === "export") {
      const outputPath = args[args.indexOf("--output") + 1];
      fs.writeFileSync(outputPath, SQL_DUMP);
      return "Export complete";
    }
    if (args[1] === "execute") {
      const databaseName = args[2];
      if (args.includes("--file")) {
        imported = true;
        targetHasData = true;
        return "Import complete";
      }
      const sql = args[args.indexOf("--command") + 1];
      if (sql.startsWith("SELECT type, name FROM sqlite_schema")) {
        if (databaseName === "telegram-bot-mcp-recovery" && !targetHasData) {
          return result([]);
        }
        return result(OBJECTS);
      }
      if (sql.startsWith("SELECT version FROM _migrations")) {
        return result(migrationVersions);
      }
      if (sql.startsWith("SELECT '")) return result(rowCounts);
      if (sql === "PRAGMA foreign_key_check;") return result([]);
    }
    throw new Error("unexpected Wrangler arguments: " + args.join(" "));
  };

  return {
    root,
    repo,
    output,
    run,
    calls,
    databases,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
    setImported(value) { imported = value; targetHasData = value; },
    setTargetHasData(value) { targetHasData = value; },
    setMigrationVersions(value) { migrationVersions = value; },
    setRowCounts(value) { rowCounts = value; },
  };
}

const env = {
  CLOUDFLARE_API_TOKEN: "test-token-placeholder",
  CLOUDFLARE_ACCOUNT_ID: "test-account-placeholder",
  GITHUB_SHA: "abc123",
};

test("Wrangler JSON results are parsed and unsuccessful responses are rejected", () => {
  assert.deepEqual(parseWranglerRows(result([{ value: 7 }])), [{ value: 7 }]);
  assert.throws(
    () => parseWranglerRows(JSON.stringify([{ success: false, results: [] }])),
    /unsuccessful query/u,
  );
  assert.throws(() => parseWranglerRows("not-json"), /valid JSON/u);
});

test("migration history must be complete and ordered through the current schema", () => {
  assert.deepEqual(validateMigrationVersions(MIGRATIONS.map((row) => row.version)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.throws(
    () => validateMigrationVersions([1, 2, 3, 4, 5, 6, 7, 8, 10]),
    /every version from 1 through 11/u,
  );
});

test("backup refuses remote work without the explicit confirmation flag", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  await assert.rejects(
    createBackup({
      databaseId: SOURCE_ID,
      outputDir: f.output,
      confirmRemoteExport: false,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /confirm-remote-export/u,
  );
  assert.equal(f.calls.length, 0);
});

test("backup rejects a destination inside the repository before contacting Wrangler", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  await assert.rejects(
    createBackup({
      databaseId: SOURCE_ID,
      outputDir: path.join(f.repo, "backup"),
      confirmRemoteExport: true,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /outside the Git repository/u,
  );
  assert.equal(f.calls.length, 0);
});

test("backup rejects an output path whose parent symlink resolves inside the repository", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const link = path.join(f.root, "repo-link");
  fs.symlinkSync(f.repo, link, "dir");
  await assert.rejects(
    createBackup({
      databaseId: SOURCE_ID,
      outputDir: path.join(link, "backup"),
      confirmRemoteExport: true,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /outside the Git repository/u,
  );
  assert.equal(fs.existsSync(path.join(f.repo, "backup")), false);
  assert.equal(f.calls.length, 0);
});

test("backup refuses an existing output directory accessible to other users", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  fs.mkdirSync(f.output, { mode: 0o755 });
  fs.chmodSync(f.output, 0o755);
  await assert.rejects(
    createBackup({
      databaseId: SOURCE_ID,
      outputDir: f.output,
      confirmRemoteExport: true,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /mode 0700 or stricter/u,
  );
  assert.equal(f.calls.length, 0);
});

test("backup exports with the pinned Wrangler version and writes a private integrity manifest", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const createdAt = new Date("2026-12-29T12:00:00.000Z");
  const backup = await createBackup({
    databaseId: SOURCE_ID,
    outputDir: f.output,
    confirmRemoteExport: true,
    cwd: f.repo,
    env,
    run: f.run,
    now: () => createdAt,
  });

  assert.equal(backup.manifest.schemaVersion, 11);
  assert.deepEqual(backup.manifest.migrations, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(backup.manifest.database.id, SOURCE_ID);
  assert.equal(backup.manifest.retention.policyDays, 14);
  assert.equal(backup.manifest.retention.expiresAt, new Date(createdAt.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString());
  assert.equal(backup.manifest.artifact.file, "backup.sql");
  assert.equal(backup.manifest.artifact.sizeBytes, Buffer.byteLength(SQL_DUMP));
  assert.match(backup.manifest.artifact.sha256, /^[0-9a-f]{64}$/u);
  assert.equal(backup.manifest.tooling.wranglerVersion, "4.172.1");
  assert.equal(backup.manifest.sourceCommit, "abc123");
  assert.deepEqual(await verifyBackupArtifact(backup.backupDirectory).then((value) => value.manifest), backup.manifest);

  const sqlMode = fs.statSync(path.join(backup.backupDirectory, "backup.sql")).mode & 0o777;
  const manifestMode = fs.statSync(path.join(backup.backupDirectory, "manifest.json")).mode & 0o777;
  const directoryMode = fs.statSync(backup.backupDirectory).mode & 0o777;
  assert.equal(sqlMode, 0o600);
  assert.equal(manifestMode, 0o600);
  assert.equal(directoryMode, 0o700);
  assert.ok(f.calls.some((args) => args[1] === "export" && args.includes("--remote")));
});

test("backup stops when the source migration history is incomplete", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  f.setMigrationVersions(MIGRATIONS.slice(0, 9));
  await assert.rejects(
    createBackup({
      databaseId: SOURCE_ID,
      outputDir: f.output,
      confirmRemoteExport: true,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /every version from 1 through 11/u,
  );
  assert.equal(f.calls.some((args) => args[1] === "export"), false);
});

test("restore rejects a backup directory or artifact with broad permissions", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const backup = await createBackup({
    databaseId: SOURCE_ID,
    outputDir: f.output,
    confirmRemoteExport: true,
    cwd: f.repo,
    env,
    run: f.run,
  });
  const sqlPath = path.join(backup.backupDirectory, "backup.sql");
  fs.chmodSync(sqlPath, 0o644);
  const before = f.calls.length;
  await assert.rejects(verifyBackupArtifact(backup.backupDirectory), /mode 0600 or stricter/u);
  assert.equal(f.calls.length, before);
});

test("restore verifies a checksum and imports only into an empty non-production database", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const backup = await createBackup({
    databaseId: SOURCE_ID,
    outputDir: f.output,
    confirmRemoteExport: true,
    cwd: f.repo,
    env,
    run: f.run,
  });
  const restored = await restoreAndVerify({
    backupDir: backup.backupDirectory,
    productionDatabaseId: SOURCE_ID,
    targetDatabaseId: TARGET_ID,
    targetDatabaseName: "telegram-bot-mcp-recovery",
    confirmIsolatedRestore: true,
    cwd: f.repo,
    env,
    run: f.run,
  });
  assert.equal(restored.schemaVersion, 11);
  assert.equal(restored.targetDatabase.id, TARGET_ID);
  assert.equal(restored.tableCount, 2);
  assert.equal(restored.indexCount, 1);
  assert.deepEqual(restored.rowCounts, { _migrations: "10", oauth_clients: "2" });
  assert.ok(f.calls.some((args) => args[1] === "execute" && args.includes("--file") && args.includes("--remote")));
});

test("restore rejects post-import table count drift and leaves the isolated target for inspection", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const backup = await createBackup({
    databaseId: SOURCE_ID,
    outputDir: f.output,
    confirmRemoteExport: true,
    cwd: f.repo,
    env,
    run: f.run,
  });
  f.setRowCounts([
    { table_name: "_migrations", row_count: "10" },
    { table_name: "oauth_clients", row_count: "1" },
  ]);
  await assert.rejects(
    restoreAndVerify({
      backupDir: backup.backupDirectory,
      productionDatabaseId: SOURCE_ID,
      targetDatabaseId: TARGET_ID,
      targetDatabaseName: "telegram-bot-mcp-recovery",
      confirmIsolatedRestore: true,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /does not match the backup manifest/u,
  );
  assert.equal(f.calls.some((args) => args[1] === "delete"), false);
});

test("restore refuses a production database target", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const backup = await createBackup({
    databaseId: SOURCE_ID,
    outputDir: f.output,
    confirmRemoteExport: true,
    cwd: f.repo,
    env,
    run: f.run,
  });
  const before = f.calls.length;
  await assert.rejects(
    restoreAndVerify({
      backupDir: backup.backupDirectory,
      productionDatabaseId: SOURCE_ID,
      targetDatabaseId: SOURCE_ID,
      targetDatabaseName: "telegram-bot-mcp",
      confirmIsolatedRestore: true,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /different D1 database/u,
  );
  assert.equal(f.calls.length, before);
});

test("restore rejects a non-empty target without importing", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const backup = await createBackup({
    databaseId: SOURCE_ID,
    outputDir: f.output,
    confirmRemoteExport: true,
    cwd: f.repo,
    env,
    run: f.run,
  });
  f.setTargetHasData(true);
  const before = f.calls.length;
  await assert.rejects(
    restoreAndVerify({
      backupDir: backup.backupDirectory,
      productionDatabaseId: SOURCE_ID,
      targetDatabaseId: TARGET_ID,
      targetDatabaseName: "telegram-bot-mcp-recovery",
      confirmIsolatedRestore: true,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /not empty/u,
  );
  assert.equal(f.calls.slice(before).some((args) => args.includes("--file")), false);
});

test("restore stops before remote access when the backup checksum is wrong", async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const backup = await createBackup({
    databaseId: SOURCE_ID,
    outputDir: f.output,
    confirmRemoteExport: true,
    cwd: f.repo,
    env,
    run: f.run,
  });
  fs.appendFileSync(path.join(backup.backupDirectory, "backup.sql"), "-- tampered\n");
  const before = f.calls.length;
  await assert.rejects(
    restoreAndVerify({
      backupDir: backup.backupDirectory,
      productionDatabaseId: SOURCE_ID,
      targetDatabaseId: TARGET_ID,
      targetDatabaseName: "telegram-bot-mcp-recovery",
      confirmIsolatedRestore: true,
      cwd: f.repo,
      env,
      run: f.run,
    }),
    /checksum or file size/u,
  );
  assert.equal(f.calls.length, before);
});

test("CLI arguments require explicit confirmation and reject unknown options", () => {
  assert.deepEqual(
    parseArgs(["backup", "--confirm-remote-export", "--database-id", SOURCE_ID, "--output-dir", "/secure"]),
    {
      mode: "backup",
      confirmRemoteExport: true,
      databaseId: SOURCE_ID,
      outputDir: "/secure",
    },
  );
  assert.throws(
    () => parseArgs(["restore-verify", "--backup-dir", "/backup", "--production-database-id", SOURCE_ID]),
    /Unknown option|requires exactly one value|Missing required option/u,
  );
  assert.throws(
    () => parseArgs(["backup", "--confirm-remote-export", "--database-id", SOURCE_ID, "--database-id", SOURCE_ID, "--output-dir", "/secure"]),
    /requires exactly one value/u,
  );
});
