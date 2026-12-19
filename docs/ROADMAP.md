# Roadmap

## Current release and source status

- **Published:** [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0), published 14 December 2026.
- **Immutable tag:** `v2.0.0` → `e93689d686550f24181b155a30946a552170b3e1`.
- The released v2.0.0 baseline includes the OAuth-protected architecture, Telegram-only owner approval, scoped MCP access and the security controls documented in the security files. It contains 18 MCP tools.
- **Older release:** v1.0.0 is an unauthenticated prototype; do not use it for public or sensitive access.
- **Current mainline:** the source baseline validated on 19 December is `22fb3bdc1350d6654552f6a1edbbc0433d88e0ad`; documentation corrections have since been committed to `main`. Post-release phases one and two add 32 tools, D1 schema v4, advanced media, keyboards, callbacks and bounded file transfer. These are not part of the published v2.0.0 tag.
- Mainline CI and production deployment passed on 19 December 2026. Real-client OAuth interoperability, complete live tool coverage, D1 recovery drills and the next security/release gates remain open. See [Evidence](../EVIDENCE.md).

## Implemented and released in v2.0.0

| Milestone | Scope | Status |
| --- | --- | --- |
| M0 | Reproducible install, D1 foundation, CI and deploy workflows | Released |
| M1 | Single Telegram admin identity and interactive bot menu | Released |
| M2 | OAuth metadata, registration, PKCE, Telegram consent, rotation and revocation | Released; third-party live interoperability still needs verification |
| M3 | OAuth-protected MCP endpoint and scoped 18-tool registry | Released |
| M4 | Secret-validated webhook, update deduplication and observed records | Released |
| M5 | Typed Telegram read/send/manage/admin tools | Released |
| M6 | D1 persistence, audit events, cleanup controls and operational diagnostics | Released |
| M7 | Compatibility tests, operations documentation and deployment smoke checks | Released; additional release verification remains open |

## Post-release mainline phases one and two

- Phase one added caption validation, direct `file_id` aliases, observed-contact search/pagination, webhook update-type preservation, update outcome states and daily retention cleanup.
- Phase two added advanced media, albums, inline/reply keyboards, callback discovery/acknowledgement, message copy/edit, bounded document upload/download and D1 migration 0004.
- Current mainline capability count: 32 MCP tools; current D1 schema version: 4.
- CI on Node.js 22 and 24 and the production deploy/smoke workflow passed for the 19 December mainline commit. Automated tests use Telegram test doubles and are not proof of live Telegram delivery.

## Planned execution phases

Detailed agent instructions and acceptance gates are in [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md).

| Phase | Focus | Status |
| --- | --- | --- |
| 3 | Real third-party MCP OAuth interoperability and live testing of all 32 tools, especially photo/video file IDs and file transfer | Planned |
| 4 | D1 backup/export, isolated restore, Worker rollback, migration compatibility and recovery runbooks | Planned |
| 5 | Dependency/secret scanning, security review, regression remediation and production deployment safeguards | Planned |
| 6 | Safe retry policy, admin transfer/recovery, operational runbooks and next-release preparation | Planned |

## Next release

The next release is a major release targeting `v3.0.0`, reflecting the scope of the post-`v2.0.0` changes and planned Phases 3–6. It must include the post-v2.0.0 mainline changes only after Phases 3–6 pass against the same release-candidate SHA. The owner must explicitly approve tag creation and publication.

## Scope boundaries

- One installation, one owner and one Telegram bot.
- Cloudflare Workers and D1 only; add other Cloudflare products only for a demonstrated need and owner approval.
- No unrestricted Telegram Bot API proxy or Telegram userbot behavior.
- No claim of complete Telegram history, complete user/member discovery or access to updates Telegram does not deliver.
- Published release tags and assets are immutable project history; never rewrite them.
