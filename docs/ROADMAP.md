# Roadmap

This roadmap describes the intended implementation sequence. It is not a statement of shipped functionality. The current public release remains **v1.0.0**, a public unauthenticated messaging prototype.

## M0 — Engineering and deployment foundation

- Reproducible dependency installation with a committed lockfile.
- Pull-request validation separated from production deployment.
- Protected, explicit production deployment.
- Test and migration conventions.
- Verified current baseline and documented legacy security warning.

## M1 — Owner foundation

- One-time owner bootstrap and single-owner authentication.
- Secure sessions, CSRF, recovery and abuse controls.
- Minimal functional owner dashboard.
- Real bot identity and service status.

## M2 — OAuth authorization

- Authorization and protected-resource metadata.
- Client registration and exact redirect URI validation.
- Authorization code with PKCE S256 and explicit owner consent.
- Access-token validation, refresh rotation and revocation.
- Least-privilege scopes.

## M3 — Secure MCP

- OAuth-protected MCP endpoint.
- Deny unauthenticated requests by default.
- Typed read and write tools with server-side scope checks.
- Request limits, safe errors and rate controls.

## M4 — Telegram events and discovery

- Secret-validated webhook and explicit allowed updates.
- Update deduplication and durable event storage.
- Observed chats and contacts with provenance.
- Safe event diagnostics and bounded retention.

## M5 — Messaging capabilities

- Typed tools for text, Telegram HTML and Rich Messages.
- Supported media, albums, documents, audio, voice, video, locations and polls.
- Supported message editing and management operations.
- Confirmation gates for destructive, broadcast and administrative actions.

## M6 — Dashboard and reliability

- OAuth client/grant management.
- Bot, webhook, observed chat and event views.
- Audit events and retention controls.
- Telegram 429 handling, retry policy and idempotency.
- Backup, restore and upgrade documentation.

## M7 — Stable release

- Full acceptance criteria, protocol and end-to-end tests.
- Focused security review.
- Reproducible installation and deployment.
- Documented migration and rollback.
- Release artifact includes all required runtime assets and migrations.

## Release rule

A milestone is complete only when its acceptance criteria, implementation, tests and documentation agree. Do not create a tag or publish a release without explicit owner approval.
