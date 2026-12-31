# Operations

This project runs one personal Telegram bot behind one Cloudflare Worker and one D1 database. All owner administration happens in the Telegram bot.

> Status: the latest published release is v2.1.0 (D1 schema version 5, 33 tools). The v2.3.0 source candidate (40 tools, schema version 12) adds the self-service installer/deployer and OTA updates described below; it is not published or deployed yet, installer/deployer URLs are pending, and no live self-service install or OTA update has been verified. See [SELF-SERVICE.md](SELF-SERVICE.md).

## Requirements

- Node.js 24.11 or newer for repository tooling.
- Cloudflare Workers and D1.
- A Telegram bot token from BotFather.

## Local development

Install dependencies with npm ci, copy .dev.vars.example to .dev.vars, and set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET there. Run npm run dev for local development. Repository checks are npm run check and npm run compat.

## Deploy

### Self-service installer (primary path once published; v2.3.0 candidate)

Once published, new users install through the GitHub Pages installer (`site/`) backed by the stateless central Deployer Worker (`deployer/`, `telegram-bot-mcp-deployer`): one real step per `POST /api/step` call — `validate`, `database`, `release`, `deploy`, `secrets`, `cron`, `webhook`, `verify` — into the user's own Cloudflare account (Workers + D1 free tier only). Existing installations use adopt mode, which preserves the Worker, D1 database, OAuth state and archive, never deletes anything, and writes secrets only when provided. In-Worker migrations 1–12 run automatically; no Wrangler run is needed for tables. This path is not live yet: v2.3.0 is unpublished and installer/deployer URLs are pending. Full procedure, deployer API and token guidance: [SELF-SERVICE.md](SELF-SERVICE.md).

### Legacy GitHub Actions deployment (current maintainer production path)

GitHub Actions deploys automatically on every push to main. Before any production deployment it runs Gitleaks against fetched Git history, npm audit --audit-level=high, syntax/unit checks and Worker/MCP compatibility checks. It then verifies the configured D1 database, applies numbered migrations, deploys the Worker, configures the Telegram webhook and checks the live routes.

main is currently unprotected. A push or merge to main triggers production deployment; this repository does not currently rely on a required status-check branch-protection rule or a confirmed protected GitHub Environment approval gate. Treat a merge to main as a production-affecting action.

Required GitHub Actions secrets:

- CLOUDFLARE_API_TOKEN
- CLOUDFLARE_ACCOUNT_ID
- TELEGRAM_BOT_TOKEN

No separate webhook secret is needed in GitHub. During deployment, the workflow derives TELEGRAM_WEBHOOK_SECRET from the bot token, passes it to the Worker, calls Telegram setWebhook and verifies the registered URL and allowed update types with getWebhookInfo. Existing allowed_updates are preserved; message and callback_query are always retained.

For a manual deployment, configure the same Worker secrets and register the webhook through the repository's supported deployment scripts. Do not run manual production deployment without explicit owner authorization.

This legacy path remains the maintainer's production deployment until the self-service replacement is published and verified; do not assume it has been retired.

## Connect the Telegram bot

After deployment (installer `verify` step or the legacy Deploy workflow), open the bot in Telegram and send /start in a private chat. The first private account to start the bot is registered as the single admin, unless the optional `TELEGRAM_ADMIN_ID` variable restricts who may claim that role. Use /menu any time to reopen the controls.

## Telegram menu

The menu includes pending OAuth requests, OAuth clients and grants, bot identity and webhook status, observed chats, recent updates, audit events and maintenance controls. In the v2.3.0 candidate it also includes the Update Center (🔄 آپدیت‌ها): check for updates, apply an update manually, and toggle automatic OTA updates. The admin is notified once per newly available version.

## OAuth approval

When an MCP client starts OAuth, the Worker validates the request and sends its details to the admin chat. The browser displays a waiting page and polls request state. Approval issues the authorization code and redirects to the registered callback. Denial returns access_denied. Pending requests expire after five minutes.

The four archive-content tools require telegram:archive, separate from telegram:read. Existing clients must reconnect and approve that permission. Callback-query identifiers are retained for at most 24 hours; only mcp:-prefixed callback routing data is kept in that telemetry path, with a maximum of 64 UTF-8 bytes. Do not put secrets in callback data. Document uploads are capped at 8 MiB and downloads at 4 MiB.

## Scheduled maintenance

Cloudflare Cron Triggers run the scheduled tasks (times UTC):

- `*/15` — every 15 minutes, the Worker expires and removes legacy message-review requests and upload chunks left by older versions. Current code creates no new records in these tables.
- `17 3` — daily at 03:17, the Worker removes expired OAuth records, stale rate-limit rows, old audit/update records, expired menu actions and observed chats/contacts beyond their retention window.
- `23 */6 * * *` — every 6 hours (v2.3.0 candidate), the Worker checks GitHub Releases of `MHDLabs/Telegram-Bot-MCP` for a newer version, records the result in `update_state`, notifies the admin once per version, and applies the update automatically if auto-update is enabled. Applying verifies `manifest.json`, `worker.js` and its SHA-256 checksum, then updates through the Cloudflare Worker Versions and Deployments APIs preserving bindings, secrets and cron triggers.

The 15-minute task is backward-compatibility cleanup. Keep it enabled while older deployments may have left legacy rows. Archived message history follows its own 30-day retention period. The scheduled handler does not require Queues, Durable Objects, KV or R2.

## Database migrations

The v2.3.0 source candidate uses D1 schema version 12. Migrations 0001–0005 establish OAuth, Telegram admin, webhook and callback state. Migration 0006 adds the bounded message archive and pre-edit snapshots. Migrations 0007 and 0010 created legacy message-review/request-upload tables; migration 0011 adds the legacy admin_requested_at marker. Migration 0008 provides per-message edit locks and 0009 indexes reusable media file IDs. Migration 0012 adds the `update_state` table for OTA state.

Migrations are append-only. Never edit or delete an applied migration. The published v2.1.0 release remains at schema version 5; do not infer a production database's version from source documentation alone.

In the self-service flow, in-Worker migrations 1–12 run automatically for fresh and existing databases, so no Wrangler run is needed to create or upgrade tables. For the legacy/manual path, create the D1 database and apply the numbered migrations using the Wrangler configuration for the intended environment. Verify the database identity before any remote migration. Do not switch or create production databases implicitly.

## Environment and token handling (v2.3.0 candidate)

User-Worker plain variables: `APP_VERSION`, `SERVICE_VERSION`, `WORKER_NAME`, `AUTO_UPDATE` and optional `TELEGRAM_ADMIN_ID`. User-Worker secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Security-deferred, honestly: autonomous OTA in this phase stores a broad Cloudflare API token as a Worker secret by design. Use a dedicated token scoped to Workers Scripts Edit, D1 Edit and Account Settings Read. Tokens are sent per request to the deployer and are not stored or logged by the deployer or the installer page. If exposure is suspected, create a replacement token, re-run the installer in adopt mode (or update the Worker secret), then revoke the old token; revoking first disables OTA/installer operations until a new token is provided, while the bot keeps running. See [SELF-SERVICE.md](SELF-SERVICE.md) for full guidance.

## Routes

- / — short service information.
- /health — service version and database schema version.
- /webhook/telegram — Telegram updates and bot menu callbacks.
- /oauth/authorize — request Telegram approval.
- /oauth/poll/{id} — browser waiting-page status.
- /oauth/token, /oauth/revoke, /oauth/register — OAuth endpoints.
- /mcp — protected MCP endpoint.
- /.well-known/oauth-authorization-server and /.well-known/oauth-protected-resource — OAuth discovery.

There are no /setup, /login, /dashboard or /recover routes.

## Troubleshooting

- **Bot does not respond:** verify TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and the configured webhook URL.
- **Approval message is not delivered:** send /start to the bot in a private chat and check the bot status menu.
- **Browser keeps waiting:** check that the Telegram webhook is active and the approval callback reached the Worker.
- **MCP returns 401:** repeat OAuth authorization; the token may be missing, expired or revoked.
- **Archive tools return insufficient scope:** reconnect the MCP client and approve telegram:archive.
- **Installer step fails:** fix the reported cause (commonly an under-scoped Cloudflare token) and retry the same step; earlier steps are not rolled back, and re-running in adopt mode reconciles an existing installation without deleting data.
- **No OTA update offered:** check the Update Center (🔄 آپدیت‌ها) manually, confirm the `23 */6 * * *` cron trigger exists, and confirm a newer release with `manifest.json`/`worker.js` is actually published — v2.3.0 itself is not published yet.
- **OTA update fails:** verify `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` secrets and token scopes (Workers Scripts Edit, D1 Edit, Account Settings Read). A bundle whose SHA-256 does not match the manifest is refused by design; do not bypass checksum verification.
