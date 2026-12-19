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

For the deployed HTTP smoke checks:

```sh
WORKER_URL=https://<worker-domain>.workers.dev npm run smoke
```

## Test layers

### Syntax and unit tests

`npm run check` runs syntax checks for the application/deployment modules and then the Node built-in test runner.

The test suite includes coverage for:

- Cryptographic token generation, PKCE helpers and safe comparisons.
- OAuth registration, authorization parameters, state, PKCE, code exchange, token expiry, refresh rotation, replay detection, revocation and scope enforcement.
- Telegram admin commands, menu callbacks and owner-identity gates.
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

## CI and deployment

GitHub Actions runs `npm run check` and `npm run compat` on pushes to `main` and pull requests, using Node.js 22 and 24.

A separate production workflow triggers on every push to `main` and supports manual `workflow_dispatch` runs. It reruns checks on Node.js 22, creates/resolves the D1 database, applies remote migrations, deploys the Worker, registers and verifies the Telegram webhook, then runs the production smoke test.

The release workflow validates the tag against both `package.json` and `package-lock.json`, runs unit and compatibility checks, builds the Worker bundle and attaches its SHA-256 checksum to the matching GitHub Release.

## Live verification

The repository owner reports that live testing of the previous latest commit passed for all existing functionality except photo/video delivery using Telegram `file_id`. The current phase-one code adds a direct `file_id` argument alias and unit coverage, but real photo/video delivery remains unverified. See [Evidence](../EVIDENCE.md) for the exact distinction.

Phase-one verification is recorded separately in [Evidence](../EVIDENCE.md). Phase-two CI passed 104 unit tests and 32 Worker/MCP compatibility checks on each supported Node.js runtime. Production deployment, D1 migration 0004 and smoke tests also passed. Automated tests use Telegram test doubles and do not prove real Telegram delivery or file interoperability.

## Remaining verification

A release still needs live verification of media/file operations, a supported third-party MCP client run, D1 backup/restore and rollback checks, and dependency auditing from a network that permits the npm audit endpoint.
