# Telegram Bot MCP

A self-hosted Telegram bot control panel and OAuth-protected MCP server for Cloudflare Workers.

**Current public release: 1.0.0 · License: MIT**

> [!CAUTION]
> **The current v1.0.0 endpoint is public and unauthenticated. It is not safe for public, shared or sensitive use.** Anyone who can reach the endpoint can invoke its messaging tools through the configured bot. Do not connect a bot that can access important or private conversations to an exposed instance. The secure owner panel and OAuth authorization server described in the project documentation are planned work, not features of v1.0.0.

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

## Current v1.0.0 capabilities

The released baseline currently provides:

- A stateless HTTP MCP service on Cloudflare Workers.
- `send_message` for plain text and Telegram's regular HTML formatting.
- `send_rich_message` for Telegram Rich Messages using the official Bot API method.
- Numeric chat ID validation.
- Optional right-to-left Rich Message layout.
- GitHub Actions deployment and a tag-triggered single-file Worker artifact.

It does **not** provide owner authentication, OAuth, a dashboard, D1 persistence, webhook ingestion, contact discovery, inbound updates or application-level rate limiting.

## Current deployment warning

The current deployment workflow runs on pushes to `main`. This is a legacy behavior and must be replaced with pull-request checks plus explicit protected production deployment before substantial development is merged. Until that work is complete, treat every push to `main` as potentially production-affecting.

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
- [Ponytail workflow](docs/PONYTAIL-WORKFLOW.md)
- [Telegram Bot API capability boundaries](docs/TELEGRAM-CAPABILITIES.md)

## Development

The current source requires Node.js 22 or newer.

```sh
npm install
cp .dev.vars.example .dev.vars
# Add a test bot token to .dev.vars.
npm run dev
npm run check
```

Never commit `.dev.vars`, bot tokens, OAuth credentials, session secrets or webhook secrets. The lockfile and `npm ci` workflow are part of the M0 engineering foundation.

## License

MIT. See [LICENSE](LICENSE).

<!-- Write-access verification probe, 11 December 2026. -->
