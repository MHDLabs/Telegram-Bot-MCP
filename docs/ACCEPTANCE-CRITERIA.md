# Acceptance criteria

## Published baselines

- [x] v2.0.0 established the single-owner OAuth-protected architecture with 18 typed tools.
- [x] v2.1.0 is the latest published release, with 33 tools and D1 schema version 5.
- [x] Published tags and release assets remain immutable. The v2.2.0 candidate is separate from those releases.

## Current v2.2.0 source candidate

- [x] 40 typed MCP tools are exposed by the current source.
- [x] D1 schema version is 11; the candidate introduces no new migration.
- [x] The bounded local message archive retains selected content and pre-edit snapshots for 30 days.
- [x] The four archive-content tools require telegram:archive, separately from telegram:read.
- [x] OAuth token revocation authenticates the requesting client and checks token ownership.
- [x] Revoking a refresh token invalidates access tokens associated with the same grant.
- [x] A Telegram-accepted operation with a failed D1 archive write returns structured sent-but-not-archived state and no automatic retry guidance.
- [x] Existing legacy review migrations remain unchanged and the 15-minute compatibility cleanup stays enabled.

## Automated verification

- [x] Final Node.js 24 CI run 52942309571 passed on candidate commit 9d598f9547daed892bdcd15cc625f88b1759172b.
- [x] 165 unit tests passed and 33 Worker/MCP compatibility checks passed. The earlier pre-cleanup commit passed 180 tests before the approved recovery-tool test suite was removed.
- [x] Gitleaks 8.30.0 reported no findings on the fetched Git history.
- [x] npm audit --audit-level=high passed after pinning patched ws 8.23.4.
- [x] The compatibility test confirmed tools/list returns 40 tools.
- [ ] Repeat CI on the final docs-and-deletion commit before PR review.
- [ ] Complete owner review of the full PR description and diff before creating the PR.
- [ ] Complete the PR review and separately authorize merge to main.
- [ ] Verify the push-triggered production deployment after a separately authorized merge.
- [ ] Complete third-party OAuth/MCP and live Telegram verification after separate authorization.
- [ ] Publish v2.2.0 only after reviewing the release draft and granting explicit approval.

## Security and operational boundaries

- [x] main remains unprotected as currently configured; no protection settings are changed by this candidate.
- [x] Production deployment workflow runs secret scanning, dependency audit, unit tests and compatibility checks before deploying.
- [x] No D1 schema migration or production data deletion is included.
- [x] Applied migration files are retained and append-only.
- [x] Legacy data cleanup remains enabled for older installations.
- [x] D1 backup/restore tooling, related tests/runbook and obsolete handoff document are removed from the current product scope.
- [ ] Independent security review, owner transfer/recovery and full operational resilience remain open work.

## Evidence limits

Automated tests use fixtures, SQLite-backed D1 and stubbed Telegram/network calls. They do not prove live Telegram behavior, third-party OAuth interoperability, real D1 state, production deployment or an independent security audit. See [Testing](TESTING.md) and [Verification evidence](../EVIDENCE.md).
