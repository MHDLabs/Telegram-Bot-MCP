# Operations

Telegram Bot MCP runs one bot for one owner, with one Cloudflare Worker and one D1 database per installation. Owner administration happens in the Telegram bot. The self-service installation platform is live.

> **Current release:** [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1), 40 typed MCP tools, D1 schema version 12. Installer: [mhdlabs.github.io/Telegram-Bot-MCP](https://mhdlabs.github.io/Telegram-Bot-MCP/). Deployer: [telegram-bot-mcp-deployer.mhdlab.workers.dev](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/).

## Requirements

- Node.js 24.11 or newer for repository tooling.
- Cloudflare Workers and D1 in the user's account.
- A Telegram bot token from BotFather.
- A Cloudflare API Token with the permissions needed by the installer and OTA workflow.

## Local development

For contributor development, install dependencies with `npm ci`, copy `.dev.vars.example` to `.dev.vars`, and provide the required development-only Worker secrets. `npm run dev` starts the local Wrangler development server. Repository checks are `npm run check` and `npm run compat`.

For work on the repository owner's machine, follow the repository-specific authorization rules: do not install, download, execute or test anything on that private machine without explicit permission. Project builds and tests for owner-directed work run through GitHub Actions.

## Deployment paths

### Self-service installer (normal path)

Use the [GitHub Pages installer](https://mhdlabs.github.io/Telegram-Bot-MCP/). It deploys an independent Worker + D1 into the user's own Cloudflare account. No fork, local Wrangler installation or GitHub Actions access is required for an end user.

The installer accepts a Cloudflare API Token and Telegram Bot Token, detects the accessible Cloudflare account(s), generates a Webhook Secret when omitted, and runs the real Deployer steps in order:

1. `validate` — validate Cloudflare and Telegram credentials and detect the standard-name resources.
2. `database` — find or create D1 named `telegram-bot-mcp`.
3. `release` — discover the latest stable GitHub Release and verify its manifest/checksum.
4. `deploy` — deploy the verified Worker bundle and configure its D1 binding/variables.
5. `secrets` — write Telegram and Cloudflare secrets to the user Worker.
6. `cron` — configure the project's three Cron Triggers.
7. `webhook` — register and verify the Telegram webhook.
8. `verify` — check Worker `/health` and the Telegram webhook URL. In the unreleased fix branch, it also calls `/internal/verify-installation` to apply and inspect the real D1 migration registry; this requires the matching new Worker release.

Each step is a real request to the stateless Deployer. Failed steps are reported and can be retried; earlier successful steps are not rolled back automatically. See [Self-Service](SELF-SERVICE.md) for the API contract and recovery behavior.

### Existing installation choices

When the installer finds a Worker or D1 with the fixed name, it pauses before writing and offers:

- **Force Deploy:** the fix branch resolves the D1 database from the existing Worker's actual D1 binding, verifies its UUID and uses that identity for the new Worker Version. This avoids switching to a same-name decoy and supports an existing differently named D1 when the binding is unambiguous. The deployed v2.3.1 Deployer does not yet include this fix.
- **Delete and fresh install:** after a two-step confirmation, deletes the Worker named `telegram-bot-mcp` and the D1 database found under the same fixed name, then begins a new installation. This permanently deletes that D1 database and its data.
- **Cancel:** exits without making the installation changes.

The owner confirmed live tests of a fresh install, Force Deploy, delete-and-fresh-install, and Telegram Update Center interaction. The new D1 identity, shared-database guards, non-default environment refusal and migration verification are CI-tested on the fix branch only; they have not been deployed or live-tested. The UI still fixes the target Worker name and fresh-install D1 name, but the fix branch can preserve the actual bound D1 name during Force Deploy.

### Maintainer GitHub Actions

The current workflow behavior is:

- Push or pull request: CI runs.
- Push to `main`: deploys the central Deployer Worker and publishes GitHub Pages.
- Push of a `v*` tag: builds the release bundle and attaches `worker.js`, `manifest.json` and `worker.js.sha256` to the matching release.
- Legacy direct deployment of the maintainer's primary Worker: manual-only via `workflow_dispatch` and requires `confirm_legacy=LEGACY`.

A normal push or merge to `main` does **not** deploy the maintainer's primary Telegram Bot MCP Worker. `main` is unprotected by owner preference; no required status checks or protected-environment approval gate are claimed.

The legacy deployment workflow, when explicitly dispatched with the confirmation input, uses these repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `TELEGRAM_BOT_TOKEN`

It derives the webhook secret from the bot token, applies SQL migrations, deploys the primary Worker, configures Telegram webhook and runs its selected smoke checks. Do not dispatch this workflow unless the exact production target and operation have been approved.

## Connect the Telegram bot

After the installer reports success, open the bot in Telegram and send `/start` in a private chat. The first eligible private account is registered as the single admin, unless `TELEGRAM_ADMIN_ID` restricts who may claim that role. Use `/menu` to reopen the controls.

## Telegram menu and Update Center

The menu includes pending OAuth requests, OAuth clients and grants, bot identity and webhook status, observed chats, recent updates, audit events and maintenance controls. The **🔄 آپدیت‌ها** Update Center lets the admin check for a new release, apply an available update manually and enable/disable automatic updates. The owner confirmed the Update Center interaction in a live Telegram bot; that confirmation is not a complete scheduled OTA/rollback test.

## OAuth approval and archive permission

When an MCP client starts OAuth, the Worker validates the request and sends its details to the registered admin chat. The browser displays a waiting page and polls request state. Approval issues an authorization code and redirects to the registered callback. Denial returns `access_denied`. Pending approvals expire after five minutes.

The four archive-content tools require `telegram:archive`, separate from `telegram:read`. Existing clients must reconnect and explicitly approve that permission. Callback-query identifiers are retained for at most 24 hours; only `mcp:`-prefixed callback routing data is kept in that telemetry path, with a maximum of 64 UTF-8 bytes. Do not put secrets in callback data. Document uploads are capped at 8 MiB and downloads at 4 MiB.

## Scheduled maintenance

Cloudflare Cron Triggers run in UTC:

- `*/15 * * * *` — every 15 minutes, remove legacy message-review requests and upload chunks left by older versions. Current code creates no new records in those tables.
- `17 3 * * *` — daily at 03:17, expire OAuth/archive data, stale rate-limit rows, old audit/update records, menu actions and observed chat/contact rows beyond their retention window.
- `23 */6 * * *` — every six hours, check GitHub Releases for a newer stable version, record state in `update_state`, notify the admin once per version and automatically apply the update when enabled.

The fix branch's install/Force Deploy Cron step reads the existing schedule list, merges the three project schedules, deduplicates them and writes the combined result so custom Cron Triggers are retained. The deployed v2.3.1 Deployer still writes the project schedules as a set until the updated Deployer is deployed. OTA Worker Version/Deployment operations do not modify script-level Cron Triggers.

## Database migrations

The current application uses D1 schema version **12**. Migrations 0001–0012 are numbered, append-only and mirrored between `migrations/` and `src/migrations.js`.

- 0001–0005 establish the base OAuth, Telegram admin, webhook and callback state.
- 0006 adds the bounded message archive and pre-edit snapshots.
- 0007 and 0010 retain legacy message-review and temporary-upload tables for compatibility.
- 0008 adds per-message edit locks.
- 0009 indexes reusable media file IDs.
- 0011 adds the legacy admin-request marker.
- 0012 adds the `update_state` table for OTA state.

The Worker executes pending migrations when a D1-backed route or scheduled handler calls `applyMigrations`. The fix branch adds a secret-protected `/internal/verify-installation` route used by the Deployer Verify step: it applies migrations and reads the actual `_migrations` table. The public `/health` route still reports the source schema constant only. The new endpoint requires a new Worker release before the updated Deployer is deployed. A migration-registry check is not a D1 export/restore or data-integrity drill.

Never edit or delete an applied migration. Add a new numbered migration and update the runtime registry. The old direct GitHub Actions deployment is manual-only and applies migrations through Wrangler when explicitly dispatched.

## Worker variables and secrets

Plain variables:

- `APP_VERSION`
- `SERVICE_VERSION`
- `WORKER_NAME`
- `AUTO_UPDATE`
- optional `TELEGRAM_ADMIN_ID`

Worker secrets:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

Autonomous OTA requires the Cloudflare API Token to be stored as a Worker secret in the user's account. This is a known security-deferred trade-off. The installer sends the token to the Deployer per request; the Deployer is stateless and does not maintain a user credential database. If a token may have been exposed, create and install a replacement token first, then revoke the old token. Revoking first disables OTA until a replacement is configured, while the bot itself may continue to run. See [Self-Service](SELF-SERVICE.md) and [Security requirements](SECURITY-REQUIREMENTS.md).

## Routes

- `/` — short service information.
- `/health` — service version, app version and source schema version.
- `/webhook/telegram` — Telegram updates and bot-menu callbacks.
- `/oauth/authorize` — request Telegram approval.
- `/oauth/poll/{id}` — browser waiting-page status.
- `/oauth/token`, `/oauth/revoke`, `/oauth/register` — OAuth endpoints.
- `/mcp` — protected MCP endpoint.
- `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource` — OAuth discovery.

There are no web owner-dashboard, password-login, or browser-based consent routes.

## Troubleshooting

- **Bot does not respond:** verify `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and the webhook URL. Check `getWebhookInfo` from the admin menu.
- **Approval message is not delivered:** send `/start` to the bot in a private chat and check the registered admin chat.
- **Browser keeps waiting:** check that the Telegram webhook is active and that the approval callback reached the Worker.
- **MCP returns 401:** repeat OAuth authorization; the token may be missing, expired or revoked.
- **Archive tools return insufficient scope:** reconnect the MCP client and approve `telegram:archive`.
- **Installer account detection fails:** confirm that the Cloudflare token can list the intended account and has the permissions required by the installer.
- **Installer step fails:** read the failed step and sanitized upstream status, correct the cause and retry that step. Earlier successful steps are not rolled back automatically.
- **D1 appears healthy but first MCP/OAuth request fails:** `/health` alone does not apply migrations. In the updated platform, the installer Verify step calls `/internal/verify-installation` to apply and inspect the migration registry; this requires the compatible new Worker release. Inspect the D1 binding and migration errors.
- **Custom Cron Triggers disappear after Force Deploy:** the fix branch merges current schedules with required project Cron Triggers. Until the updated Deployer is deployed, record custom schedules before replacing an existing Worker.
- **No OTA update appears:** check the Update Center manually, confirm the `23 */6 * * *` schedule is configured, and confirm a newer stable release exists.
- **OTA update fails:** verify `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and the token scopes. A bundle whose SHA-256 does not match the manifest is rejected; do not bypass checksum verification.

For the exact installer API, D1 identity checks, the 40-other-Worker Free-plan scan cap and release sequencing requirement, see [Self-Service](SELF-SERVICE.md).