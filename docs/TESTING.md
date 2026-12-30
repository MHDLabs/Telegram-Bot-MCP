# Testing

## Requirements

- Node.js 24.11 or newer.
- Dependencies installed from the committed lockfile.
- Use GitHub Actions for project CI/build verification. Do not run project installs or tests on the repository owner's Arch machine.

## Automated test layers

### Syntax and unit tests

`npm run check` runs syntax checks for the application/deployment modules and then the Node built-in test runner.

The test suite includes coverage for:

- Cryptographic token generation, PKCE helpers and safe comparisons.
- OAuth registration, authorization parameters, state, PKCE, code exchange, token expiry, refresh rotation, replay detection, revocation and scope enforcement.
- Telegram admin commands, menu callbacks, owner-identity gates and early OAuth callback acknowledgement before code issuance.
- Private-chat message inspection and group `/id` / `/fileid` reply commands, including photo/document identifiers and HTML escaping.
- MCP tool schemas, scope checks, confirmation requirements, rate limits, Telegram method allowlisting, media `file_id` aliases, keyboard/reply markup validation, callback query capture/acknowledgement, media albums, file upload/download bounds and caption validation.
- Observed-contact search, chat/contact/callback-query pagination, webhook update outcome states, namespaced callback payload retention, preservation of configured webhook update types and scheduled retention cleanup.
- Telegram API request handling, definitive upstream rejections, ambiguous network/timeouts/HTTP 5xx delivery outcomes, shared weighted send-rate limits and bot-token redaction.
- D1 schema creation, numbered migrations, idempotency, SQL statement handling and persistence.
- Feature-branch message archive reads, historical media `file_id` lookup, pre-edit version listing, observed/public username resolution, public-channel HTML parsing, pagination, redirect rejection, network/HTTP failure handling and the 1 MiB preview-response bound.
- Fail-closed D1 deployment validation for missing/ambiguous databases, malformed UUIDs, mismatched configured IDs and missing credentials.
- Historical tests on the previous feature branch covered edit-review previews and the browser approval boundary. The corrective branch replaces those tests with immediate edit execution, `confirm: true` enforcement, pre-edit snapshots and preservation of archived `callback_data`.
- Webhook ingestion preserves inline-keyboard `callback_data` in the 30-day archive; general D1 cleanup preserves active review-processing rows until the 30-minute lease expires.
- Stale-processing cleanup with a 30-minute grace period and bounded streaming of public-channel HTML, including cancellation after the 1 MiB response limit.
- Webhook secret checks, request limits, duplicate updates, retryable processing and safe stored metadata.
- HTTP helpers, response headers, escaping and request validation.

The tests use a SQLite-backed D1 adapter where persistence is needed. Telegram API calls are stubbed; unit tests do not contact Telegram.

### Worker/MCP compatibility checks

`npm run compat` runs the real Worker fetch handler and MCP JSON-RPC HTTP transport through a local Node HTTP server. It uses the SQLite-backed D1 adapter and a stubbed Telegram API.

It checks metadata discovery, anonymous request rejection, OAuth setup/consent/token flow, MCP initialization, tool listing/calling, scope enforcement, refresh/revocation, webhook processing and Telegram admin menu actions.

These are handler-level compatibility checks. They are **not** a Workerd deployment test, a real Telegram Bot API test or a third-party MCP client interoperability test.

### Production smoke tests

`npm run smoke` requires `WORKER_URL` and sends unauthenticated requests to the deployed Worker. It verifies:

- `/health` returns the expected service and D1 schema version.
- The minimal root route is available.
- The Telegram webhook route is configured and enforces its secret.
- The internal webhook setup route rejects requests without its setup secret.
- Removed web admin routes return 404.
- OAuth authorization-server and protected-resource discovery return valid JSON.
- Anonymous `/mcp` calls receive HTTP 401 with the OAuth resource metadata challenge.

The smoke test does not create an OAuth grant, invoke a protected MCP tool or send a Telegram message.

## Recorded current-mainline CI and deployment

For the `v2.1.0` release lineage: CI run `50624755355` and Deploy run `50624755379` ran on the release-preparation parent commit `77a9bf5cf4b4969422e6f2609b3ce3194db063de`; the final tag commit `ee057a90e4739ac9f5a03db9f5dddeacf39f6fc9` contains the final evidence documentation.

- [CI run 50624755355](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50624755355) passed on Node.js 22 and 24. Node.js 22 recorded 112 passing unit tests and 33 passing Worker/MCP compatibility checks; Node.js 24 also passed both jobs.
- [Deploy run 50624755379](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50624755379) completed successfully: D1 migrations, Worker deployment, Telegram webhook registration, sanitized runtime diagnostics and production smoke tests passed.

## Feature-branch CI evidence — 29 December 2026

[GitHub Actions run 52549790798](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52549790798) passed on implementation SHA `d20bc1ac7342a5ead383a81daf5b235bc2dbff86` using the Node.js 24 workflow. It reported **167 unit tests passed, 0 failed**, **33 compatibility checks passed, 0 failed**, and `npm audit --audit-level=high` found **0 vulnerabilities**. The run covered the archive/public-channel behavior tests and the D1 fail-closed tests. All network and database operations in this run were stubbed or SQLite-backed. No live Telegram call, real Cloudflare D1 operation, production Worker test, deployment or rollback occurred.

## Feature-branch hardening CI evidence — 29 December 2026

[GitHub Actions run 52579770235](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52579770235) passed on implementation SHA `6f39e548844e3447ca6adc8d41eea1b26fd62b` using Node.js 24. It reported **174 unit tests passed, 0 failed**, **33 compatibility checks passed, 0 failed**, and `npm audit --audit-level=high` found **0 vulnerabilities**. Gitleaks 8.30.0 scanned the fetched Git history and reported `no leaks found`. The tests use fixtures, a SQLite-backed D1 adapter and stubbed network calls; no live Telegram call, real Cloudflare D1 operation, production deployment, restore or rollback was performed.

## Feature-branch processing and webhook-archive CI evidence — 29 December 2026

[GitHub Actions run 52580381552](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52580381552) passed on implementation SHA `8b10b4a3a7b8ce256bf9727240c38128ca9f06eb`. The Node.js 24 suite reported **175 unit tests passed, 0 failed**, **33 compatibility checks passed, 0 failed**, `npm audit --audit-level=high` found **0 vulnerabilities**, and Gitleaks 8.30.0 reported `no leaks found`. This run includes regression coverage for in-flight review cleanup and webhook archival of inline-keyboard `callback_data`. Tests use fixtures, SQLite-backed D1 and stubbed network calls; no live Telegram, real D1, deployment, restore or rollback was performed.

## Feature-branch current-head CI and approval-boundary evidence — 30 December 2026

The application-code test evidence applies to feature-branch HEAD `e987256376314dd2f732c0a318b30e5199d5e019`; the following documentation-only synchronization commit is `1c754f108fa21682ae5fb6f496d2c0bd375ee46a`.

- [Push CI run 52609283506](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52609283506) and [Pull Request CI run 52609295482](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52609295482) both completed successfully using the `Node.js 24 / unit + compatibility` job.
- Syntax/unit tests: **186 passed, 0 failed**. MCP/Worker compatibility: **33 passed, 0 failed**.
- `npm audit --audit-level=high`: **0 vulnerabilities**. Gitleaks 8.30.0 scanned fetched Git history: **no leaks found**.
- This historical run passed `browser review token only queues a request; only the registered Telegram admin callback can execute it`. That test covered the former message-review implementation, which is removed by `fix/remove-browser-message-review`.
- These are automated CI checks using fixtures, a SQLite-backed D1 adapter and stubbed Telegram/network calls. They do not prove live Telegram integration, real D1 export/restore, production deployment, restored-Worker smoke testing, rollback or a broader independent security review.

[The documentation-only synchronization commit `1c754f108fa21682ae5fb6f496d2c0bd375ee46a`](https://github.com/MHDLabs/Telegram-Bot-MCP/commit/1c754f108fa21682ae5fb6f496d2c0bd375ee46a) also passed [Push CI run 52698495194](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52698495194) and [PR CI run 52698500866](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52698500866), each with 186 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings.

## Release workflow and immutable tags

The published `v2.1.0` release contains 33 tools; the earlier immutable `v2.0.0` release contains 18. The release workflow validates tags against package and lockfile metadata plus a matching Changelog section, runs checks, builds the Worker bundle and attaches its SHA-256 checksum. Never edit a published tag/release to include later code.

## Phase 3 — Real integration test plan (after merge)

Live Phase 3 tests are explicitly deferred until the feature branch has been merged and separately authorized. The previous 33-tool live matrix applies only to the deployed `v2.1.0` baseline. After merge, repeat and extend it to all 40 tools using a supported third-party MCP client and the deployed Worker:

1. Verify OAuth metadata and the client registration method actually selected (CIMD or DCR).
2. Complete Authorization Code + PKCE S256, Telegram approval, redirect, token exchange, refresh and revocation through the client. Do not inject a manually created token.
3. Initialize MCP and list tools, then exercise all 40 tools through the authenticated session.
4. Record each tool's scope, input, Telegram bot permission, result and negative/confirmation case.
5. Live-test photo/video using reusable `file_id` values from the same bot. Do not confuse `file_id` with `file_unique_id`.
6. Test media albums, document upload/download bounds, callback routing, keyboards, reply parameters and forum topics where supported.
7. Verify webhook secret rejection, update deduplication and admin/non-admin callback behavior.
8. Redact tokens, authorization codes, bot tokens, personal message content and private chat identifiers from evidence.

Use [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md) for detailed acceptance and stop conditions. Real tests that send messages or mutate production state require the owner's explicit approval and a safe test recipient.

## Phase 4 — Recovery drills (after merge)

Real recovery drills are deferred until after merge and separate authorization. The pre-merge branch currently has mocked coverage for the guarded recovery utilities only.

- Export D1 using the repository-pinned Wrangler version.
- Restore only to an isolated non-production D1 database.
- Verify schema, migrations, indexes, representative row counts and application compatibility.
- Test Worker rollback to a known-good deployment and run smoke checks.
- Do not perform production restore/rollback without explicit owner approval.

## Phase 5 — Security assurance

- [x] Feature-branch dependency audit: `npm audit --audit-level=high` reported zero vulnerabilities on implementation SHA `d20bc1a`.
- [x] Gitleaks 8.30.0 scanned current source and fetched Git history on feature-branch HEAD `8b10b4a`; CI reported `no leaks found`.
- Review OAuth, MCP, webhook, Telegram, HTTP, data retention and CI/CD controls.
- Add regression tests for verified findings.
- Do not claim an audit passed if the scanner was blocked or did not complete.

## Phase 6 — Reliability and release

- Test operation-specific retry policy and duplicate prevention.
- Test admin transfer/recovery against takeover scenarios.
- Complete operational runbooks and a release-candidate verification on one exact SHA.
- Publish a new tag/release only after explicit owner approval.

## Existing live verification and known limitation

The owner later reported successful live `send_photo` and `send_video` delivery using reusable Telegram `file_id` values through the current mainline. The live test matrix and the remaining large-file limitation are recorded in [EVIDENCE.md](../EVIDENCE.md).

The owner-reported live matrix of 33 tools applies to the previously deployed `v2.1.0` baseline, not the 39-tool feature branch. New/branch-only tools must be live-tested only after merge and separate approval. This is separate from unit/compatibility testing; see [EVIDENCE.md](../EVIDENCE.md) for per-tool outcomes and caveats.


## Direct-send corrective branch validation

The corrective branch removes the browser message-review HTTP route, review-token creation, admin send-approval callbacks and temporary D1 review uploads. Its focused unit coverage checks direct Bot API execution, default and explicit destinations, multipart media/Rich Message uploads, albums, copy/forward, direct edits with `confirm: true`, pre-edit snapshots, legacy-review cleanup and 404 responses from removed review routes. Follow-up tests cover Telegram `InputPollOption` serialization, shared weighted send-rate limiting, and `failed` versus `unknown` delivery outcomes. Push CI run 52723909890 and PR CI run 52723918613 both passed on `109669ead2991264657a9607d46cbce3ac3a6419`: 175 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings. All external API calls in these tests are stubbed; no live Telegram or production D1 operation was performed.

### Direct-send regression additions

- Poll requests keep the simple string-array MCP interface and are serialized as Telegram `InputPollOption` objects.
- All `telegram:send` tools share one 30-unit-per-minute OAuth-grant bucket; media-group calls consume one unit per item.
- Direct send/upload errors return machine-readable `delivery_status` values: explicit rejections are `failed`; network, timeout, unreadable response and HTTP 5xx cases are `unknown` and must not be retried automatically.
