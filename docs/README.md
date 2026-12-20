# Project documentation

Telegram Bot MCP is a single-owner Telegram Bot API controller and OAuth-protected MCP server for Cloudflare Workers + D1.

## Release and source status

- Published release: [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0), published 14 December 2026.
- Immutable release tag: `v2.0.0` → `e93689d686550f24181b155a30946a552170b3e1`. It includes the OAuth-protected architecture, Telegram-only owner approval, scoped MCP access and the security controls described in the security documents. The release contains 18 MCP tools.
- The older [v1.0.0 release](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v1.0.0) is an unauthenticated prototype and must not be used for public or sensitive access.
- The published `v2.1.0` release contains 33 MCP tools and D1 schema v5, including Rich Messages, advanced media, callbacks, message management and message-specific unpinning.
- CI and production deployment passed for the 33-tool source baseline. The owner also reported live success for all 33 tools, Claude/CIMD OAuth and webhook deletion/restoration. See [verification evidence](../EVIDENCE.md).
- `v2.1.0` was published on 20 December 2026. CI and production deployment passed for the release source lineage; D1 recovery drills, full security assurance and production governance remain separate outstanding work. The project is paused for feedback collection.
- Do not edit or move a published tag/release; `v2.0.0` remains unchanged.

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


## Product focus

Telegram Bot MCP is a personal MCP server that turns a Telegram bot into a tool for AI agents. The v2.1.0 release provides 33 typed tools, including `send_rich_message` for structured Telegram Rich HTML. Rich Messages support readable layouts for agent-generated reports and long-form content, including right-to-left Persian. This Bot API feature does not require a personal Premium subscription, but it does not remove Telegram's separate restrictions on other Premium-only features.
