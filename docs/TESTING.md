# Testing

## Requirements

- Node.js 22 or newer.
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
- Telegram API request handling, upstream errors, timeouts, rate limits and bot-token redaction.
- D1 schema creation, numbered migrations, idempotency, SQL statement handling and persistence.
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

For mainline commit `22fb3bdc1350d6654552f6a1edbbc0433d88e0ad`:

- [CI run 50498637572](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50498637572) passed on Node.js 22 and 24. Both jobs passed the 32 MCP/Worker compatibility checks. The Node.js 22 job recorded 104 passing unit tests.
- [Deploy run 50498637618](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50498637618) completed successfully: D1 migration 0004, Worker deployment, Telegram webhook registration, sanitized runtime diagnostics and production smoke tests passed.

## Release workflow and immutable tags

The published `v2.0.0` release points to `e93689d686550f24181b155a30946a552170b3e1` and shipped 18 tools. Current `main` is ahead of that tag and contains 32 tools. The release workflow validates tags against package metadata, runs checks, builds the Worker bundle and attaches its SHA-256 checksum. Never edit the published v2.0.0 tag/release to include later code.

## Phase 3 — Real integration test plan

Phase 3 must use a supported third-party MCP client and the deployed Worker:

1. Verify OAuth metadata and the client registration method actually selected (CIMD or DCR).
2. Complete Authorization Code + PKCE S256, Telegram approval, redirect, token exchange, refresh and revocation through the client. Do not inject a manually created token.
3. Initialize MCP and list tools, then exercise all 32 tools through the authenticated session.
4. Record each tool's scope, input, Telegram bot permission, result and negative/confirmation case.
5. Live-test photo/video using reusable `file_id` values from the same bot. Do not confuse `file_id` with `file_unique_id`.
6. Test media albums, document upload/download bounds, callback routing, keyboards, reply parameters and forum topics where supported.
7. Verify webhook secret rejection, update deduplication and admin/non-admin callback behavior.
8. Redact tokens, authorization codes, bot tokens, personal message content and private chat identifiers from evidence.

Use [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md) for detailed acceptance and stop conditions. Real tests that send messages or mutate production state require the owner's explicit approval and a safe test recipient.

## Phase 4 — Recovery drills

- Export D1 using the repository-pinned Wrangler version.
- Restore only to an isolated non-production D1 database.
- Verify schema, migrations, indexes, representative row counts and application compatibility.
- Test Worker rollback to a known-good deployment and run smoke checks.
- Do not perform production restore/rollback without explicit owner approval.

## Phase 5 — Security assurance

- Run dependency and secret scans from a network that permits the required registry endpoints.
- Review OAuth, MCP, webhook, Telegram, HTTP, data retention and CI/CD controls.
- Add regression tests for verified findings.
- Do not claim an audit passed if the scanner was blocked or did not complete.

## Phase 6 — Reliability and release

- Test operation-specific retry policy and duplicate prevention.
- Test admin transfer/recovery against takeover scenarios.
- Complete operational runbooks and a release-candidate verification on one exact SHA.
- Publish a new tag/release only after explicit owner approval.

## Existing live verification and known limitation

The repository owner reported that live testing of commit `e93689d686550f24181b155a30946a552170b3e1` passed for the then-existing functionality except photo/video delivery using Telegram `file_id`. Later mainline changes add a direct `file_id` alias and mocked payload tests, but real photo/video delivery has not yet been independently verified. Do not describe the issue as fixed until Phase 3 confirms it against the same bot.

The following real Telegram Bot API operations were separately recorded on 14 December 2026 through the connected Telegram bot integration: bot identity/webhook status, text, Rich Message, forward, poll and location. These do not prove OAuth interoperability through this Worker's `/mcp` endpoint or live coverage of all 32 tools.

