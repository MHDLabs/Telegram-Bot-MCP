# Implementation plan and status

## Product objective

Provide a personal Telegram Bot API controller and OAuth-protected MCP server for one owner and one bot, running on Cloudflare Workers + D1. Telegram is the only owner administration interface. A browser page is used only while an OAuth request waits for the owner's Telegram decision.

## Delivered milestones

| Milestone | Delivered scope | Status |
| --- | --- | --- |
| M0 — Foundation | Reproducible npm install, D1 schema/migrations, CI, deployment and smoke checks | Implemented |
| M1 — Telegram administration | Single admin identity, `/start`, `/menu`, interactive owner controls and OAuth approval callbacks | Implemented |
| M2 — OAuth | Discovery, client registration, PKCE S256, state validation, Telegram consent, token rotation and revocation | Implemented; live third-party client verification open |
| M3 — MCP resource server | OAuth-protected Streamable HTTP endpoint, 32 typed tools, scopes, validation and confirmation gates | Implemented; full live tool exercise open |
| M4 — Webhook | Secret validation, configured update types, bounded bodies, deduplication and observed metadata | Implemented |
| M5 — Telegram tools | Read, send, manage and admin tool groups over an allowlisted Bot API adapter | Implemented; only selected live operations verified |
| M6 — Persistence and operations | D1 persistence, audit events, retention, migrations and deployment diagnostics | Implemented |
| M7 — Release readiness | Tests, compatibility checks, documentation and production smoke tests | Implemented; final release gates remain open |

## Current architecture

- One Cloudflare Worker and one D1 database per installation.
- One Telegram bot and one private admin chat.
- Telegram menus handle management and OAuth approve/deny decisions.
- The browser waiting page polls the short-lived authorization request and redirects after a decision.
- The MCP endpoint requires OAuth and enforces scopes per tool.
- The Telegram adapter exposes only typed allowlisted Bot API calls; it is not a generic method proxy.

## Phase-two delivery

- Typed send tools for audio, voice, animation, stickers and media albums.
- Inline and reply keyboards, callback-query discovery/acknowledgement, reply parameters and forum topic IDs.
- Message copying, caption editing and inline-keyboard editing/removal.
- Multipart document upload with an 8 MiB cap; file metadata lookup and download with a 4 MiB cap.
- D1 migration 0004 stores callback-query identifiers and minimal routing metadata for at most 24 hours; only callback data prefixed with `mcp:` (up to 64 UTF-8 bytes) is retained; other callback payloads and raw update bodies remain excluded.

## Remaining release work

1. Complete OAuth discovery, consent, token exchange and a real tool call through a supported third-party MCP client against the deployed Worker.
2. Exercise all 32 tools through an authorized MCP session.
3. Verify D1 backup/restore and production rollback.
4. Complete dependency and secret scanning from an unrestricted environment.
5. Reconcile the exact release candidate, artifacts and release notes.
6. Obtain explicit owner approval before creating or publishing a tag.

## Engineering rules

1. Keep the product single-owner and single-bot unless the owner explicitly approves a scope change.
2. Do not add a web admin dashboard, browser owner login or password flow.
3. Do not expose an unrestricted Telegram Bot API proxy.
4. Keep secrets in Worker or CI secret storage; never commit credential values.
5. Add focused tests for every behavior and update the documentation to match shipped code.
6. Separate unit, compatibility, deployed smoke and real third-party integration evidence.
7. Never claim a test, audit, deployment or Telegram integration passed unless it actually ran and its result is recorded.
8. Never create or publish a tag or release without explicit owner approval.
