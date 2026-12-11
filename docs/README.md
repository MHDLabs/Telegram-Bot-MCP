# Project documentation

This documentation defines the intended single-owner product, its architecture, security requirements and implementation acceptance criteria.

The current released baseline is **v1.0.0**. It exposes unauthenticated Telegram messaging tools and is not safe for public or sensitive use. The M0–M7 implementation on `feat/m0-m7-implementation` is unreleased and has not been verified live; see `../EVIDENCE.md` for exactly what was verified. The roadmap describes the intended sequence; it does not claim those features are shipped.

## Product and engineering

- [Product specification](PRODUCT-SPEC.md)
- [Architecture](ARCHITECTURE.md)
- [Implementation plan](IMPLEMENTATION-PLAN.md)
- [Roadmap](ROADMAP.md)
- [Acceptance criteria](ACCEPTANCE-CRITERIA.md)

## Security and protocols

- [Security model](SECURITY-MODEL.md)
- [Security requirements](SECURITY-REQUIREMENTS.md)
- [Owner authentication](AUTHENTICATION.md)
- [OAuth architecture](OAUTH-ARCHITECTURE.md)
- [Database schema](DATABASE-SCHEMA.md)
- [HTTP and MCP API contracts](API-CONTRACTS.md)
- [Telegram webhook design](WEBHOOK-DESIGN.md)

## Development and operations

- [Development handbook](DEVELOPMENT-HANDBOOK.md)
- [Ponytail workflow](PONYTAIL-WORKFLOW.md)
- [Agent message guide](AGENT-MESSAGE-GUIDE.md)
- [Telegram Bot API capability boundaries](TELEGRAM-CAPABILITIES.md)
- [Operations (free-tier deployment, setup, recovery)](OPERATIONS.md)
- [Specification notes and limitations](SPEC-NOTES.md)
- [MCP tools](MCP-TOOLS.md)
