# Evidence

Verification record for the M0–M7 rebuild of Telegram Bot MCP on
branch `feat/m0-m7-implementation`, based on main commit
`2589daa63b9e72b6be4cb4c1501b8b8a618f1694` ("ci: gate production
deployment behind manual workflow_dispatch only"). All commands were
run locally on 11 December 2026. No push, deploy, tag, release, PR,
or production change was made by the rebuild; the working tree is
clean at the final commit.

Environment: Node v24.22.1, npm 10.9.4, wrangler 4.172.1.
Dependencies (no new runtime dependencies were added):
`@modelcontextprotocol/server` 2.4.0, `agents` 0.35.1, `zod` 4.6.7.

## Commands and results

| Command | Result |
| --- | --- |
| `npm run check` (syntax checks for every `src/*.js` + `npm test`) | 62 tests pass, 0 fail. |
| `npm run compat` (`node scripts/compat-test.mjs`) | 23 checks pass, 0 fail (see below). |
| Clean copy: `npm ci --ignore-scripts` + `npm run check` + `npm run compat` in a fresh directory copied from the final working tree (excluding `.git`, `node_modules` and `.wrangler`) | 168 packages installed; 62 tests pass; 23 compat checks pass. An earlier clean-copy attempt under `/tmp` failed with corrupt 0-byte `node_modules` files because `/tmp` was 100% full at the time; that failure was environmental, not a code defect, and the verification was redone outside `/tmp`. |
| `npx wrangler deploy --dry-run` | Succeeded. Total upload 1340.99 KiB / gzip 235.14 KiB. Binding shown: `env.DB (telegram-bot-mcp)`, D1 Database. No real deployment was performed. |
| `npm audit` | **Not completed.** The registry returned HTTP 403 `policy_denied` (`POST /-/npm/v1/security/audits/quick not permitted by policy`). This is a network-policy block in the build environment, not a code finding. It must be run from an unrestricted network; see the unverified list below. `postal-mime` is not a dependency of this project. |
| Secret scan (`grep` over `src/`, `tests/`, `scripts/`, `migrations/`, `docs/`, workflows, config for token/key patterns, `console.log` in `src/`, test-only secret values in `src/`) | No secret values found. Only secret *names* and `${{ secrets.* }}` references appear in `.github/workflows/deploy.yml`, which is expected. No `.dev.vars` file exists in the tree. |

## Per-milestone test counts (at commit time)

- M0 (`9ff5e0d`): 17 tests pass.
- M1 (`14794c6`): 25 tests pass.
- M2 (`1114b97`): 37 tests pass.
- M3+M5 (`4ad3528`, landed together because they share the tool registry): 49 tests pass.
- M4 (`5b8f586`): 56 tests pass.
- M6 (`9be6545`): 61 tests pass at commit time; the final suite is 62 tests (see the M7 hardening row).
- M7: 62 tests pass, 23 compat checks pass.

## Compatibility checks (23)

`scripts/compat-test.mjs` exercises the real Worker fetch handler
and the real MCP transport (JSON-RPC over HTTP through a local HTTP
server, so Host handling matches real clients), against a D1-backed
`node:sqlite` database with the Telegram API stubbed:

1. Health shape without secret disclosure.
2. Protected-resource metadata (root).
3. Protected-resource metadata (`/mcp` variant).
4. Authorization-server metadata (root).
5. Authorization-server metadata (`/mcp` variant).
6. Unauthenticated `/mcp` returns 401 with a `WWW-Authenticate` challenge.
7. Dynamic Client Registration.
8. Authorize without a session redirects to login.
9. Setup and login.
10. Consent issues an authorization code with state.
11. Token exchange issues access + refresh tokens.
12. MCP `initialize` over the HTTP transport (tools capability advertised).
13. `tools/list` returns 18 tools.
14. `tools/call` `send_message` succeeds through the stubbed Telegram API.
15. A read-only token cannot invoke send tools.
16. Refresh rotates tokens.
17. Refresh replay is rejected.
18. Revoked access token is rejected.
19. Webhook persists and deduplicates updates.
20. Webhook rejects a wrong secret.
21. Dashboard shows the registered client.
22. Dashboard grant revocation is enforced.
23. A token for another audience is rejected.

Two harness defects were found and fixed while writing these checks
(the product code was correct in both cases): direct `Request`
construction in Node omits the `Host` header the MCP handler
requires, so MCP calls now go through a local HTTP server; and the
server initially presented a `127.0.0.1` origin, which audience
binding correctly rejected, so it now presents the canonical
`example.workers.dev` origin with a real Host header.

## Defects found and fixed during the rebuild

1. `cleanupExpired` in `src/store.js` referenced a `revoked_at`
   column on `oauth_authorization_codes`, which has no such column.
   Fixed to delete expired codes unconditionally.
2. Refresh-token replay detection was ordered after the generic
   revoked-token check, so token-family revocation never triggered.
   Fixed with explicit replay branches.
3. The consent form in `src/panel.js` omitted the hidden
   `response_type` field, so POST re-validation rejected approvals
   with `unsupported_response_type`. Fixed by adding the field and
   updating test bodies.
4. (M7) OAuth JSON request bodies in `src/oauth-server.js`
   (`/oauth/register`, `/oauth/token`, `/oauth/revoke`) were read
   with unbounded `request.json()`. Fixed with the same bounded
   `readBodyBytes` limits used elsewhere (32 KB register, 64 KB
   token/revoke).
5. (M7) A redundant ternary in `src/index.js` returned `400` on both
   branches for authorize errors. Simplified to a literal `400`.

## Focused security review (M7)

Reviewed for: auth bypass, metadata correctness, redirect-URI and
PKCE handling, audience confusion, token leakage, replay, scope
escalation, CSRF, session fixation, webhook spoofing, duplicate
updates, legacy routes, SQL injection, retention, logging, error
disclosure, and workflow permissions. Findings: items 4–5 above
were fixed. No unresolved critical or high findings remain in the
reviewed code. Known limitations that are not findings: the CIMD
DNS-rebinding limitation and in-memory per-isolate rate limits
(see `docs/SPEC-NOTES.md`); no GitHub Environment protection rule is
configured for the deploy workflow (manual `workflow_dispatch` is
the only gate — see `docs/OPERATIONS.md`).

## Workflow files changed locally (browser fallback required)

The GitHub connector returns 403 for `.github/workflows/**` files,
so these two files are prepared locally and must be pushed via the
browser/GitHub web UI by the parent, with the exact diffs verified
afterwards:

- `.github/workflows/ci.yml` (added in M0): CI on pull requests and
  pushes to `main` — checkout, Node 22, `npm ci`, `npm run check`,
  `npm run compat`. No production secrets are used.
- `.github/workflows/deploy.yml`: `npm install` changed to
  `npm ci`; a D1 `npx wrangler d1 migrations apply telegram-bot-mcp --remote`
  step added before the deploy step (gated on configured secrets);
  the run summary corrected from "Public Telegram Bot MCP deployed /
  No authentication is enabled" to "Telegram Bot MCP deployed / The
  MCP endpoint requires OAuth authorization". The trigger remains
  `workflow_dispatch` only — no push trigger was added.
- `.github/workflows/release.yml`: `npm install` changed to
  `npm ci`; the draft-release notes corrected from the
  public/unauthenticated warning to the OAuth + migrations note.
  No other release behavior changed.

## Not verified — owner-operated

These items were **not** verified in this environment and must not
be claimed as done:

- Real D1 database creation and replacement of the placeholder
  `database_id` in `wrangler.jsonc`.
- Worker secrets set on the real Worker; first-time `/setup`.
- Production deployment (manual `workflow_dispatch` run) and the
  live `/health` and discovery endpoints.
- A real (third-party) MCP client completing discovery and OAuth
  authorization; handler-level compat checks are not a substitute.
- Real Telegram delivery, real webhook delivery and deduplication
  against the live Bot API, and real bot identity retrieval.
- Dashboard revocation against a live deployment (verified only
  handler-level).
- Deploy gating on the live repository (trigger inspection only).
- Owner recovery against a live deployment.
- `npm audit` (blocked by registry policy; see above).
- Backup/restore of the D1 database.
- No Workerd (`miniflare`) run was performed; compatibility was
  verified handler-level with `node:sqlite` plus a wrangler
  dry-run. The `wrangler.jsonc` D1 binding and the dry-run output
  are the Workerd-adjacent evidence.

## Free-tier statement

The implementation uses only Cloudflare Workers (free tier) and D1
(free tier). No paid binding, paid feature, or credit-card-gated
capability was introduced. See `docs/OPERATIONS.md`.
