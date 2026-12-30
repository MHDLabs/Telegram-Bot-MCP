# Changelog

All notable public changes to this project are documented here. Published release entries describe the exact tagged source; subsequent changes remain under Unreleased until a new version is prepared.

## [Unreleased]

### Added
- Add `list_archived_messages`, a read-only MCP tool for bounded, chat-scoped pagination over the 30-day local message archive.
- Add guarded D1 export and isolated-restore verification commands with schema/migration manifests, table row counts and SHA-256 integrity checks.
- Add a D1 recovery runbook covering backup confidentiality, retention, isolated restore and explicit production recovery checkpoints.

### Changed
- Remove the browser-based message-review flow from outbound Telegram sends and supported message edits; MCP send tools now call Telegram directly.
- Preserve `confirm: true` on message-edit tools and destructive/admin operations, and keep pre-edit message snapshots.
- Retain legacy review migrations/tables unchanged for append-only compatibility; scheduled cleanup only handles leftover rows from older deployments.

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
