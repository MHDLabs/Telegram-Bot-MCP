# Roadmap

## Current status

The M0–M7 implementation is present on `main`. It includes owner authentication, OAuth, a protected MCP endpoint, typed Telegram tools, webhook ingestion, D1 persistence and the owner dashboard.

The implementation is **not yet a production-verified release**. The published `v1.0.0` artifact is the older unauthenticated prototype. Do not treat code completion or local tests as proof of a live deployment.

## Implemented milestones

| Milestone | Scope | Source status |
| --- | --- | --- |
| M0 | Reproducible install, D1 foundation, contain anonymous MCP access | Implemented |
| M1 | Owner bootstrap, sessions, CSRF, throttling and recovery | Implemented |
| M2 | OAuth metadata, registration, PKCE, consent, rotation and revocation | Implemented |
| M3 | OAuth-protected MCP endpoint and scoped tool registry | Implemented |
| M4 | Secret-validated webhook, update deduplication and observed records | Implemented |
| M5 | Typed messaging and management tools with confirmation gates | Implemented |
| M6 | Owner dashboard, client/grant controls and audit views | Implemented |
| M7 | Compatibility tests, operations documentation and hardening | Implemented; live release gate remains open |

## Release-readiness work

Before publishing the next release:

1. Deploy the current source to a test Cloudflare Worker and verify D1 creation, migrations, secrets and owner setup.
2. Complete OAuth authorization using at least one real third-party MCP client.
3. Verify bot identity, webhook delivery, outbound Telegram messaging and failure behavior against the real Bot API.
4. Run dependency auditing from a network that permits the npm audit endpoint.
5. Test D1 export, restore and rollback on a non-production database.
6. Configure a GitHub Environment with required reviewers before treating manual dispatch as protected approval.
7. Update the release artifact and notes so the Worker bundle and migration procedure are unambiguous.

## Scope boundaries

- One installation, one owner and one Telegram bot.
- Cloudflare Workers and D1 only; add other Cloudflare products only for a demonstrated need.
- No unrestricted Telegram Bot API proxy or Telegram userbot behavior.
- Do not claim complete Telegram history or full user/member discovery.
- Do not create a tag or publish a release without explicit owner approval.
