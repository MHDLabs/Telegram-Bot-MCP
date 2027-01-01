# Telegram Bot MCP Deployer

The central Deployer is a stateless Cloudflare Worker behind the GitHub Pages installer. It has no D1 database, session store or per-user installation records. The installer supplies the user's Cloudflare API Token and, for install operations, the Telegram Bot Token with each request. The Deployer uses them for that request and does not persist credentials.

- **Installer:** https://mhdlabs.github.io/Telegram-Bot-MCP/
- **Deployer:** https://telegram-bot-mcp-deployer.mhdlab.workers.dev/
- **Latest stable Worker release:** v2.3.2 (40 MCP tools, D1 schema 12)

> **Release status:** The safety/verification behavior described below ships in v2.3.2. The updated Deployer requires a Worker release containing `/internal/verify-installation`; the v2.3.2 Worker release must be published before this Deployer update is deployed.

## Endpoints

- `GET /health` — `{ ok, service, version }`.
- `GET /api/release` — latest stable GitHub Release of `MHDLabs/Telegram-Bot-MCP`, including its manifest summary.
- `POST /api/accounts` — accepts `{ cloudflareApiToken }`, lists accounts accessible to the token and returns account IDs/names for installer selection.
- `POST /api/step` — executes one installation step per call:
  `{ step, mode: "install" | "adopt", config, state }`.

The installer currently hardcodes both `workerName` and the fresh-install `databaseName` to `telegram-bot-mcp`. It does not expose an Install/Adopt mode toggle. If resources with those names already exist, it presents Force Deploy, Delete and fresh install, or Cancel.

## Installation steps

1. `validate` — validate Cloudflare and Telegram credentials; detect named resources and resolve an existing Worker's actual D1 binding.
2. `database` — find/create the fresh-install D1, or reuse the exact D1 UUID bound to an existing Worker. A same-name D1 already bound to another Worker is not reused.
3. `release` — discover the latest stable Release and verify manifest/asset metadata.
4. `deploy` — download and SHA-256 verify `worker.js`, then create/deploy a Worker Version with the resolved D1 binding.
5. `secrets` — write Telegram bot token, webhook secret, Cloudflare API token and account ID as Worker secrets.
6. `cron` — GET existing Cron Triggers, merge the project's schedules, deduplicate and PUT the combined list.
7. `webhook` — set the Telegram webhook and check the resulting URL.
8. `verify` — check Worker health, call the secret-protected `/internal/verify-installation` endpoint to apply/check real D1 migrations, and verify the Telegram webhook.

An additional explicit `delete` step is used by the installer's two-step Delete and fresh install confirmation. It verifies the target D1 UUID and checks whether any other Worker binds it before the first DELETE. Shared, mismatched, ambiguous or unverifiable resources fail closed.

## Existing installation behavior

- **Force Deploy:** resolves the existing Worker's actual D1 binding by UUID, preserves the binding and existing secret bindings during the Worker Version upload, then refreshes the credentials supplied in the installer form.
- **Delete and fresh install:** deletes only after confirming the Worker/D1 identity and checking other Worker references. D1 deletion is permanent.
- **Cancel:** no install step is run after the validation warning.

The backend retains an `adopt` mode for compatibility. In that mode it preserves the existing Worker/D1, avoids creating or deleting resources, and only writes Telegram secrets when supplied.

### D1 reference scan limits

The Deployer checks Worker scripts and their D1 bindings before reusing an unbound same-name D1 or deleting a D1. To remain within the Cloudflare Workers Free subrequest budget, the check inspects at most **40 other Workers**. If pagination metadata is missing, Cloudflare cannot be queried reliably, the account exceeds that limit, or Cloudflare reports a non-default Worker environment whose D1 binding the available settings endpoint cannot inspect, the operation fails closed and does not reuse/delete the D1. This is a deliberate safety/availability trade-off, not a complete inventory of all Worker environments.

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

## Verification and release compatibility

Since v2.3.2 the user Worker exposes `POST /internal/verify-installation`. It requires `x-telegram-setup-secret` to match `TELEGRAM_WEBHOOK_SECRET`, runs pending migrations, reads the actual `_migrations` table and checks that the expected migration versions exist without unknown versions. The public `/health` endpoint still reports only the source schema constant.

**Release order is mandatory.** The published v2.3.1 Worker bundle does not contain `/internal/verify-installation`. Publish a compatible Worker release (v2.3.2 or later) containing that endpoint **before** deploying the updated central Deployer. If the new Deployer is deployed while the latest stable Worker release is still v2.3.1, the final installer Verify step will fail.

## Version reporting

`DEPLOYER_VERSION` and `SERVICE_VERSION` in `deployer/wrangler.jsonc` are kept equal to the Worker release version (2.3.2); `/health` reports `env.SERVICE_VERSION` when available and falls back to the code constant. A regression test asserts that package, lockfile, Worker and Deployer version metadata stay synchronized.

## Deploy (maintainer)

The central Deployer is deployed by the `Deploy Platform` GitHub Actions workflow on pushes to `main`. For an explicitly authorized manual maintainer deployment:

```sh
npx wrangler deploy -c deployer/wrangler.jsonc
```

It uses Cloudflare Workers only; it has no D1 binding. The user's Cloudflare API Token is stored as a Worker secret on the user's own application Worker for autonomous OTA, not as a secret in this central Deployer. See [Self-Service](../docs/SELF-SERVICE.md) and [Security requirements](../docs/SECURITY-REQUIREMENTS.md).