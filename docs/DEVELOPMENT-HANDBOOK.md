# Development handbook

## Current implementation

The default branch, `main`, contains the M0–M7 implementation:

- One-time owner setup, password authentication, secure sessions, CSRF and recovery.
- OAuth authorization server with PKCE S256, DCR, consent, refresh-token rotation and revocation.
- An OAuth-protected stateless MCP endpoint with 18 typed, scoped tools.
- A typed, allowlisted Telegram Bot API adapter.
- A secret-validated Telegram webhook with update deduplication.
- D1 persistence, append-only SQL migrations, audit records and an owner dashboard.

The only published release is **v1.0.0**. That release is an older, unauthenticated messaging prototype and must not be confused with the current source. The current implementation has not been verified live; read [EVIDENCE.md](../EVIDENCE.md) before making deployment or release claims.

## Required reading

Before changing a feature, read:

- Root [AGENTS.md](../AGENTS.md).
- The relevant product, architecture and security documents.
- [Implementation plan](IMPLEMENTATION-PLAN.md) and [acceptance criteria](ACCEPTANCE-CRITERIA.md).
- The source, callers, tests, configuration and workflows affected.

Use the [Ponytail workflow](PONYTAIL-WORKFLOW.md) at the full level.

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
- CI runs both commands on pushes to `main` and pull requests, using Node.js 22 and 24.

The compatibility suite is not a Workerd deployment test or a third-party MCP client test. Those remain release-readiness tasks. See [Testing](TESTING.md).

## Engineering discipline

- Keep D1 as the persistent source of truth.
- Add numbered, append-only SQL migrations. Test fresh installation and repeat application.
- Use conditional writes for single-use authorization codes and refresh-token rotation.
- Do not store message bodies or add a message archive by default.
- Validate all untrusted inputs and enforce request-size limits.
- Keep read tools separate from write tools; never expose an unrestricted Telegram Bot API proxy.
- Add focused tests for security boundaries, parsing, persistence and state changes.
- Update the English documentation when behavior changes.
- Describe only behavior that exists in code and has evidence.

## Deployment and release

- Pushes and pull requests run CI only; they do not deploy production.
- Production deployment uses the manual `workflow_dispatch` workflow.
- The workflow's manual trigger is the current gate. A GitHub Environment with required reviewers is not configured.
- The deployment workflow creates the D1 database when needed, applies migrations and deploys the Worker when its required repository secrets are present. Owner-only secrets must still be configured directly on the Worker.
- Do not use the published v1.0.0 bundle as a substitute for the current OAuth-protected source.
- Never create or publish tags or releases without explicit owner approval.
