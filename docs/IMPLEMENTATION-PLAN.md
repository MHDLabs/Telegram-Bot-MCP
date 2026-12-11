# Implementation plan

## Objective

Turn the v1.0.0 messaging-only prototype into a secure, self-hosted Telegram control panel and OAuth-protected MCP server for one owner and one Telegram bot per Cloudflare Worker installation.

Muse owns application implementation, tests, configuration and workflows. Documentation changes must remain aligned with actual behavior. Use Ponytail full throughout.

## Global execution rules

1. Read `AGENTS.md` and the relevant documents under `docs/` before each milestone.
2. Work in small, reviewable increments. Do not attempt a single unreviewable rewrite.
3. Before coding a milestone, write down the affected routes, modules, data, tests, migrations, secrets, deployment bindings and acceptance criteria.
4. Implement tests with each behavior, not as a final cleanup phase.
5. Keep the default branch deploy-safe. Pull requests run checks; production deploy requires explicit approval.
6. Never create or publish a tag or release without the owner's explicit instruction.
7. Do not silently broaden the product into multi-tenancy, a generic Telegram API proxy or a userbot.
8. Update English docs only when implementation changes shipped behavior. Clearly label planned and implemented behavior.
9. Never claim a test, audit, deployment or Telegram integration test passed unless it actually ran and its result is recorded.
10. End every milestone report with skipped checks and remaining risks.

## Milestones and exit gates

### M0 — Engineering and deployment foundation

- Immediately disable public MCP writes or place the legacy endpoint behind Cloudflare Access until OAuth is implemented and verified.
- Reconcile current source, package scripts, runtime compatibility and existing release behavior.
- Add and commit the npm lockfile; switch CI installs to `npm ci`.
- Split pull-request validation from production deployment.
- Require explicit protected approval for production deployment.
- Establish a reliable test command and test layout.
- Add D1 migration conventions and local test setup without provisioning speculative services.
- Confirm the deployed v1.0.0 endpoint is treated as an unsafe legacy baseline until authentication is live.

Exit gate: the legacy public MCP endpoint is no longer anonymously writable; clean reproducible install, all existing tests passing, PR checks working, and no automatic production deploy on ordinary pushes.

### M1 — Owner bootstrap and authentication

- Implement one-time setup and prevent public registration or second-owner creation.
- Implement secure password storage using a reviewed Web Crypto-compatible password KDF strategy; do not invent a home-grown hash.
- Implement login, logout, server-side sessions, rotation, expiry, revocation and CSRF protection.
- Implement secure recovery that does not create an unauthenticated bypass.
- Build the minimal usable owner panel and real setup/login status.
- Add session, brute-force and secret-redaction tests.

Exit gate: owner-only routes are inaccessible without a valid session; bootstrap closes permanently after successful setup unless a documented recovery procedure is used.

### M2 — OAuth authorization server

- Implement authorization server and protected-resource metadata.
- Implement client registration with strict redirect URI validation.
- Implement authorization code flow with PKCE S256 and owner consent.
- Issue short-lived access tokens and rotating refresh tokens.
- Store only token hashes; implement replay detection and revocation.
- Bind tokens to this MCP resource and validate issuer, audience, client and scopes.
- Add protocol conformance and negative security tests.

Exit gate: a supported MCP client can complete authorization and use a least-privilege grant; expired, revoked, wrong-audience, wrong-client and insufficient-scope tokens are rejected.

### M3 — Authenticated MCP resource server

- Close unauthenticated access to all tools by default.
- Protect `/mcp` using the OAuth resource-server contract.
- Separate read and write tools and enforce scopes on every call.
- Preserve explicit schemas and Telegram-specific validation.
- Add bounded request sizes, timeouts, safe error mapping and per-operation rate limits.
- Add tests for every tool's allowed and denied scope combinations.

Exit gate: no unauthenticated or under-scoped request can cause a Telegram side effect.

### M4 — Telegram webhook and event model

- Implement webhook setup, secret generation, rotation and validation.
- Set and verify allowed update types.
- Deduplicate updates by update ID and persist accepted events.
- Process updates idempotently and bound retained data.
- Implement observed chats and contacts only from data the bot actually receives or can query.
- Add webhook health and safe diagnostics to the panel.

Exit gate: invalid webhook requests are rejected; duplicate deliveries do not duplicate side effects; event and observation provenance is visible.

### M5 — Messaging capabilities

- Add typed, separately scoped tools for required message types.
- Prioritize text, Telegram HTML, Rich Messages, media, media groups, documents, audio, voice, video, locations, polls and supported keyboards.
- Add message reply, edit, delete, copy, forward and pin only where the Bot API supports them and permissions allow.
- Add previews/confirmations for destructive, bulk and administrative operations.
- Keep file handling bounded and avoid arbitrary URL fetching or unrestricted file proxying.

Exit gate: every advertised tool has schema, permission mapping, tests, documented Bot API constraints and a real integration verification path.

### M6 — Dashboard and operations

- Complete dashboard views for bot identity, webhook, OAuth clients/grants, observed chats, event history and settings.
- Add audit events with redaction and bounded retention.
- Add rate-limit handling, Telegram 429 retry-after behavior and safe retry policy.
- Add backup/export and migration/upgrade documentation.
- Add operational health checks without exposing secrets or personal message content.

Exit gate: owner can configure, inspect, revoke and operate the installation without direct database edits.

### M7 — Release readiness

- Run unit, integration, migration, OAuth protocol, MCP and end-to-end tests.
- Run dependency and secret scans and a focused security review.
- Verify clean install, upgrade from the current baseline, backup and restore.
- Verify the production deployment path and rollback instructions.
- Reconcile README, changelog, capability map and release notes with shipped behavior.

Exit gate: all [acceptance criteria](ACCEPTANCE-CRITERIA.md) are met, all known limitations are documented, and the owner explicitly approves release publication.

## Dependency order

M0 precedes all implementation. M1 precedes OAuth consent and panel administration. M2 precedes authenticated MCP rollout. M3 precedes exposing any new write-capable MCP tools. M4 precedes inbound-update-dependent features. M5 and M6 can proceed in small parallel workstreams only after their shared contracts are stable. M7 is the final gate.

## Scope discipline

Do not add multi-owner tenancy, external identity providers, arbitrary Bot API method execution, general-purpose file hosting, Telegram userbot features or speculative Cloudflare products. Propose a separate decision before adding any of them.
