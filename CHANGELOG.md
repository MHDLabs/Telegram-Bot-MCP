# Changelog

All notable public changes to this project are documented here. Published release entries describe the exact tagged source; later `main` changes are recorded under Unreleased and are not retroactively included in an existing tag.

## [Unreleased] — next major release candidate (target: v3.0.0)

### Post-v2.0.0 phase one (2026-12-17)

- Enforce Telegram's 1024-code-point caption limit before calling the Bot API.
- Accept `file_id` as a direct alias for media identifiers and raise the defensive identifier ceiling.
- Add searchable, paginated observed-contact results and offset pagination for observed chats.
- Preserve custom Telegram `allowed_updates` when deployment reconfigures the webhook.
- Distinguish handled admin updates from merely observed supported updates.
- Schedule daily D1 retention cleanup and align the advertised MCP server version with v2.

### Post-v2.0.0 phase two (2026-12-19)

- Acknowledge Telegram OAuth approval/denial callbacks before D1 consent processing to avoid callback-query timeouts.
- Extend `send_message` with validated inline/reply keyboards, reply parameters and forum topic threading.
- Add audio, voice, animation and sticker sending by reusable Telegram file ID.
- Add 2–10 item media albums with file-ID and homogeneous document/audio validation.
- Add message copy, caption editing and inline-keyboard editing/removal.
- Add callback-query discovery and acknowledgement; retain only explicitly namespaced `mcp:` routing data for up to 24 hours.
- Add multipart document upload (8 MiB cap), file metadata lookup and bounded file download (4 MiB cap).
- Add D1 migration 0004 for short-lived callback-query metadata and update the schema version to 4.
- Expand automated coverage and documentation for the 32-tool surface.

These post-release changes are on `main`; they are not part of the immutable `v2.0.0` tag. The next version number, release date and assets must be confirmed after Phases 3–6 pass and the owner approves publication.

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
