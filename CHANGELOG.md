# Changelog

All notable public changes to this project are documented here. Published release entries describe the exact tagged source; subsequent changes remain under Unreleased until a new version is prepared.

## [Unreleased]

## [2.3.2] - 2027-01-01

### Fixed
- Resolve an existing Worker's D1 UUID from its actual binding before Force Deploy; reject same-name decoys and ambiguous bindings, and preserve the actual existing D1 binding during the Worker Version upload.
- Refuse to reuse a same-name D1 already bound to another Worker; verify D1 identity and other Worker references before destructive deletion.
- Preserve custom Cron Triggers by merging the current schedule list with the project's required schedules and deduplicating the result.
- Add a secret-protected `/internal/verify-installation` route that applies pending migrations and checks the live D1 `_migrations` registry, rejecting missing or unknown future migrations. The installer Verify step reports the verified migration count and checks the Telegram webhook URL.
- Bound D1 reference scanning to 40 other Workers for the Cloudflare Workers Free subrequest budget; larger/incompletely paginated accounts and non-default environments whose D1 bindings cannot be inspected fail closed.
- Fail closed instead of guessing when safety data cannot be read completely: another Worker's unreadable settings or binding list, an incomplete Worker list, a Cron Trigger entry without a schedule, an unidentifiable existing binding, or multiple same-name D1 databases now stop the affected step without changes.
- Align Worker/Deployer version reporting (`package.json`, `package-lock.json`, `APP_VERSION`, `DEPLOYER_VERSION`, `SERVICE_VERSION`) at 2.3.2 and preserve retryability after a partially completed delete.

### Compatibility
- D1 schema version remains 12; this release adds no database migration.
- **Release order is mandatory:** the published v2.3.1 Worker bundle does not contain `/internal/verify-installation`. Publish the v2.3.2 Worker release before deploying the updated central Deployer, or the installer Verify step will fail against a v2.3.1 bundle.

### Verification
- The fix branch passed GitHub Actions CI run [53001045937](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/53001045937) with 210 unit tests and 33 compatibility checks; Gitleaks reported no leaks and npm audit found zero vulnerabilities. The v2.3.2 release commit adds regression tests for the fail-closed cases above and is verified by the pull request CI and the release build before publication.
- These changes were not part of the published v2.3.1 Worker bundle or the previously deployed Deployer.

## [2.3.1] - 2026-12-31

### Fixed
- Release discovery no longer uses the rate-limited unauthenticated GitHub API: the latest stable release is resolved through the `releases/latest` redirect and assets are downloaded from `releases/download/<tag>/...` with SHA-256 verification unchanged.
- Remove the `fetch_redirect_error` compatibility flag (it made every redirecting fetch throw in Workers) and filter it out of older release manifests during install and OTA.
- Wrap the global `fetch` everywhere it is passed as a callback; calling it detached threw `Illegal invocation` in Workers.
- Fresh installation no longer fails when the Worker does not exist yet (settings/Versions 404 is treated as "create it").

### Changed
- Installer is fully automatic: deployment names are hardcoded (`telegram-bot-mcp`), there is no deployment-settings section, no validate button and no install/adopt mode toggle. If a Worker or D1 database with the hardcoded name already exists, the installer warns before changing anything and offers force deploy (replace Worker, keep database) or delete-and-reinstall.

### Verification
- GitHub Actions on the 31 December 2026 main head passed 194 unit tests, 33 Worker/MCP compatibility checks, Gitleaks and `npm audit --audit-level=high`; Deployer and Pages deployment jobs and the v2.3.1 release build also passed.
- The owner confirmed live tests for a fresh Worker/D1 installation, force deployment over an existing installation, delete-and-fresh-install, and Telegram Update Center interaction. These are owner-reported live results; see [EVIDENCE.md](EVIDENCE.md).

## [2.3.0] - 2026-12-31

> Published as the first self-service platform release. Installer: https://mhdlabs.github.io/Telegram-Bot-MCP/ — Deployer: https://telegram-bot-mcp-deployer.mhdlab.workers.dev

### Added
- Add a self-service installation platform: a GitHub Pages installer (`site/`), a stateless central Deployer Worker (`deployer/`, `telegram-bot-mcp-deployer`), and independent per-user Workers. Each installation remains one owner, one Telegram bot, one Worker and one D1 database, on the Cloudflare Workers + D1 free tier only.
- Add an installer workflow that performs one real step per `POST /api/step` call to the deployer: `validate`, `database`, `release`, `deploy`, `secrets`, `cron`, `webhook` and `verify`.
- Add adopt mode for existing installations: the existing Worker, D1 database, OAuth state and message archive are preserved, nothing is deleted, and secrets are only written when the user provides them.
- Add over-the-air (OTA) updates: the user Worker checks GitHub Releases of `MHDLabs/Telegram-Bot-MCP` every 6 hours (cron `23 */6 * * *`), verifies `manifest.json`, `worker.js` and its SHA-256 checksum, and updates through the Cloudflare Worker Versions and Deployments APIs while preserving bindings, secrets and cron triggers.
- Add a Telegram Update Center menu (🔄 آپدیت‌ها) with update check, manual update and an auto-update toggle. The admin is notified once per available version.
- Add D1 migration 0012 with an `update_state` table (schema version 12) to persist OTA state.
- Add in-Worker migrations 1–12 that run automatically for both fresh and existing databases, so no Wrangler run is needed to create or upgrade tables.
- Add `scripts/build-manifest.mjs` to build the release manifest consumed by the installer and OTA updater.
- Add user-Worker plain variables `APP_VERSION`, `SERVICE_VERSION`, `WORKER_NAME`, `AUTO_UPDATE` and optional `TELEGRAM_ADMIN_ID` (when set, it restricts which Telegram account may claim the admin role), plus Worker secrets `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

### Changed
- Installation and updates no longer require each user to fork the repository or run GitHub Actions; once published, the installer is the primary path for new users and the adopt path for existing installations.
- The scheduled handler gains the 6-hourly OTA check. The existing 15-minute legacy cleanup (`*/15`) and the daily retention cleanup (`17 3`) are unchanged.

### Compatibility and data
- Existing installations keep their Worker, D1 data, OAuth clients/grants and 30-day archive when adopted or updated; adoption never deletes resources.
- Schema version moves from 11 to 12 through append-only migration 0012. Existing migrations are unchanged.
- Security-deferred by design in this phase: a broad Cloudflare API token is stored as a Worker secret so OTA updates can run autonomously. Use a dedicated token scoped to Workers Scripts Edit, D1 Edit and Account Settings Read, and rotate or revoke it if exposure is suspected. Tokens are sent per request to the deployer and are not stored or logged by the deployer or the installer page. See [docs/SELF-SERVICE.md](docs/SELF-SERVICE.md).
- The main-push workflow deploys the central Deployer and publishes GitHub Pages. The previous direct deployment of the maintainer's primary Worker is manual-only through `workflow_dispatch` with `confirm_legacy=LEGACY`.
- No live self-service installation or OTA update had been verified at publication time; see 2.3.1 for the fixes found by the first real install attempts.

## [2.2.0] - Unreleased

### Added
- Add a dedicated telegram:archive OAuth scope for the four tools that read locally archived message content and pre-edit snapshots.
- Add human-readable permission descriptions to the Telegram owner consent prompt.
- Add focused OAuth revocation, archive-scope and send/archive-failure regression tests.

### Changed
- Authenticate OAuth token-revocation clients and enforce client-token ownership.
- Revoke access tokens associated with a grant when its refresh-token family is revoked.
- Return structured delivery state when Telegram accepts a write but D1 archive persistence fails.
- Run Gitleaks and npm audit before production deployment and release builds; use Node.js 24 for release tooling.
- Align package, lockfile, Worker metadata and documentation with 40 tools and D1 schema v11.

### Removed
- Remove the unused D1 backup/restore CLI, its tests and runbook, and the obsolete phase handoff document.

### Compatibility and data
- Existing OAuth grants do not include telegram:archive; clients must reconnect and approve it to read archive content.
- No new D1 migration or data deletion is introduced. Existing migrations remain append-only and the 15-minute legacy-row cleanup remains enabled.
- Existing published tags and release assets are unchanged.

## [2.1.0] - 2026-12-20

### Added
- Expand the OAuth-protected MCP surface from 18 to 33 typed tools, including advanced media, media albums, file upload/download, callback-query discovery/acknowledgement, message copy/edit, pinning and message-specific unpinning.
- Add `send_rich_message`, exposing Telegram's official Rich Message Bot API method for structured HTML layouts and right-to-left content.
- Add `unpin_message`, backed by Telegram's `unpinChatMessage`, requiring the exact chat ID, message ID and `confirm: true`.
- Add D1 migration 0005 to persist namespaced `mcp:` callback payloads for callback routing on databases where migration 0004 was already applied.

### Changed
- Extend `send_message` with validated inline/reply keyboards, reply parameters and forum topic threading.
- Preserve custom Telegram `allowed_updates` during deployment webhook configuration.
- Increase the current D1 schema version to 5; migrations remain append-only.

### Fixed
- Accept additional non-empty OAuth client `grant_types` values in Client ID Metadata Documents so Claude's metadata can be recognized; the token endpoint continues to implement only Authorization Code and Refresh Token grants.
- Correct the existing callback-query schema through migration 0005 rather than editing an already-applied migration.
- Keep the MCP server-reported version and Worker/package metadata aligned with the published v2.1.0 release.

### Verification
- User-reported live tests exercised all 33 MCP tools through connected OAuth/MCP clients and the production Telegram bot. Per-tool evidence and limitations are recorded in [EVIDENCE.md](EVIDENCE.md).
- CI passed on Node.js 22 and 24; the Node.js 22 run recorded 112 unit tests and 33 Worker/MCP compatibility checks.
- Production deployment passed D1 migrations, Worker deployment, webhook configuration and production smoke tests.
- Claude OAuth/CIMD connection, callback persistence/acknowledgement, and webhook deletion/restoration were live-verified.

`v2.1.0` was published on 20 December 2026. Its tag and release are immutable; the earlier `v2.0.0` tag and release remain unchanged.

## [2.0.0] - 2026-12-14

Published GitHub Release: https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0

Tag: `v2.0.0` → `e93689d686550f24181b155a30946a552170b3e1`.

This release replaces the unauthenticated v1 prototype with a single-owner, OAuth-protected Telegram MCP service.

### Added

- Telegram-based owner administration with interactive menus, pending OAuth approvals, client/grant management, bot status, observed chats, update summaries and audit history.
- Browser waiting page for OAuth consent, with approval and denial handled from the Telegram admin chat.
- OAuth authorization server with discovery metadata, Client ID Metadata Documents, Dynamic Client Registration fallback, Authorization Code + PKCE S256, state validation, scoped grants, refresh-token rotation, replay detection and revocation.
- D1 persistence with numbered SQL migrations for OAuth state, Telegram admin state, observed chats/contacts, webhook update metadata and audit events.
- 18 typed MCP tools across read, send, manage and admin scopes, backed by an allowlisted Telegram Bot API adapter.
- Telegram webhook validation, bounded request bodies, update deduplication and retryable processing leases.
- Unit, security-regression and handler-level MCP/Worker compatibility tests.
- Automated D1 setup/migrations, Worker deployment, Telegram webhook registration and production smoke tests through GitHub Actions.

### Security and compatibility

- MCP requests require OAuth authorization; every tool enforces its declared scope. Destructive and administrative operations require explicit confirmation.
- OAuth uses PKCE S256, state binding, exact redirect URI matching, short-lived single-use authorization codes, audience-bound access tokens, hashed token storage, refresh-token rotation/replay detection and revocation.
- Telegram owner consent is required for grants. The webhook validates Telegram's secret token; the bot token remains a Worker secret.
- The old public `v1.0.0` endpoint is unauthenticated and must not be used for public, shared or sensitive access.
- The release was deployed with CI checks on Node.js 22 and 24, D1 migrations, Telegram webhook configuration and production smoke tests. Real third-party OAuth interoperability, comprehensive live tool testing and backup/restore validation remained follow-up verification items.

## [1.0.0] - 2026-12-10

First public prototype release.

- Provide a stateless HTTP MCP endpoint on Cloudflare Workers.
- Expose Telegram text and Rich Message sending through a minimal unauthenticated tool surface.
- Validate numeric chat IDs and message payloads.
- Build a single-file `worker.js` bundle and attach its SHA-256 checksum to the GitHub Release.
- License the project under MIT.

### Security status

This release is intentionally unauthenticated. It has no OAuth, API-key authentication, recipient allowlist, application-level rate limits, database or inbound Telegram webhook handling. It is not safe for public, shared or sensitive use.
