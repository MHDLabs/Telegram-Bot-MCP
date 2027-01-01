# Verification evidence

## v2.3.2 D1/Deployer safety fixes — prepared 1 January 2027

These changes were developed on branch `fix/deployer-d1-cron-verify-20261231` (code commit `193d3cdf47bb3613705c9e8be0f54ac3a3756971`, branch head `21cd09519e6451d3d94e27cf77ebe333b2281f73` before release preparation) and prepared as release v2.3.2. They are not part of the published v2.3.1 release. Automated CI evidence below is for the fix branch; it is not, by itself, live disposable-account integration evidence for every guard.

- [GitHub Actions CI run 53001045937](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/53001045937) passed for the code-bearing fix commit.
- [Documentation-sync CI run 53000379038](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/53000379038) passed for final branch HEAD `5b6728c8685a58e2dcff7c71ab0b0a27c56125de`, including the updated docs.
- Unit suite: **210 passed, 0 failed**.
- Worker/MCP compatibility: **33 passed, 0 failed**.
- Gitleaks reported no leaks.
- `npm audit --audit-level=high` reported **0 vulnerabilities**.
- New automated tests cover Force Deploy using the actual bound D1 UUID, same-name decoy rejection, refusal to reuse a D1 already bound to another Worker, custom Cron preservation, safe partial-delete retries, the Free-plan scan cap, non-default Worker-environment refusal and the protected migration-registry Verify endpoint.

### Fixes included in that branch

- Force Deploy identifies the existing Worker's actual D1 binding and reuses the same D1 UUID during upload; it no longer trusts a same-name D1 in place of the bound database.
- A fresh installation that finds a same-name D1 checks whether another Worker already uses it before reusing it.
- Delete-and-fresh-install validates the bound D1 identity and other Worker references before the first DELETE. Shared, ambiguous or unverifiable databases stop the operation without deleting a Worker or database.
- D1 reference scanning is limited to 40 other Workers so the request stays within the Workers Free external-subrequest budget. Accounts above that limit, and non-default environments whose D1 bindings cannot be inspected, fail closed.
- Cron updates merge/deduplicate the three project schedules with existing custom schedules.
- Installer Verify calls a new secret-protected Worker route that applies and checks actual D1 migrations.
- Worker/Deployer version reporting is synchronized at 2.3.2 in the release-preparation commit, with a regression test asserting package, lockfile, `APP_VERSION`, `DEPLOYER_VERSION` and `SERVICE_VERSION` agree.

### Release/deployment dependency

The new Deployer Verify step requires `POST /internal/verify-installation` in the user Worker bundle. That endpoint is not present in the published v2.3.1 bundle. **Publish the compatible v2.3.2 Worker release before deploying the updated Deployer** (merge to `main` triggers the Deployer/Pages deployment).

## Current release and self-service verification — 31 December 2026

### Published release and source
- Latest stable release: [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1), published 31 December 2026.
- The release contains `worker.js`, `manifest.json` and `worker.js.sha256`; the tag is immutable.
- Current `main` head reviewed for this documentation update: `542c39b1a2dd620ca7a4c2fd7f3c4a57bb58c154`.
- Current application source exposes **40 typed MCP tools** and D1 schema version **12** (migration 0012 adds `update_state`).

### Automated GitHub Actions evidence
- [Main CI run 52981571310](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571310) passed on the current main head: **194 unit tests passed, 0 failed**; **33 Worker/MCP compatibility checks passed, 0 failed**; Gitleaks 8.30.0 and `npm audit --audit-level=high` passed.
- [Deploy Platform run 52981571268](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981571268) passed. The Deployer Worker deployment and smoke test succeeded, and the GitHub Pages publication job reported success.
- [v2.3.1 Build Release run 52981707419](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707419) passed, including tag/package/changelog validation, test/security gates, Worker bundle creation and release asset upload.
- [v2.3.1 CI run 52981707439](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52981707439) passed with the same 194 unit tests and 33 compatibility checks.
- The separate `Push on main` workflow run had its JavaScript/TypeScript CodeQL job cancelled while the Actions analysis job succeeded. This did not cancel or fail the Deploy Platform or CI runs above.

### Deployed endpoints
- Installer: [https://mhdlabs.github.io/Telegram-Bot-MCP/](https://mhdlabs.github.io/Telegram-Bot-MCP/)
- Central Deployer: [https://telegram-bot-mcp-deployer.mhdlab.workers.dev](https://telegram-bot-mcp-deployer.mhdlab.workers.dev)
- Deployer health: [`/health`](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/health)
- Deployer release discovery: [`/api/release`](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/api/release)

### Owner-reported live verification
The repository owner confirmed that the following operations were performed against real services and worked:
- A fresh installation created a real Cloudflare Worker and D1 database for a new installation.
- Force Deploy replaced the Worker for an existing installation and retained the existing installation's database/data in the tested scenario.
- Delete-and-fresh-install was exercised: the existing installation was removed through the confirmation flow and a new Worker/D1 installation was created.
- The Telegram admin's Update Center (`🔄 آپدیت‌ها`) was opened and interacted with in a real Telegram bot; the owner confirmed that the tested interaction worked.

These are **owner-reported live results**, not an independently replayed test by the author of this evidence record. They apply to the tested standard-name installation path (`telegram-bot-mcp`). They do not by themselves establish that every custom D1 naming/binding arrangement, every Cron configuration, scheduled auto-update, Worker rollback or the complete 40-tool matrix has been live-tested on v2.3.1.

### Current deployment workflow behavior
- A push to `main` deploys the central Deployer Worker and publishes GitHub Pages.
- The old direct deployment of the maintainer's primary Telegram Bot MCP Worker is manual-only. It requires `workflow_dispatch` with `confirm_legacy=LEGACY`; an ordinary push to `main` does not deploy that Worker.
- `main` remains unprotected by owner preference. No required status-check rule or protected-environment approval gate is claimed.

### Known limitations from source review
- The installer's final `verify` step checks the Worker `/health` response and Telegram webhook URL. The public `/health` handler reports the code's schema constant; it does not itself execute D1 migrations or independently inspect the live `_migrations` table. Migrations run on the first D1-backed application request/cron path.
- The published v2.3.1 Deployer writes the three project Cron schedules as a set; v2.3.2 merges them with existing custom schedules.
- The current UI keeps the standard Worker and fresh-install D1 names. Since v2.3.2 the Deployer uses the actual bound D1 for Force Deploy, prevents reuse of a same-name D1 already attached to another Worker, and protects deletion with UUID/reference checks.
- Account-wide D1 reference scanning is limited to 40 other Workers; larger/incompletely paginated accounts, unreadable Worker settings/bindings and non-default environments with uninspectable bindings fail closed before any DELETE.
- Deployer/Worker version metadata is synchronized at 2.3.2 for this release.
- The broad Cloudflare API token stored as a Worker secret is an explicitly deferred security trade-off. No independent security audit is claimed.

### Remaining assurance work
- Independent security review of OAuth/CIMD, scope boundaries, public Deployer handling, token storage, Worker deployment permissions, archive retention and CI/CD permissions.
- Explicit non-production testing of scheduled auto-update and OTA deployment/rollback behavior, including schema compatibility across code rollback.
- D1 export/restore and application recovery drills on an isolated non-production database. The old backup/restore CLI was intentionally removed; no built-in recovery guarantee is claimed.
- Safe owner transfer/recovery and incident runbooks.
- Expand live tests of the 40-tool surface and third-party MCP interoperability against a dedicated test bot/client.

This file separates released-source facts, automated checks, deployed Worker checks, user-reported live Telegram/MCP tests, recovery drills and security audits. These evidence classes are not interchangeable.

## Release and source state — 20 December 2026

### Published release
- GitHub Release [v2.0.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0) was published on 14 December 2026.
- The immutable `v2.0.0` tag points to `e93689d686550f24181b155a30946a552170b3e1` and shipped 18 MCP tools.
- The older [v1.0.0 release](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v1.0.0) is an unauthenticated prototype. Do not deploy it for public or sensitive access.
- Do not rewrite or move either published tag or its historical release assets.

### Published v2.1.0 release
- GitHub Release [v2.1.0](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.1.0) was published on 20 December 2026. Its tag points to `ee057a90e4739ac9f5a03db9f5dddeacf39f6fc9` and includes the 33-tool release source.
- The immutable [v2.0.0 release](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.0.0) was published on 14 December 2026 and shipped 18 MCP tools.
- The older [v1.0.0 release](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v1.0.0) is an unauthenticated prototype. Do not deploy it for public or sensitive access.
- The `v2.1.0` source contains 33 typed MCP tools and D1 schema version 5, including append-only migration `0005_callback_data.sql` and the message-specific `unpin_message` tool.
- Package, lockfile, Wrangler and MCP server version metadata are aligned to `2.1.0`. The release workflow successfully built and attached `worker.js` and `worker.js.sha256`.
- Do not rewrite, move or replace any published tag or its historical release assets.

## Automated CI and production deployment

For the published `v2.1.0` source commit `ee057a90e4739ac9f5a03db9f5dddeacf39f6fc9` (the CI/deploy runs below executed on its parent release-preparation commit):

- [CI run 50624755355](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50624755355) passed on Node.js 22 and 24.
- Node.js 22 recorded **112 passing unit tests** and **33 passing Worker/MCP compatibility checks**, with zero failures. Node.js 24 also passed its unit and compatibility jobs.
- [Deploy run 50624755379](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/50624755379) completed successfully. Dependency installation, checks, D1 migrations, Worker deployment, Telegram webhook configuration, sanitized runtime diagnostics and deployed smoke tests all passed.
- The deployment run did not discard Telegram updates. The production webhook was later separately exercised by the owner through the MCP connection.

These CI/compatibility tests use Telegram test doubles. The deployed smoke test checks selected public Worker routes, OAuth discovery and anonymous MCP rejection; it does not replace the live protected-tool tests below.

## Rich Messages capability and Premium distinction

- The `send_rich_message` tool calls Telegram's official `sendRichMessage` Bot API method and accepts Telegram Rich HTML, with optional right-to-left layout via `is_rtl`.
- Supported structures include headings, paragraphs, lists, tables, block quotations, collapsible details, formatted code, links, date/time elements, formulas and supported rich buttons. The tool enforces a 32,768 Unicode-code-point content limit.
- The Rich Message Bot API capability does not require the bot owner to purchase a personal Telegram Premium subscription. This must not be advertised as unlocking every Premium-only feature: custom emoji and other separately restricted features remain governed by Telegram's platform rules.
- Browser HTML, CSS and JavaScript are not supported; the tool accepts Telegram Rich HTML, not arbitrary web markup.

## User-reported live OAuth/MCP and Telegram verification

The owner reported successful live tests using connected Claude/Grok MCP clients and the production Telegram bot. The results below are user-reported execution evidence, not tests independently initiated by the documentation author.

### OAuth and client compatibility
- Claude connected successfully to the deployed Worker through OAuth using Client ID Metadata Documents (CIMD).
- The Claude metadata compatibility issue was fixed by tolerating additional non-empty `grant_types` values in the client metadata document. The token endpoint still implements Authorization Code and Refresh Token grants only.
- CIMD was exercised; Dynamic Client Registration (DCR) was not separately verified.
- A complete third-party refresh/revocation lifecycle is not claimed as live-tested solely from the successful connection.

### Live tool execution matrix

Every one of the current 33 tools received at least one live invocation with a successful operation result. `get_chat_info` was called for both a group and a private chat.

| # | Tool | Live result |
|---:|---|---|
| 1 | `get_bot_info` | PASS |
| 2 | `get_webhook_info` | PASS |
| 3 | `get_chat_info` | PASS — group and private chat |
| 4 | `get_chat_member_count` | PASS |
| 5 | `list_observed_chats` | PASS |
| 6 | `search_observed_contacts` | PASS — results returned; name fields had an encoding/display issue (see notes) |
| 7 | `send_message` | PASS |
| 8 | `send_rich_message` | PASS |
| 9 | `send_photo` | PASS — reusable Telegram `file_id` |
| 10 | `send_video` | PASS — reusable Telegram `file_id` |
| 11 | `send_document` | PASS — reusable Telegram `file_id` |
| 12 | `send_location` | PASS |
| 13 | `send_poll` | PASS |
| 14 | `forward_message` | PASS |
| 15 | `send_audio` | PASS — reusable Telegram `file_id` |
| 16 | `send_voice` | PASS — reusable Telegram `file_id` |
| 17 | `send_animation` | PASS — reusable Telegram `file_id` |
| 18 | `send_sticker` | PASS — reusable Telegram `file_id` |
| 19 | `send_media_group` | PASS — two-photo album |
| 20 | `copy_message` | PASS |
| 21 | `edit_message_caption` | PASS |
| 22 | `edit_message_reply_markup` | PASS — inline keyboard changed |
| 23 | `list_observed_callback_queries` | PASS — callback IDs and namespaced payloads returned from D1 |
| 24 | `answer_callback_query` | PASS — fresh callback acknowledged and removed from pending results |
| 25 | `get_file_info` | PASS for a photo; Telegram rejected a separate oversized video lookup (see notes) |
| 26 | `download_file` | PASS — photo bytes returned and inspected |
| 27 | `upload_document` | PASS — base64 document uploaded and delivered |
| 28 | `edit_message_text` | PASS |
| 29 | `delete_message` | PASS |
| 30 | `pin_message` | PASS after the bot received the group's required pin permission |
| 31 | `unpin_message` | PASS — live-tested on the deployed Worker |
| 32 | `set_webhook` | PASS |
| 33 | `delete_webhook` | PASS — webhook was subsequently restored and verified |

### Focused live verification details
- **Callback persistence:** the callback-query D1 schema mismatch was fixed with migration 0005. A new `mcp:` callback payload was captured with its callback ID, chat/user/message metadata and timestamp.
- **Callback acknowledgement:** an old callback ID first timed out, as expected for Telegram's short callback-answer window. A newly generated callback was immediately acknowledged successfully. A subsequent pending-query listing no longer contained the acknowledged ID.
- **Message lifecycle:** a test message was sent to the group, pinned, unpinned with the new `unpin_message` tool, and deleted. The owner confirmed no other pinned messages were changed.
- **Webhook lifecycle:** `delete_webhook` succeeded with `drop_pending_updates: false`; `set_webhook` restored the production URL with `message` and `callback_query`; `get_webhook_info` then confirmed `has_url: true`, both allowed updates, zero pending updates and no last error.
- **File transfer:** `get_file_info` returned metadata for a photo of 157,105 bytes. `download_file` returned the matching byte length; the client inspected the downloaded bytes and identified a JPEG/JFIF header. `upload_document` sent a small text document. The Base64 payload itself is intentionally not copied into this evidence file.

## Known observations and limits

- `search_observed_contacts` found the requested user record, but `first_name` and `last_name` appeared as garbled characters in the returned result. The search operation worked; the character-encoding/data-quality issue remains open.
- Telegram returned `Bad Request: file is too big` for `get_file_info` on a separate large video. The same tool succeeded for a photo. This is an upstream Telegram `getFile` limit, not evidence that ordinary photo metadata lookup is broken.
- The first `pin_message` attempt was rejected because the bot lacked the group's pin permission. After the required admin right was granted, pinning succeeded. Pin operations remain dependent on Telegram chat permissions.
- Callback answers must be sent promptly. A stale callback ID timed out; a fresh callback ID succeeded.
- CIMD compatibility was verified with Claude; DCR was not independently tested.
- The live results do not constitute a security audit, backup/restore drill, production rollback drill, branch-protection check or complete live OAuth refresh/revocation lifecycle test.

## Remaining verification work recorded for the v2.1.0 baseline (historical)

- **Recovery:** verify D1 export/backup and restore on an isolated non-production database; verify Worker rollback and migration compatibility.
- **Security assurance:** the feature-branch dependency audit passed on implementation SHA `d20bc1a` with zero reported vulnerabilities. Gitleaks 8.30.0 scanned the current tree and fetched Git history with no leaks found; the broader security review of OAuth, MCP, Telegram, webhook, HTTP, data retention and CI/CD remains outstanding.
- **Production governance:** verify branch protection and production approval gates. The current workflow deploys on pushes to `main`; do not claim a production approval gate is enabled.
- **Reliability:** define and test operation-specific retry behavior without duplicate non-idempotent sends; complete admin transfer/recovery and incident runbooks.

## Scope and operational limits

The deployment is designed for one owner, one bot, Cloudflare Workers and D1. Cloudflare usage limits still apply even where the architecture uses Free-plan products. The project does not provide complete Telegram chat history, a global directory of all users/groups, or visibility into updates Telegram does not deliver. Poll-vote collection is not exposed as an MCP tool.

## Feature branch recovery implementation CI — 29 December 2026

The following evidence applies only to `feat/message-archive-review-ui` at implementation commit `01bb5ec8aac3f72847b736414e8802310895fb93`; it does not change or extend the published `v2.1.0` release.

- [GitHub Actions CI run 52527123093](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52527123093) completed successfully on Node.js `24.24.0` and npm `11.21.3`.
- `npm ci --no-audit --no-fund` completed successfully.
- `npm run check` completed syntax checks and the unit suite: **150 passed, 0 failed, 0 skipped**.
- `npm run compat` completed: **33 passed, 0 failed**.
- The recovery-tool tests use a mocked Wrangler runner and temporary filesystem fixtures. They cover confirmation gates, source/target identity checks, migration sequence, private backup paths and file modes, manifest/checksum integrity, row-count/schema verification, and fail-closed behavior for non-empty or mismatched restore targets.
- No live Cloudflare D1 export/import, isolated D1 restore, restored-Worker application smoke test, production operation, Telegram live send, Worker rollback or deployment was performed. These remain separate verification gates.


## Feature branch implementation CI — 29 December 2026

This evidence applies to `feat/message-archive-review-ui` at commit
`d20bc1ac7342a5ead383a81daf5b235bc2dbff86`. It is implementation-branch
evidence only; it does not change the published `v2.1.0` release or prove
that these changes are deployed.

- [GitHub Actions CI run 52549790798](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52549790798) completed successfully for this exact SHA.
- The workflow used the Node.js 24 line and completed dependency installation with `npm ci --no-audit --no-fund`.
- `npm audit --audit-level=high` completed successfully and reported **0 vulnerabilities**.
- `npm run check` completed syntax checks and the unit suite: **167 passed, 0 failed, 0 skipped**.
- `npm run compat` completed: **33 passed, 0 failed**.
- New branch-only tests cover archived-message current-state reads, historical `file_id` lookups, previous revisions, Telegram/observed-username resolution, public-channel pagination, HTML parsing, redirect rejection, network/HTTP failures and the 1 MiB preview-response bound.
- `list_public_channel_posts` now accepts an injected Fetch function through the normal MCP tool execution path so its network behavior can be tested without contacting Telegram.

All tests above use test fixtures, a SQLite-backed D1 adapter and stubbed network calls. **No live Telegram API call, real Cloudflare D1 operation, Worker deployment, production smoke test or rollback was performed for this feature-branch run.** Live integration and recovery testing are explicitly deferred until after merge and require separate authorization. Gitleaks scanning passed with no leaks found; the broader security review remains outstanding.

## Feature-branch hardening CI — 29 December 2026

This evidence applies to `feat/message-archive-review-ui` at commit `6f39e548844e3447ca6adc8d41eea1b26fd62b`.

- [GitHub Actions run 52579770235](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52579770235) completed successfully.
- Node.js 24 unit suite: **174 passed, 0 failed**.
- MCP/Worker compatibility suite: **33 passed, 0 failed**.
- `npm audit --audit-level=high`: **0 vulnerabilities**.
- Gitleaks 8.30.0 scanned the fetched Git history: **no leaks found**.
- Tests use fixtures, SQLite-backed D1 and stubbed network calls. No live Telegram call, real Cloudflare D1 operation, production deployment, restore or rollback was performed.

## Feature-branch processing and callback archive CI — 29 December 2026

This evidence applies to `feat/message-archive-review-ui` at commit `8b10b4a3a7b8ce256bf9727240c38128ca9f06eb`.

- [GitHub Actions push run 52580381552](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52580381552) completed successfully.
- Node.js 24 unit suite: **175 passed, 0 failed**.
- MCP/Worker compatibility suite: **33 passed, 0 failed**.
- `npm audit --audit-level=high`: **0 vulnerabilities**.
- Gitleaks 8.30.0 scanned the fetched Git history: **no leaks found**.
- New regression coverage verifies active processing reviews survive general retention cleanup and are reclaimed only after the 30-minute lease; a real webhook-ingested message retains the complete inline keyboard including `callback_data`.
- Tests use fixtures, SQLite-backed D1 and stubbed network calls. No live Telegram, real Cloudflare D1 operation, production deployment, restore or rollback was performed.


## Feature-branch code-head CI and repository-governance evidence — 30 December 2026

This code-test evidence applies to `feat/message-archive-review-ui` at code-bearing HEAD
`e987256376314dd2f732c0a318b30e5199d5e019`, immediately before the documentation-only synchronization commit `1c754f108fa21682ae5fb6f496d2c0bd375ee46a`. It is pre-merge CI and repository-governance evidence only; it does not change the published `v2.1.0` release or prove production deployment.

- [Push CI run 52609283506](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52609283506) and [Pull Request CI run 52609295482](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52609295482) both completed successfully for this exact HEAD.
- Each run completed the `Node.js 24 / unit + compatibility` job. Syntax/unit tests reported **186 passed, 0 failed**; MCP/Worker compatibility reported **33 passed, 0 failed**.
- `npm audit --audit-level=high` reported **0 vulnerabilities**. Gitleaks 8.30.0 scanned the fetched Git history and reported **no leaks found**.
- The unit suite includes the regression test `browser review token only queues a request; only the registered Telegram admin callback can execute it`. Browser possession of the review token can queue a decision request, but cannot itself finalize the operation.
- These are automated CI results using test fixtures, a SQLite-backed D1 adapter and stubbed Telegram/network calls. No live Telegram API operation, real D1 export/restore, production Worker test, production deployment, production smoke test or Worker rollback was performed for these runs. The broader independent security review remains open.

### Current main-branch protection status — 31 December 2026

A read-only GitHub lookup on 31 December 2026 confirmed that `main` is unprotected and required status checks are disabled. This matches the owner's preference not to require branch protection. Current workflow behavior is different from the earlier legacy deployment: a push to `main` runs CI plus the Deploy Platform workflow, which deploys the central Deployer Worker and publishes GitHub Pages. The direct production deployment of the maintainer's primary Telegram Bot MCP Worker is now manual-only through `workflow_dispatch` with `confirm_legacy=LEGACY`. No protected-environment approval gate is claimed. Earlier comments in this file that describe a push to `main` automatically deploying the primary Worker are historical and superseded by the current workflow.

## Documentation-sync commit CI — 30 December 2026

The documentation-only synchronization commit is `1c754f108fa21682ae5fb6f496d2c0bd375ee46a`.

- [Push CI run 52698495194](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52698495194) and [Pull Request CI run 52698500866](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52698500866) both completed successfully for this exact commit.
- Both `Node.js 24 / unit + compatibility` jobs reported **186 unit tests passed, 0 failed** and **33 MCP/Worker compatibility checks passed, 0 failed**.
- `npm audit --audit-level=high` found **0 vulnerabilities**. Gitleaks 8.30.0 scanned the fetched Git history and reported **no leaks found**.
- The browser-review approval-boundary regression test passed in both runs.
- These CI runs verify the documentation-sync commit with the same test suite and stubs; they do not prove live Telegram, real D1 export/restore, production Worker behavior, deployment, rollback or an independent security audit.

## Direct-send corrective branch — 30 December 2026

The owner authorized `fix/remove-browser-message-review` to remove browser-based message review and send approval. The corrective implementation executes outbound MCP sends and edits directly, while retaining edit `confirm: true`, pre-edit snapshots, the 30-day message archive, OAuth admin approvals, and destructive/admin confirmation gates. Migrations 0007, 0010 and 0011 remain unchanged as legacy-compatible schema. Follow-up fixes also serialize poll options as Telegram `InputPollOption` objects, apply a shared weighted 30-unit/60-second send limit per OAuth grant, and expose machine-readable `delivery_status` values so uncertain sends are not blindly retried. Push CI run [52723909890](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52723909890) and PR CI run [52723918613](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52723918613) both passed on `109669ead2991264657a9607d46cbce3ac3a6419`: 175 unit tests, 33 MCP/Worker compatibility checks, zero npm audit vulnerabilities and no Gitleaks findings. These runs use stubs and fixtures; they do not prove live Telegram, real Cloudflare D1 or production Worker behavior.

## v2.2.0 source-candidate automated CI — 31 December 2026

The candidate branch is release/v2.2.0. Its first code commit ae319a64329c376cd5fc84aee75abedb5c5991e7 failed before unit tests because npm audit found high-severity advisories in the locked ws 8.23.1 dependency. The candidate added an npm override and lockfile entry for patched ws 8.23.4.

Push CI run [52941010672](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52941010672) passed on commit 0984457920649ff8600faf4cc285bfe61f293dc5 on Node.js 24:
- 180 unit tests passed, 0 failed.
- 33 Worker/MCP compatibility checks passed, 0 failed.
- The compatibility suite confirmed tools/list returns 40 tools.
- Gitleaks 8.30.0 scanned fetched Git history and reported no leaks.
- npm audit --audit-level=high passed after the patched ws override.

The tests use fixtures, a SQLite-backed D1 adapter and Telegram/network stubs. This run does not prove live Telegram behavior, third-party OAuth interoperability, real Cloudflare D1 state, production deployment or an independent security audit. The later documentation/deletion commit must receive its own passing CI result before PR creation.

## Final v2.2.0 candidate CI after documentation and approved cleanup — 31 December 2026

Final branch head at the time of this verification: `release/v2.2.0`, commit `9d598f9547daed892bdcd15cc625f88b1759172b`.

- [GitHub Actions Push CI run 52942309571](https://github.com/MHDLabs/Telegram-Bot-MCP/actions/runs/52942309571) completed successfully.
- Gitleaks 8.30.0 scanned the fetched Git history and reported no leaks.
- `npm audit --audit-level=high` passed.
- Unit tests: 165 passed, 0 failed.
- Worker/MCP compatibility: 33 passed, 0 failed.
- Compatibility output confirmed `tools/list` returns 40 tools.

The preceding candidate commit `0984457920649ff8600faf4cc285bfe61f293dc5` passed run `52941010672` with 180 unit tests before the approved D1 recovery CLI and its 15-test suite were removed. The final 165-test count is after that removal.

The final CI run uses the repository test harness, SQLite-backed D1 and stubbed Telegram/network calls. It does not prove live Telegram behavior, third-party MCP client interoperability, real Cloudflare D1 state, production deployment, production smoke behavior or an independent security audit. No production database, Worker or live Telegram chat was changed by this branch work.
