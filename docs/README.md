# Project documentation

Telegram Bot MCP is a single-owner Telegram bot controller and OAuth-protected MCP server for Cloudflare Workers.

## Current status

The `main` branch contains the M0–M7 implementation: owner authentication, OAuth, a protected MCP endpoint, typed Telegram tools, webhook ingestion, a D1 data layer and an owner dashboard.

The only published release is still **v1.0.0**, an unauthenticated messaging prototype. The current `main` implementation is not production-verified: a live Cloudflare deployment, a real Telegram Bot API session and authorization through a third-party MCP client remain outstanding. See [verification evidence](../EVIDENCE.md).

## Product and engineering

- [Product specification](PRODUCT-SPEC.md)
- [Architecture](ARCHITECTURE.md)
- [Implementation plan](IMPLEMENTATION-PLAN.md)
- [Roadmap and release readiness](ROADMAP.md)
- [Acceptance criteria](ACCEPTANCE-CRITERIA.md)

## Security and protocols

- [Security model](SECURITY-MODEL.md)
- [Security requirements](SECURITY-REQUIREMENTS.md)
- [Owner authentication](AUTHENTICATION.md)
- [OAuth architecture](OAUTH-ARCHITECTURE.md)
- [Database schema](DATABASE-SCHEMA.md)
- [HTTP and MCP API contracts](API-CONTRACTS.md)
- [Telegram webhook design](WEBHOOK-DESIGN.md)
- [MCP tools](MCP-TOOLS.md)
- [Telegram Bot API capability boundaries](TELEGRAM-CAPABILITIES.md)

## Development and operations

- [Development handbook](DEVELOPMENT-HANDBOOK.md)
- [Testing guide](TESTING.md)
- [Ponytail workflow](PONYTAIL-WORKFLOW.md)
- [Agent message guide](AGENT-MESSAGE-GUIDE.md)
- [Operations and deployment](OPERATIONS.md)
- [Specification notes and limitations](SPEC-NOTES.md)
- [Verification evidence](../EVIDENCE.md)
