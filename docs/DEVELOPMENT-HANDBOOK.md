# Development handbook

## Current implementation

The current source candidate provides:

- Telegram-only administration for one owner and one bot, using /start, /menu and interactive callbacks.
- OAuth Authorization Code with PKCE S256, client registration, Telegram consent, refresh-token rotation and client-bound revocation.
- An OAuth-protected Streamable HTTP MCP endpoint with 40 typed, scoped tools.
- A dedicated telegram:archive scope for archived message content; telegram:read does not grant archive access.
- An allowlisted Telegram Bot API adapter with validation and safe error mapping.
- A secret-validated Telegram webhook with bounded bodies, deduplication and retryable update processing.
- D1 persistence with schema version 11, append-only migrations, observed chat/contact metadata, audit events and a 30-day archive.
- GitHub Actions CI and production/release workflows using Node.js 24, Gitleaks and npm audit.

The latest published release remains v2.1.0 (33 tools, schema v5). The immutable v2.0.0 release contains 18 tools; v1.0.0 is an unauthenticated prototype. The v2.2.0 candidate has not yet been published. Always identify the exact tag, branch and commit when describing capabilities.

## Required reading

Before changing a feature, read root AGENTS.md, the relevant product/architecture/security documents, the implementation plan and acceptance criteria, plus all affected source, callers, tests, configuration and workflows.

## Runtime and dependencies

- Node.js 24.11 or newer for repository tooling.
- Cloudflare Workers runtime with D1.
- Keep package.json and package-lock.json aligned and use npm ci.
- Wrangler is pinned in package.json. The ws override pins patched version 8.23.4 until upstream dependency constraints catch up.
- Do not add dependencies or Cloudflare products speculatively.
- Prefer Web Crypto and platform-native APIs.
- Keep secrets in Worker secrets or CI secret storage. Never commit local credential files.

## Development and verification

The repository includes local development scripts for contributors. For the repository owner's protected Arch Linux computer, do not install, download, execute or test anything without explicit permission. Project builds and tests for this work are run through GitHub Actions.

- npm run check performs syntax checks and the Node test suite.
- npm run compat exercises the Worker handler and MCP HTTP transport using D1 and Telegram test doubles.
- npm run smoke checks selected HTTP routes on a deployed Worker and requires WORKER_URL.
- CI uses Node.js 24, Gitleaks and npm audit before unit and compatibility checks.

The compatibility suite is not a live Telegram test, a Workerd production deployment test or a third-party MCP client interoperability test. See [Testing](TESTING.md) and [Evidence](../EVIDENCE.md).

## Engineering discipline

- Keep D1 as the persistent source of truth.
- Add numbered, append-only SQL migrations. Never edit or delete an applied migration.
- Use conditional writes for single-use authorization codes and refresh-token rotation.
- Treat the 30-day archive as a documented content-retention feature. Do not claim that message bodies are never stored.
- Validate all untrusted inputs and enforce request-size limits.
- Keep read tools separate from write tools; never expose an unrestricted Telegram Bot API proxy.
- Add focused tests for security boundaries, parsing, persistence and state changes.
- Update the English documentation when behavior changes.
- Describe only behavior that exists in code and has evidence.

## Deployment and release

- Pushes and pull requests run CI. Production deployment runs automatically on pushes to main.
- main is currently unprotected; a merge or direct push to main triggers the deployment workflow.
- Deployment validates the D1 database, applies migrations, configures Worker secrets, deploys the Worker, registers the Telegram webhook and runs live smoke checks.
- Required GitHub Actions secrets are CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and TELEGRAM_BOT_TOKEN. The workflow derives TELEGRAM_WEBHOOK_SECRET from the bot token.
- No protected deployment-environment approval gate is claimed.
- Never create or publish tags or releases without the owner's explicit approval. Preserve all published tags, release notes and assets unchanged.
