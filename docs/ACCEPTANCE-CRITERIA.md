# Acceptance criteria

A milestone is complete only when its applicable criteria are implemented, tested and documented. A checkbox must not be marked complete based on a plan or code inspection alone.

## Installation and engineering

- [ ] A clean checkout installs reproducibly with the committed lockfile and `npm ci`.
- [ ] Local development instructions work from a clean environment.
- [ ] CI runs lint/type/syntax checks and tests on pull requests.
- [ ] Ordinary pushes and pull requests do not deploy to production.
- [ ] Production deployment requires explicit protected approval.
- [ ] D1 migrations apply to a fresh database and upgrade from the supported prior schema.
- [ ] Backup and rollback limitations are documented.

## Owner experience

- [ ] First setup requires a one-time operator-provided bootstrap secret.
- [ ] Only one owner can be created.
- [ ] Setup is permanently closed after successful initialization, except through the documented operator recovery procedure.
- [ ] Login, logout, session rotation, expiry and revocation work.
- [ ] Browser mutations enforce CSRF and Origin checks.
- [ ] Session cookies use secure attributes.
- [ ] Owner recovery revokes sessions and OAuth grants/tokens.
- [ ] The dashboard shows actual service and bot state without exposing secrets.

## OAuth and MCP

- [ ] Authorization-server and protected-resource metadata are accurate.
- [ ] A supported MCP client completes authorization code + PKCE S256.
- [ ] Redirect URIs are matched exactly.
- [ ] Owner consent is explicit and defaults to deny.
- [ ] Access tokens are bound to the correct issuer and resource audience.
- [ ] Refresh tokens rotate and replay is detected.
- [ ] Client grants and tokens can be revoked independently.
- [ ] Every tool enforces its required scope server-side.
- [ ] Unauthenticated requests cannot invoke any tool.
- [ ] Read-only tools do not cause side effects.
- [ ] No arbitrary Telegram Bot API proxy exists.

## Telegram integration

- [ ] Bot identity is retrieved from the real Bot API.
- [ ] Webhook secret is validated before update processing.
- [ ] Duplicate update IDs do not duplicate side effects.
- [ ] Observed chats and contacts include provenance and first/last-seen timestamps.
- [ ] The UI clearly communicates Telegram visibility limitations.
- [ ] Each advertised message tool maps to a supported Bot API method.
- [ ] Tool schemas enforce method-specific limits and permissions.
- [ ] Ambiguous sends are not blindly retried.
- [ ] Destructive, broadcast and administrative actions require confirmation.

## Privacy, reliability and operations

- [ ] Secrets and sensitive content are redacted from logs and errors.
- [ ] Retention and deletion controls are implemented for persisted events.
- [ ] Rate-limit and Telegram 429 behavior is tested.
- [ ] Audit events cover authentication, consent, revocation and sensitive actions.
- [ ] No feature claims completeness beyond the Bot API's actual visibility.
- [ ] Install, upgrade, backup and restore procedures are documented.
- [ ] Production deployment and rollback are verified.

## Release gate

- [ ] Unit, integration, migration, OAuth, MCP and end-to-end tests pass.
- [ ] Dependency and secret scans complete.
- [ ] Focused security review complete with no unresolved critical/high findings.
- [ ] README, changelog, roadmap and capability documentation match shipped behavior.
- [ ] Owner explicitly approves the release and publication.
