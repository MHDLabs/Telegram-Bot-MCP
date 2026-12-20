# Roadmap

## Current release and source status

- **Published:** [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0), published 14 December 2026.
- **Immutable tag:** `v2.0.0` → `e93689d686550f24181b155a30946a552170b3e1`.
- The released v2.0.0 baseline includes the OAuth-protected architecture, Telegram-only owner approval, scoped MCP access and the security controls documented in the security files. It contains 18 MCP tools.
- **Older release:** v1.0.0 is an unauthenticated prototype; do not use it for public or sensitive access.
- **Current mainline:** release-candidate commit `77a9bf5cf4b4969422e6f2609b3ce3194db063de` contains 33 typed MCP tools and D1 schema v5, including callback-payload migration 0005 and message-specific unpinning. These changes are not part of the published v2.0.0 tag.
- CI passed on Node.js 22 and 24, and the production Worker deployment/smoke workflow passed for this source baseline. The owner also reported live operation success for all 33 tools and Claude/CIMD OAuth; full third-party token lifecycle, D1 recovery and broader security/release gates remain open. See [Evidence](../EVIDENCE.md).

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
- Phase two added advanced media, albums, inline/reply keyboards, callback discovery/acknowledgement, message copy/edit, bounded document upload/download and D1 migration 0004. Follow-up fixes added callback payload migration 0005 and the `unpin_message` tool.
- Current mainline capability count: 33 MCP tools; current D1 schema version: 5.
- CI on Node.js 22 and 24 and the production deploy/smoke workflow passed for commit `8eb9d9bd`. Node.js 22 recorded 112 unit tests and 33 compatibility checks. Separate owner-reported live results are documented in `EVIDENCE.md`.

## Planned execution phases

Detailed agent instructions and acceptance gates are in [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md).

| Phase | Focus | Status |
| --- | --- | --- |
| 3 | Real third-party MCP OAuth interoperability and live Telegram tool execution | Partial — Claude/CIMD and positive live operations for all 33 tools verified; full OAuth token lifecycle and negative-case matrix remain |
| 4 | D1 backup/export, isolated restore, Worker rollback, migration compatibility and recovery runbooks | Planned |
| 5 | Dependency/secret scanning, security review, regression remediation and production deployment safeguards | Planned |
| 6 | Safe retry policy, admin transfer/recovery, operational runbooks and next-release preparation | Planned |

## Next release

The current release candidate is the scoped minor release `v2.1.0`, covering the post-v2.0.0 mainline, 33-tool surface and D1 schema v5. Package/lockfile/Worker/MCP metadata and the `[2.1.0] - Unreleased` Changelog section must match. The exact candidate SHA must pass CI and production deployment before the owner creates the tag. D1 recovery drills, broader security assurance and production governance remain outstanding and must not be described as complete. A later major release may target `v3.0.0`.

## Scope boundaries

- One installation, one owner and one Telegram bot.
- Cloudflare Workers and D1 only; add other Cloudflare products only for a demonstrated need and owner approval.
- No unrestricted Telegram Bot API proxy or Telegram userbot behavior.
- No claim of complete Telegram history, complete user/member discovery or access to updates Telegram does not deliver.
- Published release tags and assets are immutable project history; never rewrite them.
