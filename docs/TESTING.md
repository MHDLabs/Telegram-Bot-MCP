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

## Current automated evidence — 31 December 2026

The current main head reviewed for this documentation update is `542c39b1a2dd620ca7a4c2fd7f3c4a57bb58c154`.

- [Main CI run 52981571310](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571310): Node.js 24 job passed; **194 unit tests passed, 0 failed**; **33 compatibility checks passed, 0 failed**; Gitleaks 8.30.0 reported no findings; `npm audit --audit-level=high` passed.
- [Deploy Platform run 52981571268](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571268): Deployer Worker deployment, Deployer health/release smoke test and GitHub Pages publication passed.
- [v2.3.1 Build Release run 52981707419](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707419): tag/version validation, test/security gates, Worker bundle build and release asset upload passed.
- [v2.3.1 CI run 52981707439](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707439): 194 unit tests and 33 compatibility checks passed.

The separate `Push on main` workflow run 52981571362 had the JavaScript/TypeScript CodeQL job cancelled while the Actions analysis job passed. This did not fail the CI or Deploy Platform runs above.

## Owner-reported live verification

The repository owner confirmed successful live tests against real services for:
- Fresh installation of a Worker and D1 database in a Cloudflare account.
- Force Deploy over an existing installation.
- Delete-and-fresh-install through the installer's confirmation flow.
- Interaction with the Telegram admin's Update Center (`🔄 آپدیت‌ها`).

These results are recorded as owner-reported evidence, not as tests independently replayed by this document's author. The reported Force Deploy and delete/reinstall tests cover the standard fixed-name installation (`telegram-bot-mcp`). Do not generalize them to custom D1 names, shared D1 resources or custom Cron schedules without separate tests.

The owner also confirmed that the Update Center interaction works in Telegram. This statement does not claim that scheduled auto-update, every manual OTA failure mode, Cloudflare rollback or schema rollback has been exhaustively exercised.

## Verification boundaries and remaining tests

The installer's final `verify` step checks the Worker `/health` response and Telegram webhook URL. The Worker `/health` handler reports the application's schema constant; it does not execute pending D1 migrations or inspect the live `_migrations` table. D1 migrations run when a D1-backed route or scheduled handler invokes `applyMigrations`.

The current Force Deploy path preserves an existing Worker's bindings, but the installer database step resolves D1 by the fixed name. Test any installation with a differently named D1 database or nonstandard binding separately. The installer's Cron step writes the project's three schedules as a set and should not be assumed to preserve arbitrary custom schedules. Delete-and-fresh-install permanently removes the fixed-name Worker and D1; it is not a reversible operation.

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