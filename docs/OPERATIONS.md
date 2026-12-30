# Operations

This project runs one personal Telegram bot behind one Cloudflare Worker and one D1 database. All owner administration happens in the Telegram bot.

## Requirements

- Node.js 24.11 or newer.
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

As of 30 December 2026, `main` is protected and requires the `Node.js 24 / unit + compatibility` status check for everyone. This branch-protection result does not establish a separate protected GitHub Environment approval gate for production deployment. The available read-only response also does not confirm a required pull-request review count. Merging PR #2 is still a separate, deployment-triggering action requiring explicit owner authorization.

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

Cloudflare Cron Triggers run two scheduled maintenance tasks:

- Every 15 minutes (`*/15 * * * *`), the Worker expires and removes legacy message-review requests/upload chunks left by older versions. The current code creates no new message-review requests.
- Daily at 03:17 UTC (`17 3 * * *`), the Worker removes expired OAuth records, stale rate-limit rows, old audit/update records, expired menu actions, and observed chats/contacts beyond their retention window.

OAuth endpoints also perform opportunistic cleanup. The 15-minute task is backward-compatibility cleanup for old review uploads only; current direct sends do not persist pending-review uploads. Archived message history follows its own retention period. The scheduled handler does not require Queues, Durable Objects, KV or R2.

## Database migration

The corrective `fix/remove-browser-message-review` branch uses schema version 11. Migrations `0001`–`0005` establish the OAuth, Telegram admin, webhook and callback state; `0006` adds the bounded message archive and pre-edit snapshots; `0007` and `0010` created the legacy message-review/request-upload tables, while `0011` added the legacy `admin_requested_at` marker. The current runtime does not create review requests or upload chunks. Migration `0008` provides the per-message edit lock used during direct edits, and `0009` indexes reusable media file IDs. The runtime migration registry and SQL files must remain aligned. The runtime migration registry and SQL files must remain aligned. The published `v2.1.0` release remains at schema version 5.

Migrations are append-only. Do not edit an applied migration. Back up D1 before making manual database changes. The branch includes guarded D1 export and isolated-restore verification commands; see [Recovery runbook](RECOVERY-RUNBOOK.md). Automated tests use a mocked Wrangler runner. They do not prove a real export, isolated D1 restore, application-level recovery or Worker rollback.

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

A guarded export/manifest utility and an isolated-restore verifier are available in this branch. A real D1 export, isolated restore, application compatibility check and Worker rollback are still unverified. Follow the [Recovery runbook](RECOVERY-RUNBOOK.md) and [Phase 4 handoff](AGENT-HANDOFF-PHASES.md#phase-4--d1-backup-restore-and-rollback). Use a newly created disposable D1 database for restore drills. Production restore, Time Travel restore or Worker rollback requires separate explicit owner approval.

## Troubleshooting

- **Bot does not respond:** verify `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and the configured webhook URL.
- **Approval message is not delivered:** send `/start` to the bot in a private chat and check the bot status menu.
- **Browser keeps waiting:** check that the Telegram webhook is active and that the approval callback reached the Worker.
- **MCP returns 401:** repeat OAuth authorization; the token may be missing, expired or revoked.
