# Telegram Bot MCP

A self-hosted Telegram bot controller and OAuth-protected MCP server for Cloudflare Workers.

**MIT · Node.js 22+ · Workers + D1**

> [!WARNING]
> The published `v1.0.0` release is an unauthenticated prototype. The current `main` branch adds OAuth protection, but has **not** been verified against a live deployment, a real Telegram bot, or a third-party MCP client. Do not expose the v1.0.0 endpoint to untrusted users or sensitive chats.

## What it does

- 🔐 Single-owner setup, secure sessions and an owner dashboard.
- 🔑 OAuth authorization code flow with PKCE S256, scopes, token rotation and revocation.
- 🤖 18 typed MCP tools for Telegram Bot API operations. No unrestricted API proxy.
- 📥 Secret-validated webhook with update deduplication.
- 🗄️ D1-backed state, audit events and migrations. Message text is not stored.

## Quick start

Requires Node.js 22 or newer.

```sh
npm ci
cp .dev.vars.example .dev.vars
# Add a test bot token to .dev.vars.
npm run dev
```

Run the checks:

```sh
npm run check
npm run compat
```

## Deploy

Production deploys automatically on every push to `main`. The GitHub Actions workflow runs the test suites, applies D1 migrations, deploys to Cloudflare Workers and verifies the live routes with a post-deploy smoke test. A manual `workflow_dispatch` trigger remains available for redeploys. Pull requests and pushes to other branches do not deploy to production.

The repository must have `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `TELEGRAM_BOT_TOKEN` configured as GitHub Actions secrets. Follow [Operations](docs/OPERATIONS.md) for database setup, secrets, owner bootstrap, webhook configuration and recovery.

## Docs

- [Product and architecture](docs/PRODUCT-SPEC.md) · [Architecture](docs/ARCHITECTURE.md)
- [MCP tools](docs/MCP-TOOLS.md) · [OAuth](docs/OAUTH-ARCHITECTURE.md)
- [Security requirements](docs/SECURITY-REQUIREMENTS.md) · [Operations](docs/OPERATIONS.md)
- [Testing](docs/TESTING.md) · [Verification evidence](EVIDENCE.md)
- [Roadmap](docs/ROADMAP.md) · [Changelog](CHANGELOG.md)

## License

MIT. See [LICENSE](LICENSE).

A small bot can still make a big difference. ✨
