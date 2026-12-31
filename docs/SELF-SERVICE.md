# Self-Service Platform

This document describes the deployed self-service platform and the additional safety/verification fixes prepared on the `fix/deployer-d1-cron-verify-20261231` branch.

> [!IMPORTANT]
> The latest stable release remains [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1) (40 typed MCP tools, D1 schema version 12). The live endpoints are [the installer](https://mhdlabs.github.io/Telegram-Bot-MCP/) and [the Deployer](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/). The owner has confirmed live tests for fresh Worker/D1 installation, Force Deploy, delete-and-fresh-install, and Telegram Update Center interaction. New D1 identity, Cron-preservation and migration-verification fixes are implemented and CI-tested on a separate branch, but are **not deployed or included in v2.3.1**. They require a new Worker release containing `/internal/verify-installation` before the updated central Deployer is deployed. See [EVIDENCE.md](../EVIDENCE.md).

## Goals and constraints

- Each user runs an **independent installation**: one owner, one Telegram bot, one Cloudflare Worker and one D1 database, in the user's own Cloudflare account. This is not a multi-tenant SaaS product; the central components never host user bots or user data.
- **Free tier only:** Cloudflare Workers + D1. No Queues, Durable Objects, KV, R2 or paid Cloudflare features are required. Cloudflare free-plan usage limits still apply.
- Installation and updates must not require the user to fork the repository, run GitHub Actions, or run Wrangler.
- Existing installations can use **Force Deploy** to replace the Worker while retaining the D1 database actually bound to that Worker. The branch-only fix also rejects ambiguous or missing bindings and same-name decoy databases. A separate **Delete and fresh install** option is destructive and must verify the exact D1 identity and ensure no other Worker uses it before deleting.
- Updates must be verifiable: a release is only applied after its manifest and bundle checksum verify.

## Architecture

```text
                        ┌────────────────────────────────────────────┐
                        │  GitHub: MHDLabs/Telegram-Bot-MCP          │
                        │  - Releases: manifest.json + worker.js     │
                        │    (+ SHA-256 checksum)                   │
                        │  - GitHub Pages: installer site (site/)    │
                        └───────┬──────────────────────┬─────────────┘
                                │ serves installer     │ release assets
                                ▼                      │
┌──────────────┐   HTTPS   ┌─────────────────────┐     │
│ User browser │ ────────► │ Installer page      │     │
│              │           │ (static, site/)     │     │
└──────┬───────┘           └──────────┬──────────┘     │
       │ enters Cloudflare            │ POST /api/step │
       │ + Telegram credentials       │ (one step/call)│
       │                              ▼                │
       │                   ┌─────────────────────┐     │
       │                   │ Deployer Worker     │     │
       │                   │ (deployer/,         │     │
       │                   │  telegram-bot-mcp-  │     │
       │                   │  deployer)          │     │
       │                   │ STATELESS: stores   │     │
       │                   │ and logs nothing    │     │
       │                   └──────────┬──────────┘     │
       │                              │ Cloudflare +   │
       │                              │ Telegram APIs, │
       │                              │ using the      │
       │                              │ user's own     │
       │                              │ credentials    │
       │                              ▼                │
       │                   ┌─────────────────────┐     │
       └──── Telegram ───► │ User Worker         │ ◄───┘
                           │ (independent, in    │  OTA check every 6h
                           │  the user's account)│  against GitHub
                           │  + D1 database      │  Releases
                           └─────────────────────┘
```

### Components

| Component | Location | Role |
| --- | --- | --- |
| Installer | `site/` (GitHub Pages) | Static page that collects the user's Cloudflare and Telegram credentials in the browser and drives the installation one step at a time. |
| Deployer Worker | `deployer/` (`telegram-bot-mcp-deployer`) | Stateless central Worker that executes exactly one installation step per request against the Cloudflare and Telegram APIs, using credentials supplied with that request. |
| User Worker | Deployed from the release `worker.js` bundle | The Telegram Bot MCP server itself: Telegram admin bot, OAuth authorization server, MCP resource server, scheduled maintenance and OTA updater. |
| User D1 database | User's Cloudflare account | OAuth state, Telegram admin identity, observed chats, audit events, the bounded 30-day message archive and OTA `update_state`. |
| GitHub Releases | `MHDLabs/Telegram-Bot-MCP` | Distribution channel for `manifest.json` and `worker.js` (with SHA-256 checksum), consumed by both the installer and the OTA updater. |
| Release manifest builder | `scripts/build-manifest.mjs` | Maintainer tooling that builds `manifest.json` for a release. |

The deployer is deliberately **stateless**: it keeps no database, no sessions and no per-user records. All installation state lives in the user's own Cloudflare account (Worker + D1) and in the installer's page state for the duration of the flow. If the page is closed mid-install, re-running the installer reconciles the installation instead of relying on server-side progress records.

## Installer workflow

The installer UI is Persian and right-to-left (technical terms such as
Cloudflare API Token, Worker, D1 and Webhook Secret stay in English),
styled as dark glass cards; the install section is a terminal window whose
log lines mirror the real step progress. The Cloudflare section is
token-only: a prominent token button opens the Cloudflare API-token page
with the required permission groups prefilled (`workers_scripts` edit,
`d1` edit, `account_settings` read, `user_details` read), and the account
is then detected automatically from the pasted token via
`POST /api/accounts` (below) — the account id is kept only in page memory
and never displayed; an account select appears only when the token reaches
several accounts. The page stores nothing: no history, no `localStorage`,
no cookies. There are no deployment settings and no install/adopt mode
toggle: the Worker name, D1 database name (both `telegram-bot-mcp`) and
auto-update (on) are hardcoded, and there is no separate validate
button — validation runs automatically as the first install step. On
completion it prominently shows the MCP server URL (`<worker>/mcp`, with
a copy button) and the bot as a `https://t.me/` link.

The installer performs the installation as a sequence of discrete steps. Each step is one `POST /api/step` call to the deployer and does real work; there is no dry-run or simulated progress. A step must succeed before the installer advances, and a failed step can be retried without restarting the whole flow.

| # | Step | What it does |
| --- | --- | --- |
| 1 | `validate` | Validates the supplied Cloudflare credentials (account and API token) and Telegram bot token, and detects whether a Worker or D1 database named `telegram-bot-mcp` already exists (returned as `existingWorker`/`existingDatabase`), before anything is created or changed. |
| 2 | `database` | Ensures the D1 database for the installation exists in the user's account and records its identity for the following steps. |
| 3 | `release` | Resolves the target release from GitHub Releases and fetches/verifies `manifest.json` and the `worker.js` bundle checksum. |
| 4 | `deploy` | Deploys the verified `worker.js` as the user's Worker with its D1 binding and plain variables. |
| 5 | `secrets` | Writes the Worker secrets (Telegram bot token, webhook secret, Cloudflare API token and account ID). |
| 6 | `cron` | Configures the Worker's cron triggers: `*/15` legacy cleanup, `17 3` daily retention cleanup and `23 */6 * * *` OTA update check. |
| 7 | `webhook` | Registers the Telegram webhook for the deployed Worker URL with its webhook secret. |
| 8 | `verify` | Checks Worker health and the Telegram webhook URL. In the fix branch, it also calls the protected `/internal/verify-installation` route, which applies pending migrations and reads the actual D1 `_migrations` table. This new step requires a Worker release that includes that route. |

After `verify`, the completion card shows the MCP URL and the bot's `t.me` link; the user opens the bot in Telegram and sends `/start` in a private chat. The bot also shows the MCP server URL in its `/start` reply and under the main menu's 🔗 لینک MCP button, derived from the registered webhook URL (or an explicit `WORKER_URL` variable when set). The first private account to start the bot becomes the single admin, unless the optional `TELEGRAM_ADMIN_ID` variable restricts who may claim that role.

**Migration timing:** normal application migrations run when a D1-backed route or scheduled handler calls `applyMigrations`. The public `/health` endpoint reports the source schema constant only. The fix branch adds a separate secret-protected `/internal/verify-installation` endpoint: it runs migrations, reads `_migrations` and verifies that versions 1 through `SCHEMA_VERSION` are present with no unknown versions. This endpoint is part of the new Worker bundle and is not present in the already-published v2.3.1 bundle.

### Automatic existing-installation handling

The installer currently hardcodes both the Worker name and D1 database name to `telegram-bot-mcp`. During `validate`, it checks for resources with those names. If either exists, it pauses before any write and offers three choices:

- **Force deploy (replace Worker, keep D1)** — the fix branch resolves the D1 UUID from the existing Worker's actual binding, fetches that D1 by UUID, and uses the same identity for the deploy metadata. It does not substitute a same-name D1 decoy. Existing bindings and secrets are preserved/inherited during the version upload; the following `secrets` step refreshes the supplied Telegram/Cloudflare secrets and webhook. This supports a differently named D1 when the Worker has one unambiguous database binding. The code fix is not in v2.3.1 yet.
- **Delete and fresh install** — after the UI's two-step confirmation, the fix branch resolves the Worker's bound D1 UUID, verifies the database identity, lists other Workers and checks whether any also bind that D1 before the first deletion. A shared, mismatched or unverifiable D1 causes the operation to stop without deleting either resource. Because the Deployer runs on Workers Free, the reference scan is limited to 40 other Workers; larger accounts fail closed. D1 deletion remains permanent.
- **Cancel** — leaves the existing resources untouched.

When neither resource exists, installation proceeds as a fresh install. A missing Worker (settings endpoint returning 404) is expected and is handled by creating the script before creating its first Worker Version.

The Deployer still accepts an `adopt` API mode for compatibility with existing integrations. The current public installer UI does **not** expose an Install/Adopt mode toggle; its existing-installation choices are Force Deploy, Delete and fresh install, or Cancel.

**Existing-installation edge cases:** the UI still fixes the target Worker name to `telegram-bot-mcp` and the default fresh-install D1 name to `telegram-bot-mcp`. The fix branch uses the actual D1 binding for Force Deploy even when that bound database has a different name. When no Worker exists but a same-name D1 does, it checks that another Worker is not already using the database before reusing it. A same-name decoy, an ambiguous binding, a shared D1 or an API lookup failure stops the affected operation. The reference check also fails closed if Cloudflare reports a non-default Worker environment whose D1 binding cannot be inspected through the available settings endpoint. The Delete UI is disabled when validation detects a direct name/identity conflict; the server repeats the safety checks regardless of the UI.

## Deployer API

The Deployer exposes one step API for installation, replacement and the explicit destructive delete operation, plus a small account lookup used by automatic Cloudflare account detection:

```text
POST /api/step
POST /api/accounts
```

`POST /api/accounts` takes `{ "cloudflareApiToken": "..." }`, calls
`GET https://api.cloudflare.com/client/v4/accounts` with that token, and
returns `{ "ok": true, "accounts": [{ "id": "...", "name": "..." }] }`.
The token is used for that single call only and is never stored, logged or
echoed; a missing token is a 400 validation error and an upstream
Cloudflare failure is a sanitized 502 with the upstream status. CORS is the
same as for `/api/step`.

One call executes **one** real step (`validate`, `database`, `release`, `deploy`, `secrets`, `cron`, `webhook`, `verify` or the separate destructive `delete` step) and returns its result. The installer only calls `delete` after the user completes the two-step Delete and fresh install confirmation. The installer drives the sequence; the deployer does not remember where a given installation left off.

### Request and response contract

- The request identifies the step to run and carries everything that step needs: the user's Cloudflare credentials, the Telegram bot token where relevant, and the installation choices (for example fresh vs. adopt and the target Worker/database identity). Credentials are supplied **per request** by the installer page.
- The response reports whether the step succeeded and returns the non-secret identifiers the installer needs for subsequent steps (for example the database identity, Worker name/URL and target version). Secrets are never echoed back.
- The exact field names are defined by the deployed installer and Deployer source in `site/` and `deployer/`. Treat the source as authoritative when making client integrations.

### Errors

- A failed step returns an error result for that step only; earlier steps are not rolled back, and later steps are not attempted by the Deployer. The `delete` step is destructive and is not a reversible reconciliation step.
- The installer surfaces the failure, and the user can fix the cause (for example an under-scoped token) and retry the same step. Because steps reconcile existing resources rather than assuming a blank account, retrying a step — or re-running the installer — is the supported recovery path.
- Error responses must not contain credential values.

### CORS and statelessness

- The installer is a static GitHub Pages site on a different origin from the Deployer. The Deployer currently returns wildcard CORS (`Access-Control-Allow-Origin: *`) and handles preflight requests. CORS is a browser mechanism, not an authentication boundary: authorization for Cloudflare and Telegram operations comes from the credentials supplied in each request. The Deployer itself is public and stateless.
- The deployer **does not store or log** the credentials it receives, keeps no sessions and holds no user data between requests. The installer page likewise does not persist credentials beyond the flow. The only durable copy of the Cloudflare API token is the Worker secret written into the user's own Worker during the `secrets` step (see the security note below).

## Over-the-air updates (OTA)

Once installed or adopted, the user Worker updates itself from GitHub Releases of `MHDLabs/Telegram-Bot-MCP`. No fork, GitHub Actions run or Wrangler command is involved.

### Update check

- A cron trigger runs the update check **every 6 hours**: `23 */6 * * *` (UTC). The existing maintenance triggers are unchanged: `*/15` legacy cleanup and the daily `17 3` retention cleanup.
- The check reads the latest release's `manifest.json`, compares its version with the running `APP_VERSION`/`SERVICE_VERSION`, and records the outcome in the `update_state` table (migration 0012, schema version 12).
- Stable-release discovery (installer `release` step and OTA alike) follows the `github.com/MHDLabs/Telegram-Bot-MCP/releases/latest` redirect and constructs asset download URLs from the tag — it never calls `api.github.com`, whose unauthenticated rate limit (HTTP 403) is easily exhausted from Cloudflare's shared egress IPs. Only the `ALLOW_PRERELEASE=1` opt-in lists releases via the API. A missing `manifest.json` (older releases) falls back to `worker.js.sha256` verification.
- When a newer version is available, the Telegram admin is **notified once per version** — repeated checks for the same version do not re-notify.

### Applying an update

1. Download `worker.js` from the release and verify it against the **SHA-256 checksum** in `manifest.json`. A bundle that fails verification is never deployed.
2. Create a new Worker version and deployment through the Cloudflare **Worker Versions** and **Deployments** APIs, using the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` Worker secrets.
3. The update **preserves** the D1 binding, all existing secrets and the cron triggers; only the Worker code (and version variables) change.
4. On the next requests, in-Worker migrations bring the database schema up to date automatically (see below).

### Telegram Update Center

The admin bot menu gains an Update Center, **🔄 آپدیت‌ها**, with:

- **Check** — run an update check immediately instead of waiting for the 6-hour cron.
- **Manual update** — apply an available update on demand.
- **Auto-update toggle** — enable or disable automatic application of new stable releases (backed by the `update_state` preference and Worker configuration). With auto-update off, the admin can still check and apply updates manually.

The owner has confirmed that the Update Center interaction works in a live Telegram bot. This is not a claim that every scheduled OTA, failure-recovery or rollback scenario has been independently exercised; see [EVIDENCE.md](../EVIDENCE.md).

### Update state

OTA state is persisted in the `update_state` table added by migration 0012: the last check, the latest known version, whether the admin was already notified for that version, and the auto-update preference. Keeping this in D1 means restarts and redeploys do not cause duplicate notifications or lost preferences.

## Migration lifecycle

- Migrations are **append-only** and numbered 0001–0012 in v2.3.1. Never edit or delete an applied migration.
- The runtime migration registry is in `src/migrations.js`; the corresponding SQL files are in `migrations/`. The application runs pending migrations when a D1-backed route or scheduled handler invokes `applyMigrations`.
- Fresh Worker deployment creates/attaches the D1 binding, but the installer's public `/health` verification does not itself run migrations. The first D1-backed operation (for example OAuth, webhook, MCP or scheduled maintenance) applies pending migrations.
- Migration 0012 adds the `update_state` table for OTA state and raises the application schema constant to **12**.
- The historical GitHub Actions direct-deploy path applies SQL migrations through Wrangler. It is now manual-only; ordinary pushes to `main` deploy the central Deployer and Pages instead.

## Release manifest

Each release that the installer and OTA updater can consume publishes, alongside the existing release assets:

- `worker.js` — the single-file Worker bundle.
- `manifest.json` — built by `scripts/build-manifest.mjs`, identifying the release version and the bundle, and carrying the bundle's **SHA-256 checksum** so both the installer (`release` step) and the OTA updater can verify the exact bytes before deploying them.

Verification rules:

- The manifest version must be newer than the running version for an OTA update to apply.
- The downloaded `worker.js` must match the manifest SHA-256; on mismatch the update/install step fails and nothing is deployed.
- Published release tags and assets are immutable project history; a bad release is superseded by a new version, never rewritten in place.

## Environment: variables and secrets

On the **user Worker**:

| Name | Kind | Purpose |
| --- | --- | --- |
| `APP_VERSION` | Plain variable | Version of the deployed bundle, used by the OTA check and health reporting. |
| `SERVICE_VERSION` | Plain variable | Service version reported to clients/health. |
| `WORKER_NAME` | Plain variable | The Worker's own name, used when calling the Cloudflare Versions/Deployments APIs for OTA. |
| `AUTO_UPDATE` | Plain variable | Initial/default auto-update preference for OTA. |
| `TELEGRAM_ADMIN_ID` | Plain variable, optional | When set, restricts which Telegram account may claim the single admin role on `/start`. |
| `TELEGRAM_BOT_TOKEN` | Secret | Telegram Bot API token for the installation's bot. |
| `TELEGRAM_WEBHOOK_SECRET` | Secret | Secret token Telegram presents on webhook calls; validated by the Worker. |
| `CLOUDFLARE_API_TOKEN` | Secret | Token the Worker uses for autonomous OTA updates (Versions/Deployments APIs). See the security note below. |
| `CLOUDFLARE_ACCOUNT_ID` | Secret | The user's Cloudflare account ID, used with the API token for OTA. |

The D1 database is attached as a Worker binding, not an environment variable. The deployer itself holds **no user credentials** and needs no per-user configuration; credentials arrive per request from the installer page.

## Cloudflare API token guidance

### Security-deferred note (honest status)

Autonomous OTA in this phase requires the user Worker to hold a Cloudflare API token powerful enough to deploy new versions of itself. That token is therefore stored as a **Worker secret** in the user's own account, by design, and it is broader than a least-privilege ideal: whoever obtains it could act on the account within its scopes. Narrowing this (for example a more restricted update mechanism) is **deferred** to a later phase; this document does not claim the current arrangement is least-privilege.

### Recommended token scope

Create a **dedicated** Cloudflare API token for this installation — do not reuse a general-purpose or account-wide token — with only:

- **Workers Scripts: Edit** — deploy/update the Worker (installer and OTA).
- **D1: Edit** — create/attach/delete the installation's database during install.
- **Account Settings: Read** — resolve account information during validation.
- **User Details: Read** — lets the installer's Account ID auto-detect list
  the accounts the token can access.

### Handling rules

- The token is entered in the installer page, sent **per request** to the deployer, and is **not stored or logged** by the deployer or the installer page. Its only durable copy is the `CLOUDFLARE_API_TOKEN` secret in the user's own Worker.
- Never paste the token into chats, issues, screenshots or commits. If exposure is suspected, **rotate** it: create a replacement token, re-run the installer with force deploy (or update the Worker secret) with the new value, then **revoke** the old token in the Cloudflare dashboard. Revoking without replacing first disables OTA updates (and installer operations) until a new token is provided; the bot itself keeps running.
- The same rotate/revoke guidance applies to the Telegram bot token (via BotFather) if it is ever exposed; after rotating it, re-run the installer with force deploy so the Worker secret and webhook are refreshed.

## Known limitations and remaining assurance

The core installer and Update Center have owner-reported live tests. The additional code fixes below are automated-CI-tested on the separate fix branch but are not yet deployed:

- **Release ordering:** the new Deployer Verify step calls the Worker's protected `/internal/verify-installation` endpoint. That route is added to the Worker source in the fix branch; the published v2.3.1 Worker bundle does not contain it. Publish a new Worker release containing the route **before** deploying the updated central Deployer. Otherwise the new Deployer would reject a v2.3.1 installation at its final Verify step.
- **D1 verification:** the fix branch's internal endpoint authenticates with `TELEGRAM_WEBHOOK_SECRET`, applies migrations and verifies the actual `_migrations` registry. It is a migration-state check, not a data-integrity audit or backup/restore test. The public `/health` endpoint itself still reports the source schema constant only.
- **D1 identity and sharing:** Force Deploy resolves the database from the existing Worker's D1 binding, not solely by name. Fresh install refuses to reuse a same-name D1 already bound to another Worker. Delete verifies the bound UUID and scans other Workers before the first DELETE. The Deployer fails closed if Cloudflare's reference listing is incomplete, ambiguous or exceeds the safe scan limit.
- **Free-plan scan limit:** the deletion/reuse reference check inspects at most 40 other Workers to remain within the Workers Free external-subrequest budget. Accounts with more than 40 other Workers, incomplete pagination, or a non-default Worker environment whose D1 binding cannot be verified cannot use the affected reuse/delete operation through this guard; no resource is reused or deleted when the check refuses.
- **Cron preservation:** the fix branch reads existing Cron Triggers, merges the three project schedules, deduplicates them and writes the combined list. The already-deployed Deployer does not yet have this fix.
- **Fixed UI names:** the public UI still fixes the target Worker name and fresh-install D1 name to `telegram-bot-mcp`. Force Deploy can preserve a differently named D1 bound to that Worker when its binding is unambiguous; the UI is not a general Worker renaming or arbitrary multi-binding migration tool.
- **Deployer version:** the fix branch aligns the code constant with `SERVICE_VERSION=2.3.1`; the deployed Deployer remains unchanged until the branch is released/deployed in the correct order.
- **OTA assurance:** the owner confirmed live Update Center interaction. A complete scheduled auto-update, Cloudflare failure/retry, rollback and schema-compatibility drill is not claimed here.
- **Security:** autonomous OTA stores the user's Cloudflare API token as a Worker secret. This is a known security-deferred trade-off, not a least-privilege design or independent audit.
- **Recovery and ownership:** there is no built-in owner transfer/recovery workflow and the old D1 backup/restore CLI was intentionally removed. Plan recovery separately before relying on the service for irreplaceable data.
- **Platform limits:** Cloudflare Workers/D1 quotas, Telegram API limits and GitHub Release reachability constrain operation. The product remains one owner, one bot, one Worker and one D1 per installation; it is not multi-tenant hosting.

## Maintainer release/deploy checklist (current status)

The initial self-service publication sequence is complete. The follow-up code fixes are CI-tested on `fix/deployer-d1-cron-verify-20261231` but are not yet part of the deployed platform.

1. **Worker release first:** publish a new stable Worker release from a commit that includes `/internal/verify-installation`, the D1 identity guards and updated migration verification. The current v2.3.1 asset does not have the new internal endpoint.
2. **Deployer deployment second:** only after the compatible Worker release exists, merge/deploy the Deployer update. A push to `main` deploys the Deployer and Pages; do not let the new Deployer become active while its required Worker route is absent from the latest release.
3. **Release artifacts:** each supported release publishes `worker.js`, `manifest.json` and `worker.js.sha256`.
4. **Installer and Deployer:** the live endpoints remain [the installer](https://mhdlabs.github.io/Telegram-Bot-MCP/) and [the Deployer](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/).
5. **Owner-reported live verification:** fresh Worker/D1 installation, Force Deploy, delete-and-fresh-install and Telegram Update Center interaction have been tested by the owner. The new safety/verification code has not been live-tested or deployed.
6. **Legacy deployment:** the old direct deployment of the maintainer's primary Worker is manual-only via `workflow_dispatch` with `confirm_legacy=LEGACY`.
7. **Remaining assurance:** independent security review, scheduled OTA/rollback drills, D1 recovery and full live tool/interoperability coverage remain separate work.

