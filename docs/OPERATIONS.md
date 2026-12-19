# Operations

This project runs one personal Telegram bot behind one Cloudflare Worker and one D1 database. All owner administration happens in the Telegram bot.

## Requirements

- Node.js 22 or newer.
- Cloudflare Workers and D1.
- A Telegram bot token from BotFather.

## Local development

```sh
npm ci
cp .dev.vars.example .dev.vars
```

Set these values in `.dev.vars`:

```ini
TELEGRAM_BOT_TOKEN=...
TELEGRAM_WEBHOOK_SECRET=...
```

Then run:

```sh
npm run dev
npm run check
npm run compat
```

## Deploy

The GitHub Actions workflow deploys on every push to `main`. It runs unit and compatibility tests, applies D1 migrations, deploys the Worker, configures the Telegram webhook and checks the live routes.

Required GitHub Actions secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `TELEGRAM_BOT_TOKEN`

No separate webhook secret is needed in GitHub. During deployment, the workflow derives `TELEGRAM_WEBHOOK_SECRET` from the bot token, passes it to the Worker, calls Telegram's `setWebhook`, and verifies the registered URL and allowed update types with `getWebhookInfo`. Existing `allowed_updates` are preserved across deployment; the required `message` and `callback_query` updates are always retained.

For a manual deployment outside GitHub Actions, derive and set the same secret before deploying:

```sh
TELEGRAM_WEBHOOK_SECRET="$(printf '%s' "$TELEGRAM_BOT_TOKEN" | sha256sum | cut -d' ' -f1)"
printf '%s' "$TELEGRAM_WEBHOOK_SECRET" | npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
WORKER_URL="https://<worker-domain>" node scripts/configure-webhook.mjs
```

## Connect the Telegram bot

After the Deploy workflow succeeds, open the bot in Telegram and send `/start` in a private chat. The first private account to start the bot is registered as the single admin. The bot replies with the interactive menu. Use `/menu` any time to reopen it.

## Telegram menu

The menu includes:

- Pending OAuth requests: inspect, approve or deny.
- OAuth clients: view and revoke a client with its grants.
- Active grants: revoke an individual grant.
- Bot status: bot identity and webhook status.
- Observed chats and recent updates.
- Recent audit events.
- Maintenance: delete observed data or clear event history.

## OAuth approval

When an MCP client starts OAuth, the Worker validates the request and sends its details to the admin chat. The browser displays a waiting page and polls the request state. Approval issues the authorization code and the page redirects to the registered callback. Denial returns `access_denied`. Pending requests expire after five minutes.

Callback-query identifiers are retained for at most 24 hours. Only callback data prefixed with `mcp:` is retained for up to 24 hours (maximum 64 UTF-8 bytes); do not put secrets in it. File upload is capped at 8 MiB per document and file download at 4 MiB to bound Worker memory and MCP response size.

## Scheduled maintenance

A Cloudflare Cron Trigger runs D1 retention cleanup daily at 03:17 UTC.
It removes expired OAuth records, stale rate-limit rows, old audit/update
records, expired menu actions, and observed chats/contacts beyond their
retention window. OAuth endpoints also perform opportunistic cleanup.
The scheduled handler does not require Queues, Durable Objects, KV or R2.

## Database migration

The current schema version is 4. Migration `0003_telegram_admin.sql` creates the Telegram admin, pending authorization and menu-action tables, then removes the old owner, login-attempt and browser-session tables. Migration `0004_callback_queries.sql` adds minimal callback-query metadata for the advanced messaging tools. Existing OAuth clients and grants are preserved.

Migrations are append-only. Do not edit an applied migration. Back up D1 before making manual database changes. The repeatable export/restore drill, backup retention policy and Worker rollback runbook are Phase 4 work; do not assume production recovery has been validated.

For local database setup:

```sh
npx wrangler d1 create telegram-bot-mcp
# Put the returned database_id into wrangler.jsonc locally.
npx wrangler d1 migrations apply telegram-bot-mcp --remote
```

## Routes

- `/` — short service information.
- `/health` — service version and database schema version.
- `/webhook/telegram` — Telegram updates and bot menu callbacks.
- `/oauth/authorize` — request Telegram approval.
- `/oauth/poll/{id}` — browser waiting-page status.
- `/oauth/token`, `/oauth/revoke`, `/oauth/register` — OAuth endpoints.
- `/mcp` — protected MCP endpoint.
- `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource` — OAuth discovery.

There are no `/setup`, `/login`, `/dashboard` or `/recover` routes.

## Recovery status

D1 export/restore and Worker rollback have not yet been verified end-to-end. Follow [Agent Handoff: Phase 4](AGENT-HANDOFF-PHASES.md#phase-4--d1-backup-restore-and-rollback). Use an isolated non-production database for drills. Production restore or rollback requires explicit owner approval.

## Troubleshooting

- **Bot does not respond:** verify `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and the configured webhook URL.
- **Approval message is not delivered:** send `/start` to the bot in a private chat and check the bot status menu.
- **Browser keeps waiting:** check that the Telegram webhook is active and that the approval callback reached the Worker.
- **MCP returns 401:** repeat OAuth authorization; the token may be missing, expired or revoked.
