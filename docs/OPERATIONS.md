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

The GitHub Actions workflow deploys on every push to `main`. It runs unit and compatibility tests, applies D1 migrations, deploys the Worker and checks the live routes.

Required GitHub Actions secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `TELEGRAM_BOT_TOKEN`

Set `TELEGRAM_WEBHOOK_SECRET` on the Cloudflare Worker:

```sh
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

The deploy workflow supplies `TELEGRAM_BOT_TOKEN` from the GitHub secret. The webhook secret is configured directly on the Worker.

## Connect the Telegram bot

Configure the webhook once:

```sh
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d "url=https://<worker-domain>/webhook/telegram" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

Open the bot in Telegram and send `/start` in a private chat. The first private account to start the bot is registered as the single admin. The bot replies with the interactive menu. Use `/menu` any time to reopen it.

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

## Database migration

The current schema version is 3. Migration `0003_telegram_admin.sql` creates the Telegram admin, pending authorization and menu-action tables, then removes the old owner, login-attempt and browser-session tables. Existing OAuth clients and grants are preserved.

Migrations are append-only. Do not edit an applied migration. Back up D1 before making manual database changes.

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

## Troubleshooting

- **Bot does not respond:** verify `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and the configured webhook URL.
- **Approval message is not delivered:** send `/start` to the bot in a private chat and check the bot status menu.
- **Browser keeps waiting:** check that the Telegram webhook is active and that the approval callback reached the Worker.
- **MCP returns 401:** repeat OAuth authorization; the token may be missing, expired or revoked.
