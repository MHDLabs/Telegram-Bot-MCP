# Roadmap

## Release and deployment status

- **Latest stable release:** [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1), published 31 December 2026.
- **Current application surface:** 40 typed MCP tools, D1 schema version 12, including the 30-day archive and the dedicated `telegram:archive` OAuth scope.
- **Self-service platform:** published and deployed. [Installer](https://mhdlabs.github.io/Telegram-Bot-MCP/), [Deployer](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/).
- **Latest main head reviewed:** `542c39b1a2dd620ca7a4c2fd7f3c4a57bb58c154`.
- **Unreleased fix branch:** `fix/deployer-d1-cron-verify-20261231`, code commit `193d3cdf47bb3613705c9e8be0f54ac3a3756971`. Its CI passed, but the fixes are not part of v2.3.1 and are not deployed.
- **Previous releases:** [v2.3.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.0), [v2.1.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.1.0), [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0).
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
| Gitleaks, npm audit and Node.js 24 CI gates | Implemented |
| GitHub Pages installer and stateless central Deployer | Published and deployed |
| Fresh Worker + D1 installation | Owner-reported live test passed |
| Force Deploy over an existing installation | Owner-reported live test passed |
| Delete-and-fresh-install | Owner-reported live test passed |
| Telegram Update Center interaction | Owner-reported live interaction passed |
| OTA release discovery and SHA-256 validation | Implemented |
| Scheduled auto-update and rollback matrix | Further non-production verification remains |

## Unreleased Deployer safety fixes

The fix branch contains CI-tested changes that are not yet shipped:

- Force Deploy selects the D1 UUID from the existing Worker's actual binding and reuses that exact database. A same-name decoy cannot replace it.
- A fresh install does not reuse a same-name D1 that is already bound to another Worker.
- Delete verifies the exact D1 identity and checks other Worker bindings before the first DELETE. Ambiguous/shared/unverifiable databases fail closed.
- The D1 sharing scan checks at most 40 other Workers to stay within the Workers Free external-subrequest budget. Larger accounts refuse the affected reuse/delete operation rather than making an incomplete safety decision. Reuse/deletion also stops if a non-default Worker environment is reported but its D1 binding cannot be inspected.
- Cron updates read the current schedules, merge the three project schedules, deduplicate and preserve custom schedules.
- Installer Verify calls a protected Worker route that runs migrations and reads the actual D1 `_migrations` registry.
- Deployer version reporting is aligned with `SERVICE_VERSION`.

**Release sequencing:** the new Deployer Verify step needs `POST /internal/verify-installation` in the user Worker bundle. The published v2.3.1 bundle does not have this endpoint. Publish a compatible Worker release first, then deploy the updated Deployer. Do not deploy the Deployer fix against the current v2.3.1 Worker bundle.

## Remaining work and assurance

1. **Release sequencing:** publish the Worker bundle containing `/internal/verify-installation` before deploying the matching Deployer update.
2. **Independent security review:** assess OAuth/CIMD, MCP scopes, webhook validation, public Deployer behavior, credential handling, archive retention, CI/CD permissions and the broad Cloudflare API token stored for OTA. Automated scans are not an independent audit.
3. **OTA and rollback drills:** exercise scheduled auto-update, manual update, failure handling and code rollback on a dedicated non-production installation. Verify schema compatibility explicitly; rolling code back does not automatically roll D1 schema back.
4. **D1 verification and recovery:** the fix branch checks migration registry state; separate data-integrity, export/restore and restored-Worker drills remain open. The removed backup/restore CLI is not part of the product.
5. **Live regression of new safety guards:** after the correct release/deploy order, test D1 identity, shared-resource rejection, Cron merge and migration verification against a dedicated test account.
6. **Operational continuity:** design safe owner transfer/recovery, credential rotation and incident runbooks.
7. **Live interoperability:** broaden live tests of all 40 tools and supported third-party MCP clients with a dedicated test bot and exact approved destinations.

## Verification snapshot

Main-head CI passed 194 unit tests and 33 compatibility checks. The unreleased fix branch CI run [53001045937](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/53001045937) passed **210 unit tests**, **33 compatibility checks**, Gitleaks and npm audit with zero vulnerabilities. The fix-branch tests are automated and do not prove deployment or live Cloudflare/D1 behavior. See [Testing](TESTING.md) and [Verification evidence](../EVIDENCE.md).

## Scope boundaries

- One installation, one owner, one Telegram bot, one Worker and one D1 database.
- Central installer/Deployer components do not host user bots or user data.
- Cloudflare Workers and D1 are the target runtime; free-tier quotas still apply.
- No unrestricted Telegram Bot API proxy, Telegram userbot behavior, complete Telegram history or multi-tenant hosting.
- Published release tags and assets are immutable; never rewrite them.