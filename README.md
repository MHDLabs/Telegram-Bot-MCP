# Telegram Bot MCP

A personal Telegram bot controller and OAuth-protected MCP server, built for one owner and one bot on Cloudflare Workers + D1.

**MIT · Node.js 22+ · Cloudflare Workers + D1**

## How it works

- 🤖 **Telegram is the admin panel.** Open the bot and send `/start` once. The first private Telegram account becomes the owner of this installation.
- 🔐 **OAuth approvals happen in Telegram.** When ChatGPT or another MCP client connects, the browser shows a small waiting page and the bot sends an approval message with **Approve** and **Deny** buttons.
- ✅ **Approve** creates the OAuth authorization code and automatically returns the browser to the client. **Deny** returns the standard `access_denied` response.
- 🧭 **The Telegram menu** manages pending requests, clients, active grants, bot status, observed chats, updates, event history and stored data.
- 🧰 **18 typed MCP tools** expose Telegram Bot API operations according to the scopes granted to each client.

There is no web admin dashboard, owner login, admin password, password hashing, browser session or web-based consent form.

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

## Deploy

Production deploys automatically on every push to `main`. GitHub Actions applies D1 migrations, deploys the Worker and runs the post-deploy smoke test.

Configure these GitHub Actions repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `TELEGRAM_BOT_TOKEN`

Set `TELEGRAM_WEBHOOK_SECRET` on the Cloudflare Worker as a Worker secret. Then configure the Telegram webhook:

```sh
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d "url=https://<worker-domain>/webhook/telegram" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

Open your bot in Telegram and send `/start`. That private chat becomes the single admin chat. Use `/menu` to open the controls.

## OAuth connection

Connect an MCP client using the Worker URL and its normal OAuth flow. During authorization, keep the browser page open and approve or deny the request from Telegram. The browser continues automatically after the decision.

## Docs

- [Architecture](docs/ARCHITECTURE.md) · [Product](docs/PRODUCT-SPEC.md)
- [OAuth flow](docs/OAUTH-ARCHITECTURE.md) · [Telegram admin](docs/AUTHENTICATION.md)
- [Operations](docs/OPERATIONS.md) · [Database](docs/DATABASE-SCHEMA.md)
- [MCP tools](docs/MCP-TOOLS.md) · [Testing](docs/TESTING.md)

## License

MIT. See [LICENSE](LICENSE).
