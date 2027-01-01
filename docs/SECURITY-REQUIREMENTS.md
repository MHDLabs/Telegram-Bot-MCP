# Security requirements and implementation status

## Current release and product boundary

The latest stable release is [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1), with 40 typed MCP tools and D1 schema version 12. The product is a single-owner Telegram Bot API controller: one owner, one bot, one Worker and one D1 database per installation. It is not multi-tenant SaaS or a Telegram userbot.

The GitHub Pages installer and central Deployer are published and deployed. Each user's Worker and D1 are provisioned inside that user's Cloudflare account.

## Identity and administration

- Only the registered Telegram admin chat/user can perform owner operations.
- The first eligible private `/start` is an installation bootstrap, not an ongoing account-recovery mechanism.
- There is no web owner dashboard, password login, browser session or unauthenticated setup route.
- Owner transfer and recovery remain open work; do not add an unauthenticated takeover path.

## OAuth and MCP

- Authorization Code + PKCE S256 and state binding are required.
- Redirect URI and resource audience checks are exact.
- Authorization codes are short-lived and single-use.
- Access and refresh tokens are opaque, stored as hashes and bound to client/grant.
- Refresh-token rotation and replay detection revoke the affected family.
- Revocation endpoints authenticate the requesting client and prevent revoking tokens owned by another client.
- Revoking a refresh token invalidates access tokens for the same grant.
- Every tool enforces its declared scope and input schema.
- The four archive-content tools require `telegram:archive`, separate from `telegram:read`.
- Destructive and administrative tools require `confirm: true` where declared.

## Telegram, webhook and data

- Webhook secret validation occurs before update parsing.
- Updates are deduplicated and processed through bounded leases.
- Telegram calls use typed allowlisted methods and validated destinations.
- Uploads/downloads have strict size bounds.
- Ambiguous non-idempotent sends are not automatically retried.
- Send operations share a fixed weighted per-grant rate limit.
- The local message archive retains selected content and pre-edit snapshots for 30 days. It is not full Telegram history.
- Inline keyboard callback_data inside archived messages is retained with the archive; separate callback-query telemetry retains only `mcp:`-prefixed routing data for up to 24 hours.
- Legacy review tables are retained for append-only compatibility; current code creates no new rows, and scheduled cleanup remains active.

## Installer, Deployer and OTA

- Installer credentials are sent to the Deployer per request. The installer does not persist the token in localStorage or cookies.
- The central Deployer is stateless and has no D1 database or per-user credential store. Its installer-facing API currently uses wildcard CORS; CORS is not authorization.
- Each installation receives its own Worker and D1 in the user's Cloudflare account.
- The Cloudflare API Token used for autonomous OTA is stored as a Worker secret in that user's account. This token can deploy/update the Worker within its granted permissions.
- The broad deployment-capable Worker token is a documented, **deferred security-hardening trade-off**. Do not describe this design as least-privilege, independently audited or certified.
- The UI fixes the Worker name and fresh-install D1 name to `telegram-bot-mcp`. The fix branch resolves an existing Worker's actual D1 binding by UUID for Force Deploy and rejects same-name decoys. It also refuses to reuse a same-name D1 already bound to another Worker.
- Delete-and-fresh-install is destructive. The fix branch verifies the D1 identity and checks other Worker bindings before the first DELETE; shared/mismatched/unverifiable databases fail closed. The scan limit is 40 other Workers; larger accounts are refused rather than scanned incompletely. A non-default Worker environment whose D1 binding cannot be inspected also blocks reuse/deletion. The UI's two-step confirmation is not a backup or recovery mechanism.
- The fix branch reads the current Cron schedule list and merges/deduplicates the project's three schedules so existing custom Cron Triggers are preserved.
- The fix branch adds a secret-protected `/internal/verify-installation` endpoint that applies migrations and checks the actual D1 migration registry. It is not included in published v2.3.1; a compatible Worker release must be published before the updated Deployer is deployed.

## HTTP, CI and deployment

- Requests, external metadata and file transfers are bounded.
- Responses use no-store and security headers where applicable.
- CORS is disabled by default for MCP.
- Errors do not expose bot tokens, webhook secrets or raw internal storage exceptions.
- CI uses Node.js 24, Gitleaks, npm audit, unit tests and Worker/MCP compatibility checks.
- A push to `main` deploys the central Deployer Worker and publishes GitHub Pages.
- The old direct deployment of the maintainer's primary Worker is manual-only and requires `workflow_dispatch` with `confirm_legacy=LEGACY`.
- `main` is currently unprotected by owner preference. Do not claim that branch protection or a protected Environment approval gate is configured.

## Current automated evidence

On 31 December 2026, main-head CI run [52981571310](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571310) passed with 194 unit tests, 33 Worker/MCP compatibility checks, no Gitleaks findings and a passing `npm audit --audit-level=high`. [Deploy Platform run 52981571268](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571268) deployed the Deployer and Pages successfully. The v2.3.1 release build run [52981707419](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707419) passed and uploaded release assets.

The owner confirmed live tests for fresh Worker/D1 installation, Force Deploy, delete-and-fresh-install and Telegram Update Center interaction. These are owner-reported results, not an independent security review or complete live tool matrix.

## Unreleased fix-branch assurance

The fix branch CI run [53001045937](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/53001045937) passed 210 unit tests and 33 compatibility checks; Gitleaks found no leaks and npm audit reported zero vulnerabilities. These are automated branch tests, not a live deployment or independent security review.

The branch includes a protected live-D1 migration verification route and stronger D1 identity/sharing checks. Do not deploy the updated Deployer before publishing the matching Worker bundle that contains `/internal/verify-installation`; otherwise installations using the latest v2.3.1 release would fail at the final verification step.

## Remaining assurance requirements

- Complete an independent review of OAuth/CIMD client binding, scope boundaries, webhook authentication, Deployer credential handling, Cloudflare token storage, file handling, archive retention and CI/CD permissions.
- Exercise scheduled auto-update, manual OTA, failure/retry and Worker rollback on non-production; verify compatibility with schema migrations.
- Test D1 migration state and data integrity directly; conduct isolated D1 export/restore and restored-Worker application drills.
- Design safe admin transfer and recovery for lost devices/accounts and compromised credentials.
- Resolve fixed-name Worker/D1 assumptions and destructive resource-identity checks before claiming generic support for arbitrary existing installations.
- Record findings by severity and exploitability, and add focused regression tests for each verified fix.
- Do not describe the project as independently audited or certified merely because automated tests pass.

## Verification rule

A documented requirement is not proof of implementation. Tie each claim to the exact source ref, automated test, deployment result or owner-reported live test. See [Acceptance criteria](ACCEPTANCE-CRITERIA.md), [Testing](TESTING.md), [Security model](SECURITY-MODEL.md) and [Verification evidence](../EVIDENCE.md).