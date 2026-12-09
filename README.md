# Telegram Bot MCP

A minimal public MCP server that sends Telegram messages through a Telegram bot using Cloudflare Workers.

[راهنمای فارسی](README-fa.md)

## What it does

- Exposes one MCP tool: **send_message**.
- Accepts a numeric Telegram user or chat ID and message text.
- Sends the message through the official Telegram Bot API.
- Supports plain text and Telegram HTML formatting.
- No OAuth, API key, Bearer token, admin approval, database, or webhook.
- Deploys from `main` with GitHub Actions.

## Important: public access

The MCP endpoint is intentionally unauthenticated. Anyone who can reach it can invoke `send_message` using this bot. Do not use a bot token that has access to sensitive chats or workflows. Public access can be abused to send unsolicited messages and consume API resources. Add platform-level rate limiting or access control before exposing it to untrusted traffic if abuse becomes a concern.

Telegram bots cannot initiate a private conversation. The recipient must first open the bot and press Start or send it a message. The numeric ID must be supplied by the user; never guess it from a username.

## Required GitHub repository secrets

| Secret | Description |
| --- | --- |
| CLOUDFLARE_API_TOKEN | Cloudflare API token with Workers Scripts: Edit permission. |
| CLOUDFLARE_ACCOUNT_ID | Cloudflare account ID. |
| TELEGRAM_BOT_TOKEN | Token created with @BotFather. |

## Setup

1. Create a Telegram bot with @BotFather.
2. Add the three GitHub repository secrets above.
3. Push to `main`, or run **Actions → Deploy Worker → Run workflow**.
4. The workflow deploys the Worker and prints its URL.

The only Worker secret is `TELEGRAM_BOT_TOKEN`. No D1 database or Telegram webhook is used.

## Connect an MCP client

Use `https://<worker-subdomain>.workers.dev/mcp` and choose no authentication if prompted.

## MCP tool: `send_message`

- `chat_id` (required): numeric Telegram user or chat ID, supplied by the user.
- `text` (required): 1-4096 Unicode code points.
- `parse_mode` (optional): `HTML`; omit for plain text.

The agent must ask for the numeric recipient ID before invoking the tool unless it was already explicitly provided. It must not invent or infer an ID.

## Local development

Requires Node.js 22 or newer.

```sh
npm install
cp .dev.vars.example .dev.vars
# Add a test bot token to .dev.vars.
npm run dev
npm run check
```

Never commit `.dev.vars`.
