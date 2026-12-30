# Security requirements and implementation status

This document describes security properties that must remain true in every release. It distinguishes controls already implemented from assurance work that is still open.

## Implemented baseline (published v2.0.0 and v2.1.0 releases)

### Identity and administration

- One installation has one Telegram bot and one registered private admin chat/user.
- Telegram is the only owner administration interface.
- Admin callbacks and commands must be checked against the registered admin identity.
- OAuth consent is explicitly approved or denied by the owner in Telegram.
- There is no browser owner login, password, browser session or web admin dashboard.
- Initial admin registration currently uses the first private `/start`. Admin transfer/recovery is not yet implemented and must not be approximated with an unauthenticated takeover route.

### OAuth and MCP

- Require Authorization Code + PKCE S256 for public clients.
- Require state and bind it to the authorization transaction.
- Match redirect URIs exactly against registered client metadata.
- Bind authorization codes and access tokens to the intended client and MCP resource audience.
- Enforce token expiry, revocation, active grant and per-tool scope on every protected MCP call.
- Store only hashes of access tokens, refresh tokens and authorization codes.
- Rotate refresh tokens; detect replay and revoke the affected token family.
- Require explicit `confirm: true` for destructive and administrative tools.
- Keep read-only, send, manage and admin scopes distinct. Admin scope does not bypass validation or confirmation.
- Do not expose arbitrary Telegram Bot API method names or request bodies.
- CIMD retrieval must remain bounded, HTTPS-only, redirect-free, constrained to valid public metadata documents and rate-limited. Do not broaden any pinned provider exception to arbitrary hosts.

### Telegram, webhook and data

- Keep bot and webhook secrets in Worker secret storage; never commit or log them.
- Validate the Telegram webhook secret before parsing the update body.
- Bound request bodies and file transfer sizes.
- Deduplicate Telegram update IDs and use bounded processing leases.
- Validate destination IDs and method-specific payload schemas.
- Respect Telegram 429 `retry_after`; never blindly retry non-idempotent sends.
- Redact bot tokens and sensitive upstream errors.
- For ordinary webhook observation telemetry, store required metadata rather than the raw webhook request body. The feature branch's separate 30-day message archive is an explicit, documented product exception and must be assessed under its own retention/privacy requirements.
- Keep callback-query retention bounded to 24 hours. Only `mcp:`-prefixed callback routing data up to 64 UTF-8 bytes may be stored; never put secrets or personal data in it.
- Keep D1 migrations append-only. Never edit an already applied migration.

### HTTP and deployment

- Use HTTPS in production and validate canonical origin and redirect targets.
- Do not trust arbitrary forwarded host headers.
- Use no-store behavior for OAuth, authentication, MCP and sensitive owner data.
- Keep CORS disabled by default unless a specific MCP client requirement is documented and narrowly configured.
- Preserve restrictive response security headers and safe error handling.
- Run unit, compatibility and deployment smoke checks before accepting a code change.
- Use least-privilege GitHub Actions permissions and do not expose deployment secrets to untrusted pull-request code.

## Phase 5 assurance requirements (not yet complete)

- [x] Feature-branch dependency audit for production and development dependencies: `npm audit --audit-level=high` passed on SHA `d20bc1a` with zero reported vulnerabilities. This does not constitute a full security audit.
- [x] Earlier Gitleaks 8.30.0 scanning on feature-branch HEAD `8b10b4a` reported `no leaks found`.
- [x] Application-code HEAD `e987256376314dd2f732c0a318b30e5199d5e019` passed Push CI run 52609283506 and PR CI run 52609295482. Documentation-only HEAD `1c754f108fa21682ae5fb6f496d2c0bd375ee46a` also passed Push CI run 52698495194 and PR CI run 52698500866. Both pairs passed 186 unit tests, 33 compatibility checks, npm audit with zero vulnerabilities and Gitleaks 8.30.0 with no leaks. The browser-review approval-boundary regression test passed.
- Review OAuth, CIMD/DCR, token lifecycle, scope enforcement, confirmation gates, webhook authentication, SSRF boundaries, input/file limits, logs, retention and CI/CD permissions.
- Triage findings by severity and exploitability; fix verified issues with regression tests.
- [x] As of 30 December 2026, `main` is protected and enforces the required status check `Node.js 24 / unit + compatibility` for everyone.
- [ ] A separate protected GitHub Environment approval gate for production deployment remains unverified and requires a separately approved governance change. The available read-only response did not confirm required pull-request review rules.
- Record residual risks and obtain owner acceptance for any unresolved medium/low finding.

## Phase 6 ownership and operational requirements (not yet complete)

- Design admin transfer and recovery for lost Telegram accounts/devices and compromised admin identity.
- Recovery must use a deliberate owner-controlled proof or existing-admin approval; it must not allow the first arbitrary Telegram user to take over an initialized installation.
- Define how ownership changes affect OAuth clients, grants and refresh-token families.
- Define operation-specific retry policy. Retry only safe operations, bound attempts and respect Telegram `retry_after`. Avoid duplicate messages, polls, forwards and uploads after ambiguous timeouts.
- Document incident response, credential rotation, webhook recovery, D1 restoration and Worker rollback.

## Verification rule

A documented requirement is not proof of implementation. Every security claim must cite code/tests and, where appropriate, a live deployment or audit result. See [Acceptance Criteria](ACCEPTANCE-CRITERIA.md), [Testing](TESTING.md) and [Agent Handoff: Phases 3–6](AGENT-HANDOFF-PHASES.md).

 
## Feature-branch data retention additions

The following behavior is specific to `feat/message-archive-review-ui`; it
does not describe the published `v2.1.0` release until this branch is merged
and deployed.

- Supported message updates are archived locally for 30 days. Stored fields
  include text/captions, selected entities, chat/sender identifiers, media
  identifiers and metadata, and inline `reply_markup`. The full raw webhook
  request body is not persisted. Inline keyboard `callback_data` is part of
  `reply_markup` and is retained with that archived message.
- Pre-edit message snapshots have their own 30-day expiry. Read queries must
  filter expired revisions even if scheduled row deletion has not run yet.
- Browser-review upload bytes are stored in D1 chunks, capped at 8 MiB
  combined per review and protected by a one-time review token. The intended
  approval window is 20 minutes. The browser page can only request a decision;
  final approval, rejection or change requests require a callback from the
  registered Telegram admin chat and user. A review URL, Origin header or
  browser selection is not owner authentication. Migration 0011 adds the
  nullable admin_requested_at marker without changing the existing request
  status constraint. Upload chunks are deleted when a review reaches a final
  state; abandoned pending uploads are expired and cleaned by a dedicated
  15-minute scheduled sweep. Scheduler delays or failures can extend physical
  retention beyond the nominal expiry, so this is not an exact-time erasure
  guarantee.
- The separate callback-query telemetry path stores only `mcp:`-prefixed
  callback routing data for up to 24 hours. This is distinct from callback
  values inside archived message keyboards.

Do not claim that the feature branch avoids storing message content. Its
30-day archive is an intentional behavior change and must be included in the
release's privacy/data-retention notice. The owner explicitly accepted the
30-day retention period and preservation of inline-keyboard callback_data on
29 December 2026. This is product-policy acceptance only; it does not replace
the outstanding broader security review and live verification gates; current-head automated CI evidence is recorded in this document and in `EVIDENCE.md`. The archive must not be released merely because its automated tests
pass.
