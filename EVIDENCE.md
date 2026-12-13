# Evidence

Verification record for Telegram Bot MCP. This file separates automated checks, deployment observations and outstanding live verification.

## Current source state

The M0–M7 implementation is on `main`. The current source includes owner authentication, OAuth authorization, a protected MCP endpoint, 18 typed Telegram tools, webhook ingestion, D1 persistence and an owner dashboard.

The only published release remains **v1.0.0**, an older unauthenticated messaging prototype. It is not equivalent to the current source and must not be used for public or sensitive access.

Latest source commit recorded here: `d48b7d9569dca991f29f379cc3b0608be4145460` (13 December 2026).

## Automated verification

The latest CI checks passed on Node.js 22 and 24 for the production deployment workflow change:
- `npm run check`: 83 tests passed before the migration correction.
- `npm run compat`: 23 compatibility checks passed before the migration correction.

A new regression test and parser tests have been added alongside the D1 fix; their CI run is the verification gate for this commit.

## Production D1 migration incident — 13 December 2026

The automatic deployment run [49141507091](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/49141507091) deployed Worker Version ID `eccc4819-e682-4c34-811a-038ff047c298`. The health endpoint returned HTTP 200, but the root route returned HTTP 500.

Cloudflare runtime logs captured by the follow-up deployment run show the exact exception:

```text
D1_EXEC_ERROR: Error in line 1:
-- 0001: Initial schema. D1 is the source of truth.:
incomplete input: SQLITE_ERROR

at applyMigrations (src/db.js:32:5)
at Object.fetch (src/index.js:99:7)
```

The exception occurred in `db.exec(migration.sql)`, before `isSetupComplete()` or any redirect logic. The migration script begins with SQL comment lines and contains a multi-line schema. Cloudflare's D1 `exec()` API has a documented parser limitation/bug with some multi-line scripts and comment-only lines; a comparable Cloudflare issue reports the same `incomplete input` failure for multi-line migrations. See [D1 exec API guidance](https://developers.cloudflare.com/d1/worker-api/d1-database/) and [Cloudflare issue #8](https://github.com/cloudflare/developer-platform/issues/8).

### Correction

Runtime migration handling now:
- Parses the SQL script into individual statements, respecting quoted strings, quoted identifiers, line comments and block comments.
- Executes each statement separately with `db.prepare(statement).run()`, avoiding multi-line script parsing by `D1Database.exec()`.
- Records a migration version only after all statements succeed, while all current DDL remains idempotent with `IF NOT EXISTS`.
- Tests comment handling, semicolons inside quoted values, malformed SQL comments/quotes, fresh installation and repeated application.

The same migration SQL file remains the source of truth for Wrangler remote migrations.

## Remaining owner-operated verification

- Confirm the automatic deployment run for the migration correction completed and the complete live smoke test passed.
- Complete OAuth authorization using a real third-party MCP client against the deployed Worker.
- Verify bot identity, webhook delivery and outbound messages against a real Telegram bot.
- Test D1 export, restore and rollback on a non-production database.
- Run `npm audit` from a network that permits the npm audit endpoint. A previous attempt in the restricted build environment returned HTTP 403 `policy_denied`; this is not a passing audit.
- Protect `main` with required pull-request reviews and CI checks if direct pushes should not deploy without review. No GitHub Environment approval gate is configured.

## Scope and limits

The deployment is designed for Cloudflare Workers and D1 free-tier resources, subject to Cloudflare's published usage limits. No unlimited-free-operation guarantee is made.

The implementation does not claim complete Telegram chat history or a complete member directory. See [Specification notes](docs/SPEC-NOTES.md) and [Operations](docs/OPERATIONS.md).
