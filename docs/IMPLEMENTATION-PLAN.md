# Implementation plan and status

## Product objective

Provide a personal Telegram Bot API controller and OAuth-protected MCP server for one owner and one bot, running on Cloudflare Workers + D1. Telegram is the only owner administration interface. A browser page is used only while an OAuth request waits for the owner's Telegram decision.

## Published release baseline

- `v2.0.0` was published on 14 December 2026.
- The immutable tag points to `e93689d686550f24181b155a30946a552170b3e1`.
- The release contains 18 typed MCP tools and includes the OAuth-protected architecture and security controls described in [Security Model](SECURITY-MODEL.md), [Security Requirements](SECURITY-REQUIREMENTS.md) and [OAuth Architecture](OAUTH-ARCHITECTURE.md).
- `v1.0.0` is the older unauthenticated prototype. It must not be used for public or sensitive access.
- The published `v2.1.0` release contains 33 tools and D1 schema version 5, including migration 0005 and `unpin_message`. These post-v2.0.0 changes are part of the v2.1.0 release artifact, not the immutable v2.0.0 release.

## Delivered v2.0.0 milestones

| Milestone | Delivered scope | Status at v2.0.0 |
| --- | --- | --- |
| M0 — Foundation | Reproducible npm install, D1 schema/migrations, CI, deployment and smoke checks | Released |
| M1 — Telegram administration | Single admin identity, `/start`, `/menu`, interactive owner controls and OAuth approval callbacks | Released |
| M2 — OAuth | Discovery, client registration, PKCE S256, state validation, Telegram consent, token rotation and revocation | Released; third-party live interoperability remained a follow-up |
| M3 — MCP resource server | OAuth-protected Streamable HTTP endpoint, 18 typed tools, scopes, validation and confirmation gates | Released |
| M4 — Webhook | Secret validation, configured update types, bounded bodies, deduplication and observed metadata | Released |
| M5 — Telegram tools | Read, send, manage and admin tool groups over an allowlisted Bot API adapter | Released |
| M6 — Persistence and operations | D1 persistence, audit events, retention, migrations and deployment diagnostics | Released |
| M7 — Release readiness | Tests, compatibility checks, documentation and production smoke tests | Released with follow-up verification gates |

## Post-release mainline delivery

### Phase one

- Enforce Telegram's 1024-code-point caption limit before calling the Bot API.
- Accept `file_id` as a direct alias for media identifiers and raise the defensive identifier ceiling.
- Add searchable, paginated observed-contact results and offset pagination for observed chats.
- Preserve custom Telegram `allowed_updates` when deployment reconfigures the webhook.
- Distinguish handled admin updates from merely observed supported updates.
- Schedule daily D1 retention cleanup and align the advertised MCP server version with v2.

### Phase two

- Typed send tools for audio, voice, animation, stickers and media albums.
- Inline and reply keyboards, callback-query discovery/acknowledgement, reply parameters and forum topic IDs.
- Message copying, caption editing and inline-keyboard editing/removal.
- Multipart document upload with an 8 MiB cap; file metadata lookup and download with a 4 MiB cap.
- D1 migration 0004 stores callback-query identifiers and minimal routing metadata for at most 24 hours; only callback data prefixed with `mcp:` (up to 64 UTF-8 bytes) is retained.
- The mainline now exposes 33 typed MCP tools and uses D1 schema version 5. Migration 0005 persists namespaced callback payloads for existing databases.

The phase-one and phase-two changes are present on `main`, not in the published v2.0.0 tag. See [Evidence](../EVIDENCE.md) and [Changelog](../CHANGELOG.md).

## Post-release execution phases

Continue the remaining acceptance work in [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md) in order. Some Phase 4 recovery tooling and Phase 5 dependency-audit automation are now implemented on the active feature branch; real-world verification gates remain separate.

| Phase | Objective | Main deliverables | Gate |
| --- | --- | --- | --- |
| 3 — Real integration | After merge, prove OAuth/MCP interoperability with a supported client and live Telegram Bot API behavior across all 40 tools | Updated 40-tool live matrix, token lifecycle, media/file evidence, callback and webhook results | Live positive operations and separate negative/permission cases recorded after merge |
| 4 — Recovery | Prove D1 backup/restore and Worker rollback without risking production data | Backup policy, sanitized manifest, isolated restore drill, known-good Worker rollback drill, recovery runbook | Isolated restore and rollback pass with schema/application compatibility |
| 5 — Security assurance | Audit the existing security baseline and supply chain; close verified gaps | Dependency and secret scans, security review, regression tests, deployment-protection decision | No untriaged critical/high exploitable finding; controls remain enforced |
| 6 — Reliability and release | Make retries safe, provide secure admin continuity, prepare a new release | Retry matrix, transfer/recovery workflow, incident runbooks, release-candidate evidence and approved artifacts | All earlier gates pass on one SHA and owner approves publication |

`v2.1.0` was published on 20 December 2026. Its tag and release are immutable. The earlier feature branch `feat/message-archive-review-ui` introduced 40 MCP tools and D1 schema version 11. The corrective branch `fix/remove-browser-message-review` retains the 40-tool scope and schema version while replacing browser message review with direct Telegram sends and confirmed direct edits. Code-bearing HEAD `e987256376314dd2f732c0a318b30e5199d5e019` passed Push CI run 52609283506 and PR CI run 52609295482. The following documentation-only HEAD `1c754f108fa21682ae5fb6f496d2c0bd375ee46a` also passed Push CI run 52698495194 and PR CI run 52698500866. Both pairs reported 186 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings. The browser-review approval-boundary regression test passed on the previous branch only. These are historical automated pre-merge results; live Telegram, real D1 and Worker verification remain deferred until after merge and separate authorization. Opening the corrective PR is authorized for this task; merge, production deployment and release publication remain separate approval gates. Preserve both v2.0.0 and v2.1.0 tags and releases unchanged.

## Current architecture

- One Cloudflare Worker and one D1 database per installation.
- One Telegram bot and one private admin chat.
- Telegram menus handle management and OAuth approve/deny decisions.
- The browser waiting page polls the short-lived authorization request and redirects after a decision.
- The MCP endpoint requires OAuth and enforces scopes per tool.
- The Telegram adapter exposes only typed allowlisted Bot API calls; it is not a generic method proxy.

## Engineering rules

1. Keep the product single-owner and single-bot unless the owner explicitly approves a scope change.
2. Do not add a web admin dashboard, browser owner login or password flow.
3. Do not expose an unrestricted Telegram Bot API proxy.
4. Keep secrets in Worker or CI secret storage; never commit credential values.
5. Add focused tests for every behavior and update the documentation to match shipped code.
6. Separate unit, compatibility, deployed smoke and real third-party integration evidence.
7. Never claim a test, audit, deployment or Telegram integration passed unless it actually ran and its result is recorded.
8. Keep migrations append-only and preserve release tags.
9. Do not publish a tag or release without explicit owner approval.
