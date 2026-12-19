# Changelog

All notable public changes to this project are documented here.

## [2.0.0] - Unreleased

### Phase-two advanced messaging (2026-12-19)

- Extend `send_message` with validated inline/reply keyboards, reply parameters and forum topic threading.
- Add audio, voice, animation and sticker sending by reusable Telegram file ID.
- Add 2–10 item media albums with file-ID and homogeneous document/audio validation.
- Add message copy, caption editing and inline-keyboard editing/removal.
- Add callback-query discovery and acknowledgement; retain only explicitly namespaced `mcp:` routing data for up to 24 hours.
- Add multipart document upload (8 MiB cap), file metadata lookup and bounded file download (4 MiB cap).
- Add D1 migration 0004 for short-lived callback-query metadata and update the schema version to 4.
- Expand automated coverage and documentation for the 32-tool surface.


### Phase-one maintenance (2026-12-17)

- Enforce Telegram's 1024-code-point caption limit before calling the Bot API.
- Accept `file_id` as a direct alias for media identifiers and raise the defensive identifier ceiling.
- Add searchable, paginated observed-contact results and offset pagination for observed chats.
- Preserve custom Telegram `allowed_updates` when deployment reconfigures the webhook.
- Distinguish handled admin updates from merely observed supported updates.
- Schedule daily D1 retention cleanup and align the advertised MCP server version with v2.

This is the next major version, prepared from the current `main` source. It replaces the unauthenticated `v1.0.0` prototype with a single-owner, OAuth-protected Telegram MCP service.

### Added

- Telegram-based owner administration with interactive menus, pending OAuth approvals, client/grant management, bot status, observed chats, update summaries and audit history.
- Browser waiting page for OAuth consent, with approval and denial handled from the Telegram admin chat.
- OAuth authorization server with discovery metadata, Client ID Metadata Documents, Dynamic Client Registration fallback, authorization code + PKCE S256, state validation, scoped grants, refresh-token rotation, replay detection and revocation.
- D1 persistence with numbered SQL migrations for OAuth state, Telegram admin state, observed chats/contacts, webhook update metadata and audit events.
- 19 typed MCP tools across read, send, manage and admin scopes, backed by an allowlisted Telegram Bot API adapter.
- Paginated observed-chat listing and searchable observed-contact lookup.
- Daily D1 retention cleanup through a Cloudflare Cron Trigger.
- Telegram webhook validation, bounded request bodies, update deduplication and retryable processing leases.
- Unit, security-regression and handler-level MCP/Worker compatibility tests.
- Automated D1 setup/migrations, Worker deployment, Telegram webhook registration and production smoke tests through GitHub Actions.

### Changed

- Telegram is the only owner administration interface. The old browser-based owner account, password login, browser sessions and web admin dashboard are not part of the current product.
- MCP requests require OAuth authorization; each tool enforces its declared scope. Destructive and administrative operations require explicit confirmation.
- The project targets one owner, one bot and one Cloudflare Worker + D1 installation. It is not a multi-tenant hosted service or an unrestricted Telegram Bot API proxy.
- Cloudflare Workers and D1 Free plans can be used, subject to their usage limits; unlimited free operation is not promised.

### Security and compatibility

- The old public `v1.0.0` endpoint is unauthenticated and must not be used for public or sensitive access.
- Owner-confirmed live testing on commit `e93689d` passed for the existing tool surface except photo/video delivery using Telegram `file_id`; this remains a known issue to isolate. The phase-one changes add regression coverage but do not claim a new live Telegram test.

## [1.0.0] - 2026-12-10

First public prototype release.

- Provide a stateless HTTP MCP endpoint on Cloudflare Workers.
- Expose Telegram text and Rich Message sending through a minimal unauthenticated tool surface.
- Validate numeric chat IDs and message payloads.
- Build a single-file `worker.js` bundle and attach its SHA-256 checksum to the GitHub Release.
- License the project under MIT.

### Security status

This release is intentionally unauthenticated. It has no OAuth, API-key authentication, recipient allowlist, application-level rate limits, database or inbound Telegram webhook handling. It is not safe for public, shared or sensitive use.
