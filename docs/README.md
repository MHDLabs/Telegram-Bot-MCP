# Project documentation

Telegram Bot MCP is a single-owner Telegram Bot API controller and OAuth-protected MCP server for Cloudflare Workers + D1.

## Release and source status

- Published release: [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0), published 14 December 2026.
- Immutable release tag: `v2.0.0` → `e93689d686550f24181b155a30946a552170b3e1`. It includes the OAuth-protected architecture, Telegram-only owner approval, scoped MCP access and the security controls described in the security documents. The release contains 18 MCP tools.
- The older [v1.0.0 release](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v1.0.0) is an unauthenticated prototype and must not be used for public or sensitive access.
- Current `main` is 77 commits ahead of the v2.0.0 tag. It contains post-release phase-one and phase-two work: 32 MCP tools, D1 schema v4, advanced media, keyboards, callbacks and bounded file transfer. These changes are not part of the published v2.0.0 artifact.
- The current mainline passed CI and production deployment checks on 19 December 2026. Real third-party MCP interoperability, full live tool coverage, D1 recovery drills and the next security/release gates remain open. See [verification evidence](../EVIDENCE.md).
- Do not edit or move a published tag/release. The next release candidate is tentatively v2.1.0 and requires completion of Phases 3–6 plus explicit owner approval.

## Product and engineering

- [Product specification](PRODUCT-SPEC.md)
- [Architecture](ARCHITECTURE.md)
- [Implementation plan and status](IMPLEMENTATION-PLAN.md)
- [Roadmap and release readiness](ROADMAP.md)
- [Acceptance criteria](ACCEPTANCE-CRITERIA.md)
- [Agent handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md)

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
