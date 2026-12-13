# Testing

## Requirements

- Node.js 22 or newer.
- Dependencies installed from the committed lockfile.

## Run locally

```sh
npm ci
npm run check
npm run compat
```

## Test layers

### Unit and handler tests

`npm run check` runs the explicit syntax checks in `package.json` and then `node --test`. The suite uses Node's built-in test runner and a SQLite-backed D1 adapter. Telegram calls are stubbed; tests do not contact Telegram.

Coverage includes:

- Password hashing, PKCE, random tokens and constant-time comparisons.
- Owner setup, login throttling, session cookies, CSRF, recovery and session expiry.
- Same-origin redirect handling, HTML escaping, response headers, cookie parsing and request-body limits.
- OAuth discovery, registration, redirect validation, consent, authorization-code exchange, token expiry, refresh rotation, replay detection and revocation.
- MCP tool schemas, scope enforcement, confirmation gates, rate limits and Telegram method allowlisting.
- D1 schema creation, migration idempotency and uniqueness constraints.
- Webhook secret checks, body limits, duplicate updates and privacy of stored records.
- Telegram API error handling, rate limits and bot-token redaction.

### Worker/MCP compatibility checks

`npm run compat` runs the real Worker fetch handler and MCP JSON-RPC HTTP transport through a local Node HTTP server. It uses a SQLite-backed D1 test adapter and a stubbed Telegram API. It checks metadata discovery, anonymous request rejection, OAuth setup/consent/token flow, MCP initialization, tool listing/calling, scope enforcement, refresh/revocation, webhook processing and dashboard actions.

These checks are handler-level compatibility evidence. They are **not** a Workerd/Cloudflare deployment test, a real Telegram Bot API test or a third-party MCP client test.

## CI

GitHub Actions runs `npm run check` and `npm run compat` for pushes to `main` and pull requests, on Node.js 22 and 24. CI needs no production secrets and never deploys the Worker.

## Remaining verification

A release still requires live D1 migration and backup/restore checks, a deployed Worker smoke test, OAuth authorization through a third-party MCP client, real Telegram webhook and message delivery, and a dependency audit from a network that permits the npm audit endpoint. See [EVIDENCE.md](../EVIDENCE.md) and [Acceptance criteria](ACCEPTANCE-CRITERIA.md).
