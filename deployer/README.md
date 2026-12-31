# Telegram Bot MCP Deployer

The central Deployer is a stateless Cloudflare Worker behind the GitHub Pages installer. It has no D1 database, session store or per-user installation records. The installer supplies the user's Cloudflare API Token and, for install operations, the Telegram Bot Token with each request. The Deployer uses them for that request and does not persist credentials.

- **Installer:** https://mhdlabs.github.io/Telegram-Bot-MCP/
- **Deployer:** https://telegram-bot-mcp-deployer.mhdlab.workers.dev/
- **Application release:** v2.3.1 (40 MCP tools, D1 schema 12)

## Endpoints

- `GET /health` — `{ ok, service, version }`.
- `GET /api/release` — latest stable GitHub Release of `MHDLabs/Telegram-Bot-MCP`, including its manifest summary.
- `POST /api/accounts` — accepts `{ cloudflareApiToken }`, lists accounts accessible to the token and returns account IDs/names for installer selection.
- `POST /api/step` — executes one installation step per call:
  `{ step, mode: "install" | "adopt", config, state }`.

The installer currently hardcodes both `workerName` and `databaseName` to `telegram-bot-mcp`. It does not expose an Install/Adopt mode toggle. If resources with those names already exist, it presents Force Deploy, Delete and fresh install, or Cancel.

## Installation steps

The normal installer sequence is:

1. `validate` — validate the Cloudflare account/token and Telegram bot token; detect same-name existing resources.
2. `database` — find or create the D1 database with the fixed name.
3. `release` — discover the latest stable Release and verify manifest/asset metadata.
4. `deploy` — download and SHA-256 verify `worker.js`, then create/deploy a Worker Version and configure bindings/variables.
5. `secrets` — write Telegram bot token, webhook secret, Cloudflare API token and account ID as Worker secrets.
6. `cron` — write the project schedules (`*/15 * * * *`, `17 3 * * *`, `23 */6 * * *`).
7. `webhook` — set the Telegram webhook and check the resulting URL.
8. `verify` — check the user Worker's `/health` response and webhook registration.

An additional explicit `delete` step is used by the installer's two-step Delete and fresh install confirmation. It deletes the Worker with the fixed name and the D1 database found under the fixed name. D1 deletion is permanent; callers must ensure both resources belong to the installation being removed.

## Existing installation behavior

- **Force Deploy:** deploys a new Worker bundle while preserving existing bindings, including a D1 binding, and inherits existing secret bindings during the version upload. The following secrets step writes current form credentials and webhook settings.
- **Delete and fresh install:** deletes the fixed-name Worker and D1, then the installer begins a fresh installation.
- **Cancel:** no install step is run after the validation warning.

The backend keeps an `adopt` mode for compatibility. In that mode it preserves the existing Worker/D1, avoids creating or deleting resources, and only writes Telegram secrets when supplied. Cloudflare credentials are still stored on the user Worker to enable OTA.

**Fixed-name limitation:** the install-mode database step searches D1 by the configured database name, while Worker deployment preserves an existing Worker D1 binding. An existing Worker bound to a differently named database is not a generally supported Force Deploy layout. Review actual bindings and resource identities before proceeding.

## Request and error behavior

Credentials arrive in each request and are not intended to be stored as Deployer state. Responses return non-secret identifiers and structured errors:

```json
{ "ok": false, "step": "deploy", "error": {
  "code": "cloudflare", "message": "Cloudflare API failed",
  "upstream_status": 403
} }
```

Error messages are sanitized so credential values are not echoed. Each call performs one step; earlier successful steps are not automatically rolled back when a later step fails. The installer can retry the failed step.

The Deployer currently returns wildcard CORS headers for browser access. CORS is not an authorization mechanism; the user's credentials authorize upstream Cloudflare/Telegram calls.

## Verification boundaries

The installer's `verify` step checks Worker health and the Telegram webhook URL. The application `/health` endpoint reports the source schema constant; it does not itself run D1 migrations or query the live `_migrations` table. In-Worker migrations run when a D1-backed application route or scheduled handler invokes `applyMigrations`.

The Cron step writes the three project schedules as a set; custom Cron Triggers on an existing Worker are not guaranteed to be preserved. OTA Worker Version/Deployment operations do not alter script-level Cron Triggers.

## Version reporting note

At the reviewed v2.3.1 source head, `deployer/src/index.js` has `DEPLOYER_VERSION = "2.3.0"`, while `deployer/wrangler.jsonc` sets `SERVICE_VERSION = "2.3.1"`. The `/health` endpoint uses the former code constant and therefore reports 2.3.0 until that code constant is updated. This does not change the application release version.

## Deploy (maintainer)

The central Deployer is deployed by the `Deploy Platform` GitHub Actions workflow on pushes to `main`. For an explicitly authorized manual maintainer deployment:

```sh
npx wrangler deploy -c deployer/wrangler.jsonc
```

It uses Cloudflare Workers only; it has no D1 binding. The user's Cloudflare API Token is stored as a Worker secret on the user's own application Worker for autonomous OTA, not as a secret in this central Deployer. See [Self-Service](../docs/SELF-SERVICE.md) and [Security requirements](../docs/SECURITY-REQUIREMENTS.md).