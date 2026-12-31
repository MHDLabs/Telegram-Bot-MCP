# Testing

## Requirements

- Use Node.js 24 for repository tooling.
- Run builds and tests through GitHub Actions for this project; do not use the repository owner's private Arch Linux machine.
- Record the exact commit SHA, workflow run, test counts and limitations.
- Never treat stubbed tests as proof of live Telegram, production D1 or production Worker behavior.

## Automated test layers

### Syntax and unit tests

The Node test suite covers validation, OAuth state/token behavior, scope enforcement, Telegram request mapping, archive persistence, pre-edit snapshots, bot administration and webhook handling.

The v2.2.0 candidate adds regression tests for:
- Missing OAuth client authentication and cross-client token-revocation attempts.
- Confidential-client authentication at the revocation endpoint.
- Access-token invalidation when the associated refresh-token grant is revoked.
- Separate telegram:archive authorization for all four archive-content tools.
- A Telegram-accepted send whose D1 archive write fails, including explicit sent/archived:false status and no-retry guidance.

### Worker/MCP compatibility checks

The compatibility suite exercises the Worker HTTP handler, OAuth discovery, client registration, Telegram approval/denial, token exchange, MCP initialization, the 40-tool list, direct send behavior, scope enforcement and webhook validation using a SQLite-backed D1 test adapter and stubbed Telegram calls.

### Production smoke tests

The production workflow checks selected routes including health, OAuth discovery and anonymous MCP rejection. These checks do not invoke every protected tool or send live Telegram messages.

## Current candidate CI evidence

The pre-cleanup code commit 0984457920649ff8600faf4cc285bfe61f293dc5 passed GitHub Actions run 52941010672 with 180 unit tests. After removal of the backup/restore test suite, the final documentation-and-deletion candidate commit 9d598f9547daed892bdcd15cc625f88b1759172b passed [Push CI run 52942309571](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52942309571) on 31 December 2026.

- Node.js 24 / unit + compatibility job: success.
- Gitleaks 8.30.0 scanned the fetched Git history and reported no leaks.
- npm audit --audit-level=high passed after pinning patched ws 8.23.4.
- Unit tests on the final candidate: 165 passed, 0 failed. (The earlier pre-cleanup commit passed 180.)
- Worker/MCP compatibility: 33 passed, 0 failed.
- The compatibility log confirms tools/list returns 40 tools.

The initial candidate commit ae319a64329c376cd5fc84aee75abedb5c5991e7 failed before tests ran because npm audit found high-severity advisories in ws 8.23.1. The dependency override corrected the issue; both the pre-cleanup and final candidate runs passed audit. The final run also includes the approved recovery-tool and test removals.

These tests use fixtures, a SQLite-backed D1 adapter and Telegram/network stubs. No live Telegram API operation, third-party MCP client session, real Cloudflare D1 mutation, production deployment or production smoke test was performed by this branch CI.

## Historical release evidence

The published v2.1.0 baseline received owner-reported live testing of its 33-tool surface and OAuth/client flows. Those results apply only to the deployed v2.1.0 source. They do not cover the 40-tool v2.2.0 candidate or its new telegram:archive scope. Historical CI and live outcomes are preserved in [EVIDENCE.md](../EVIDENCE.md).

## Deferred integration checks

After a separately approved merge and production deployment, use a supported MCP client and a dedicated Telegram test bot/chat to exercise OAuth discovery, client registration, PKCE, Telegram consent, token exchange/refresh/revocation, archive-scope consent and the 40-tool execution matrix.

Live operations must use an exact approved test destination. Do not send to a real user, group or channel without explicit authorization. Do not mutate production D1 or perform Worker rollback as part of routine CI.

## Release workflow

The release workflow validates the tag against package and lockfile versions and the changelog, runs security and test gates, builds the Worker bundle and attaches its SHA-256 checksum. It creates a draft release; it does not automatically publish the release or deploy the Worker. Published tags and assets must never be rewritten.
