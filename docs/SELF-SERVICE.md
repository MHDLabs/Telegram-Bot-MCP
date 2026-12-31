# Self-Service Platform

This document describes the deployed self-service installation and update platform, currently distributed with the **v2.3.1** release. The platform consists of a static GitHub Pages installer, a stateless central Cloudflare Deployer Worker, and independent user Workers with their own D1 databases.

> [!IMPORTANT]
> The latest stable release is [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1) (40 typed MCP tools, D1 schema version 12). The live endpoints are [the installer](https://mhdlabs.github.io/Telegram-Bot-MCP/) and [the Deployer](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/). The owner has confirmed live tests for fresh Worker/D1 installation, Force Deploy, delete-and-fresh-install, and Telegram Update Center interaction. These results are owner-reported; see [EVIDENCE.md](../EVIDENCE.md) for the exact scope and remaining assurance limits.

## Goals and constraints

- Each user runs an **independent installation**: one owner, one Telegram bot, one Cloudflare Worker and one D1 database, in the user's own Cloudflare account. This is not a multi-tenant SaaS product; the central components never host user bots or user data.
- **Free tier only:** Cloudflare Workers + D1. No Queues, Durable Objects, KV, R2 or paid Cloudflare features are required. Cloudflare free-plan usage limits still apply.
- Installation and updates must not require the user to fork the repository, run GitHub Actions, or run Wrangler.
- Existing installations can use **Force Deploy** to replace the Worker while retaining the existing bindings and D1 data in the supported standard-name layout. A separate **Delete and fresh install** option is destructive and removes the selected Worker and named D1 database only after a two-step UI confirmation.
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
| 8 | `verify` | Checks that the Worker responds with the expected service identity and verifies the Telegram webhook URL. This is a Worker/webhook smoke check; it does not itself query the live D1 migration registry. |

After `verify`, the completion card shows the MCP URL and the bot's `t.me` link; the user opens the bot in Telegram and sends `/start` in a private chat. The bot also shows the MCP server URL in its `/start` reply and under the main menu's 🔗 لینک MCP button, derived from the registered webhook URL (or an explicit `WORKER_URL` variable when set). The first private account to start the bot becomes the single admin, unless the optional `TELEGRAM_ADMIN_ID` variable restricts who may claim that role.

**Migration timing:** in-Worker migrations run automatically when the first D1-backed application route or scheduled path calls `applyMigrations`. The public `/health` endpoint reports the code's schema version but does not itself apply migrations or inspect the live `_migrations` table. A successful installer health check should therefore not be described as a standalone D1 integrity/restore test.

### Automatic existing-installation handling

The installer currently hardcodes both the Worker name and D1 database name to `telegram-bot-mcp`. During `validate`, it checks for resources with those names. If either exists, it pauses before any write and offers three choices:

- **Force deploy (replace Worker, keep D1)** — uploads the latest verified Worker release over the existing Worker, retains the existing Worker bindings (including a D1 binding) and inherits existing secret bindings during the version upload. The following `secrets` step refreshes the Telegram and Cloudflare secrets from the values entered in the form, and the webhook is registered for the new Worker URL. In the tested standard layout, the D1 database and its data remain in place.
- **Delete and fresh install** — after the UI's two-step confirmation, calls the explicit `delete` API step. The Deployer deletes the Worker named `telegram-bot-mcp` and then the D1 database it finds under the fixed database name; the installer then starts a new install. D1 deletion is permanent. Confirm that both named resources belong only to the installation being removed.
- **Cancel** — leaves the existing resources untouched.

When neither resource exists, installation proceeds as a fresh install. A missing Worker (settings endpoint returning 404) is expected and is handled by creating the script before creating its first Worker Version.

The Deployer still accepts an `adopt` API mode for compatibility with existing integrations. The current public installer UI does **not** expose an Install/Adopt mode toggle; its existing-installation choices are Force Deploy, Delete and fresh install, or Cancel.

**Existing-installation edge cases:** the current UI and default configuration assume the Worker and D1 are both named `telegram-bot-mcp`. The install-mode database step locates/reuses D1 by that fixed name, while the deploy step preserves an existing Worker D1 binding. If an old Worker uses a differently named D1 database, do not assume Force Deploy will reconcile that nonstandard layout safely; inspect the binding/database identity first. Similarly, do not use Delete and fresh install where the same-name D1 is shared with another Worker or is not the database you intend to delete.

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

The platform is deployed and the owner has confirmed the core live install/replace/delete-reinstall and Telegram Update Center interaction flows. The following boundaries remain important:

- **D1 verification:** the installer's `verify` step checks Worker `/health` and the Telegram webhook URL. `/health` reports the source schema constant and does not inspect the live D1 `_migrations` table. Migrations execute on the first D1-backed route/scheduled operation.
- **Cron preservation:** the install/Force Deploy `cron` step writes the three project Cron Triggers (`*/15 * * * *`, `17 3 * * *`, `23 */6 * * *`). Treat that as configuring the project's schedule set, not merging arbitrary custom Cron Triggers from an existing Worker.
- **Fixed resource names:** the current UI fixes Worker and D1 names to `telegram-bot-mcp`. The owner-confirmed Force Deploy test covers the standard-name layout. A Worker bound to a differently named D1 needs a separate identity review before Force Deploy; the database step finds D1 by the fixed name, while deployment preserves existing D1 bindings.
- **Destructive reinstall:** Delete and fresh install permanently deletes the Worker with the fixed name and the D1 found by the fixed database name. The two-step UI confirmation is a guard, not a backup. Never use the option unless both resources have been checked and belong to the installation being replaced.
- **OTA assurance:** the owner confirmed live Update Center interaction. A complete scheduled auto-update, Cloudflare failure/retry, rollback and schema-compatibility drill is not claimed here.
- **Security:** autonomous OTA stores the user's Cloudflare API token as a Worker secret. This is a known security-deferred trade-off, not a least-privilege design or independent audit.
- **Recovery and ownership:** there is no built-in owner transfer/recovery workflow and the old D1 backup/restore CLI was intentionally removed. Plan recovery separately before relying on the service for irreplaceable data.
- **Platform limits:** Cloudflare Workers/D1 quotas, Telegram API limits and GitHub Release reachability constrain operation. The product remains one owner, one bot, one Worker and one D1 per installation; it is not multi-tenant hosting.

The Deployer's `/health` version is currently sourced from a code constant that has not yet been aligned with the Deployer Wrangler `SERVICE_VERSION` variable. At the reviewed source head, the endpoint reports `2.3.0` while the Wrangler variable is `2.3.1`; treat this as a reporting inconsistency, not as the user Worker release version.

## Maintainer release/deploy checklist (current status)

The initial self-service publication sequence is complete:

1. **GitHub workflows:** `.github/workflows/ci.yml`, `deploy.yml` and `release.yml` are in the repository. CI uses Node.js 24; push to `main` deploys the Deployer and Pages; a `v*` tag builds and attaches release artifacts.
2. **Release assets:** v2.3.1 is published with `worker.js`, `manifest.json` and `worker.js.sha256`.
3. **Deployer:** `telegram-bot-mcp-deployer` is deployed at [the Deployer URL](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/). The Actions deployment job passed its health and release-discovery smoke checks.
4. **Installer:** GitHub Pages is published at [the installer URL](https://mhdlabs.github.io/Telegram-Bot-MCP/).
5. **Live verification:** the owner confirmed a real fresh Worker/D1 installation, Force Deploy over an existing installation, delete-and-fresh-install, and Telegram Update Center interaction. This is owner-reported evidence; exact limits are listed in [EVIDENCE.md](../EVIDENCE.md).
6. **Legacy deployment:** the old direct deployment of the maintainer's primary Worker is manual-only via `workflow_dispatch` with `confirm_legacy=LEGACY`. A normal push to `main` deploys the Deployer and Pages, not that primary Worker.
7. **Documentation:** current release, deployed URLs, CI evidence, live-test scope and known limitations are recorded across this document, [README](../README.md), [CHANGELOG](../CHANGELOG.md), [ROADMAP](ROADMAP.md) and [EVIDENCE](../EVIDENCE.md).

Remaining work is assurance and hardening, not initial publication: independent security review, recovery/rollback drills, full live tool/interoperability coverage and resolution of the fixed-name/Cron/D1-verification limitations above.

