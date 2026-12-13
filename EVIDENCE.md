# Evidence

Verification record for Telegram Bot MCP. This file separates automated checks, deployment observations and outstanding live verification.

## Current source state

The M0–M7 implementation is on `main`. The current source includes owner authentication, OAuth authorization, a protected MCP endpoint, 18 typed Telegram tools, webhook ingestion, D1 persistence and an owner dashboard.

The only published release remains **v1.0.0**, an older unauthenticated messaging prototype. It is not equivalent to the current source and must not be used for public or sensitive access.

Last source revision covered by the recorded cross-version checks: `791576a0219ba198a436d94221ee101066a76081` (13 December 2026). The documentation-only follow-up `080af78b522da101d6df00a45a541016bcf50590` also passed CI in run [49140343943](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/49140343943).

## Automated verification

GitHub Actions run [49140178065](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/49140178065) passed on the code revision above.

| Check | Node.js 22 | Node.js 24 |
| --- | ---: | ---: |
| `npm run check` / `node --test` | 83 passed, 0 failed | 83 passed, 0 failed |
| `npm run compat` | 23 passed, 0 failed | 23 passed, 0 failed |
| Wrangler configuration regression tests | Passed | Passed |

The configuration tests assert that `nodejs_compat` remains enabled, the compatibility date is sufficiently recent, source maps are uploaded, and the D1 binding and Worker entry point remain configured.

The compatibility suite exercises the Worker fetch handler and MCP JSON-RPC HTTP transport using a SQLite-backed D1 test adapter and a stubbed Telegram API. It is not a Workerd deployment test, a real Telegram Bot API test or a third-party MCP client test.

## Production 1101 incident — 13 December 2026

GitHub Actions deployment run [49138888861](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/49138888861) deployed commit `f864c63ffc855b635262c77a44c338367e905f43` at 17:12 UTC.

- Worker: `https://telegram-bot-mcp.mahdi-ai-chat-bot-project.workers.dev`
- Cloudflare Version ID: `8f191733-0c20-4fcc-b8a4-4a1a598f0d67`
- The deployment log lists the `DB` D1 binding and `TELEGRAM_BOT_TOKEN` secret.
- Wrangler reported that there were no pending D1 migrations.
- The owner subsequently reported Error 1101 on the Worker root at 17:16:35 UTC (Ray ID `a6969e122e07d9ce`).

### Finding and correction

The deployed `wrangler.jsonc` did not enable `nodejs_compat`, while the project imports `createMcpHandler` from `agents/mcp/server` and depends on `agents@0.35.1`.

Cloudflare's Agents documentation says the Agents SDK requires the `nodejs_compat` compatibility flag. This is the strongest identified explanation for the runtime exception. The deployment logs available during this review did not include the Worker invocation stack, so the exact exception has not been independently confirmed from Cloudflare runtime logs.

The configuration was corrected on `main`:
- Enable `compatibility_flags: ["nodejs_compat"]`.
- Enable Worker source-map upload for better production stack traces.
- Add a regression test that fails if the compatibility flag is removed.
- Add a post-deploy smoke check for health, root redirect, D1-backed setup, OAuth discovery and the anonymous MCP challenge.

A follow-up commit renamed the smoke script to keep Node's automatic test discovery from executing a live-deployment script during unit tests.

The automatic deployment workflow is now configured to run on every push to `main`; it also retains manual `workflow_dispatch` redeploys. Each deployment run executes `npm run check`, `npm run compat`, D1 migrations, the Worker deploy and live smoke checks. The commit that introduces this trigger should itself start a production deployment. Verify that run and its smoke-test result before treating the 1101 incident as resolved.

## Remaining owner-operated verification

- Confirm the automatic deployment run triggered by this change completed and its post-deploy smoke test passed.
- Inspect `wrangler tail` / Workers Logs if Error 1101 persists; the invocation exception stack is needed to confirm any remaining runtime issue.
- Complete OAuth authorization using a real third-party MCP client against the deployed Worker.
- Verify bot identity, webhook delivery and outbound messages against a real Telegram bot.
- Test D1 export, restore and rollback on a non-production database.
- Run `npm audit` from a network that permits the npm audit endpoint. A previous attempt in the restricted build environment returned HTTP 403 `policy_denied`; this is not a passing audit.
- Protect `main` with required pull-request reviews and CI checks if direct pushes should not deploy without review. No GitHub Environment approval gate is configured.

## Scope and limits

The deployment is designed for Cloudflare Workers and D1 free-tier resources, subject to Cloudflare's published usage limits. No unlimited-free-operation guarantee is made.

The implementation does not claim complete Telegram chat history or a complete member directory. See [Specification notes](docs/SPEC-NOTES.md) and [Operations](docs/OPERATIONS.md).
