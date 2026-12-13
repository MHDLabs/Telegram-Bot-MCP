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

`npm run check` runs syntax checks and then `node --test`. The suite uses Node's built-in test runner and a SQLite-backed D1 adapter. Telegram calls are stubbed; tests do not contact Telegram.

Coverage includes:

- Password hashing, PKCE, random tokens and constant-time comparisons.
- Owner setup, login throttling, session cookies, CSRF, recovery and session expiry.
- Same-origin redirect handling, HTML escaping, response headers, cookie parsing and request-body limits.
- OAuth discovery, registration, redirect validation, consent, authorization-code exchange, token expiry, refresh rotation, replay detection and revocation.
- MCP tool schemas, scope enforcement, confirmation gates, rate limits and Telegram method allowlisting.
- D1 schema creation, migration idempotency, SQL statement splitting and uniqueness constraints.
- Webhook secret checks, body limits, duplicate updates and privacy of stored records.
- Telegram API error handling, rate limits and bot-token redaction.
- Wrangler configuration requirements, including the Agents SDK's `nodejs_compat` flag and source-map upload setting.

### Worker/MCP compatibility checks

`npm run compat` runs the real Worker fetch handler and MCP JSON-RPC HTTP transport through a local Node HTTP server. It uses a SQLite-backed D1 test adapter and a stubbed Telegram API. It checks metadata discovery, anonymous request rejection, OAuth setup/consent/token flow, MCP initialization, tool listing/calling, scope enforcement, refresh/revocation, webhook processing and dashboard actions.

These checks are handler-level compatibility evidence. They are **not** a Workerd/Cloudflare deployment test, a real Telegram Bot API test or a third-party MCP client test.

### Production smoke tests

`npm run smoke` requires `WORKER_URL` and sends unauthenticated requests to the deployed Worker. It verifies health, the root redirect, the D1-backed setup page, OAuth discovery and that `/mcp` rejects anonymous requests with the OAuth challenge. The production deploy workflow runs this after each deployment and fails if a route returns an unexpected status or runtime exception.

## CI and deployment

GitHub Actions runs `npm run check` and `npm run compat` on pushes to `main` and pull requests, using Node.js 22 and 24. A separate production workflow automatically triggers on every push to `main` (and supports manual `workflow_dispatch` redeploys). It reruns both test suites on Node.js 22 before applying D1 migrations and deploying. The live smoke tests must pass for the deployment job to succeed.

Pull requests and pushes to other branches do not deploy to production. CI itself needs no production secrets; the deployment workflow requires the Cloudflare API token, account ID and Telegram bot token as GitHub Actions secrets.

## Remaining verification

A release still requires live D1 migration and backup/restore checks, OAuth authorization through a third-party MCP client, real Telegram webhook and message delivery, and a dependency audit from a network that permits the npm audit endpoint. See [EVIDENCE.md](../EVIDENCE.md) and [Acceptance criteria](ACCEPTANCE-CRITERIA.md).
