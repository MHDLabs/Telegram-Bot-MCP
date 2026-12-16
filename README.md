# Telegram Bot MCP

A personal Telegram Bot API controller and OAuth-protected MCP server for one owner and one bot, built on Cloudflare Workers + D1.

**MIT · Node.js 22+ · Cloudflare Workers + D1**

> [!IMPORTANT]
> The published `v1.0.0` release is an older, unauthenticated prototype. Do not deploy that release for public or sensitive use. The current OAuth-protected implementation is on `main`; it is being prepared as `v2.0.0` and has not been published as a release yet.

## How it works

- 🤖 **Telegram is the only admin interface.** Open the bot and send `/start` in a private chat. The first private account to start the bot becomes the single admin for that installation. Use `/menu` to reopen the controls.
- 🔐 **OAuth approvals happen in Telegram.** When ChatGPT or another MCP client connects, the browser shows a small waiting page and the bot sends an approval message with **Approve** and **Deny** buttons.
- ✅ **Approve** creates the OAuth authorization code and automatically returns the browser to the client. **Deny** returns the standard `access_denied` response.
- 🧭 **The Telegram menu** manages pending requests, clients, active grants, bot status, observed chats, recent updates, event history and stored data.
- 🧰 **19 typed MCP tools** expose allowlisted Telegram Bot API operations according to the scopes granted to each client, including paginated chat and contact discovery from webhook observations.
- 🧹 **Daily retention cleanup** keeps expired OAuth records and old observed data bounded without requiring paid Cloudflare products.

There is no web admin dashboard, owner login, admin password, browser session or web-based consent form. The MCP endpoint requires OAuth and enforces per-tool scopes.

## Run locally

Requires Node.js 22 or newer.

```sh
npm ci
cp .dev.vars.example .dev.vars
# Add TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET to .dev.vars.
npm run dev
```

Run checks:

```sh
npm run check
npm run compat
```

The compatibility suite uses a SQLite-backed D1 test adapter and a stubbed Telegram API. It does not replace a real Cloudflare deployment or third-party MCP client test.

## Deploy

Production deploys automatically on every push to `main`. GitHub Actions:

1. Runs unit and compatibility checks.
2. Creates the D1 database if it does not exist and applies numbered migrations.
3. Derives the webhook secret from the Telegram bot token, configures it as a Worker secret and deploys the Worker.
4. Registers the Telegram webhook from the Worker and verifies the result.
5. Runs live post-deploy smoke tests for health, OAuth discovery and anonymous MCP rejection.

Configure these GitHub Actions repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `TELEGRAM_BOT_TOKEN`

No separate GitHub secret for `TELEGRAM_WEBHOOK_SECRET` is required by the deployment workflow. For manual deployments, follow [Operations](docs/OPERATIONS.md) and configure the same Worker secrets before registering the webhook.

After deployment, open your bot in Telegram and send `/start` in a private chat. That chat becomes the single admin chat. Use `/menu` to open the controls.

This project is designed to work with Cloudflare Workers and D1 Free plans; Cloudflare usage limits still apply. It does not promise unlimited or unrestricted free operation.

## OAuth connection

Connect an MCP client using the Worker URL and its normal OAuth flow. During authorization, keep the browser page open and approve or deny the request from Telegram. The browser continues automatically after the decision.

## Docs

- [Architecture](docs/ARCHITECTURE.md) · [Product](docs/PRODUCT-SPEC.md)
- [OAuth flow](docs/OAUTH-ARCHITECTURE.md) · [Telegram admin](docs/AUTHENTICATION.md)
- [Operations](docs/OPERATIONS.md) · [Database](docs/DATABASE-SCHEMA.md)
- [MCP tools](docs/MCP-TOOLS.md) · [Telegram capability limits](docs/TELEGRAM-CAPABILITIES.md)
- [Testing](docs/TESTING.md) · [Verification evidence](EVIDENCE.md)

## License

MIT. See [LICENSE](LICENSE).
