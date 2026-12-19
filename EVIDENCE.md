# Verification evidence

This file separates automated checks, live deployment observations and manual Telegram API tests. It deliberately does not treat one category as proof of another.

## Source and release state — 19 December 2026

- The current implementation is on `main`, with Telegram-only administration, OAuth-protected MCP access, 32 typed tools, D1 schema version 4, callback-query metadata retention, advanced media tools and scheduled cleanup.
- Phase one was delivered in commit `484d0ce61cb9bb8a8094256ec7a2a69900cbe362`. Phase two is implemented on `main`. Validation commit `46b0e6f9917fc488bc004dc70f641a1118fa5c29` includes the phase-two source and documentation state tested below.
- The published `v1.0.0` release is the older unauthenticated messaging prototype. Do not deploy its Worker bundle for public or sensitive use.
- The current source remains part of the unreleased `v2.0.0` line; a version bump does not mean that a tag or release has been published.

## Phase-two automated CI and deployment

- Validation commit: `46b0e6f9917fc488bc004dc70f641a1118fa5c29`.
- [CI run 50498508050](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50498508050) passed on Node.js 22 and 24. Each runtime passed all 104 unit tests and all 32 Worker/MCP compatibility checks.
- [Deploy run 50498508092](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50498508092) completed successfully: D1 migration 0004, Worker deployment, Telegram webhook registration, sanitized runtime diagnostics and production smoke tests passed.
- The phase-two source adds migration 0004 and 13 new MCP tools. Unit/compatibility tests use Telegram test doubles; they do not prove live media delivery or file interoperability.

## Automated CI and deployment

For phase-one commit `484d0ce61cb9bb8a8094256ec7a2a69900cbe362`:

- [CI run 49905902398](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/49905902398) completed successfully on Node.js 22 and 24. Each runtime passed all 94 unit tests and all 32 MCP/Worker compatibility checks.
- [Deploy run 49905902495](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/49905902495) completed successfully. D1 migrations, Worker deployment, Telegram webhook configuration, sanitized runtime diagnostics and production smoke tests all passed.
- Production smoke tests verified health/schema, webhook secret enforcement, removed web-admin routes, OAuth discovery and anonymous MCP rejection.
- The compatibility suite additionally exercised OAuth consent/token flow, MCP initialization and listing of all 19 tools, a protected `send_message` call, scope enforcement, refresh rotation/replay, revocation and webhook delivery.

## Live Telegram and MCP verification

The repository owner reports that the live test performed against the previous latest commit `e93689d686550f24181b155a30946a552170b3e1` passed for the existing project functionality, with two known exceptions: `send_photo` and `send_video` when supplied a Telegram `file_id`. The phase-one implementation now accepts `file_id` as a direct MCP argument alias and has regression tests for payload construction, but this phase-one deployment has not independently verified real photo/video delivery. The issue remains open until a valid reusable `file_id` is confirmed against the same bot.

The following real Telegram Bot API operations were separately recorded on 14 December 2026 through the connected Telegram bot integration:

- Read bot identity and webhook status.
- Send a regular text message.
- Send a Telegram Rich Message.
- Forward a message between chats.
- Send a poll.
- Send a location.

The media exception above must not be described as fixed merely because schema and mocked-payload tests pass. A Telegram `file_id` is opaque, must be the reusable `file_id` (not `file_unique_id`), and must be valid for this same bot.

## What the automated tests prove

- `npm run check` performs JavaScript syntax checks and runs the Node test suite.
- `npm run compat` exercises the Worker fetch handler and MCP JSON-RPC HTTP transport using a SQLite-backed D1 adapter and Telegram test doubles.
- The production smoke test verifies selected deployed HTTP routes and authorization behavior without creating a real OAuth grant or sending Telegram messages.

See [Testing](docs/TESTING.md) and [Acceptance criteria](docs/ACCEPTANCE-CRITERIA.md).

## Outstanding release verification

The following items remain open and must not be described as passed:

- Resolve and live-test `send_photo` and `send_video` using reusable Telegram `file_id` values.
- Verify D1 export, restore and rollback on a non-production database.
- Verify production rollback against a known-good Worker deployment.
- Complete a dependency audit from a network that permits the npm audit endpoint. A previous attempt in a restricted environment returned HTTP 403 `policy_denied`; that was not a passing audit.
- Add protected deployment approval/branch rules if reviewed releases are required. The current workflow deploys automatically on pushes to `main`.

## Scope and operational limits

The deployment is designed for one owner, one bot, Cloudflare Workers and D1. It uses no paid Cloudflare product as a required dependency, but Cloudflare Free plan usage limits apply.

The project does not provide complete Telegram chat history, a complete directory of all users/groups, or visibility into updates Telegram does not deliver. The current default webhook configuration requests only `message` and `callback_query`. Poll-vote collection is not exposed as an MCP tool.
