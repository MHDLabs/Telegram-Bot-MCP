# Telegram Bot MCP

[![M8ven Score](https://m8ven.ai/badge/mcp/mhdlabs-telegram-bot-mcp-wgzant?v=e0bd30891be0f6bc789d925ffe117a33)](https://m8ven.ai/mcp/mhdlabs-telegram-bot-mcp-wgzant?s=readme)
[![On MCP Radar](https://mcp.liqiwa.com/badge.svg)](https://mcp.liqiwa.com/s/MHDLabs--Telegram-Bot-MCP.html)

A personal MCP server that turns a Telegram bot into an actionable tool for AI agents. The published `v2.1.0` release exposes 33 scoped tools; the active `fix/remove-browser-message-review` branch carries the 40-tool source with a bounded message archive and direct Telegram send/edit operations. Built on Cloudflare Workers + D1.

**MIT · Node.js 24.11+ · Cloudflare Workers + D1**

> [!IMPORTANT]
> **The published `v2.1.0` release is the current release.** It contains 33 typed MCP tools, D1 schema v5, advanced Telegram messaging and the OAuth-protected architecture. The immutable `v2.0.0` release remains available as the previous stable release; `v1.0.0` is an unauthenticated prototype and must not be used for public or sensitive access. Published tags are immutable; see [verification evidence](EVIDENCE.md) and [the agent handoff](docs/AGENT-HANDOFF-PHASES.md) for current status.

## How it works

- 🤖 **Telegram is the only admin interface.** Open the bot and send `/start` in a private chat. The first private account to start the bot becomes the single admin for that installation. Use `/menu` to reopen the controls.
- 🧾 **Message and file ID inspector.** In private chats, send text or media to receive its message/chat/user IDs and available `file_id` / `file_unique_id` metadata. In groups, reply to a message with `/id` or `/fileid` to inspect it without echoing every group message.
- 🔐 **OAuth approvals happen in Telegram.** When ChatGPT or another MCP client connects, the browser shows a small waiting page and the bot sends an approval message with **Approve** and **Deny** buttons.
- ✅ **Approve** creates the OAuth authorization code and automatically returns the browser to the client. **Deny** returns the standard `access_denied` response.
- 🧭 **The Telegram menu** manages pending requests, clients, active grants, bot status, observed chats, recent updates, event history and stored data.
- 🧰 **40 typed MCP tools on this feature branch** expose scoped Telegram operations, including the 30-day local message archive, direct Telegram sends and confirmed edits, Rich Messages, advanced media, albums, keyboards, callbacks, message copying, pin/unpin and bounded file transfer. The published `v2.1.0` release remains at 33 tools until a separately approved release.
- ✨ **Telegram Rich Messages:** agents can send structured HTML with headings, lists, tables, collapsible sections, quotations, code, math, links and supported rich buttons. The bot API feature does not require the owner's personal Telegram Premium subscription; Premium-only features such as custom emoji remain subject to Telegram's own rules.
- 🚀 **Latest release:** `v2.1.0` is published. See [GitHub Releases](https://github.com/MHDLabs/Telegram-Bot-MCP/releases).
- 🧹 **Retention cleanup** cleans up legacy review uploads left by older versions every 15 minutes and runs the broader OAuth/archive retention sweep daily.

There is no web admin dashboard, owner login, admin password, browser session or web-based consent form. The MCP endpoint requires OAuth and enforces per-tool scopes.

## Run locally

Requires Node.js 24.11 or newer.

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
2. Verifies that the configured D1 database already exists, then applies numbered migrations. It refuses to create or switch databases automatically.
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
- [Operations](docs/OPERATIONS.md) · [Database](docs/DATABASE-SCHEMA.md) · [Recovery runbook](docs/RECOVERY-RUNBOOK.md)
- [MCP tools: complete agent reference](docs/MCP-TOOLS.md) · [Rich Messages](docs/RICH-MESSAGES.md) · [Agent message guide](docs/AGENT-MESSAGE-GUIDE.md) · [Telegram capability limits](docs/TELEGRAM-CAPABILITIES.md)
- [Testing](docs/TESTING.md) · [Security model](docs/SECURITY-MODEL.md) · [Verification evidence](EVIDENCE.md)
- [Agent handoff: Phases 3–6](docs/AGENT-HANDOFF-PHASES.md)

## License

MIT. See [LICENSE](LICENSE).
