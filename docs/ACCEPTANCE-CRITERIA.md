# Acceptance criteria

A criterion is complete only when its implementation, tests and evidence support the claim. Unit tests, handler compatibility, deployed smoke checks, real Telegram Bot API tests, third-party MCP client tests, recovery drills and security audits are separate evidence levels.

## Published v2.0.0 baseline

- [x] Published GitHub Release `v2.0.0` exists (14 December 2026) and points to tag commit `e93689d686550f24181b155a30946a552170b3e1`.
- [x] v2.0.0 includes OAuth-protected MCP access, Telegram owner consent, scoped tools, PKCE S256, token handling/rotation/revocation, webhook secret validation and the security controls documented in the release source.
- [x] The older `v1.0.0` release is explicitly identified as unauthenticated and unsafe for public or sensitive use.
- [x] Published v2.0.0 tag and assets are preserved; later mainline changes are not retroactively included in that release.

## Current mainline implementation

- [x] Current mainline is 61 commits ahead of the v2.0.0 tag and exposes 32 typed MCP tools.
- [x] D1 schema version 4 and migration 0004 callback-query metadata are implemented.
- [x] Caption validation, direct `file_id` aliases, contact search/pagination, webhook update-type preservation and daily cleanup are implemented.
- [x] Advanced messaging covers validated inline/reply keyboards, reply/thread parameters, media types, albums, message copy/edit, callback acknowledgement and bounded file transfer.
- [x] Callback-query metadata is retained for no more than 24 hours; only `mcp:`-prefixed routing data (maximum 64 UTF-8 bytes) is stored.
- [x] Mainline CI passed on Node.js 22 and 24; each compatibility job passed 32 checks. The Node.js 22 job recorded 104 passing unit tests.
- [x] Production deployment applied D1 migration 0004, deployed the Worker, configured the Telegram webhook and passed production smoke tests.
- [ ] A supported third-party MCP client completes discovery, OAuth approval, token exchange and a real tool call against the deployed Worker.
- [ ] All 32 tools are exercised through an authorized MCP session against the deployed Worker, with explicit per-tool outcomes.
- [ ] Real photo/video delivery using reusable Telegram `file_id` values is resolved and verified. Mocked payload tests do not satisfy this criterion.

## Engineering and deployment safeguards

- [x] Committed lockfile and reproducible dependency installation with `npm ci`.
- [x] Syntax and unit tests cover OAuth, cryptography, D1 storage/migrations, bot handlers, MCP tools, Telegram adapter behavior, validation and webhook processing.
- [x] Handler-level compatibility checks exercise MCP JSON-RPC over local HTTP with a SQLite-backed D1 adapter and Telegram test doubles.
- [x] CI runs on Node.js 22 and 24.
- [x] Production workflow applies remote D1 migrations, deploys the Worker, configures the Telegram webhook and runs deployed HTTP smoke checks.
- [ ] Production rollback is verified against a known-good deployment.
- [ ] A protected GitHub Environment or equivalent approval gate is configured and tested for production deployments.
- [ ] Main branch protection requires review and passing checks.
- [ ] Dependency and secret scans complete successfully.

## Telegram administration and OAuth

- [x] The first private Telegram chat to send `/start` becomes the single admin chat.
- [x] Telegram bot commands and interactive callbacks are handled through the secret-validated webhook.
- [x] Admin controls cover OAuth requests, clients, grants, bot status, observed chats, update summaries, audit events and data cleanup.
- [x] Browser-based owner login, password management and web admin routes are absent from the current product.
- [x] Authorization code flow enforces PKCE S256, state, exact redirect matching and explicit Telegram owner consent.
- [x] Authorization codes are short-lived, single-use and bound to the client, redirect URI, PKCE challenge, resource and approved scopes.
- [x] Access tokens enforce audience, expiry, revocation, active grant and scopes.
- [x] Refresh-token rotation and replay detection are covered by tests.
- [x] All 32 tools enforce their declared scopes and input schemas.
- [x] Destructive and administrative tools require explicit confirmation.
- [x] Deployed smoke test rejects anonymous MCP requests with the OAuth resource challenge.
- [ ] Admin menu behavior is exercised on a clean, newly provisioned installation.
- [ ] Admin transfer and recovery are designed, implemented and verified without an unauthenticated takeover path.

## Telegram integration

- [x] Bot API adapter allowlists methods, bounds calls and maps upstream failures safely.
- [x] Outbound tools validate numeric destinations and method-specific payloads.
- [x] Telegram 429 responses expose `retry_after` and are not blindly retried.
- [x] Webhook secret validation happens before update parsing; request bodies are bounded.
- [x] Update processing uses deduplication and retryable claim leases.
- [x] Stored webhook records omit raw message text and non-MCP callback payloads; only explicitly namespaced `mcp:` callback data is retained for 24 hours.
- [x] The deployed webhook URL and configured update list were confirmed with Telegram during the recorded checks.
- [x] Selected live Telegram Bot API operations succeeded: text, Rich Message, forward, poll and location.
- [ ] The known photo/video `file_id` issue is live-tested and resolved or isolated with a reproducible blocker.
- [ ] Retry policy is documented and tested per operation, preventing duplicate non-idempotent sends.
- [ ] Poll-vote collection is implemented and verified. It is not part of the current tool surface; the default webhook configuration does not request `poll_answer`.

## Storage, privacy and recovery

- [x] OAuth tokens and authorization codes are stored as hashes.
- [x] Observed records retain metadata and provenance rather than message bodies.
- [x] Webhook update retention and bounded cleanup are implemented.
- [x] Install, deploy, migration, configuration and limitations are documented.
- [ ] D1 export and restore are verified end-to-end on an isolated non-production database.
- [ ] Backup retention, integrity and access controls are documented and tested.
- [ ] Production rollback and recovery are verified against a known-good Worker deployment.
- [ ] Migration compatibility across Worker rollback boundaries is verified.

## Phase 3 — Real integration

- [ ] A supported third-party MCP client completes the full OAuth flow without manual token injection.
- [ ] The 32-tool execution matrix records success, failure, required scope, bot permission and confirmation behavior for every tool.
- [ ] Photo/video `file_id`, albums, upload/download, callback routing, keyboards, replies and forum topics are live-tested where supported.
- [ ] Webhook valid/invalid secret, duplicate update and admin/non-admin routing are live-verified.
- [ ] No credential or private message content appears in committed evidence or logs.

## Phase 4 — Recovery

- [ ] D1 backup/export produces a checksum and schema-version manifest.
- [ ] Restore succeeds on an isolated database and passes schema, row-count and application checks.
- [ ] Worker rollback to a known-good deployment succeeds and passes smoke checks.
- [ ] A recovery runbook defines approval and production safety checkpoints.

## Phase 5 — Security assurance

- [ ] Dependency audit completes from a permitted network and findings are triaged.
- [ ] Secret scanning covers current source and relevant history without exposing secret values.
- [ ] OAuth, MCP, Telegram, webhook, HTTP, data-retention and CI/CD security review is recorded.
- [ ] Verified findings are fixed with regression tests; remaining risks are explicitly accepted by the owner.
- [ ] Production approval/branch protection is accurately documented and tested if enabled.

## Phase 6 — Reliability and next release

- [ ] Operation-specific retry policy respects `retry_after` and avoids duplicate non-idempotent sends.
- [ ] Safe admin transfer/recovery is implemented and tested with grant/token consequences documented.
- [ ] Incident runbooks and sanitized operational diagnostics are complete.
- [ ] One exact release-candidate SHA passes Phases 3–5 and all CI/deploy gates.
- [ ] Package metadata, changelog, documentation, Worker artifact and checksum match the candidate.
- [ ] The owner explicitly approves the next tag and GitHub Release.

## Release status

- [x] v2.0.0 was published on 14 December 2026.
- [ ] A subsequent release is not ready until the remaining Phase 3–6 criteria are satisfied and the owner approves publication.
