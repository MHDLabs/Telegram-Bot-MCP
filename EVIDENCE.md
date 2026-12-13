# Evidence

Verification record for Telegram Bot MCP. This file separates automated checks, deployment observations and outstanding live verification.

## Current source state

The current `main` branch contains the owner authentication flow, OAuth-protected MCP endpoint, D1 persistence, webhook ingestion and owner dashboard. The only published release remains the older unauthenticated `v1.0.0` prototype; do not use it for public or sensitive access.

## Production owner-setup incident — 13 December 2026

After the D1 migration correction, production setup still returned HTTP 500 on `POST /setup`. Cloudflare runtime diagnostics identified the exact exception:

```text
NotSupportedError:
Pbkdf2 failed: iteration counts above 100000 are not supported
(requested 210000)
```

The failure occurred in `hashPassword()` during `setupOwner()`, before `createOwner()` wrote the owner row to D1. Consequently, setup was not completed and the root route correctly continued redirecting to `/setup`.

### Correction

- Set PBKDF2-HMAC-SHA256 to 100,000 iterations, the maximum supported by Cloudflare Workers Web Crypto.
- Keep a fresh 32-byte random salt and a 256-bit derived key.
- Reject stored iteration counts above the platform limit before invoking Web Crypto, avoiding runtime exceptions for unsupported hashes.
- Add a regression test that verifies the chosen iteration count and rejects unsupported stored parameters.
- Existing setup attempts that failed at password hashing did not create an owner record; the one-time setup can be retried with the already-configured `OWNER_BOOTSTRAP_SECRET`.

This is a platform-constrained KDF setting, not a claim that 100,000 iterations is the general recommended PBKDF2 cost for every environment. Reassess the parameter if the Workers runtime limit changes.

## Previous production D1 migration incident — 13 December 2026

The D1 migration error was independently captured in Cloudflare logs:

```text
D1_EXEC_ERROR: incomplete input: SQLITE_ERROR
at applyMigrations (src/db.js:32:5)
```

Runtime migrations now split the SQL script into individual statements and execute each through `db.prepare(statement).run()`, instead of sending a comment-prefixed multi-line script to `D1Database.exec()`. Tests cover line/block comments, quoted semicolons, incomplete comments/quotes, fresh installation and idempotent application.

## Production deployment verification

The automatic deployment workflow runs tests, applies D1 migrations, deploys the Worker, captures runtime exceptions and runs live smoke tests. Confirm the latest Actions run on the current `main` head before treating a change as deployed.

The smoke suite verifies:
- `/health` returns HTTP 200.
- `/` redirects to `/setup` or `/dashboard`.
- `/setup` is served from the D1-backed handler.
- OAuth authorization-server and protected-resource discovery return HTTP 200.
- Anonymous `/mcp` calls receive HTTP 401 with an OAuth challenge.

Passing these checks does not prove a third-party MCP client authorization or real Telegram delivery.

## Remaining owner-operated verification

- Complete the one-time owner setup and verify login on the live Worker.
- Complete OAuth authorization using a real third-party MCP client.
- Verify bot identity, webhook delivery and outbound messages against a real Telegram bot.
- Test D1 export, restore and rollback on a non-production database.
- Run `npm audit` from a network that permits the npm audit endpoint. A previous attempt in the restricted build environment returned HTTP 403 `policy_denied`; this is not a passing audit.
- Protect `main` with required pull-request reviews and CI checks if direct pushes should not deploy without review.

## Scope and limits

The deployment is designed for Cloudflare Workers and D1 free-tier resources, subject to Cloudflare's published usage limits. No unlimited-free-operation guarantee is made.

The implementation does not claim complete Telegram chat history or a complete member directory. See [Specification notes](docs/SPEC-NOTES.md) and [Operations](docs/OPERATIONS.md).
