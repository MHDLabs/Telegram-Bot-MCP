# Roadmap

The roadmap is a plan, not a statement of shipped features. The released baseline remains v1.0.0.

## v1.1.0 — Owner panel and secure foundation

- Single-owner setup and authentication.
- Responsive web dashboard and real bot/API status.
- Bot identity and webhook status.
- D1/KV setup only where required.
- MCP OAuth authorization, consent, scopes, token lifecycle and revocation.
- Close unauthenticated MCP access by default.
- Focused tests for sessions, OAuth, scope enforcement and secret handling.

## v1.2.0 — Webhook and discovery

- Secret-validated Telegram webhook.
- Update deduplication and durable event storage.
- Observed contacts, private chats, groups and channels.
- Membership and bot-admin status where Bot API provides it.
- Search, filters and first/last-seen metadata.
- Clearly label gaps caused by Telegram API limitations.

## v1.3.0 — Messaging

- Rich Message where supported by the Bot API and client.
- Text formatting, tables and structured blocks.
- Documents, photos, video, audio, voice and media groups.
- Polls, quizzes, locations and interactive keyboards.
- Agent message-formatting guide and strict schemas.

## v1.4.0 — Message and bot management

- Reply, edit, delete, copy, forward and pin where supported.
- Forum topics and supported chat administration.
- Bot commands and configurable bot properties.
- Confirmation gates for sensitive actions.

## v1.5.0 — Reliability

- Queued sends, retry/backoff and Telegram 429 handling.
- Per-destination rate limits and audit events.
- Better operational status and diagnostics.
- Retention controls and bounded event storage.

## v2.0.0 — Stable Telegram Control MCP

- Integrated panel, OAuth, webhook, discovery and messaging.
- Documented install/upgrade/migration path.
- Security review, compatibility checks and end-to-end tests.
- Release artifact includes all required runtime assets and migration instructions.

## Release rule

A milestone is complete only when its acceptance criteria, tests, documentation and release notes agree. Do not mark planned features as implemented.
