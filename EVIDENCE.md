# Verification evidence

This file separates released-source facts, automated checks, live deployment observations, real Telegram Bot API tests, third-party MCP interoperability, recovery drills and security audits. These evidence classes are not interchangeable.

## Release and source state — 19 December 2026

### Published release

- GitHub Release [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0) was published on 14 December 2026.
- The immutable `v2.0.0` tag points to `e93689d686550f24181b155a30946a552170b3e1`.
- The released v2.0.0 source includes the OAuth-protected MCP architecture, Telegram-only owner approval, scoped tools, PKCE S256, token hashing/rotation/revocation, webhook secret validation, typed Bot API allowlisting and other security controls documented in the security files. It shipped 18 MCP tools.
- The older [v1.0.0 release](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v1.0.0) is an unauthenticated prototype. Do not deploy its Worker bundle for public, shared or sensitive use.
- The published v2.0.0 tag, release notes and assets are historical release artifacts. Do not rewrite or move them.

### Current mainline

- Current mainline verification commit: `22fb3bdc1350d6654552f6a1edbbc0433d88e0ad`.
- This commit is the validated source baseline after the published v2.0.0 tag; subsequent commits in this documentation update correct project handoff and release records.
- Post-release phase one and phase two are on `main`, not in the v2.0.0 release artifact. Current mainline has 32 MCP tools and D1 schema version 4, including migration `0004_callback_queries.sql`.
- The package metadata still reports version `2.0.0`; this does not change the published tag or make post-release mainline changes part of that release. The next release is tentatively v2.1.0 and requires the Phase 3–6 gates plus explicit owner approval.

## Current-mainline automated CI and deployment

For commit `22fb3bdc1350d6654552f6a1edbbc0433d88e0ad`:

- [CI run 50498637572](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50498637572) completed successfully on Node.js 22 and 24. Both jobs passed all 32 Worker/MCP compatibility checks. The Node.js 22 job recorded 104 passing unit tests.
- [Deploy run 50498637618](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50498637618) completed successfully. D1 migration 0004, Worker deployment, Telegram webhook registration, sanitized runtime diagnostics and production smoke tests passed.
- These tests use Telegram test doubles for unit/compatibility checks. Production smoke tests verify selected public HTTP routes and anonymous MCP rejection; they do not create a real OAuth grant, call a protected MCP tool or send Telegram messages.

## Previously recorded live Telegram Bot API verification

On 14 December 2026, the connected Telegram bot integration reported successful results for:

- Read bot identity and webhook status.
- Send a regular text message.
- Send a Telegram Rich Message.
- Forward a message between chats.
- Send a poll.
- Send a location.

These operations verified the connected Telegram bot's Bot API delivery. They were not invoked through a third-party MCP client's OAuth session against this Worker's `/mcp` endpoint. They do not prove that every tool has been exercised live.

## Known media issue

The repository owner reported that live testing of the v2.0.0 source commit `e93689d686550f24181b155a30946a552170b3e1` passed for the then-existing functionality except `send_photo` and `send_video` when supplied a Telegram `file_id`.

The post-release mainline adds a direct `file_id` argument alias and mocked payload tests, but real photo/video delivery has not yet been independently verified. Do not describe the issue as fixed until Phase 3 confirms it using a reusable `file_id` obtained from the same bot. A `file_unique_id` is not a reusable `file_id`.

## What automated tests prove

- `npm run check` performs JavaScript syntax checks and runs the Node test suite.
- `npm run compat` exercises the Worker fetch handler and MCP JSON-RPC HTTP transport using a SQLite-backed D1 adapter and Telegram test doubles.
- The production smoke test verifies selected deployed HTTP routes and authorization behavior without creating a real OAuth grant or sending a Telegram message.

See [Testing](docs/TESTING.md), [Acceptance Criteria](docs/ACCEPTANCE-CRITERIA.md) and [Agent Handoff: Phases 3–6](docs/AGENT-HANDOFF-PHASES.md).

## Outstanding work — Phases 3–6

The following items remain open and must not be described as passed:

- **Phase 3:** complete OAuth discovery/consent/token exchange through a supported third-party MCP client; exercise all 32 tools through that authorized client; live-test photo/video `file_id` and advanced media/file operations.
- **Phase 4:** verify D1 export/backup and restore on an isolated non-production database; verify Worker rollback against a known-good deployment and check schema compatibility.
- **Phase 5:** complete dependency and secret scanning from a network that permits the required endpoints; record a security review of OAuth, MCP, Telegram, webhook, HTTP, data retention and CI/CD; evaluate production approval and branch protection.
- **Phase 6:** define/test safe operation-specific retries, admin transfer/recovery and incident runbooks; prepare a new release candidate on one exact SHA and obtain owner approval before publishing.

A previous dependency-audit attempt in a restricted environment returned HTTP 403 `policy_denied`; that was not a passing audit. The current deployment workflow deploys automatically on pushes to `main`; no production approval gate should be claimed until it is configured and tested.

## Scope and operational limits

The deployment is designed for one owner, one bot, Cloudflare Workers and D1. It uses no paid Cloudflare product as a required dependency, but Cloudflare Free plan usage limits apply.

The project does not provide complete Telegram chat history, a complete directory of all users/groups, or visibility into updates Telegram does not deliver. The current default webhook configuration requests `message` and `callback_query`. Poll-vote collection is not exposed as an MCP tool.
