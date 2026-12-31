# Development handbook

## Current implementation

The latest stable release is [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1). The current application source provides:

- Telegram-only administration for one owner and one bot, using `/start`, `/menu` and interactive callbacks.
- OAuth Authorization Code with PKCE S256, client registration, Telegram consent, refresh-token rotation and client-bound revocation.
- An OAuth-protected Streamable HTTP MCP endpoint with 40 typed, scoped tools.
- A dedicated `telegram:archive` scope for archived message content; `telegram:read` does not grant archive access.
- An allowlisted Telegram Bot API adapter with validation and safe error mapping.
- A secret-validated Telegram webhook with bounded bodies, deduplication and retryable update processing.
- D1 schema version 12, append-only migrations 0001–0012, observed chat/contact metadata, audit events and a bounded 30-day archive.
- A GitHub Pages installer and stateless central Deployer for independent user Worker + D1 installations.
- Release-based OTA with manifest/SHA-256 verification and Telegram Update Center.
- GitHub Actions CI, Deployer/Pages deployment and release builds using Node.js 24, Gitleaks and npm audit.

The v1.0.0 release is an unauthenticated prototype and must not be used for public or sensitive access. Always identify the exact tag, branch and commit when describing deployed behavior; a release tag does not automatically include later `main` changes.

## Required reading

Before changing a feature, read root `AGENTS.md`, the relevant product/architecture/security documents, the implementation plan and acceptance criteria, plus all affected source, callers, tests, configuration and workflows.

## Runtime and dependencies

- Node.js 24.11 or newer for repository tooling.
- Cloudflare Workers runtime with D1.
- Keep `package.json` and `package-lock.json` aligned and use `npm ci`.
- Wrangler is pinned in `package.json`. The `ws` override pins patched version 8.23.4 until upstream dependency constraints catch up.
- Do not add dependencies or Cloudflare products speculatively.
- Prefer Web Crypto and platform-native APIs.
- Keep secrets in Worker secrets or CI secret storage. Never commit credential files.

## Development and verification

The repository includes development scripts for contributors. For the repository owner's protected Arch Linux computer, do not install, download, execute or test anything without explicit permission. Project builds and tests for owner-directed work run through GitHub Actions.

- `npm run check` performs syntax checks and the Node test suite.
- `npm run compat` exercises the Worker handler and MCP HTTP transport using SQLite-backed D1 and Telegram test doubles.
- `npm run smoke` checks selected routes on a deployed Worker and requires `WORKER_URL`.
- CI uses Node.js 24, Gitleaks and npm audit before unit and compatibility checks.

The compatibility suite is not a live Telegram test or a third-party MCP client interoperability test. Deployment smoke checks for the platform verify the central Deployer and Pages; they do not run a complete end-user installation. See [Testing](TESTING.md) and [Evidence](../EVIDENCE.md).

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
- Distinguish automated CI, workflow deployment/smoke checks and owner-reported live tests.

## Self-service platform behavior

- The installer UI currently hardcodes Worker and D1 names to `telegram-bot-mcp`.
- Fresh install, Force Deploy and Delete-and-fresh-install are separate flows. The latter permanently deletes the fixed-name Worker and D1 after UI confirmation.
- Force Deploy preserves existing Worker bindings, but the install-mode database step looks up D1 by the fixed database name. Treat nonstandard D1 bindings as an explicit edge case requiring identity review.
- The Cron step writes the three project schedules as a set; do not claim it merges arbitrary existing Cron Triggers.
- D1 migrations execute on D1-backed routes/scheduled handlers. The public `/health` route does not itself apply migrations or inspect the live migration table.
- Autonomous OTA stores the Cloudflare API Token as a secret in the user's Worker. Security hardening is deferred and must not be represented as complete.

## Deployment and release

- Pushes and pull requests run CI.
- Pushes to `main` deploy the central Deployer Worker and publish GitHub Pages.
- The old direct deployment of the maintainer's primary Worker is manual-only and requires `workflow_dispatch` with `confirm_legacy=LEGACY`.
- `main` is currently unprotected by owner preference. Do not claim branch protection or a protected Environment approval gate.
- Tag pushes matching `v*` run the release build and attach `worker.js`, `manifest.json` and `worker.js.sha256` to the matching GitHub Release. Review/publish the release separately.
- Never create or publish tags/releases without the owner's explicit approval. Preserve published tags and release assets unchanged.
- Never infer production deployment from branch-level CI success alone.