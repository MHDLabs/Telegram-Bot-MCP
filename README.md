# Telegram Bot MCP

<escape></escape>
A minimal MCP server for sending Telegram messages through a Telegram bot, running on Cloudflare Workers.

**Current version: 1.0.0 · License: MIT**

[راهنمای فارسی](README-fa.md)

> [!WARNING]
> **SECURITY WARNING — NOT SAFE FOR PUBLIC OR SENSITIVE USE**
>
> The MCP endpoint has no authentication or authorization. Anyone who can reach the endpoint can invoke the messaging tool through your bot. Do not use a bot token that can access private, sensitive, or important chats. This project is an intentionally minimal baseline, not a secure multi-user service. Use it only in a controlled environment and add real access control and rate limiting before exposing it to untrusted users.

## Features

- One MCP tool: **send_message**.
- Sends text through the official Telegram Bot API.
- Supports plain text and Telegram HTML formatting.
- Uses a numeric Telegram user or chat ID supplied by the user.
- Runs as a stateless HTTP MCP service on Cloudflare Workers.
- GitHub Actions can deploy the Worker from the main branch.
- A version tag builds a bundled **worker.js** and attaches it to the matching GitHub Release.
- No OAuth, API key, Bearer token, allowlist, database, inbound updates, or webhook is implemented.

## Important limitations

- The service is public and unauthenticated. There is no per-user identity or access control.
- There is no application-level rate limit or usage quota.
- The bot cannot start a private conversation with a user. The user must first open the bot and press Start or send it a message.
- The recipient's numeric ID must be supplied by the user. Never guess or infer it from a username.
- The server sends messages only. It does not read chat history or receive incoming Telegram updates.

## Deploy

Choose one deployment method:

### GitHub Actions

The existing **Deploy Worker** workflow deploys from **main** when all three repository secrets are configured:

| Secret | Purpose |
| --- | --- |
| CLOUDFLARE_API_TOKEN | Cloudflare API token with permission to edit Workers scripts. |
| CLOUDFLARE_ACCOUNT_ID | Cloudflare account ID. |
| TELEGRAM_BOT_TOKEN | Token created with @BotFather. |

It can also be started manually from **Actions → Deploy Worker → Run workflow**.

### GitHub Release artifact

Push a semantic version tag such as **v1.0.0**. The **Build Release** workflow:

1. Checks that the tag matches the version in package.json.
2. Installs dependencies and runs the project checks.
3. Bundles the Worker using Wrangler's own bundler.
4. Names the single-file bundle **worker.js**.
5. Creates a draft GitHub Release if one does not exist yet, then attaches worker.js and its SHA-256 checksum.

This workflow builds and attaches the artifact. It does **not** deploy to Cloudflare. Keep a draft release unpublished until the workflow has completed and the asset is visible.

For manual deployment using the Cloudflare Dashboard, see [DEPLOY-CLOUDFLARE.md](DEPLOY-CLOUDFLARE.md). The Persian guide is [DEPLOY-CLOUDFLARE-fa.md](DEPLOY-CLOUDFLARE-fa.md).

## Connect an MCP client

Use the deployed endpoint:

- MCP: **https://YOUR-WORKER.workers.dev/mcp**
- Health: **https://YOUR-WORKER.workers.dev/health**

Choose no authentication in the client. This is required by the current unauthenticated implementation and is also the reason the endpoint must not be exposed to untrusted users.

## MCP tool: send_message

| Input | Description |
| --- | --- |
| chat_id | Required numeric Telegram user or chat ID, supplied by the user. |
| text | Required message text, 1–4096 Unicode code points. |
| parse_mode | Optional. The only supported value is HTML. Omit it for plain text. |

The tool description instructs the agent to ask for the numeric recipient ID unless it was already explicitly provided. This instruction is not an authorization control.

## Local development

Requires Node.js 22 or newer.

~~~~sh
npm install
cp .dev.vars.example .dev.vars
# Put a test bot token in .dev.vars.
npm run dev
npm run check
~~~~

Never commit .dev.vars or a real bot token.

## License

This project is released under the MIT License. See [LICENSE](LICENSE).
