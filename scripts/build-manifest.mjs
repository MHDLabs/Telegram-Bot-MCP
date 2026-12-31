// Generates dist/manifest.json for a release bundle.
//
// Usage: node scripts/build-manifest.mjs [bundlePath] [manifestPath]
// Defaults: dist/worker.js -> dist/manifest.json
//
// The manifest is the OTA contract consumed by src/update.js and the
// central Deployer: version, schema, compatibility settings, cron
// triggers and the bundle SHA-256. Release workflow wiring (parent /
// browser step): after bundling dist/worker.js, run this script and
// upload dist/manifest.json alongside worker.js and worker.js.sha256.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function buildManifest({
  packageJson, wranglerConfig, bundleBytes, bundleFile = "worker.js",
  schemaVersion, generatedAt = new Date().toISOString(),
}) {
  const version = packageJson.version;
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version ?? "")) {
    throw new Error("package.json version is not a valid semver: " + version);
  }
  if (!bundleBytes || bundleBytes.byteLength === 0) {
    throw new Error("Worker bundle is empty.");
  }
  return {
    name: packageJson.name ?? "telegram-bot-mcp",
    version,
    tag: "v" + version,
    schema_version: schemaVersion,
    compatibility_date: wranglerConfig.compatibility_date,
    compatibility_flags: wranglerConfig.compatibility_flags ?? [],
    crons: wranglerConfig.triggers?.crons ?? [],
    worker: {
      file: bundleFile,
      sha256: createHash("sha256").update(bundleBytes).digest("hex"),
      size: bundleBytes.byteLength,
    },
    generated_at: generatedAt,
  };
}

export function readSchemaVersion(dbSource) {
  const match = /SCHEMA_VERSION\s*=\s*(\d+)/u.exec(dbSource);
  if (!match) throw new Error("SCHEMA_VERSION not found in src/db.js.");
  return Number(match[1]);
}

function main() {
  const bundlePath = resolve(process.argv[2] ?? "dist/worker.js");
  const manifestPath = resolve(process.argv[3] ?? "dist/manifest.json");
  const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
  const wranglerConfig = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  const schemaVersion = readSchemaVersion(readFileSync("src/db.js", "utf8"));
  const bundleBytes = readFileSync(bundlePath);
  const manifest = buildManifest({
    packageJson, wranglerConfig, bundleBytes,
    bundleFile: basename(bundlePath), schemaVersion,
  });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log("Wrote " + manifestPath + " for v" + manifest.version +
    " (schema " + manifest.schema_version + ", sha256 " +
    manifest.worker.sha256 + ")");
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  try { main(); } catch (error) {
    console.error(error?.message ?? "Manifest generation failed.");
    process.exitCode = 1;
  }
}
