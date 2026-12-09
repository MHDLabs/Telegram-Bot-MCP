# Telegram Bot MCP

A small, single-owner Telegram Bot API bridge and remote MCP server running on Cloudflare Workers. OAuth 2.1 authorization is approved by the owner through the private Telegram bot chat.

[راهنمای فارسی](README-fa.md)

## What it does

- Exposes one MCP tool: **send_message**.
- Sends text to the owner's private Telegram chat through the official Telegram Bot API.
- Supports plain text and Telegram HTML formatting.
- Uses OAuth 2.1 authorization code flow with PKCE (S256), resource binding, short-lived access tokens, and rotating refresh tokens.
- Uses Client ID Metadata Documents (CIMD) for ChatGPT client discovery.
- Requires the owner to approve each new authorization request in Telegram.
- Provisions its Cloudflare D1 database and applies migrations during deployment.
- Deploys from main with GitHub Actions.

No admin website, multi-user access system, or message-generation feature is included.

## Required GitHub repository secrets

Add these four values under **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Description |
| --- | --- |
| CLOUDFLARE_API_TOKEN | Cloudflare API token for Workers deployment and D1 database management. |
| CLOUDFLARE_ACCOUNT_ID | Cloudflare account ID. |
| TELEGRAM_BOT_TOKEN | Token created with @BotFather. |
| ADMIN_ID | Numeric Telegram user ID of the sole owner/admin. |

All four values are stored as GitHub Actions secrets. Do not put them in source files or commit them.

The Cloudflare API token must have:
- **Workers Scripts: Edit**
- **D1: Edit**

Scope both permissions to the intended Cloudflare account. The D1 permission is needed because the deployment workflow creates the database on first deploy and looks it up on later deploys.

There is no manually managed OAuth client secret, MCP Bearer token, or webhook secret. The Telegram webhook secret is derived with HMAC-SHA-256 from the bot token.

## First setup

1. Create a bot with @BotFather using /newbot and copy its token.
2. Obtain your numeric Telegram user ID. ADMIN_ID must be your personal account ID, not the bot ID.
3. Create a Cloudflare API token with Workers Scripts Edit and D1 Edit permissions, and copy your Cloudflare account ID.
4. Add the four repository secrets listed above.
5. Push to main, or run **Actions → Deploy Worker → Run workflow**.
6. Open your new bot in Telegram and press **Start** (or send /start). A bot cannot initiate a private conversation until you have started it.
7. Send /mcp to the bot to receive the MCP endpoint.

The workflow installs dependencies, runs tests, creates or reuses the `telegram-bot-mcp-auth` D1 database, applies SQL migrations, deploys the Worker, configures the Telegram webhook, and registers bot commands.

The D1 database ID is resolved at deploy time and is not stored as a GitHub secret or committed to the repository.

If one or more deployment secrets are missing, checks still run but deployment is skipped. The workflow summary lists the missing secret names.

## Connect ChatGPT

**Plan availability:** OpenAI's current Help Center lists full custom MCP connections, including write actions, for ChatGPT Business and Enterprise/Edu. Free personal accounts are not listed as supported. This server exposes a write tool, so a Free account cannot connect and use it through ChatGPT even though the server itself is deployed and OAuth-ready. Check the current plan and workspace requirements before attempting the connection.

1. In ChatGPT, open the custom MCP server/app connection flow.
2. Enter the endpoint returned by /mcp: `https://<worker-subdomain>.workers.dev/mcp`.
3. Choose **OAuth** authentication.
4. Start the connection. ChatGPT discovers the OAuth metadata and uses its published client metadata document; no client ID, client secret, or Bearer token needs to be copied manually.
5. The authorization page asks you to approve the connection in your private Telegram chat. Send the exact `/approve CODE` command from the bot message.
6. The browser completes the OAuth redirect and ChatGPT receives its access and refresh tokens.

You still need to add the MCP endpoint to ChatGPT once. OAuth automates authentication and token handling; it does not automatically add an unknown server to your ChatGPT account.

## Telegram commands

| Command | Description |
| --- | --- |
| /start | Start the bot and show help. |
| /help | Show available commands. |
| /status | Show bot and webhook status. |
| /mcp | Return the MCP endpoint. |
| /approve CODE | Approve a pending OAuth authorization request. |
| /deny CODE | Deny a pending OAuth authorization request. |
| /refresh | Re-register the webhook and bot commands. |
| /ping | Check that the bot is responding. |

Only messages sent by ADMIN_ID in that user's private chat are processed. Other users and group messages are ignored. Approval codes expire after five minutes and can be used once.

## MCP tool

The only tool is **send_message**:

- **text** (required): message text, up to 4096 Unicode code points.
- **parse_mode** (optional): HTML for Telegram-supported HTML formatting. Omit it for plain text.

Messages are sent to the fixed ADMIN_ID private chat. The destination cannot be supplied or overridden by an MCP caller. You can then forward the bot's message manually to another Telegram chat.

The tool requires the `telegram:send` OAuth scope. Access tokens expire after one hour. Refresh tokens are rotated when used and expire after 30 days. Tokens are stored as SHA-256 hashes in D1.

## OAuth endpoints

- **GET /.well-known/oauth-protected-resource** — protected resource metadata (RFC 9728).
- **GET /.well-known/oauth-authorization-server** — authorization server metadata (RFC 8414).
- **GET /authorize** — authorization code + PKCE flow.
- **POST /token** — authorization code and refresh token exchange.
- **POST /revoke** — token revocation.
- **GET /oauth/approval-status** — private browser polling endpoint for Telegram owner approval.
- **POST /telegram/webhook** — Telegram webhook, validated using X-Telegram-Bot-Api-Secret-Token.
- **/mcp** — stateless Streamable HTTP MCP endpoint.

The authorization server accepts ChatGPT's HTTPS Client ID Metadata Document URLs and validates the requested redirect URI against the published metadata. The authorization flow requires PKCE S256, validates the MCP resource indicator, and returns issuer identification.

## Local development

Use Node.js 22 or newer:

~~~sh
npm install
cp .dev.vars.example .dev.vars
# Edit .dev.vars with test Telegram credentials.
npm run dev
~~~

OAuth endpoints require a local D1 binding named `DB`. For local OAuth testing, create a local D1 database with Wrangler and configure the binding in a local-only Wrangler config. Production D1 provisioning is handled by GitHub Actions.

Run checks with:

~~~sh
npm run check
~~~

Never commit .dev.vars or generated deployment configuration.

## Deployment behavior

Every push to main and every manual workflow run checks the project. If all four repository secrets are present, the workflow provisions/reuses D1, applies migrations, deploys the Worker, and configures Telegram. If secrets are missing, deployment is skipped with setup instructions in the workflow summary.
