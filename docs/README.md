# Project documentation

Telegram Bot MCP is a single-owner Telegram Bot API controller and OAuth-protected MCP server for Cloudflare Workers + D1.

## Current status

The current `main` source uses Telegram as its only administration interface. It includes OAuth approval through Telegram, a protected MCP endpoint with 18 typed tools, a secret-validated webhook, D1 persistence and automated deployment.

The current source was deployed successfully and passed the production smoke checks on 13 December 2026. Selected Telegram Bot API operations were manually verified on 14 December. However, a complete OAuth flow and tool call through a third-party MCP client against the deployed Worker is still outstanding. See [verification evidence](../EVIDENCE.md).

The only published GitHub Release is **v1.0.0**, an older unauthenticated prototype. Do not use its Worker bundle for public or sensitive access. The current source is being prepared as **v2.0.0**, which has not yet been tagged or published.

## Product and engineering

- [Product specification](PRODUCT-SPEC.md)
- [Architecture](ARCHITECTURE.md)
- [Implementation plan and status](IMPLEMENTATION-PLAN.md)
- [Roadmap and release readiness](ROADMAP.md)
- [Acceptance criteria](ACCEPTANCE-CRITERIA.md)

## Security and protocols

- [Security model](SECURITY-MODEL.md)
- [Security requirements](SECURITY-REQUIREMENTS.md)
- [Telegram administration](AUTHENTICATION.md)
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
