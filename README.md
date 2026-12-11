# Telegram Bot MCP

A self-hosted Telegram bot control panel and OAuth-protected MCP server for Cloudflare Workers.

**Current public release: 1.0.0 · License: MIT**

> [!IMPORTANT]
> **The released v1.0.0 endpoint is public and unauthenticated.** The OAuth-protected implementation in this branch (M0–M7, unreleased) requires OAuth authorization for every MCP request and closes the public endpoint. Do not treat the v1.0.0 release as safe for public, shared or sensitive use. The unreleased implementation has not been deployed or verified live; see [EVIDENCE.md](EVIDENCE.md).

## Product direction

The target product is one independent Worker installation for one owner and one Telegram bot. It combines:

- A private owner dashboard.
- One-time owner setup and secure authentication.
- OAuth authorization with per-client grants and scopes.
- An authenticated MCP endpoint.
- A verified Telegram webhook and observed chat/contact records.
- Typed Telegram messaging and management tools.
- D1-backed state, migrations, audit events and operational controls.

See [the implementation plan](docs/IMPLEMENTATION-PLAN.md) for the milestone sequence and [acceptance criteria](docs/ACCEPTANCE-CRITERIA.md) for the release gate.

## Implemented capabilities (unreleased, M0–M7)

The implementation on `feat/m0-m7-implementation` provides:

- An OAuth-protected MCP endpoint: unauthenticated requests return 401 with a `WWW-Authenticate` challenge before any tool runs.
- One-time owner setup gated by a bootstrap secret, PBKDF2-SHA256 password hashing, hashed server-side sessions, CSRF + Origin checks, login throttling, and recovery via a recovery secret.
- A full OAuth authorization server: protected-resource and authorization-server metadata, Dynamic Client Registration, Client ID Metadata Document support, Authorization Code + mandatory PKCE S256, explicit owner consent, refresh-token rotation with replay revocation, and RFC 7009 revocation.
- 18 scoped MCP tools (read, send, manage, admin) over the allowlisted Telegram Bot API methods; destructive and admin tools require `confirm: true`.
- A secret-validated Telegram webhook with deduplication by `update_id`; message text is never stored.
- A server-rendered owner dashboard with revocation and maintenance actions backed by real data.
- D1 persistence with migrations, audit events, and reproducible installs via the committed lockfile and `npm ci`.

It has **not** been deployed or verified against the live Telegram Bot API or a third-party MCP client. See [EVIDENCE.md](EVIDENCE.md) for exactly what was verified and what remains owner-operated. The released v1.0.0 baseline provided only the unauthenticated `send_message`/`send_rich_message` endpoint.

## Deployment

Production deployment runs only on a manual `workflow_dispatch` trigger; ordinary pushes and pull requests never deploy (see `docs/OPERATIONS.md`). Deployment is free-tier-only: Cloudflare Workers (free tier) + D1 (free tier), with no credit card and no paid feature required. The owner must create the real D1 database, replace the placeholder `database_id` in `wrangler.jsonc`, and set the Worker secrets before the first deployment.

## Documentation

- [Product specification](docs/PRODUCT-SPEC.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Implementation plan](docs/IMPLEMENTATION-PLAN.md)
- [Roadmap](docs/ROADMAP.md)
- [Acceptance criteria](docs/ACCEPTANCE-CRITERIA.md)
- [Security requirements](docs/SECURITY-REQUIREMENTS.md)
- [Owner authentication](docs/AUTHENTICATION.md)
- [OAuth architecture](docs/OAUTH-ARCHITECTURE.md)
- [Database schema](docs/DATABASE-SCHEMA.md)
- [HTTP and MCP API contracts](docs/API-CONTRACTS.md)
- [Telegram webhook design](docs/WEBHOOK-DESIGN.md)
- [Development handbook](docs/DEVELOPMENT-HANDBOOK.md)
- [Operations (free-tier deployment, setup, recovery)](docs/OPERATIONS.md)
- [Specification notes and limitations](docs/SPEC-NOTES.md)
- [MCP tools](docs/MCP-TOOLS.md)
- [Verification evidence](EVIDENCE.md)
- [Ponytail workflow](docs/PONYTAIL-WORKFLOW.md)
- [Telegram Bot API capability boundaries](docs/TELEGRAM-CAPABILITIES.md)

## Development

The current source requires Node.js 22 or newer.

```sh
npm ci
cp .dev.vars.example .dev.vars
# Add a test bot token to .dev.vars.
npm run dev
npm run check
npm run compat
```

Never commit `.dev.vars`, bot tokens, OAuth credentials, session secrets or webhook secrets. The lockfile and `npm ci` workflow are part of the M0 engineering foundation.

## License

MIT. See [LICENSE](LICENSE).

<!-- Write-access verification probe, 11 December 2026. -->
