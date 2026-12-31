import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const config = JSON.parse(
  fs.readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
);
const deployerConfig = JSON.parse(
  fs.readFileSync(new URL("../deployer/wrangler.jsonc", import.meta.url), "utf8"),
);

test("Cloudflare Workers enables Node.js compatibility required by Agents SDK", () => {
  assert.ok(
    Array.isArray(config.compatibility_flags) &&
      config.compatibility_flags.includes("nodejs_compat"),
    "wrangler.jsonc must enable nodejs_compat",
  );
  assert.ok(
    config.compatibility_date >= "2024-09-23",
    "nodejs_compat v2 requires a compatibility date on or after 2024-09-23",
  );
});

test("fetch_redirect_error is absent: it breaks release lookup/downloads", () => {
  // The flag makes redirect handling throw in Workers; github.com
  // release discovery and asset downloads must follow redirects.
  assert.ok(!config.compatibility_flags.includes("fetch_redirect_error"));
  assert.ok(!deployerConfig.compatibility_flags.includes("fetch_redirect_error"));
});

test("Worker source maps are uploaded for runtime exception diagnostics", () => {
  assert.equal(config.upload_source_maps, true);
});

test("the production D1 binding and Worker entry point remain configured", () => {
  assert.equal(config.main, "src/index.js");
  assert.ok(
    config.d1_databases?.some(
      (database) => database.binding === "DB" &&
        database.database_name === "telegram-bot-mcp",
    ),
    "the DB D1 binding must remain configured",
  );
});

test("self-service vars and the 6-hour OTA cron are configured", () => {
  assert.equal(config.vars.APP_VERSION, "2.3.0");
  assert.equal(config.vars.WORKER_NAME, "telegram-bot-mcp");
  assert.ok("AUTO_UPDATE" in config.vars);
  assert.deepEqual(config.triggers.crons,
    ["17 3 * * *", "*/15 * * * *", "23 */6 * * *"]);
});
