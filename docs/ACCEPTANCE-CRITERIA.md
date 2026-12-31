# Acceptance criteria

## Release baseline

- [x] v2.0.0 established the single-owner OAuth-protected architecture.
- [x] v2.1.0 expanded the MCP surface to 33 tools and D1 schema version 5.
- [x] v2.2.0 security/archive work was merged into the release line: 40 typed tools, dedicated `telegram:archive` scope, client-bound revocation and structured sent-but-not-archived results.
- [x] v2.3.0 introduced the self-service platform and D1 schema version 12.
- [x] [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1) is the latest stable release, published 31 December 2026, with `worker.js`, `manifest.json` and `worker.js.sha256`.
- [x] Published release tags and assets are treated as immutable.

## Self-service platform

- [x] GitHub Pages installer is published at https://mhdlabs.github.io/Telegram-Bot-MCP/.
- [x] Central stateless Deployer Worker is deployed at https://telegram-bot-mcp-deployer.mhdlab.workers.dev/.
- [x] Main push workflow deploys the Deployer and publishes Pages; the old direct primary-Worker deployment is manual-only.
- [x] Installer uses actual backend steps for validation, D1, release discovery, Worker deployment, secrets, Cron, webhook and final health/webhook checks.
- [x] Cloudflare account discovery, hardcoded standard resource names and generated Webhook Secret are implemented.
- [x] Existing resource detection pauses before changing the installation and offers Force Deploy, Delete and fresh install, or Cancel.
- [x] Owner confirmed a real fresh Worker + D1 installation.
- [x] Owner confirmed Force Deploy over an existing standard-name installation.
- [x] Owner confirmed Delete and fresh install.
- [x] Owner confirmed live Telegram Update Center interaction.
- [x] Installer/Deployer/release artifacts are published and CI deployment smoke checks passed.

## Application and data

- [x] 40 typed MCP tools are exposed by the v2.3.1 source.
- [x] D1 schema version is 12; migrations 0001–0012 are append-only.
- [x] The bounded local message archive retains selected content and pre-edit snapshots for 30 days.
- [x] The four archive-content tools require `telegram:archive`, separately from `telegram:read`.
- [x] OAuth token revocation authenticates the requesting client and checks token ownership.
- [x] Revoking a refresh-token family invalidates access tokens associated with the same grant.
- [x] A Telegram-accepted operation with a failed D1 archive write returns structured delivery state and no blind retry guidance.
- [x] Legacy review migrations remain unchanged and the 15-minute compatibility cleanup remains enabled.
- [x] OTA release discovery, manifest/SHA-256 verification, Worker Versions/Deployments and Telegram Update Center are implemented.

## Automated verification — 31 December 2026

- [x] Current main-head CI run [52981571310](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571310) passed on Node.js 24.
- [x] 194 unit tests passed, 0 failed.
- [x] 33 Worker/MCP compatibility checks passed, 0 failed.
- [x] Gitleaks 8.30.0 reported no findings on the fetched Git history.
- [x] `npm audit --audit-level=high` passed.
- [x] [Deploy Platform run 52981571268](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571268) completed successfully, including Deployer health/release smoke checks and Pages deployment.
- [x] [v2.3.1 release build run 52981707419](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707419) passed and attached release artifacts.

## Operational and security boundaries

- [x] `main` remains unprotected by owner preference; no protection setting is changed by this documentation update.
- [x] A normal push to `main` deploys the central Deployer and Pages, not the maintainer's primary Worker.
- [x] Legacy direct primary-Worker deployment is manual-only and requires `confirm_legacy=LEGACY`.
- [x] Applied migration files are retained and append-only.
- [x] No D1 backup/restore utility is claimed as available; the previous CLI and runbook were removed from scope.
- [ ] Independent security review of OAuth, token storage, public Deployer and CI/CD permissions.
- [ ] Dedicated non-production scheduled OTA, rollback and schema-compatibility drills.
- [ ] D1 integrity/export/restore and application recovery drills.
- [ ] Safe owner transfer/recovery and incident runbooks.
- [ ] Resolve documented fixed-name D1, Cron replacement and Deployer version-reporting limitations.

## Evidence limits

The 194 unit tests and 33 compatibility checks use fixtures, SQLite-backed D1 and Telegram/network stubs. They do not prove every live Telegram operation or independent security assurance. The live installation and Update Center tests listed above are owner-reported. The installer's current final verification checks Worker health and webhook URL; it does not independently inspect the live D1 migration registry. See [Testing](TESTING.md), [Self-Service](SELF-SERVICE.md) and [Verification evidence](../EVIDENCE.md).