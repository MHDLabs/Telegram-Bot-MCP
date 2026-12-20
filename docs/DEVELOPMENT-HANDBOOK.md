# Development handbook

## Current implementation

The default branch, `main`, contains:

- Telegram-only administration for one owner and one bot, using `/start`, `/menu` and interactive callbacks.
- OAuth authorization with PKCE S256, client registration, Telegram consent, refresh-token rotation and revocation.
- An OAuth-protected Streamable HTTP MCP endpoint with 33 typed, scoped tools in the published `v2.1.0` release (the published `v2.0.0` tag contains 18).
- An allowlisted Telegram Bot API adapter with validation and safe error mapping.
- A secret-validated Telegram webhook with bounded bodies, deduplication and retryable update processing.
- D1 persistence, numbered SQL migrations, observed chat/contact metadata and audit events.
- CI, automated D1 migration/deployment, webhook registration and production smoke checks.

The published **v2.1.0** release is the current 33-tool release and includes the post-v2.0.0 mainline changes. The immutable **v2.0.0** release contains 18 tools; **v1.0.0** is an unauthenticated prototype. Always distinguish the exact tag source from current `main`; never describe later changes as part of an older artifact. The project is paused for feedback collection. Read [Evidence](../EVIDENCE.md) and [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md) before making release or testing claims.

## Required reading

Before changing a feature, read:

- Root [AGENTS.md](../AGENTS.md).
- The relevant product, architecture and security documents.
- [Implementation plan](IMPLEMENTATION-PLAN.md) and [acceptance criteria](ACCEPTANCE-CRITERIA.md).
- The source, callers, tests, configuration and workflows affected.

## Runtime and dependencies

- Node.js 22 or newer.
- Cloudflare Workers runtime with D1.
- Keep the committed lockfile current and use `npm ci`.
- Do not add dependencies or Cloudflare products speculatively.
- Prefer Web Crypto and platform-native APIs.
- Keep secrets in Worker secrets or CI secret storage. Never commit local credential files.

## Local development and checks

```sh
npm ci
cp .dev.vars.example .dev.vars
# Add a test bot token and test-only values to .dev.vars.
npm run dev
npm run check
npm run compat
```

- `npm run check` runs syntax checks and the Node test suite.
- `npm run compat` exercises the Worker handler and MCP HTTP transport through a local HTTP server, with D1 and Telegram test doubles.
- `npm run smoke` checks selected HTTP routes on a deployed Worker and requires `WORKER_URL`.
- CI runs syntax/unit and compatibility checks on pushes to `main` and pull requests, using Node.js 22 and 24. Prefer GitHub Actions for project verification; do not run installs or tests on the repository owner's Arch machine.

The compatibility suite is not a Workerd deployment test or a third-party MCP client test. See [Testing](TESTING.md) and [Evidence](../EVIDENCE.md).

## Engineering discipline

- Keep D1 as the persistent source of truth.
- Add numbered, append-only SQL migrations. Test fresh installation and repeated application.
- Use conditional writes for single-use authorization codes and refresh-token rotation.
- Do not store message bodies or add a message archive by default.
- Validate all untrusted inputs and enforce request-size limits.
- Keep read tools separate from write tools; never expose an unrestricted Telegram Bot API proxy.
- Add focused tests for security boundaries, parsing, persistence and state changes.
- Update the English documentation when behavior changes.
- Describe only behavior that exists in code and has evidence.

## Deployment and release

- Pushes and pull requests run CI. Production deployment runs automatically on pushes to `main` and can also be started manually with `workflow_dispatch`.
- The deployment workflow resolves or creates the D1 database, applies migrations, configures Worker secrets, deploys the Worker, registers the Telegram webhook and runs live smoke checks.
- Required GitHub Actions secrets are `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `TELEGRAM_BOT_TOKEN`. The workflow derives `TELEGRAM_WEBHOOK_SECRET` from the bot token; it is not a separate repository secret.
- The current workflow does not use a protected GitHub Environment with required reviewers, and `main` branch protection must be checked separately.
- The old v1.0.0 Worker bundle is not a substitute for deploying the current OAuth-protected source and its D1 migrations.
- Execute planned work in the order defined by [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md).
- Never create or publish tags or releases without explicit owner approval. Preserve all published tags, release notes and assets unchanged. The current published release is v2.1.0.
