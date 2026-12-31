# Roadmap

## Release and source status

- **Latest published release:** [v2.1.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.1.0), published 20 December 2026. It contains 33 tools and D1 schema version 5.
- **Current source candidate:** release/v2.2.0 contains 40 typed tools and D1 schema version 11. It adds a separate telegram:archive permission, OAuth revocation hardening, structured send/archive-failure reporting and security-gated release workflows.
- **Previous release:** [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0), published 14 December 2026 with 18 tools.
- **Legacy release:** v1.0.0 is an unauthenticated prototype and must not be used for public or sensitive access.

## Implemented capabilities

| Area | Status |
| --- | --- |
| Telegram-only single-owner administration | Implemented |
| OAuth Authorization Code + PKCE S256, Telegram consent, client registration and refresh-token rotation | Implemented |
| Typed, scoped Telegram MCP tools | 40 tools in current source |
| Rich Messages, media, albums, keyboards, callbacks and bounded file transfer | Implemented |
| Direct message sends and confirmed message edits | Implemented |
| 30-day local message archive with immutable pre-edit snapshots | Implemented; archive tools require telegram:archive |
| OAuth client-bound token revocation and refresh-grant access-token invalidation | Implemented in v2.2.0 candidate |
| Gitleaks and npm audit before CI/deploy/release gates | Implemented in candidate workflows |
| D1 schema version | 11 in current source; no new migration for v2.2.0 |

## Remaining work

1. **Release-candidate readiness:** finish documentation and PR review, inspect the complete diff and ensure the final branch-head CI passes.
2. **Live interoperability:** after a separately approved merge and deployment, test OAuth, archive-scope consent and all 40 tools through a supported MCP client and dedicated Telegram test chat.
3. **Independent security review:** assess OAuth/CIMD, MCP scopes, webhook boundaries, archive retention, file handling and CI/CD permissions beyond automated scans.
4. **Operational continuity:** design safe owner transfer/recovery, credential rotation and operation-specific retry behavior. Avoid duplicate non-idempotent messages after ambiguous outcomes.

## Verification boundaries

The final candidate CI run 52942309571 passed on commit 9d598f9547daed892bdcd15cc625f88b1759172b on 31 December 2026: 165 unit tests, 33 compatibility checks, Gitleaks with no findings and npm audit with no high-severity findings. The preceding pre-cleanup commit 0984457920649ff8600faf4cc285bfe61f293dc5 passed 180 tests before the approved recovery test suite was removed. These tests use fixtures, SQLite-backed D1 and Telegram stubs. They do not prove live Telegram integration, real D1 behavior, production deployment or an independent security audit.

main is currently unprotected. A merge to main triggers the production deployment workflow. Merge/deployment and release publication are separate approval gates and must not be inferred from branch-level CI success.

## Scope boundaries

- One installation, one owner and one Telegram bot.
- Cloudflare Workers and D1 only; add another Cloudflare service only for a demonstrated need and owner approval.
- No unrestricted Telegram Bot API proxy or Telegram userbot behavior.
- No claim of complete Telegram history, global contact discovery or access to updates Telegram does not deliver.
- Published release tags and assets are immutable project history; never rewrite them.
