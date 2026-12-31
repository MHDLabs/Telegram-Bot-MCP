# Roadmap

## Release and deployment status

- **Latest stable release:** [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1), published 31 December 2026.
- **Current application surface:** 40 typed MCP tools, D1 schema version 12, including the 30-day archive and the dedicated `telegram:archive` OAuth scope.
- **Self-service platform:** implemented, published and deployed. [Installer](https://mhdlabs.github.io/Telegram-Bot-MCP/), [Deployer](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/).
- **Latest source head reviewed:** `542c39b1a2dd620ca7a4c2fd7f3c4a57bb58c154` on `main`.
- **Previous releases:** [v2.3.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.0), [v2.2.0 history in the changelog](../CHANGELOG.md), [v2.1.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.1.0), [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0).
- **Legacy v1.0.0:** unauthenticated prototype; do not deploy for public or sensitive access.

## Implemented capabilities

| Area | Status |
| --- | --- |
| Telegram-only single-owner administration | Implemented |
| OAuth Authorization Code + PKCE S256, Telegram consent, client registration, refresh-token rotation and client-bound revocation | Implemented |
| Typed, scoped Telegram MCP tools | 40 tools in v2.3.1 |
| Rich Messages, media, albums, keyboards, callbacks and bounded file transfer | Implemented |
| Direct message sends and confirmed message edits | Implemented |
| 30-day local archive with immutable pre-edit snapshots | Implemented; archive-content tools require `telegram:archive` |
| D1 schema and append-only migrations | Schema version 12; migration 0012 adds OTA state |
| Gitleaks, npm audit and Node.js 24 CI gates | Implemented and passing on the recorded current main head |
| GitHub Pages installer | Published and deployed |
| Stateless central Deployer Worker | Deployed; CI smoke test passed |
| Fresh Worker + D1 installation | Owner-reported live test passed |
| Force Deploy over an existing standard-name installation | Owner-reported live test passed |
| Delete-and-fresh-install | Owner-reported live test passed |
| OTA release discovery and SHA-256 validation | Implemented |
| Telegram Update Center interaction | Owner-reported live interaction passed |
| Scheduled auto-update and rollback matrix | Further non-production verification remains |
| In-Worker migrations 0001–0012 | Implemented; migrations run on D1-backed routes/scheduled paths |
| Worker and database resource naming | Fixed to `telegram-bot-mcp` in the current installer UI |

## Remaining work and assurance

1. **Independent security review:** assess OAuth/CIMD, MCP scopes, webhook validation, public Deployer behavior, credential handling, archive retention, CI/CD permissions and the broad Cloudflare API token stored for OTA. Automated scans are not an independent audit.
2. **OTA and rollback drills:** exercise scheduled auto-update, manual update, failure handling and code rollback on a dedicated non-production installation. Verify schema compatibility explicitly; rolling code back does not automatically roll D1 schema back.
3. **D1 verification and recovery:** add/perform non-production checks that inspect actual migration state and data integrity. The installer's current `/health` check reports the source schema constant and does not itself query D1's `_migrations` table. The removed backup/restore CLI is not part of the product.
4. **Existing-resource edge cases:** resolve the fixed-name assumption for Workers and D1 before claiming general support for installations with custom D1 names or shared resources.
5. **Cron preservation:** decide whether the installer should merge project schedules with custom Cron Triggers instead of replacing the schedule list.
6. **Deployer version reporting:** align the `DEPLOYER_VERSION` source constant with the deployed Wrangler `SERVICE_VERSION` value.
7. **Operational continuity:** design safe owner transfer/recovery, credential rotation and incident runbooks. Preserve idempotency boundaries for non-idempotent Telegram sends.
8. **Live interoperability:** broaden live testing of all 40 tools and supported third-party MCP clients with a dedicated test bot and exact approved destinations.

## Verification snapshot

The latest recorded main-head CI on 31 December 2026 passed **194 unit tests**, **33 compatibility checks**, Gitleaks and `npm audit --audit-level=high`. The Deploy Platform run deployed the central Deployer and GitHub Pages successfully; the v2.3.1 release build and artifact upload also passed. The owner confirmed the live installation and Telegram test scenarios listed above. See [Testing](TESTING.md) and [Verification evidence](../EVIDENCE.md) for exact run IDs and evidence boundaries.

## Scope boundaries

- One installation, one owner, one Telegram bot, one Worker and one D1 database.
- Central installer/Deployer components do not host user bots or user data.
- Cloudflare Workers and D1 are the target runtime; free-tier quotas still apply.
- No unrestricted Telegram Bot API proxy, Telegram userbot behavior, complete Telegram history or multi-tenant hosting.
- Published release tags and assets are immutable; never rewrite them.