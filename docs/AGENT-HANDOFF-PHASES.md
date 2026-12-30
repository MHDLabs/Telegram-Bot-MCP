# Agent Handoff: Phases 3–6

This document is the execution contract for the next agents working on Telegram Bot MCP. It is intentionally separate from the already published `v2.0.0` release and from the implementation already merged to `main`.

## Baseline and release boundaries

- Published GitHub Release: [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0), published 14 December 2026.
- Immutable release tag: `v2.0.0` → `e93689d686550f24181b155a30946a552170b3e1`.
- The released v2.0.0 baseline includes the OAuth-protected MCP architecture, Telegram-only owner approval, scoped tools, token handling, webhook validation and the security controls implemented at that tag. It shipped 18 MCP tools.
- Current `main` contains 33 MCP tools and D1 schema version 5, including migration 0005 and the `unpin_message` tool. Release-candidate commit `77a9bf5cf4b4969422e6f2609b3ce3194db063de` passed CI and production deployment.
- `v2.1.0` was published on 20 December 2026 from commit `ee057a90e4739ac9f5a03db9f5dddeacf39f6fc9`; its release workflow built and attached `worker.js` and `worker.js.sha256` successfully.
- The `feat/message-archive-review-ui` feature branch has advanced beyond that release baseline: it contains 40 MCP tools and D1 schema version 11 (migrations 0001–0011). Do not attribute those branch-only changes to the immutable `v2.1.0` release.
- The owner explicitly resumed implementation on `feat/message-archive-review-ui` on 29 December 2026. Continue only the approved pre-merge scope; PR creation, merge, production deployment and release publication remain separate approval gates.
- Do not rewrite, move, force-push, retag or replace any published tag or release; `v2.0.0` and `v2.1.0` are historical immutable releases.

## Agent operating rules

1. Read `AGENTS.md`, this document, the implementation plan, roadmap, acceptance criteria, security model, security requirements, operations, testing guide and verification evidence before implementation.
2. Work only on the assigned phase. Do not silently expand scope or start a later phase while an earlier phase has a blocking failure.
3. Keep the product single-owner, single-bot and Cloudflare Workers + D1. No web admin dashboard, browser owner login, multi-tenant SaaS model or unrestricted Telegram Bot API proxy.
4. Preserve the security model already shipped in v2.0.0. Do not remove OAuth, PKCE, audience/scope enforcement, Telegram owner consent, webhook secret validation, confirmation gates, rate limits, input validation or secret redaction to make tests easier.
5. Application code, tests, manifests, lockfiles, workflows and generated artifacts are owned by the implementation agent (Muse) unless the repository owner explicitly changes that boundary. Documentation agents must not edit them.
6. Use GitHub Actions for builds, tests and CI verification. Do not use the owner's Arch machine or run commands, installs, experiments or tests on it.
7. Never use production Telegram chats or the production D1 database for destructive, bulk, ambiguous or recovery tests. Prefer a dedicated test bot, test chat and isolated D1 database. Obtain explicit owner approval before any real message is sent to a non-test recipient, before production data is changed, or before a production rollback.
8. Keep evidence separate: unit/mock tests, Worker compatibility tests, deployed smoke tests, real Telegram Bot API tests, third-party MCP client tests, backup/restore drills and security audits are different evidence classes.
9. Record exact commit SHA, workflow run URLs, environment, test account/bot identity (non-secret), test cases, outcomes and known limitations. Never claim a test or audit passed unless its result exists.
10. Keep migrations append-only. Never edit an applied migration or run an unreviewed destructive migration against production.
11. Do not publish a release or create/move a tag without explicit owner approval. Never rewrite a published release to make later code appear included.
12. **Pre-merge/live-test boundary:** do not run live Telegram API operations, real Cloudflare D1 export/import/restore, production Worker tests, production smoke tests, deployment or rollback as part of this implementation phase. Those live verification activities are deferred until after merge and require separate explicit authorization. Mocked tests and GitHub Actions CI are in scope.
13. Do not create a PR, merge the feature branch or change `main` without separate explicit owner approval.

## Phase 3 — Real integration and MCP interoperability

**Goal:** after the feature branch has been merged under a separately approved merge step, prove that the deployed implementation works end-to-end with the real Telegram Bot API and at least one supported third-party MCP client.

**Current boundary:** live Phase 3 work is intentionally deferred until after merge. The owner-reported 33-tool live matrix applies to the previously deployed `v2.1.0` baseline; the feature-branch additions and branch-only archive/review behavior have not been live-tested. After merge, update the matrix for all 40 tools.

### Work

1. Select and document a supported MCP client and its exact version. Use the normal remote MCP OAuth flow; do not bypass OAuth by injecting a token directly into the client.
2. Verify protected-resource and authorization-server discovery, client registration (CIMD or DCR as actually negotiated), Authorization Code + PKCE S256, state binding, Telegram approval/denial, redirect handling, token exchange, refresh and revocation.
3. Through that authenticated client, initialize MCP, list tools and maintain the 40-tool execution matrix for the merged implementation. The owner-reported 33-tool matrix belongs to the previous `v2.1.0` baseline; do not count branch-only tools as live-tested until they are exercised after merge. Cover positive operations, negative inputs, insufficient scopes and confirmation cases separately.
4. Exercise Telegram-side permission boundaries and bot-right requirements. Use a dedicated test chat and avoid public broadcasts.
5. Reproduce and resolve the known `send_photo` and `send_video` issue with reusable `file_id` values. Confirm the value is `file_id`, not `file_unique_id`, and that it was obtained from the same bot. Test both direct `file_id` input and the documented aliases. Record the exact sanitized Telegram error response if a call fails.
6. Test document multipart upload (8 MiB cap), `get_file_info`, bounded download (4 MiB cap), media albums (2–10 items), caption limits, callback routing using `mcp:` data, callback acknowledgement, keyboard edits, reply parameters and forum topic behavior where a suitable test chat supports it.
7. Test Telegram 429 responses and network/timeout behavior without blindly retrying non-idempotent sends. Confirm that `retry_after` is surfaced and that ambiguous sends are not duplicated.
8. Verify webhook behavior with real Telegram updates: valid secret, invalid secret rejection, duplicate update handling, unsupported updates and admin/non-admin callback routing.

### Required evidence

- A client interoperability record naming client/version and the deployed Worker URL (never include credentials).
- Redacted request/response evidence for OAuth discovery, approval, token exchange, MCP initialize/list/call and revocation.
- A 40-row tool execution matrix with result, scope, bot permission and notes; positive live outcomes are recorded in `EVIDENCE.md`.
- Separate real Telegram media/file results, including the reusable file-ID provenance and exact error details for any failure.
- Updated `EVIDENCE.md` and tests/docs for every discovered defect.

### Acceptance gate

- OAuth works through the real client without manual token injection.
- At least one protected read tool and one protected write tool work end-to-end.
- All 40 tools have an explicit positive-operation result; negative-input, insufficient-scope and permission-dependent cases are marked separately, not silently counted as passed.
- Photo/video `file_id` behavior is either fixed and live-verified or explicitly isolated with a reproducible blocker and safe workaround.
- No secret, access token, authorization code, bot token or raw private message content appears in logs or committed evidence.

### Stop conditions

Stop and report before continuing if OAuth redirects to an unregistered URI, a token is accepted with the wrong audience/scope, a non-admin can approve access, webhook authentication fails open, a file limit can be bypassed, or a send operation risks reaching an unintended recipient.

## Phase 4 — D1 backup, restore and rollback

**Goal:** prove that persistent data and the Worker can be recovered safely after a bad deployment or database incident.

**Current boundary:** recovery code and mocked tests may be reviewed pre-merge. Real Cloudflare D1 export/import, isolated restore, application verification against real D1 and Worker rollback are deferred until after merge and separate owner authorization.

### Work

1. Document the exact ref's D1 schema version and every migration through the latest numbered SQL file. On `feat/message-archive-review-ui`, that is schema version 11 and migrations `0001`–`0011`; confirm the complete ordered set exists in both `migrations/` and the runtime migration registry.
2. Define backup scope, frequency, retention, encryption-at-rest/in-transit expectations, access controls, integrity checks and deletion policy. Backups contain sensitive operational metadata even though OAuth tokens are hashed; treat backup files as confidential.
3. Use the branch's guarded `scripts/d1-recovery.mjs backup` command or document an equivalent repeatable D1 export process using the Wrangler version pinned by the repository. Capture the export timestamp, schema version, migration list, table/index list, row counts, checksum, retention expiry and source database identity without exposing account/database secrets. The branch command writes a plain SQL dump and manifest outside the repository; encryption and remote storage lifecycle remain operator responsibilities.
4. Restore the export into a newly created, empty, isolated non-production D1 database using the branch's `restore-verify` command or an equivalent reviewed procedure. Verify schema version, migration history, table/index presence, row counts and foreign-key integrity. Then run a separate Worker/application compatibility check against the isolated database. Use synthetic or sanitized data; do not copy production secrets or unnecessary personal data.
5. Test recovery from a partially failed migration and from a bad application deployment. Prefer forward-fix migrations; migrations are append-only and must not be edited or blindly reversed.
6. Verify Worker rollback to a known-good deployment version using the current supported Cloudflare deployment mechanism. Record the deployed version identifiers and smoke-test the rollback.
7. Verify application/database compatibility across rollback boundaries. A Worker rollback must not be assumed safe if it cannot read the current D1 schema. Document expand/contract migration requirements.
8. Define the production recovery runbook: who approves, which backup is selected, how restore is rehearsed, how traffic is validated and how the incident is closed.

### Required evidence

- A sanitized backup manifest with timestamp, schema version, ordered migrations, table/index names, row counts, checksum and retention expiry. Never attach the SQL dump to repository artifacts.
- Successful isolated restore with integrity checks and before/after counts, followed by application compatibility evidence.
- A tested Worker rollback record and post-rollback smoke-test output.
- A documented recovery runbook with explicit production approval checkpoints.

### Acceptance gate

- Backup and restore work on an isolated database without data loss.
- The restored database passes migration/schema and application compatibility checks.
- A known-good Worker version can be redeployed and verified.
- No production restore, destructive D1 operation or rollback is performed without explicit owner approval.

## Phase 5 — Security assurance and supply-chain hardening

**Goal:** independently assess the security controls already present in v2.0.0 and the post-release mainline changes, then close concrete gaps without weakening existing protections.

**Earlier automated status (29 December 2026):** `npm audit --audit-level=high` passed on feature-branch commit `d20bc1ac7342a5ead383a81daf5b235bc2dbff86` and reported zero vulnerabilities. This is a dependency audit result, not a complete security audit. Gitleaks scanning of the current source and fetched Git history passed on feature-branch HEAD `8b10b4a` with no leaks found.

**Previous message-review branch CI status (30 December 2026):** Push run 52609283506 and PR run 52609295482 passed on code-bearing HEAD `e987256376314dd2f732c0a318b30e5199d5e019`: 186 unit tests, 33 compatibility checks, `npm audit --audit-level=high` with zero vulnerabilities, and Gitleaks 8.30.0 with no leaks found. The browser-review approval-boundary regression test passed. This remains automated CI evidence, not a complete security audit or live integration/recovery verification; the broader security review remains open.

**Documentation-sync CI status:** The following docs-only HEAD `1c754f108fa21682ae5fb6f496d2c0bd375ee46a` also passed Push run 52698495194 and PR run 52698500866 with 186 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings.

### Work

1. Audit the full dependency tree and lockfile using the repository's supported Node/npm versions. Run the package audit from a network that permits the registry endpoint; supplement with an appropriate advisory scanner if useful. Distinguish production dependencies, development dependencies, reachable vulnerabilities and false positives.
2. Run secret scanning against the current tree and relevant Git history. If a real credential is found, do not paste it into logs/issues; identify its owner and rotate/revoke it through the provider.
3. Review OAuth and MCP boundaries: PKCE S256, state, issuer/audience, exact redirect matching, code expiry/single use, token hashing, refresh rotation/replay revocation, grant revocation, client registration/CIMD fetch restrictions, scope checks and explicit confirmation.
4. Review Telegram and Worker boundaries: webhook secret validation before parsing, bounded request bodies, update deduplication/leases, bot-token redaction, Telegram method allowlisting, numeric destination validation, upload/download caps, callback-data retention and rate limits.
5. Review HTTP and browser-facing behavior: canonical origin, redirect safety, response security headers/CSP, cache controls, CORS defaults, error redaction and absence of legacy public/admin routes.
6. Review CI/CD permissions and supply chain: GitHub Actions token permissions, third-party action pinning, secret exposure to pull requests, artifact integrity/checksums, dependency install reproducibility and deployment workflow triggers.
7. As of 30 December 2026, `main` is protected and requires `Node.js 24 / unit + compatibility` for everyone. The available branch response does not establish the required pull-request review policy. A separate protected GitHub Environment approval gate is not confirmed and remains a governance task requiring owner approval. The deployment workflow still runs on pushes to `main` when its required secrets are configured; do not treat branch protection as a separate production deployment approval gate.
8. Use a security checklist and threat model to record findings by severity, exploitability, affected code path and remediation. Add focused regression tests for every fixed vulnerability.
9. Do not describe the project as independently audited or security-certified merely because unit tests pass.

### Required evidence

- Dependency audit report with timestamp, tool/version, scope and unresolved findings.
- Secret scan result with no secret values in the report.
- Security review checklist covering OAuth, MCP, Telegram, webhook, Worker, data retention and CI/CD.
- Findings/remediation matrix and regression-test references.
- Proof of deployment protection/branch rules only if actually configured.

### Acceptance gate

- No untriaged critical/high exploitable dependency or secret exposure remains.
- Security-sensitive regressions have focused tests.
- Existing v2.0.0 security controls remain enforced on the deployed mainline.
- Any remaining medium/low findings have explicit owner-visible risk acceptance.
- Production approval/branch protection status is accurately documented.

## Phase 6 — Operational resilience, admin continuity and next release

**Goal:** make the system supportable during failures and ownership changes, then prepare a new release without rewriting v2.0.0.

### Work

1. Review retry behavior across Telegram API calls, webhook processing, OAuth notifications and scheduled cleanup. Respect Telegram `retry_after`; use bounded retries with backoff/jitter only where the operation is safe to repeat.
2. Never automatically retry a non-idempotent send after an ambiguous timeout unless the system can prove the first request was not accepted or has an explicit deduplication/idempotency mechanism. Avoid duplicate messages, polls, forwards and file uploads.
3. Define operation-specific retry policy, maximum attempts, timeout budget, retryable status/error classes, dead-letter/terminal behavior and audit metadata. Add deterministic tests for retry timing and duplicate prevention.
4. Design and implement safe admin transfer/recovery for the one-owner model. The current first-private-`/start` registration is a bootstrap mechanism, not a complete recovery workflow. Require a deliberate, owner-controlled recovery factor or existing-admin approval; do not add an unauthenticated takeover path. Document lost-device, lost-account, bot-token rotation and compromised-admin scenarios.
5. Ensure ownership changes revoke or re-evaluate existing OAuth grants and refresh-token families as required. Record security-relevant transfer/recovery events without logging secrets.
6. Add operational diagnostics and runbooks for webhook failure, Telegram rate limits, OAuth callback delays, D1 quota/errors, Worker exceptions, scheduled cleanup and recovery. Keep logs structured, bounded and redacted.
7. Review observability and alerting against Cloudflare Free plan limits. Do not introduce paid services or new Cloudflare products without demonstrated need and owner approval.
8. Reconcile the exact next-release scope. Update `package.json`, lockfile version metadata, changelog, README, tool matrix, release notes and generated Worker artifact only when the release candidate is approved.
9. Create a release candidate from a clean, green commit. Run CI, compatibility, production smoke, Phase 3 live integration, Phase 4 recovery drills and Phase 5 security gates against that exact SHA.
10. Obtain explicit owner approval before creating a new tag or publishing the next GitHub Release. Preserve the existing `v2.0.0` tag and release unchanged.

### Required evidence

- Retry-policy matrix and regression tests showing no duplicate non-idempotent sends.
- Admin transfer/recovery threat model, tests and owner-facing runbook.
- Operational incident runbooks and sanitized diagnostic examples.
- Release candidate SHA, CI/deploy/test evidence, release artifact checksum and approved release notes.

### Acceptance gate

- Retry behavior is bounded, observable and safe for each operation class.
- Admin recovery cannot be triggered by an unauthenticated Telegram user.
- Recovery/transfer handles grant revocation and audit requirements.
- All prior phase gates pass on the same release candidate.
- No release is published until the owner explicitly approves it.

## Execution order and handoff format

Execute Phase 3 → Phase 4 → Phase 5 → Phase 6. Agents may parallelize research and documentation, but must not bypass a phase's acceptance gate. If a phase discovers a blocker in an earlier phase, stop and return it to that phase.

Every agent completion report must include:

- Assigned phase and scope completed.
- Exact commit SHA and changed paths.
- Tests/audits run, exact workflow URLs and outcomes.
- Live environment used (or explicitly state that no live test was run).
- Known limitations, unresolved findings and risk.
- Explicit statement of what was not tested.

**Current status (30 December 2026):** The corrective pre-merge branch `fix/remove-browser-message-review` removes the browser message-review send workflow and includes direct Telegram sends, `confirm: true` edits, the 30-day archive, and pre-edit snapshots. Follow-up fixes serialize `send_poll` options as `InputPollOption`, enforce a shared weighted 30-unit/60-second send limit per OAuth grant, and distinguish explicit Telegram failures from unknown delivery outcomes. D1 schema remains version 11; migrations are unchanged and prior review tables are legacy-only. Push CI run 52723909890 and PR CI run 52723918613 both passed on `109669ead2991264657a9607d46cbce3ac3a6419`: 175 unit tests, 33 compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings. Live Telegram, real D1 and Worker verification remain deferred until after merge and separate authorization.

- **Earlier pre-merge work:** archive implementation, Telegram-admin callback enforcement for the former message-review workflow, D1 fail-closed deployment validation, Node.js 24/24.11+ alignment, main-only deploy job guard, dependency audit and Gitleaks CI steps, and archive/username/public-channel tests. The message-review workflow is superseded by the current corrective branch.
- **Pre-merge work remaining:** comprehensive security review and findings matrix; retry/idempotency and admin transfer/recovery design/implementation; PR description/addendum reconciliation and final release-candidate readiness review. The separate production Environment approval gate and required pull-request review policy still need explicit verification. Gitleaks scanning is included in CI and passed on the current feature-branch HEAD.
- **Deferred until after merge and separate approval:** live exercise of branch-only tools through Telegram/MCP clients, real Cloudflare D1 backup/restore, Worker rollback, production smoke checks and any production deployment. The existing 33-tool live evidence belongs only to the previously deployed `v2.1.0` baseline.
- **Authorization for this corrective task:** the owner approved implementation, GitHub Actions validation, commit to the dedicated corrective branch and opening a corrective PR. Merge, changes to `main`, production deployment and new release/tag publication remain separate approval gates. Preserve immutable `v2.1.0` and earlier releases.
