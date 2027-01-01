# Testing

## Requirements

- Use Node.js 24 for repository tooling and CI.
- Run builds and tests for owner-directed work through GitHub Actions; do not use the repository owner's private Arch Linux machine.
- Record the exact commit SHA, workflow run, test counts and limitations.
- Never treat stubbed tests as proof of live Telegram, production D1 or production Worker behavior.
- Keep owner-reported live results separate from independently retrieved Actions and deployment evidence.

## Automated test layers

### Syntax and unit tests

`npm run check` performs syntax checks and runs the Node test suite. The suite covers validation, OAuth state/token behavior, scope enforcement, Telegram request mapping, archive persistence, pre-edit snapshots, bot administration, webhook handling, the Deployer and OTA behavior.

### Worker/MCP compatibility checks

`npm run compat` exercises the Worker HTTP handler, OAuth discovery, client registration, Telegram approval/denial, token exchange, MCP initialization, the 40-tool list, direct send behavior, scope enforcement and webhook validation using a SQLite-backed D1 test adapter and stubbed Telegram/network calls.

### Deployment smoke checks

The Deploy Platform workflow deploys the Deployer Worker, then checks its `/health` endpoint and release discovery. It also publishes the installer to GitHub Pages. These checks verify the central Deployer and static installer deployment; they do not perform a new user installation or invoke every protected Telegram tool.

The legacy direct deployment workflow is manual-only and requires `workflow_dispatch` with `confirm_legacy=LEGACY`. A normal push to `main` does not deploy the maintainer's primary Worker.

## Current main-branch automated evidence — 31 December 2026

The current main head reviewed for this documentation update is `542c39b1a2dd620ca7a4c2fd7f3c4a57bb58c154`.

- [Main CI run 52981571310](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571310): Node.js 24 job passed; **194 unit tests passed, 0 failed**; **33 compatibility checks passed, 0 failed**; Gitleaks 8.30.0 reported no findings; `npm audit --audit-level=high` passed.
- [Deploy Platform run 52981571268](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571268): Deployer Worker deployment, Deployer health/release smoke test and GitHub Pages publication passed.
- [v2.3.1 Build Release run 52981707419](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707419): tag/version validation, test/security gates, Worker bundle build and release asset upload passed.
- [v2.3.1 CI run 52981707439](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707439): 194 unit tests and 33 compatibility checks passed.

The separate `Push on main` workflow run 52981571362 had the JavaScript/TypeScript CodeQL job cancelled while the Actions analysis job passed. This did not fail the CI or Deploy Platform runs above.

## Unreleased Deployer safety fixes — fix branch

Fix branch: `fix/deployer-d1-cron-verify-20261231`, code commit `193d3cdf47bb3613705c9e8be0f54ac3a3756971`.

- [CI run 53001045937](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/53001045937) passed.
- **210 unit tests passed, 0 failed.**
- **33 Worker/MCP compatibility checks passed, 0 failed.**
- Gitleaks scanned fetched Git history and reported no leaks.
- `npm audit --audit-level=high` reported **0 vulnerabilities**.
- New unit tests cover actual D1 binding selection, same-name decoy rejection, refusal to reuse a D1 already bound to another Worker, custom Cron preservation, safe partial-delete retries, Free-plan scan-budget refusal, non-default Worker-environment fail-closed handling and actual migration-registry verification.

These results apply to the fix branch only. They do not prove deployment or live Cloudflare/D1 behavior. The new Deployer Verify step requires a Worker release containing `/internal/verify-installation`; the published v2.3.1 bundle does not contain this endpoint. Publish that Worker release before deploying the updated Deployer.

## Owner-reported live verification

The repository owner confirmed successful live tests against real services for:
- Fresh installation of a Worker and D1 database in a Cloudflare account.
- Force Deploy over an existing installation.
- Delete-and-fresh-install through the installer's confirmation flow.
- Interaction with the Telegram admin's Update Center (`🔄 آپدیت‌ها`).

These results are recorded as owner-reported evidence, not as tests independently replayed by this document's author. The reported Force Deploy and delete/reinstall tests cover the standard fixed-name installation (`telegram-bot-mcp`). Do not generalize them to custom D1 names, shared D1 resources or custom Cron schedules without separate tests.

The owner also confirmed that the Update Center interaction works in Telegram. This statement does not claim that scheduled auto-update, every manual OTA failure mode, Cloudflare rollback or schema rollback has been exhaustively exercised.

## Verification boundaries and remaining tests

The public Worker `/health` handler still reports the application's schema constant and does not itself run migrations. The fix branch adds a secret-protected `/internal/verify-installation` endpoint that applies migrations and checks the real `_migrations` registry; the Deployer calls it during `verify`. This route is not in the published v2.3.1 bundle, so the compatible Worker release must be published before the Deployer update is deployed.

The fix branch resolves the existing Worker's actual D1 binding by UUID during Force Deploy, rejects a same-name decoy, and checks D1 sharing before reusing an unbound same-name database. Delete checks the D1 identity and whether another Worker uses it before any DELETE. This safety scan is limited to 40 other Workers to remain under the Free-plan subrequest budget; larger accounts fail closed. If Cloudflare lists a non-default Worker environment whose D1 binding cannot be inspected safely, reuse/delete also fail closed. The Cron step reads and merges existing schedules with the project's three schedules. These are CI-tested branch changes, not yet live-tested or deployed.

Still open:
- Full live execution matrix for all 40 tools through supported third-party MCP clients.
- Scheduled auto-update and manual OTA apply on a dedicated non-production Worker.
- OTA failure, retry and Worker rollback behavior, including D1 schema compatibility after code rollback.
- Actual D1 migration-registry and data-integrity checks on fresh and existing non-production databases.
- D1 export/restore and restored-Worker application drills. The removed backup/restore CLI is not an available feature.
- Independent security review of OAuth, token handling, Deployer, CI/CD and data retention.
- Safe owner transfer/recovery and incident procedures.

Live operations must use an exact approved test destination. Do not send to a real user, group or channel without explicit authorization. Do not mutate production D1 or perform Worker rollback as part of routine CI.

## Release workflow

The release workflow validates the tag against package/lockfile versions and the changelog, runs security and test gates, builds the single-file Worker bundle and creates/updates the matching release assets: `worker.js`, `manifest.json` and `worker.js.sha256`. The workflow can create a draft release when needed; publication remains a separate release action. Published tags and assets must never be rewritten.