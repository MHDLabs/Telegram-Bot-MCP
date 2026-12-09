# Telegram Bot MCP

A small, single-owner Telegram Bot API bridge and stateless remote MCP server running on Cloudflare Workers.

## What it does

- Exposes one MCP tool: `send_message`.
- Sends text to the owner's private Telegram chat through the official Telegram Bot API.
- Supports plain text and Telegram HTML formatting.
- Lets the owner inspect status, refresh the webhook, and retrieve MCP connection details through the Telegram bot.
- Deploys from `main` with GitHub Actions.

No database, KV, Durable Objects, admin website, multi-user access system, or message-generation feature is included.

## Required GitHub repository secrets

Add all four values under **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Description |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token for deploying Workers. |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID. Kept as a secret as requested. |
| `TELEGRAM_BOT_TOKEN` | Token created with `@BotFather`. |
| `ADMIN_ID` | Numeric Telegram user ID of the sole owner/admin. |

The Cloudflare token should use the **Edit Cloudflare Workers** permission template and be scoped to the intended account. Do not put any of these values in source files or commit them.

There is no manually managed MCP token or webhook secret. Both are derived with HMAC-SHA-256 from the bot token using separate purpose strings. This keeps them stable between deployments. Rotating the bot token also rotates both derived credentials after the next deployment.

## First setup

1. Create a bot with `@BotFather` using `/newbot` and copy its token.
2. Obtain your numeric Telegram user ID. Make sure `ADMIN_ID` is the ID of your personal account, not the bot ID.
3. Create a Cloudflare API token with the Workers permissions described above and copy your Cloudflare account ID.
4. Add the four repository secrets listed above.
5. Push to `main`, or run **Actions → Deploy Worker → Run workflow**.
6. Open your new bot in Telegram and press **Start** (or send `/start`). A bot cannot initiate a private conversation until you have started it.
7. Send `/mcp` to the bot. It replies with the MCP endpoint and its Bearer token.

The workflow installs dependencies, runs checks, deploys the Worker with its runtime secrets, configures the Telegram webhook with a derived secret token, and registers the bot commands.

## Telegram commands

| Command | Description |
| --- | --- |
| `/start` | Start the bot and show help. |
| `/help` | Show available commands. |
| `/status` | Show bot and webhook status. |
| `/mcp` | Return the MCP URL and Bearer credential in the private admin chat. |
| `/refresh` | Re-register the webhook and bot commands. |
| `/ping` | Check that the bot is responding. |

Only messages sent by `ADMIN_ID` in that user's private chat are processed. Other users and group messages are ignored.

## MCP connection

The endpoint is:

`https://<worker-subdomain>.workers.dev/mcp`

Authenticate every MCP request with:

`Authorization: Bearer <token-from-/mcp>`

The only tool is `send_message`:

- `text` (required): message text, up to 4096 Unicode code points.
- `parse_mode` (optional): `HTML` for Telegram-supported HTML formatting. Omit it for plain text.

Messages are sent to the fixed `ADMIN_ID` private chat. The destination cannot be supplied or overridden by an MCP caller. You can then forward the bot's message manually to another Telegram chat.

Treat the Bearer token returned by `/mcp` like a password. It is sent only in the private admin chat, but it will remain in that chat's message history. Revoke the bot token through `@BotFather` if the credential is exposed, update the GitHub secret, deploy again, and request `/mcp` for the new credential.

## Endpoints

- `GET /health` — minimal public health response; contains no secrets.
- `POST /telegram/webhook` — Telegram webhook, validated using `X-Telegram-Bot-Api-Secret-Token`.
- `/mcp` — authenticated stateless Streamable HTTP MCP endpoint.

The MCP endpoint does not enable browser CORS. It is intended for trusted MCP clients that can send the Bearer authorization header.

## Local development

Use Node.js 22 or newer:

```sh
npm install
cp .dev.vars.example .dev.vars
# Edit .dev.vars with test credentials before running locally.
npm run dev
```

Run checks with:

```sh
npm run check
```

Never commit `.dev.vars` or generated secret files.

## Deployment behavior

Every push to `main` and every manual workflow run deploys the Worker and reconfigures the Telegram webhook. GitHub Actions requires the four repository secrets above. If a required secret is missing or invalid, the workflow fails rather than silently deploying a partially configured service.

## License

MIT
