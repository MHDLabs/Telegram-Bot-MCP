# Acceptance criteria

A milestone is complete only when its applicable criteria are implemented, tested and documented. A checkbox must not be marked complete based on a plan or code inspection alone.

Checked items were verified locally on 11 December 2026 by the unit/integration test suite (62 tests) and the handler-level compatibility checks (23 checks, `npm run compat`); see `../EVIDENCE.md`. Items left unchecked require a live deployment, a real Telegram Bot API, a third-party MCP client, or a completed `npm audit`, and must not be treated as verified.

## Installation and engineering

- [x] A clean checkout installs reproducibly with the committed lockfile and `npm ci`.
- [ ] Local development instructions work from a clean environment.
- [ ] CI runs lint/type/syntax checks and tests on pull requests.
- [x] Ordinary pushes and pull requests do not deploy to production.
- [ ] Production deployment requires explicit protected approval.
- [ ] D1 migrations apply to a fresh database and upgrade from the supported prior schema.
- [x] Backup and rollback limitations are documented.

## Owner experience

- [x] First setup requires a one-time operator-provided bootstrap secret.
- [x] Only one owner can be created.
- [x] Setup is permanently closed after successful initialization, except through the documented operator recovery procedure.
- [x] Login, logout, session rotation, expiry and revocation work.
- [x] Browser mutations enforce CSRF and Origin checks.
- [x] Session cookies use secure attributes.
- [x] Owner recovery revokes sessions and OAuth grants/tokens.
- [x] The dashboard shows actual service and bot state without exposing secrets.

## OAuth and MCP

- [x] Authorization-server and protected-resource metadata are accurate.
- [ ] A supported MCP client completes authorization code + PKCE S256.
- [x] Redirect URIs are matched exactly.
- [x] Owner consent is explicit and defaults to deny.
- [x] Access tokens are bound to the correct issuer and resource audience.
- [x] Refresh tokens rotate and replay is detected.
- [x] Client grants and tokens can be revoked independently.
- [x] Every tool enforces its required scope server-side.
- [x] Unauthenticated requests cannot invoke any tool.
- [x] Read-only tools do not cause side effects.
- [x] No arbitrary Telegram Bot API proxy exists.

## Telegram integration

- [ ] Bot identity is retrieved from the real Bot API.
- [x] Webhook secret is validated before update processing.
- [x] Duplicate update IDs do not duplicate side effects.
- [x] Observed chats and contacts include provenance and first/last-seen timestamps.
- [ ] The UI clearly communicates Telegram visibility limitations.
- [x] Each advertised message tool maps to a supported Bot API method.
- [x] Tool schemas enforce method-specific limits and permissions.
- [x] Ambiguous sends are not blindly retried.
- [x] Destructive, broadcast and administrative actions require confirmation.

## Privacy, reliability and operations

- [x] Secrets and sensitive content are redacted from logs and errors.
- [x] Retention and deletion controls are implemented for persisted events.
- [x] Rate-limit and Telegram 429 behavior is tested.
- [x] Audit events cover authentication, consent, revocation and sensitive actions.
- [x] No feature claims completeness beyond the Bot API's actual visibility.
- [x] Install, upgrade, backup and restore procedures are documented.
- [ ] Production deployment and rollback are verified.

## Release gate

- [ ] Unit, integration, migration, OAuth, MCP and end-to-end tests pass.
- [ ] Dependency and secret scans complete.
- [x] Focused security review complete with no unresolved critical/high findings.
- [x] README, changelog, roadmap and capability documentation match shipped behavior.
- [ ] Owner explicitly approves the release and publication.
