# Telegram Bot MCP

[![M8ven Score](https://m8ven.ai/badge/mcp/mhdlabs-telegram-bot-mcp-wgzant?v=e0bd30891be0f6bc789d925ffe117a33)](https://m8ven.ai/mcp/mhdlabs-telegram-bot-mcp-wgzant?s=readme)
[![On MCP Radar](https://mcp.liqiwa.com/badge.svg)](https://mcp.liqiwa.com/s/MHDLabs--Telegram-Bot-MCP.html)

A personal, OAuth-protected Telegram Bot API server exposed through the Model Context Protocol (MCP). Connected AI agents can use one Telegram bot to send and manage supported messages, media, polls and callbacks, while the owner approves MCP access and manages the installation in Telegram.

**Latest stable release: [v2.3.2](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.2) · 40 typed MCP tools · D1 schema 12**

**MIT · Node.js 24.11+ for repository tooling · Cloudflare Workers + D1**

> [!IMPORTANT]
> The self-service installer and central Deployer are published and deployed. New users can install an independent Worker + D1 in their own Cloudflare account. The owner has confirmed live tests for a fresh Worker/D1 installation, Force Deploy, delete-and-fresh-install and the Telegram Update Center. v2.3.2 adds D1 identity, shared-database, Cron-preservation and migration-verification safety fixes; its Worker release must be published before the updated central Deployer is deployed. See [verification evidence](EVIDENCE.md). The older v1.0.0 release is an unauthenticated prototype and must not be used for public or sensitive access.

## Product model

- **One installation = one owner, one Telegram bot, one Worker and one D1 database.** Each user deploys into their own Cloudflare account. The central installer and Deployer do not host user bots or user data.
- **Telegram is the only owner interface.** The first eligible private account to send `/start` becomes the admin unless `TELEGRAM_ADMIN_ID` restricts bootstrap. Use `/menu` to reopen controls.
- **MCP access is OAuth-protected.** Authorization uses PKCE S256; the owner approves or denies client access in Telegram. Tools enforce per-client scopes.
- **40 typed tools** cover supported Telegram reads and writes, including Rich Messages, media, albums, inline keyboards, callbacks, message copy/edit, pin/unpin and bounded file transfer.
- **30-day local message archive.** Selected messages and immutable pre-edit snapshots are retained for the archive window. Four archive-content tools require the dedicated `telegram:archive` scope; existing clients must reconnect and approve that scope.
- **Telegram Rich Messages** support structured Telegram Rich HTML, including headings, lists, tables, collapsible sections, quotations, code, math, links and supported buttons. This does not grant unrelated Premium-only features such as custom emoji.

## Self-service installation


- **Installer:** [mhdlabs.github.io/Telegram-Bot-MCP](https://mhdlabs.github.io/Telegram-Bot-MCP/)
- **Central Deployer:** [telegram-bot-mcp-deployer.mhdlab.workers.dev](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/)
- **Deployer health:** [health endpoint](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/health)

The Persian, right-to-left installer accepts a Cloudflare API Token and Telegram Bot Token, detects the Cloudflare account from the token, and automatically generates a Webhook Secret when one is not supplied. Worker and D1 names are currently fixed to `telegram-bot-mcp`; there is no deployment-settings form.

The installer performs real backend steps: validate credentials, create or locate D1, discover and verify the latest stable release, deploy the Worker, write secrets, configure Cron Triggers, register the Telegram webhook and verify the result. Since v2.3.2 the Cron step merges existing schedules instead of replacing them, and the Verify step checks the real D1 migration registry through a protected Worker route (`/internal/verify-installation`, not present in the v2.3.1 bundle).

### Existing installations

When a Worker or D1 with the fixed name already exists, the installer pauses before changing anything and offers:

- **Force deploy:** the Deployer resolves the actual D1 UUID bound to the existing Worker and reuses that database, even when its name differs from the fresh-install default; a same-name decoy database is never substituted.
- **Delete and fresh install:** after a two-step confirmation, the Deployer verifies D1 identity and other Worker references before deletion. Shared or unverifiable databases fail closed. This remains permanently destructive; it is not a migration or backup operation.
- **Cancel:** stop without making the installation changes.

Use the destructive option only after confirming that the Worker and the named D1 database are exactly the installation you intend to remove. See [self-service limitations](docs/SELF-SERVICE.md#known-limitations-and-remaining-assurance) for important edge cases involving custom D1 names and Cron Triggers.

## Over-the-air updates

Each installed Worker checks the latest stable GitHub Release every six hours (`23 */6 * * *`). Release discovery avoids the unauthenticated GitHub API rate limit. Before deployment, the Worker verifies `manifest.json` and the SHA-256 digest of `worker.js`, then uses Cloudflare Worker Versions and Deployments APIs.

The Telegram admin menu includes **🔄 آپدیت‌ها (Update Center)** for checking, manually applying an available update and controlling automatic updates. OTA code deployments retain existing bindings and secrets; Cron Triggers are script-level configuration and are not changed by the version deployment itself.

Autonomous OTA stores the user's Cloudflare API Token as a secret in that user's Worker. This is an intentional, security-deferred trade-off in this release; it is not a least-privilege or independently audited design. Read [security requirements](docs/SECURITY-REQUIREMENTS.md) before deployment.

## Runtime and limits

The Worker runs on Cloudflare Workers with D1 persistence. The project targets Cloudflare Workers and D1 Free plans where possible, but Cloudflare quotas, Telegram API limits and GitHub Release availability still apply. It is not an unlimited hosting service, multi-tenant SaaS, Telegram userbot or complete Telegram-history archive.

## GitHub Actions and release workflow

- Pushes and pull requests run CI on Node.js 24, including syntax checks, unit tests, compatibility checks, Gitleaks history scanning and `npm audit --audit-level=high`.
- A push to `main` deploys the central Deployer Worker and publishes the GitHub Pages installer.
- The old direct deployment of the maintainer's primary Worker is **manual-only** through `workflow_dispatch` and requires the exact `confirm_legacy=LEGACY` input. A normal push to `main` does not deploy that user-facing Worker.
- A `v*` tag runs the release build, validates version metadata, runs test/security gates, builds `worker.js`, `manifest.json` and `worker.js.sha256`, and attaches the artifacts to the matching GitHub Release. Review and publish the release separately.
- `main` is currently unprotected by owner preference. Do not infer a required status-check or protected-environment approval gate.

## Verification snapshot

For the published main head on 31 December 2026, GitHub Actions reported 194 unit tests and 33 compatibility checks passed. The v2.3.2 fix branch passed [CI run 53001045937](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/53001045937) with **210 unit tests**, **33 compatibility checks**, no Gitleaks findings and **0 npm audit vulnerabilities** before its final release-preparation commits; see [EVIDENCE.md](EVIDENCE.md) for the release-order dependency and what remains unverified live.

These automated results are not a substitute for a security audit or a full production regression matrix. The owner separately confirmed the live installation and Telegram tests listed above. See [EVIDENCE.md](EVIDENCE.md).

## OAuth connection

Connect an MCP client using the installed Worker URL with `/mcp` as the MCP endpoint. Complete its standard OAuth flow and approve the request in the Telegram admin chat. Archive-content tools require the additional `telegram:archive` scope; existing grants do not receive it automatically.

## Documentation

- [Self-service installer, Deployer and OTA](docs/SELF-SERVICE.md) · [Architecture](docs/ARCHITECTURE.md) · [Product specification](docs/PRODUCT-SPEC.md)
- [Operations](docs/OPERATIONS.md) · [Database schema](docs/DATABASE-SCHEMA.md) · [HTTP and MCP API contracts](docs/API-CONTRACTS.md)
- [OAuth flow](docs/OAUTH-ARCHITECTURE.md) · [Telegram admin](docs/AUTHENTICATION.md)
- [MCP tools](docs/MCP-TOOLS.md) · [Rich Messages](docs/RICH-MESSAGES.md) · [Agent message guide](docs/AGENT-MESSAGE-GUIDE.md) · [Telegram capability limits](docs/TELEGRAM-CAPABILITIES.md)
- [Testing](docs/TESTING.md) · [Verification evidence](EVIDENCE.md)
- [Security model](docs/SECURITY-MODEL.md) · [Security requirements](docs/SECURITY-REQUIREMENTS.md)
- [Roadmap](docs/ROADMAP.md) · [Acceptance criteria](docs/ACCEPTANCE-CRITERIA.md) · [Development handbook](docs/DEVELOPMENT-HANDBOOK.md)

## License

MIT. See [LICENSE](LICENSE).
