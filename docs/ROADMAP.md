# Roadmap

## Current status

The current `main` branch contains the single-owner Telegram administration flow, OAuth authorization server, protected MCP endpoint, 32 typed tools, Telegram webhook ingestion and D1 persistence.

The phase-two source adds advanced messaging, a callback-query metadata migration and bounded file transfer. Validation commit `46b0e6f` passed CI on Node.js 22/24 (104 unit tests and 32 compatibility checks per runtime) and deployed successfully with production smoke tests. Third-party MCP client OAuth interoperability, D1 backup/restore and rollback remain separate release gates.

The only published release is the older unauthenticated `v1.0.0` prototype. The current source is being prepared for `v2.0.0`; no new tag or release has been published.

## Implemented milestones

| Milestone | Scope | Status |
| --- | --- | --- |
| M0 | Reproducible install, D1 foundation, CI and deploy workflows | Implemented |
| M1 | Single Telegram admin identity and interactive bot menu | Implemented |
| M2 | OAuth metadata, registration, PKCE, Telegram consent, rotation and revocation | Implemented; third-party live interoperability test open |
| M3 | OAuth-protected MCP endpoint and scoped tool registry | Implemented; full live MCP tool exercise open |
| M4 | Secret-validated webhook, update deduplication and observed records | Implemented |
| M5 | 32 typed Telegram tools, including advanced media, keyboards, callbacks, message edits/copy and bounded file transfer | Implemented; automated coverage expanded, live verification still separate |
| M6 | D1 persistence, audit events, cleanup controls and operational diagnostics | Implemented |
| M7 | Compatibility tests, operations documentation and deployment smoke checks | Implemented; release verification remains open |

## Implemented phase-two scope

- Validated inline and reply keyboards, callback-query discovery and acknowledgement.
- Reply parameters and forum topic threading on supported send operations.
- Audio, voice, animation, sticker and media-group sending by Telegram file IDs.
- Message copy, caption editing and inline-keyboard editing/removal.
- Multipart document upload capped at 8 MiB, file metadata lookup and base64 download capped at 4 MiB.
- Callback-query metadata retention for 24 hours; only explicitly namespaced `mcp:` routing data (maximum 64 UTF-8 bytes) is persisted.

## Release-readiness work

Before publishing `v2.0.0`:

1. Complete OAuth discovery, consent, token exchange and a real tool call using a supported third-party MCP client against the deployed Worker.
2. Exercise all 18 MCP tools through an authorized MCP session, prioritizing untested methods and permission/error handling.
3. Verify D1 export, restore and rollback on a non-production database.
4. Verify production rollback against a known-good deployment.
5. Complete dependency and secret scanning from an unrestricted environment.
6. Confirm the release bundle and source-based deployment instructions are unambiguous.
7. Recheck README, changelog, capability documentation and release notes against the exact tagged commit.
8. Obtain explicit owner approval before creating the tag or publishing the release.

## Scope boundaries

- One installation, one owner and one Telegram bot.
- Cloudflare Workers and D1 only; add other Cloudflare products only for a demonstrated need.
- No unrestricted Telegram Bot API proxy or Telegram userbot behavior.
- No claim of complete Telegram history, complete user/member discovery or access to updates Telegram does not deliver.
- No automatic release tag creation. Release publication remains an explicit owner decision.
