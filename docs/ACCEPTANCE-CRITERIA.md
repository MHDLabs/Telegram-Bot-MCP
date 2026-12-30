# Acceptance criteria

A criterion is complete only when its implementation, tests and evidence support the claim. Unit tests, handler compatibility, deployed smoke checks, real Telegram Bot API tests, third-party MCP client tests, recovery drills and security audits are separate evidence levels.

## Published v2.0.0 baseline

- [x] Published GitHub Release `v2.0.0` exists (14 December 2026) and points to tag commit `e93689d686550f24181b155a30946a552170b3e1`.
- [x] v2.0.0 includes OAuth-protected MCP access, Telegram owner consent, scoped tools, PKCE S256, token handling/rotation/revocation, webhook secret validation and the security controls documented in the release source.
- [x] The older `v1.0.0` release is explicitly identified as unauthenticated and unsafe for public or sensitive use.
- [x] Published v2.0.0 tag and assets are preserved; later mainline changes are not retroactively included in that release.

## Current mainline implementation

- [x] Current mainline exposes 33 typed MCP tools, including `unpin_message`.
- [x] D1 schema version 5 and append-only migration 0005 callback payload persistence are implemented.
- [x] Caption validation, direct `file_id` aliases, contact search/pagination, webhook update-type preservation and daily cleanup are implemented.
- [x] Advanced messaging covers validated inline/reply keyboards, reply/thread parameters, media types, albums, message copy/edit, callback acknowledgement and bounded file transfer.
- [x] Callback-query metadata is retained for no more than 24 hours; only `mcp:`-prefixed routing data (maximum 64 UTF-8 bytes) is stored.
- [x] Mainline CI passed on Node.js 22 and 24; Node.js 22 recorded 112 unit tests and 33 compatibility checks with zero failures.
- [x] Production deployment applied D1 migrations, deployed the Worker, configured the Telegram webhook and passed production smoke tests.
- [x] Claude completed a live OAuth/CIMD connection to the deployed Worker.
- [x] User-reported live tests exercised all 33 tools; per-tool outcomes and caveats are recorded in `EVIDENCE.md`.
- [x] Real `send_photo` and `send_video` delivery using reusable Telegram `file_id` values succeeded in live tests.

## Engineering and deployment safeguards

- [x] Committed lockfile and reproducible dependency installation with `npm ci`.
- [x] Syntax and unit tests cover OAuth, cryptography, D1 storage/migrations, bot handlers, MCP tools, Telegram adapter behavior, validation and webhook processing.
- [x] Handler-level compatibility checks exercise MCP JSON-RPC over local HTTP with a SQLite-backed D1 adapter and Telegram test doubles.
- [x] CI runs on Node.js 22 and 24.
- [x] Production workflow applies remote D1 migrations, deploys the Worker, configures the Telegram webhook and runs deployed HTTP smoke checks.
- [ ] Production rollback is verified against a known-good deployment.
- [ ] A protected GitHub Environment or equivalent approval gate is configured and tested for production deployments.
- [x] As of 30 December 2026, `main` is protected and enforces the required status check `Node.js 24 / unit + compatibility` for everyone.
- [ ] The available read-only branch response did not confirm the required pull-request review count or stale-review dismissal policy.
- [x] Feature-branch `npm audit --audit-level=high` passed on SHA `d20bc1a` with zero reported vulnerabilities. This covers the dependency advisory audit only.
- [x] Gitleaks 8.30.0 scanned the current source and fetched Git history on feature-branch HEAD `8b10b4a`; CI reported `no leaks found`.

## Telegram administration and OAuth

- [x] The first private Telegram chat to send `/start` becomes the single admin chat.
- [x] Telegram bot commands and interactive callbacks are handled through the secret-validated webhook.
- [x] Admin controls cover OAuth requests, clients, grants, bot status, observed chats, update summaries, audit events and data cleanup.
- [x] Browser-based owner login, password management and web admin routes are absent from the current product.
- [x] Authorization code flow enforces PKCE S256, state, exact redirect matching and explicit Telegram owner consent.
- [x] Authorization codes are short-lived, single-use and bound to the client, redirect URI, PKCE challenge, resource and approved scopes.
- [x] Access tokens enforce audience, expiry, revocation, active grant and scopes.
- [x] Refresh-token rotation and replay detection are covered by tests.
- [x] All 33 tools enforce their declared scopes and input schemas.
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
- [x] Live `set_webhook` and `delete_webhook` calls succeeded; the production webhook was restored with `message` and `callback_query`, and `get_webhook_info` confirmed it active.
- [x] Live `pin_message`, `unpin_message` and `delete_message` succeeded after the bot received the required group permission.
- [x] Live callback capture, D1 persistence and acknowledgement were verified; acknowledged callback IDs disappear from pending results.
- [x] Selected live Telegram Bot API operations succeeded: text, Rich Message, forward, poll and location.
- [x] Photo/video `file_id` delivery is live-tested successfully. Oversized video metadata lookup remains subject to Telegram's `getFile` size limit.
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

## Phase 3 — Real integration (deferred until after merge)

- [ ] After merge, a supported third-party MCP client completes the full OAuth flow without manual token injection.
- [x] A user-reported live positive-operation matrix covers all 33 tools; details and known limitations are recorded in `EVIDENCE.md`.
- [ ] A separate per-tool negative-input/insufficient-scope matrix is complete for every tool.
- [ ] Photo/video `file_id`, albums, upload/download, callback routing, keyboards, replies and forum topics are live-tested where supported.
- [ ] Webhook valid/invalid secret, duplicate update and admin/non-admin routing are live-verified.
- [ ] No credential or private message content appears in committed evidence or logs.

## Phase 4 — Recovery

- [x] A guarded D1 backup CLI and checksum/schema-version manifest are implemented and covered by mocked Wrangler tests; live export remains unverified.
- [ ] Restore succeeds on an isolated database and passes schema, row-count and application checks.
- [ ] Worker rollback to a known-good deployment succeeds and passes smoke checks.
- [x] A recovery runbook defines approval and production safety checkpoints.


## Feature branch progress — archive, deployment safeguards and recovery

The following items describe `feat/message-archive-review-ui`, not the immutable published `v2.1.0` release. Live verification is intentionally deferred until after merge and separate owner authorization.

- [x] Feature branch exposes 40 typed MCP tools and D1 schema version 11 (migrations `0001`–`0011`). Migrations 0007, 0010 and 0011 remain append-only legacy schema; the current code creates no new message-review rows or upload chunks.
- [x] A guarded D1 export utility verifies the configured database ID and pinned Wrangler version, checks ordered migration history, records schema objects/table row counts, exports SQL outside the repository, and writes a SHA-256 manifest with a 14-day retention expiry.
- [x] A guarded isolated-restore verifier checks the backup hash, source ID, target database name/ID, empty target, migration history, schema objects, row counts and foreign-key integrity; it never deletes a failed target.
- [x] A recovery runbook documents backup confidentiality, retention, isolated restore and production approval checkpoints.
- [x] D1 deployment validation fails closed: it refuses missing/ambiguous databases, invalid UUIDs and mismatched configured IDs; mocked tests cover these cases without creating a database.
- [x] The deploy job is restricted to `refs/heads/main`, including manual workflow dispatch; its runtime uses Node.js 24.
- [x] `package.json` and the lockfile require Node.js `>=24.11.0`.
- [x] CI runs `npm audit --audit-level=high` before unit and compatibility tests.
- [x] GitHub Actions run 52549790798 passed on implementation SHA `d20bc1a`: **167 unit tests passed**, **33 compatibility checks passed**, and npm audit reported **0 vulnerabilities**.
- [x] Branch-only behavior tests cover archive reads, historical `file_id` lookup, message revisions, observed/public username resolution and public-channel preview parsing/request boundaries.
- [x] The owner explicitly requested that inline-keyboard `callback_data` remain in the 30-day message archive on 29 December 2026; the existing 30-day retention policy is unchanged.
- [x] The owner acknowledged that merging PR #2 triggers the `main` deployment workflow (D1 migrations, Worker deployment, Telegram webhook configuration and deployed smoke tests). This records awareness and does not authorize an independent merge or manual deployment.
- [x] Direct edits apply immediately after `confirm: true`, preserve pre-edit snapshots, and retain the existing keyboard when `reply_markup` is omitted.
- [x] Hardening CI run 52579770235 passed on SHA `6f39e548844e3447ca6adc8d41eea1b26fd62b`: 174 unit tests, 33 compatibility checks, npm audit with zero vulnerabilities and Gitleaks with no leaks found.
- [x] Earlier hardening CI run 52580381552 passed on SHA `8b10b4a3a7b8ce256bf9727240c38128ca9f06eb`: 175 unit tests, 33 compatibility checks, npm audit with zero vulnerabilities and Gitleaks with no leaks found.
- [x] Push and PR CI runs 52609283506 and 52609295482 passed on code-bearing SHA `e987256376314dd2f732c0a318b30e5199d5e019`: 186 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings.
- [x] Documentation-sync commit `1c754f108fa21682ae5fb6f496d2c0bd375ee46a` also passed Push CI run 52698495194 and PR CI run 52698500866 with 186 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings.
- [ ] A real D1 export and isolated restore have been completed and verified against a non-production Cloudflare database.
- [ ] A Worker bound to the restored database has passed isolated application smoke tests.
- [ ] A rollback to a known-good Worker version has been tested with compatible D1 schema.
## Phase 5 — Security assurance

- [ ] Dependency audit completes from a permitted network and findings are triaged.
- [x] Gitleaks 8.30.0 scanned the current source and fetched Git history on feature-branch HEAD `6f39e3e`; CI reported `no leaks found`.
- [ ] OAuth, MCP, Telegram, webhook, HTTP, data-retention and CI/CD security review is recorded.
- [ ] Verified findings are fixed with regression tests; remaining risks are explicitly accepted by the owner.
- [x] Historical CI on code-bearing HEAD `e987256` and documentation-sync HEAD `1c754f1` covered the then-current browser-review boundary; that workflow is removed by the corrective branch.
- [x] Current `main` branch protection and its required Node.js 24 status check are documented from a read-only GitHub lookup.
- [ ] A separate protected GitHub Environment approval gate for production deployment is configured and tested.

## Phase 6 — Reliability and next release

- [ ] Operation-specific retry policy respects `retry_after` and avoids duplicate non-idempotent sends.
- [ ] Safe admin transfer/recovery is implemented and tested with grant/token consequences documented.
- [ ] Incident runbooks and sanitized operational diagnostics are complete.
- [ ] A future release candidate must pass Phases 3–5 and all CI/deploy gates on one exact SHA.
- [x] The v2.1.0 package metadata, changelog, documentation, Worker artifact and checksum were aligned for publication.
- [ ] The owner explicitly approves any future tag and GitHub Release.

## Release status

- [x] v2.0.0 was published on 14 December 2026 and remains immutable.
- [x] Published v2.1.0 has aligned package/lockfile/Worker/MCP version metadata, a dated changelog entry and recorded verification evidence.
- [x] Final CI and production deployment passed on release-candidate commit `77a9bf5cf4b4969422e6f2609b3ce3194db063de` (CI run 50624755355; Deploy run 50624755379).
- [x] `v2.1.0` was tagged and published on 20 December 2026; the release workflow built the Worker bundle and attached its SHA-256 checksum.
- [ ] Recovery, broader security assurance and production governance items remain open; they are not claimed complete by this minor release preparation.
- [ ] A subsequent release is not ready until the remaining Phase 3–6 criteria are satisfied and the owner approves publication.

## Direct-send corrective branch — 30 December 2026

The corrective branch fix/remove-browser-message-review removes the browser message-review route and admin send-approval callbacks. All outbound MCP tools call Telegram directly; message edits remain gated by confirm: true and preserve archived pre-edit snapshots. The 30-day archive, Rich Messages, public-channel read previews, OAuth admin approvals and destructive/admin confirmation gates remain in scope. Migrations 0007, 0010 and 0011 are retained unchanged for append-only compatibility; their tables are legacy-only. Push CI run 52723909890 and PR CI run 52723918613 passed on corrective-branch commit `109669ead2991264657a9607d46cbce3ac3a6419`: 175 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings. Live Telegram, real D1 and production Worker verification are deferred until after merge and separate owner authorization.