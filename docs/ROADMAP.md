# Roadmap

## Current release and source status

- **Latest published release:** [v2.1.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.1.0), published 20 December 2026 from `ee057a90e4739ac9f5a03db9f5dddeacf39f6fc9`.
- **Previous release:** [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0), published 14 December 2026; its immutable tag contains 18 MCP tools.
- The v2.1.0 release contains the OAuth-protected architecture, 33 typed MCP tools and D1 schema v5, including Rich Messages, callback-payload migration 0005 and message-specific unpinning.
- **Older release:** v1.0.0 is an unauthenticated prototype; do not use it for public or sensitive access.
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

## Active feature branch

The corrective pre-merge branch is `fix/remove-browser-message-review`. It retains the 30-day local message archive, four archive tools and two public-channel/username tools, bringing the branch to 40 MCP tools and D1 schema version 11, while removing the browser message-review workflow and making send/edit operations direct. These changes are not part of the published `v2.1.0` release.

Phase 4 code-level work now includes a guarded D1 SQL export with a 14-day manifest, checksum/schema/migration/table-count metadata, an isolated empty-database restore verifier, and the [D1 recovery runbook](RECOVERY-RUNBOOK.md). These are implementation and mock-test capabilities only: a real D1 export/restore, Worker application compatibility check and Worker rollback remain unverified.

## Planned execution phases

Detailed agent instructions and acceptance gates are in [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md).

| Phase | Focus | Status |
| --- | --- | --- |
| 3 | Real third-party MCP OAuth interoperability and live Telegram tool execution | Deferred until after merge — existing user-reported live evidence covers the previous 33-tool v2.1.0 baseline; all 40 merged tools and missing negative cases must be checked later |
| 4 | D1 backup/export, isolated restore, Worker rollback, migration compatibility and recovery runbooks | Code-level tools and mocked tests implemented; real D1 restore and Worker rollback deferred until after merge |
| 5 | Dependency/secret scanning, security review, regression remediation and production deployment safeguards | In progress — current-head CI passed on SHA e987256 (186 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings); main protection requires the Node.js 24 check. The separate deployment Environment approval gate and broader security review remain open |
| 6 | Safe retry policy, admin transfer/recovery, operational runbooks and next-release preparation | Planned |

## Next release

`v2.1.0` remains the latest published release and its tag is immutable. The corrective pre-merge implementation is tracked on `fix/remove-browser-message-review`. The successful CI runs on `feat/message-archive-review-ui` (186 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings) are historical evidence for the prior review workflow, not for the current correction. Current corrective branch `109669ead2991264657a9607d46cbce3ac3a6419` passed Push CI run 52723909890 and PR CI run 52723918613 with 175 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings. Secret scanning, broader security review, retry/admin-continuity work and release-candidate review remain outstanding. Live Telegram, real D1 and Worker verification are explicitly deferred until after merge and separate authorization. Opening the corrective PR is authorized for this task; merge, production deployment and a new release/tag remain separate approval gates.

## Scope boundaries

- One installation, one owner and one Telegram bot.
- Cloudflare Workers and D1 only; add other Cloudflare products only for a demonstrated need and owner approval.
- No unrestricted Telegram Bot API proxy or Telegram userbot behavior.
- No claim of complete Telegram history, complete user/member discovery or access to updates Telegram does not deliver.
- Published release tags and assets are immutable project history; never rewrite them.
