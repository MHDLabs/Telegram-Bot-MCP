# Development handbook

## Current baseline

The current public release is v1.0.0. The source currently exposes `send_message` and `send_rich_message` through a stateless Cloudflare Workers MCP endpoint. The endpoint has no authentication or authorization and must be treated as unsafe for public or sensitive use.

The current implementation does not include owner authentication, OAuth, a dashboard, D1 persistence, webhook ingestion or contact discovery. Planned documents do not imply those features exist.

## Required reading

Before each task, read:
- Root `AGENTS.md`.
- The relevant product, architecture and security documents.
- The milestone plan and acceptance criteria.
- The source, callers, tests, configuration and workflows affected by the task.

Use [Ponytail workflow](PONYTAIL-WORKFLOW.md) at the full level.

## Runtime and dependencies

- Preserve the existing Node.js and Cloudflare Workers runtime constraints unless a measured need requires a change.
- Commit the package lockfile and use `npm ci` in CI.
- Do not add dependencies or Cloudflare products speculatively.
- Use Web Crypto and platform-native APIs where suitable.
- Keep secrets in Worker secrets; never commit local credential files.

## Database

- Use D1 as the persistent source of truth.
- Add numbered, append-only SQL migrations.
- Test fresh installation and upgrades.
- Use transactions for setup, authorization-code consumption, token rotation and revocation.
- Do not add a messages archive or store message bodies by default.

## Implementation discipline

- Keep each change scoped to one milestone.
- Define routes, schemas, permission mappings and failure behavior before implementing them.
- Validate at trust boundaries.
- Keep read tools separate from write tools.
- Do not expose an unrestricted Telegram Bot API proxy.
- Add focused tests for security, parsing, persistence, retry and state changes.
- Update English documentation when behavior changes.
- Clearly separate shipped behavior from planned roadmap items.

## Deployment and release

The current workflow deploys from `main`; this must be changed in M0 before substantial implementation is merged. Pull-request checks must not require production secrets. Production deployment must use an explicit protected approval.

The existing release workflow creates a single-file Worker bundle. Reassess packaging when the owner panel, static assets and D1 migrations are implemented. Never claim the old artifact contains assets or migrations that it does not include.

Do not create or publish tags or releases without explicit owner approval.
