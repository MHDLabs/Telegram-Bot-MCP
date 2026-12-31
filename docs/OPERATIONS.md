# Operations

This project runs one personal Telegram bot behind one Cloudflare Worker and one D1 database. All owner administration happens in the Telegram bot.

## Requirements

- Node.js 24.11 or newer for repository tooling.
- Cloudflare Workers and D1.
- A Telegram bot token from BotFather.

## Local development

Install dependencies with npm ci, copy .dev.vars.example to .dev.vars, and set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET there. Run npm run dev for local development. Repository checks are npm run check and npm run compat.

## Deploy

GitHub Actions deploys automatically on every push to main. Before any production deployment it runs Gitleaks against fetched Git history, npm audit --audit-level=high, syntax/unit checks and Worker/MCP compatibility checks. It then verifies the configured D1 database, applies numbered migrations, deploys the Worker, configures the Telegram webhook and checks the live routes.

main is currently unprotected. A push or merge to main triggers production deployment; this repository does not currently rely on a required status-check branch-protection rule or a confirmed protected GitHub Environment approval gate. Treat a merge to main as a production-affecting action.

Required GitHub Actions secrets:

- CLOUDFLARE_API_TOKEN
- CLOUDFLARE_ACCOUNT_ID
- TELEGRAM_BOT_TOKEN

No separate webhook secret is needed in GitHub. During deployment, the workflow derives TELEGRAM_WEBHOOK_SECRET from the bot token, passes it to the Worker, calls Telegram setWebhook and verifies the registered URL and allowed update types with getWebhookInfo. Existing allowed_updates are preserved; message and callback_query are always retained.

For a manual deployment, configure the same Worker secrets and register the webhook through the repository's supported deployment scripts. Do not run manual production deployment without explicit owner authorization.

## Connect the Telegram bot

After the Deploy workflow succeeds, open the bot in Telegram and send /start in a private chat. The first private account to start the bot is registered as the single admin. Use /menu any time to reopen the controls.

## Telegram menu

The menu includes pending OAuth requests, OAuth clients and grants, bot identity and webhook status, observed chats, recent updates, audit events and maintenance controls.

## OAuth approval

When an MCP client starts OAuth, the Worker validates the request and sends its details to the admin chat. The browser displays a waiting page and polls request state. Approval issues the authorization code and redirects to the registered callback. Denial returns access_denied. Pending requests expire after five minutes.

The four archive-content tools require telegram:archive, separate from telegram:read. Existing clients must reconnect and approve that permission. Callback-query identifiers are retained for at most 24 hours; only mcp:-prefixed callback routing data is kept in that telemetry path, with a maximum of 64 UTF-8 bytes. Do not put secrets in callback data. Document uploads are capped at 8 MiB and downloads at 4 MiB.

## Scheduled maintenance

Cloudflare Cron Triggers run two scheduled tasks:

- Every 15 minutes, the Worker expires and removes legacy message-review requests and upload chunks left by older versions. Current code creates no new records in these tables.
- Daily at 03:17 UTC, the Worker removes expired OAuth records, stale rate-limit rows, old audit/update records, expired menu actions and observed chats/contacts beyond their retention window.

The 15-minute task is backward-compatibility cleanup. Keep it enabled while older deployments may have left legacy rows. Archived message history follows its own 30-day retention period. The scheduled handler does not require Queues, Durable Objects, KV or R2.

## Database migrations

The current source candidate uses D1 schema version 11. Migrations 0001–0005 establish OAuth, Telegram admin, webhook and callback state. Migration 0006 adds the bounded message archive and pre-edit snapshots. Migrations 0007 and 0010 created legacy message-review/request-upload tables; migration 0011 adds the legacy admin_requested_at marker. Migration 0008 provides per-message edit locks and 0009 indexes reusable media file IDs.

Migrations are append-only. Never edit or delete an applied migration. The current candidate adds no D1 migration. The published v2.1.0 release remains at schema version 5; do not infer a production database's version from source documentation alone.

For a new database, create the D1 database and apply the numbered migrations using the Wrangler configuration for the intended environment. Verify the database identity before any remote migration. Do not switch or create production databases implicitly.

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
