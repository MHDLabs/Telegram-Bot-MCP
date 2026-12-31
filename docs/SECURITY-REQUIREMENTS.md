# Security requirements and implementation status

## Implemented baseline

The published v2.0.0 release established the OAuth-protected single-owner architecture. The published v2.1.0 release contains 33 tools and D1 schema v5. The current v2.2.0 source candidate contains 40 tools and D1 schema v11; assess archive and OAuth behavior against that exact source ref.

### Identity and administration

- Only the registered Telegram admin chat/user can perform owner operations.
- The first private /start is an installation bootstrap, not an ongoing account-recovery mechanism.
- There is no web owner dashboard, password login, browser session or unauthenticated setup route.
- Owner transfer and recovery remain open work; no unauthenticated takeover path may be added.

### OAuth and MCP

- Authorization Code + PKCE S256 and state binding are required.
- Redirect URI and resource audience checks are exact.
- Authorization codes are short-lived and single-use.
- Access and refresh tokens are opaque, stored as hashes and bound to client/grant.
- Refresh-token rotation and replay detection revoke the affected family.
- Revocation endpoints authenticate the requesting client and prevent revoking tokens owned by another client.
- Revoking a refresh token invalidates access tokens for the same grant.
- Every tool enforces its declared scope and input schema.
- The four archive-content tools require telegram:archive, separate from telegram:read.
- Destructive and administrative tools require confirm: true.

### Telegram, webhook and data

- Webhook secret validation occurs before update parsing.
- Updates are deduplicated and processed through bounded leases.
- Telegram calls use typed allowlisted methods and validated destinations.
- Uploads/downloads have strict size bounds.
- Ambiguous non-idempotent sends are not automatically retried.
- Send operations share a fixed weighted per-grant rate limit.
- The local message archive retains selected content and pre-edit snapshots for 30 days. It is not full Telegram history.
- Inline keyboard callback_data inside archived messages is retained with the archive; separate callback-query telemetry retains only mcp:-prefixed routing data for up to 24 hours.
- Legacy review tables are retained for append-only compatibility; current code creates no new rows, and scheduled cleanup remains active.

### HTTP and deployment

- Requests, external metadata and file transfers are bounded.
- Responses use no-store and security headers where applicable.
- CORS is disabled by default for MCP.
- Errors do not expose bot tokens, webhook secrets or raw internal storage exceptions.
- CI uses Node.js 24, Gitleaks, npm audit, unit tests and Worker/MCP compatibility checks.
- Production deployment runs automatically on pushes to main after the same security and test gates.
- main is currently unprotected. Do not claim that branch protection or a protected Environment approval gate is configured.

## Current automated evidence

GitHub Actions run 52942309571 passed on final candidate commit 9d598f9547daed892bdcd15cc625f88b1759172b on 31 December 2026: 165 unit tests, 33 Worker/MCP compatibility checks, Gitleaks with no findings and npm audit at the high severity threshold. The prior commit 0984457920649ff8600faf4cc285bfe61f293dc5 passed 180 tests before removal of the backup/restore test suite. The initial run found newly disclosed ws advisories; the candidate pinned patched ws 8.23.4 and the subsequent audit passed. This is automated CI evidence, not an independent security audit.

## Remaining assurance requirements

- Complete live OAuth/MCP interoperability checks with a supported third-party client, including the new archive-scope consent path.
- Exercise all 40 tools against a dedicated Telegram test bot/chat after a separately approved deployment.
- Independently review OAuth/CIMD client binding, scope boundaries, webhook authentication, file handling, archive retention and CI/CD permissions.
- Design safe admin transfer and recovery for lost devices/accounts and compromised credentials.
- Record findings by severity and exploitability, and add focused regression tests for each verified fix.
- Do not describe the project as independently audited or certified merely because automated tests pass.

## Verification rule

A documented requirement is not proof of implementation. Tie each security claim to the exact source ref, tests and, where required, live deployment evidence. See [Acceptance criteria](ACCEPTANCE-CRITERIA.md), [Testing](TESTING.md), [Security model](SECURITY-MODEL.md) and [Verification evidence](../EVIDENCE.md).
