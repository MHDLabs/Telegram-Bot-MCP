# Verification evidence

This file separates automated checks, live deployment observations and manual Telegram API tests. It deliberately does not treat one category as proof of another.

## Source and release state — 14 December 2026

- The current implementation is on `main`, with Telegram-only administration, OAuth-protected MCP access, 18 typed tools, D1 persistence and webhook processing.
- The most recently verified source before this documentation/release-preparation update was commit `f9f4506cb0ac5a4cec57480dd93e3df741a014a9`.
- The published `v1.0.0` release is the older unauthenticated messaging prototype. Do not deploy its Worker bundle for public or sensitive use.
- The working tree is being prepared for `v2.0.0`; a version bump does not mean that a tag or release has been published.

## Automated CI and deployment

For source commit `f9f4506cb0ac5a4cec57480dd93e3df741a014a9`:

- [CI run 49172488317](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/49172488317) completed successfully. Both Node.js 22 and Node.js 24 jobs passed syntax checks, unit tests and MCP/Worker compatibility checks.
- [Deploy run 49172488314](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/49172488314) completed successfully. Its steps for dependency installation, checks, D1 creation/resolution, remote migrations, Worker deployment, webhook configuration and production smoke tests all passed.
- The production smoke test checked the health response and schema version, webhook-secret configuration, removed legacy web routes, OAuth discovery, and rejection of unauthenticated MCP requests with an OAuth challenge.
- The deployment workflow's sanitized runtime-diagnostic step completed. Its success is not a substitute for application-level end-to-end testing.

## Live Telegram verification

On 14 December 2026, the connected bot integration reported:

- Bot identity: `@MHDLabsMCP_Bot`.
- A webhook URL is registered.
- `pending_update_count` was 0.
- `last_error_date` was absent.
- The configured update types were `message` and `callback_query`.

The following real Telegram Bot API operations also returned successful responses through the connected Telegram bot integration:

- Read bot identity and webhook status.
- Send a regular text message.
- Send a Telegram Rich Message.
- Forward a message between chats.
- Send a poll.
- Send a location.

**Important distinction:** these manual operations verified the connected Telegram bot and its Bot API delivery. They were not invoked through a third-party MCP client's OAuth session against this Worker's `/mcp` endpoint. They therefore do not complete the MCP/OAuth interoperability test, and they do not prove that every one of the 18 MCP tools has been exercised live.

## What the automated tests prove

- `npm run check` performs JavaScript syntax checks and runs the Node test suite.
- `npm run compat` exercises the Worker fetch handler and MCP JSON-RPC HTTP transport using a SQLite-backed D1 adapter and Telegram test doubles.
- The production smoke test verifies selected deployed HTTP routes and authorization behavior without creating a real OAuth grant or sending Telegram messages.

See [Testing](docs/TESTING.md) and [Acceptance criteria](docs/ACCEPTANCE-CRITERIA.md).

## Outstanding release verification

The following items remain open and must not be described as passed:

- Complete OAuth discovery, consent, token exchange and a real MCP tool call using a supported third-party MCP client against the deployed Worker.
- Exercise all 18 MCP tools through an authorized MCP session, including permission/error paths where practical.
- Verify D1 export, restore and rollback on a non-production database.
- Verify production rollback against a known-good Worker deployment.
- Complete a dependency audit from a network that permits the npm audit endpoint. A previous attempt in a restricted environment returned HTTP 403 `policy_denied`; that was not a passing audit.
- Add protected deployment approval/branch rules if reviewed releases are required. The current workflow deploys automatically on pushes to `main`.

## Scope and operational limits

The deployment is designed for one owner, one bot, Cloudflare Workers and D1. It uses no paid Cloudflare product as a required dependency, but Cloudflare Free plan usage limits apply.

The project does not provide complete Telegram chat history, a complete directory of all users/groups, or visibility into updates Telegram does not deliver. The current default webhook configuration requests only `message` and `callback_query`. Poll-vote collection is not exposed as an MCP tool.
