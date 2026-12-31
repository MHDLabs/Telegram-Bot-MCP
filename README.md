# Telegram Bot MCP

[![M8ven Score](https://m8ven.ai/badge/mcp/mhdlabs-telegram-bot-mcp-wgzant?v=e0bd30891be0f6bc789d925ffe117a33)](https://m8ven.ai/mcp/mhdlabs-telegram-bot-mcp-wgzant?s=readme)
[![On MCP Radar](https://mcp.liqiwa.com/badge.svg)](https://mcp.liqiwa.com/s/MHDLabs--Telegram-Bot-MCP.html)

A personal MCP server that turns one Telegram bot into an actionable tool for AI agents. The latest published release, v2.1.0, exposes 33 scoped tools. The current v2.3.0 source candidate expands this to 40 tools, adds a 30-day local message archive with its own OAuth scope, hardens token revocation and release checks, and adds a self-service installation platform with over-the-air updates. Built on Cloudflare Workers + D1.

**MIT · Node.js 24.11+ · Cloudflare Workers + D1**

> [!IMPORTANT]
> The immutable v2.1.0 release (D1 schema version 5, 33 tools) remains the latest published release. The current v2.3.0 source candidate uses 40 typed MCP tools and D1 schema version 12, but it is not published or deployed yet: the self-service installer and deployer URLs are still pending, and no live self-service installation or OTA update has been verified. The immutable v2.0.0 release contains 18 tools; v1.0.0 is an unauthenticated prototype and must not be used for public or sensitive access. See [verification evidence](EVIDENCE.md) for ref-specific test and release history and [docs/SELF-SERVICE.md](docs/SELF-SERVICE.md) for the self-service design.

## How it works

- 🤖 **Telegram is the only admin interface.** Open the bot and send /start in a private chat. The first private account to start the bot becomes the single admin for that installation. Use /menu to reopen the controls.
- 🧾 **Message and file ID inspector.** In private chats, send text or media to receive its message/chat/user IDs and available file_id / file_unique_id metadata. In groups, reply to a message with /id or /fileid to inspect it without echoing every group message.
- 🔐 **OAuth approvals happen in Telegram.** When ChatGPT or another MCP client connects, the browser shows a small waiting page and the bot sends an approval message with Approve and Deny buttons.
- ✅ **Approve** creates the OAuth authorization code and automatically returns the browser to the client. **Deny** returns the standard access_denied response.
- 🧭 **The Telegram menu** manages pending requests, clients, active grants, bot status, observed chats, recent updates, event history and stored data.
- 🧰 **40 typed MCP tools in the current source** expose scoped Telegram operations, including direct messaging, Rich Messages, media, albums, keyboards, callbacks, message copying/editing, pin/unpin, bounded file transfer and the 30-day local archive. Archive-content tools require the dedicated telegram:archive scope; existing clients must reconnect and approve that scope.
- ✨ **Telegram Rich Messages:** agents can send structured HTML with headings, lists, tables, collapsible sections, quotations, code, math, links and supported rich buttons. The bot API feature does not require the owner's personal Telegram Premium subscription; Premium-only features such as custom emoji remain subject to Telegram's own rules.
- 🚀 **Latest published release:** v2.1.0. See [GitHub Releases](https://github.com/MHDLabs/Telegram-Bot-MCP/releases).
- 🛠️ **Self-service installation (v2.3.0 source candidate, not yet published):** a GitHub Pages installer plus a stateless central Deployer Worker create an independent Worker + D1 installation in the user's own Cloudflare account, automatically detecting an existing installation and offering force deploy (data preserved) or confirmed delete-and-reinstall.
- 🔄 **Over-the-air updates (v2.3.0 source candidate):** the Worker checks GitHub Releases every 6 hours, verifies the release manifest and bundle checksum, and can update itself while preserving bindings, secrets and cron triggers. The Telegram Update Center menu (🔄 آپدیت‌ها) offers check, manual update and an auto-update toggle.
- 🧹 **Retention cleanup** removes legacy review uploads left by older versions every 15 minutes and runs the broader OAuth/archive retention sweep daily.

There is no web admin dashboard, owner login, admin password, browser session or web-based consent form. The MCP endpoint requires OAuth and enforces per-tool scopes.

## Runtime requirements

Requires Node.js 24.11 or newer for repository tooling. The Worker runs on Cloudflare Workers with D1 persistence.

## Deploy

### Self-service installer (primary path once published)

The v2.3.0 source candidate adds a self-service platform: a GitHub Pages installer (`site/`) and a stateless central Deployer Worker (`deployer/`, `telegram-bot-mcp-deployer`) that provisions an independent Worker + D1 installation in your own Cloudflare account. The installer runs one real step per request — validate, database, release, deploy, secrets, cron, webhook, verify — and in-Worker migrations 1–12 create or upgrade the tables automatically, with no Wrangler run needed. Its UI is Persian and right-to-left (dark glass design, terminal-style progress log), with a one-click button that opens Cloudflare's token page with the required permissions prefilled; the user pastes only the token and the account is detected automatically (never displayed, nothing stored in the browser). Deployment settings are hardcoded (Worker and database both named `telegram-bot-mcp`, auto-update on) with no mode toggle or validate button; if that Worker or database already exists, the installer warns before changing anything and offers force deploy, confirmed delete-and-fresh-install, or cancel. The completion card shows the MCP server URL and the bot's `t.me` link, and the bot itself shows the MCP link in `/start` and its main menu.

**This path is not live yet.** v2.3.0 is not published or deployed, and the installer and deployer URLs are pending. Until they are published and verified, use the manual/legacy path below. See [docs/SELF-SERVICE.md](docs/SELF-SERVICE.md) for the full workflow, the deployer API, token guidance and the current limitations.

Existing installations are detected automatically: **force deploy** replaces the Worker code while preserving the D1 database, OAuth clients/grants and message archive, and deletion only ever happens after an explicit two-step confirmation in the installer.

After installation, updates arrive over the air: the Worker checks GitHub Releases every 6 hours, verifies `manifest.json`, `worker.js` and its SHA-256 checksum, and updates through the Cloudflare Worker Versions and Deployments APIs while preserving bindings, secrets and cron triggers. Use the Telegram Update Center menu (🔄 آپدیت‌ها) to check for updates, update manually, or toggle automatic updates. Note the honest trade-off in this phase: autonomous OTA requires a Cloudflare API token stored as a Worker secret. Use a dedicated token scoped to Workers Scripts Edit, D1 Edit, Account Settings Read and User Details Read (the installer's token button prefills exactly these), and rotate or revoke it if exposure is suspected.

### Manual / legacy GitHub Actions deployment (current maintainer path)

Until the self-service replacement is published and verified, the maintainer's production deployment still runs through GitHub Actions: **a push or merge to `main` currently still triggers the production deployment workflow.** Before deploying, GitHub Actions scans the fetched Git history with Gitleaks, runs npm audit, unit tests and Worker/MCP compatibility checks. The workflow then verifies the configured D1 database, applies numbered migrations, deploys the Worker, configures the Telegram webhook and runs live smoke checks.

Configure these GitHub Actions repository secrets:

- CLOUDFLARE_API_TOKEN
- CLOUDFLARE_ACCOUNT_ID
- TELEGRAM_BOT_TOKEN

No separate GitHub secret for TELEGRAM_WEBHOOK_SECRET is required by the deployment workflow. It derives the webhook secret from the bot token, configures it as a Worker secret, registers the Telegram webhook and verifies the result.

**Important deployment behavior:** main is currently unprotected. A push or merge to main triggers the production deployment workflow; there is no claim here of a separate protected-environment approval gate. Treat merging as a production-affecting operation.

After deployment, open your bot in Telegram and send /start in a private chat. That chat becomes the single admin chat (unless `TELEGRAM_ADMIN_ID` restricts who may claim it). Use /menu to open the controls.

This project is designed to work with Cloudflare Workers and D1 Free plans only; Cloudflare usage limits still apply. It does not promise unlimited or unrestricted free operation.

## OAuth connection

Connect an MCP client using the Worker URL and its normal OAuth flow. During authorization, keep the browser page open and approve or deny the request from Telegram. Archive-content tools require the additional telegram:archive scope; existing grants do not receive it automatically.

## Documentation

- [Self-service platform](docs/SELF-SERVICE.md) · [Architecture](docs/ARCHITECTURE.md) · [Product specification](docs/PRODUCT-SPEC.md)
- [OAuth flow](docs/OAUTH-ARCHITECTURE.md) · [Telegram admin](docs/AUTHENTICATION.md)
- [Operations](docs/OPERATIONS.md) · [Database schema](docs/DATABASE-SCHEMA.md)
- [MCP tools: complete agent reference](docs/MCP-TOOLS.md) · [Rich Messages](docs/RICH-MESSAGES.md) · [Agent message guide](docs/AGENT-MESSAGE-GUIDE.md) · [Telegram capability limits](docs/TELEGRAM-CAPABILITIES.md)
- [Testing](docs/TESTING.md) · [Security model](docs/SECURITY-MODEL.md) · [Security requirements](docs/SECURITY-REQUIREMENTS.md)
- [Roadmap](docs/ROADMAP.md) · [Verification evidence](EVIDENCE.md)

## License

MIT. See [LICENSE](LICENSE).
