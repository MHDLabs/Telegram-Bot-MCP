# Self-Service Platform

This document describes the self-service installation and update platform in the **v2.3.0 source candidate** on the `feat/self-service-platform` branch.

> [!IMPORTANT]
> v2.3.0 is **not published and not deployed**. The latest published release remains **v2.1.0** (D1 schema version 5, 33 tools). The installer and deployer URLs are pending publication, and no live self-service installation, adoption or over-the-air (OTA) update has been verified yet. Anything below describes source behavior, not a live service, until the maintainer checklist at the end of this document has been completed and verified.

## Goals and constraints

- Each user runs an **independent installation**: one owner, one Telegram bot, one Cloudflare Worker and one D1 database, in the user's own Cloudflare account. This is not a multi-tenant SaaS product; the central components never host user bots or user data.
- **Free tier only:** Cloudflare Workers + D1. No Queues, Durable Objects, KV, R2 or paid Cloudflare features are required. Cloudflare free-plan usage limits still apply.
- Installation and updates must not require the user to fork the repository, run GitHub Actions, or run Wrangler.
- Existing installations must be **adoptable** without data loss: adoption never deletes the Worker, the database, OAuth state or the message archive.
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
| 8 | `verify` | Verifies the result end to end (Worker reachable, health/schema reporting, webhook registered) before declaring success. |

After `verify`, the completion card shows the MCP URL and the bot's `t.me` link; the user opens the bot in Telegram and sends `/start` in a private chat. The bot also shows the MCP server URL in its `/start` reply and under the main menu's 🔗 لینک MCP button, derived from the registered webhook URL (or an explicit `WORKER_URL` variable when set). The first private account to start the bot becomes the single admin, unless the optional `TELEGRAM_ADMIN_ID` variable restricts who may claim that role.

### Automatic existing-installation handling

The installer is fully automatic. When the `validate` step finds an
existing Worker and/or D1 database named `telegram-bot-mcp` on the
account, it stops before changing anything and shows a warning naming
what exists, with three choices:

- **Force deploy (replace)** — deploys the new version over the existing
  Worker (existing bindings/secrets are preserved), reuses the existing
  D1 database and its data, and rewrites the Telegram/Cloudflare secrets
  and webhook from the form values.
- **Delete and fresh install** — after an explicit two-step confirmation
  in the UI, calls the deployer's `delete` step to delete the existing
  Worker and D1 database (404s tolerated), then installs from scratch.
  Nothing is ever deleted without that explicit confirmation.
- **Cancel** — nothing is changed.

When neither resource exists, installation proceeds directly; a missing
Worker (settings read returning 404) is a fresh install, not an error.
The backend still accepts an `adopt` mode for API compatibility
(preserves the existing Worker/D1, never deletes, writes only provided
secrets), but the installer UI no longer exposes it.

## Deployer API

The deployer exposes one installation operation plus a small account
lookup used by the installer's automatic account detection:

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

One call executes **one** real installation step (`validate`, `database`, `release`, `deploy`, `secrets`, `cron`, `webhook` or `verify`) and returns its result. The installer drives the sequence; the deployer does not remember where a given installation left off.

### Request and response contract

- The request identifies the step to run and carries everything that step needs: the user's Cloudflare credentials, the Telegram bot token where relevant, and the installation choices (for example fresh vs. adopt and the target Worker/database identity). Credentials are supplied **per request** by the installer page.
- The response reports whether the step succeeded and returns the non-secret identifiers the installer needs for subsequent steps (for example the database identity, Worker name/URL and target version). Secrets are never echoed back.
- The exact field names are defined by the installer and deployer source in `site/` and `deployer/`; this document fixes the contract principles, not a frozen wire schema. Treat the source as authoritative until the API is published.

### Errors

- A failed step returns an error result for that step only; earlier steps are not rolled back, and later steps are not attempted by the deployer.
- The installer surfaces the failure, and the user can fix the cause (for example an under-scoped token) and retry the same step. Because steps reconcile existing resources rather than assuming a blank account, retrying a step — or re-running the installer — is the supported recovery path.
- Error responses must not contain credential values.

### CORS and statelessness

- The installer is a static GitHub Pages site on a different origin from the deployer, so the deployer answers CORS preflight requests and allows the installer origin to call `POST /api/step` from the browser. CORS is a browser mechanism, not an authentication boundary: the real authorization is the user's own Cloudflare/Telegram credentials in each request, which is also why the deployer can be public and stateless.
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
- **Auto-update toggle** — enable or disable automatic application of new releases (backed by the `AUTO_UPDATE` variable/state). With auto-update off, the admin is still notified once per version and can update manually.

### Update state

OTA state is persisted in the `update_state` table added by migration 0012: the last check, the latest known version, whether the admin was already notified for that version, and the auto-update preference. Keeping this in D1 means restarts and redeploys do not cause duplicate notifications or lost preferences.

## Migration lifecycle

- Migrations are **append-only** and numbered 1–12 in the v2.3.0 candidate. Never edit or delete an applied migration.
- **In-Worker migrations 1–12 run automatically** for both fresh and existing databases: a newly installed Worker creates its tables on first use, and an adopted or OTA-updated Worker applies any pending migrations itself. No Wrangler migration run is needed to create or upgrade tables in the self-service flow.
- Migration 0012 adds the `update_state` table and raises the schema version to **12**. The published v2.1.0 release remains at schema version 5; do not infer a live database's version from source documentation alone — check the Worker's `/health` reporting.
- The legacy GitHub Actions deployment still applies numbered migrations externally for the maintainer's production Worker until that path is replaced and verified.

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

## Limitations and unverified areas

- **No live deployment yet.** The installer site, the deployer Worker and v2.3.0 itself are unpublished; installer/deployer URLs are pending. No fresh install, adoption, OTA check/update, Update Center interaction or in-Worker migration has been verified against a real Cloudflare account, real D1 or the live Telegram Bot API.
- The maintainer's legacy path is still the production path: a push to `main` currently still triggers the GitHub Actions production deployment workflow. The self-service platform does not replace it until published and verified.
- The stored broad Cloudflare API token is a known, deferred security trade-off (see above), not a solved problem.
- Free-tier limits apply: Workers/D1 quotas, Telegram Bot API limits and GitHub release-asset availability bound installation and update behavior. OTA depends on GitHub Releases being reachable from the Worker.
- One installation remains one owner, one bot, one Worker and one D1 database. There is no multi-tenancy, no shared hosting of user bots, and no owner-transfer/recovery flow in this phase.
- Automated tests and CI, where they pass, use fixtures/stubs and do not by themselves prove live Cloudflare, D1, Telegram or GitHub behavior.

## Maintainer release/deploy checklist (summary)

Publishing the self-service platform is a separate, explicitly approved sequence. Summary only — each step needs its own authorization and verification:

1. **Workflow changes (pending browser editing):** the GitHub Actions workflow changes for building/publishing the installer, deployer and release manifest still have to be made through the GitHub website in a browser, individually, as their own commits. They are not part of the source candidate yet.
2. **Release assets:** build `worker.js` and `manifest.json` (via `scripts/build-manifest.mjs`), verify the SHA-256 in the manifest matches the bundle, and publish them with the v2.3.0 GitHub Release. Published tags/assets stay immutable afterwards.
3. **Deployer:** deploy `telegram-bot-mcp-deployer` and confirm `POST /api/step` behavior, CORS for the installer origin, and that no credentials are stored or logged.
4. **Installer:** publish the GitHub Pages site and confirm it drives all eight steps against the live deployer.
5. **Live verification:** with a dedicated test account/bot, verify a fresh install, adoption of an existing installation (data/OAuth/archive preserved, secrets untouched unless provided), the 6-hour OTA check, a manual and an automatic update through the Update Center, in-Worker migrations on fresh and existing databases, and `/health` reporting schema version 12.
6. **Cutover decision:** only after the above is verified, decide separately whether/when to retire or change the legacy push-to-`main` production deployment. Until then, merging to `main` remains a production-affecting action.
7. **Documentation:** update README/CHANGELOG/ROADMAP from "source candidate / Unreleased" to the published state, with the real installer and deployer URLs, in the same change that publishes them.
