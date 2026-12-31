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

The deployer is deliberately **stateless**: it keeps no database, no sessions and no per-user records. All installation state lives in the user's own Cloudflare account (Worker + D1) and in the installer's page state for the duration of the flow. If the page is closed mid-install, re-running the installer (or adopt mode) reconciles the installation instead of relying on server-side progress records.

## Installer workflow

The installer performs the installation as a sequence of discrete steps. Each step is one `POST /api/step` call to the deployer and does real work; there is no dry-run or simulated progress. A step must succeed before the installer advances, and a failed step can be retried without restarting the whole flow.

| # | Step | What it does |
| --- | --- | --- |
| 1 | `validate` | Validates the supplied Cloudflare credentials (account and API token) and Telegram bot token before anything is created or changed. |
| 2 | `database` | Ensures the D1 database for the installation exists in the user's account and records its identity for the following steps. |
| 3 | `release` | Resolves the target release from GitHub Releases and fetches/verifies `manifest.json` and the `worker.js` bundle checksum. |
| 4 | `deploy` | Deploys the verified `worker.js` as the user's Worker with its D1 binding and plain variables. |
| 5 | `secrets` | Writes the Worker secrets (Telegram bot token, webhook secret, Cloudflare API token and account ID). In adopt mode, only secrets the user explicitly provided are written. |
| 6 | `cron` | Configures the Worker's cron triggers: `*/15` legacy cleanup, `17 3` daily retention cleanup and `23 */6 * * *` OTA update check. |
| 7 | `webhook` | Registers the Telegram webhook for the deployed Worker URL with its webhook secret. |
| 8 | `verify` | Verifies the result end to end (Worker reachable, health/schema reporting, webhook registered) before declaring success. |

After `verify`, the user opens the bot in Telegram and sends `/start` in a private chat. The first private account to start the bot becomes the single admin, unless the optional `TELEGRAM_ADMIN_ID` variable restricts who may claim that role.

### Fresh install vs. adopt mode

- **Fresh install** creates a new D1 database and Worker in the user's account and configures secrets, cron triggers and the webhook from scratch.
- **Adopt mode** targets an existing installation (for example one previously deployed through the legacy GitHub Actions path). Adoption:
  - preserves the existing Worker, D1 database, OAuth clients/grants and the 30-day message archive;
  - **never deletes** any resource or data;
  - writes secrets **only if the user provides them** — omitted secrets keep their current values;
  - brings the Worker to the target release and ensures cron triggers and webhook configuration are in place, so the installation can use OTA updates from then on.

Adoption is the migration path for existing users; there is no requirement to start over with an empty database.

## Deployer API

The deployer exposes a single operation:

```text
POST /api/step
```

One call executes **one** real installation step (`validate`, `database`, `release`, `deploy`, `secrets`, `cron`, `webhook` or `verify`) and returns its result. The installer drives the sequence; the deployer does not remember where a given installation left off.

### Request and response contract

- The request identifies the step to run and carries everything that step needs: the user's Cloudflare credentials, the Telegram bot token where relevant, and the installation choices (for example fresh vs. adopt and the target Worker/database identity). Credentials are supplied **per request** by the installer page.
- The response reports whether the step succeeded and returns the non-secret identifiers the installer needs for subsequent steps (for example the database identity, Worker name/URL and target version). Secrets are never echoed back.
- The exact field names are defined by the installer and deployer source in `site/` and `deployer/`; this document fixes the contract principles, not a frozen wire schema. Treat the source as authoritative until the API is published.

### Errors

- A failed step returns an error result for that step only; earlier steps are not rolled back, and later steps are not attempted by the deployer.
- The installer surfaces the failure, and the user can fix the cause (for example an under-scoped token) and retry the same step. Because steps reconcile existing resources rather than assuming a blank account, retrying a step — or re-running the installer in adopt mode — is the supported recovery path.
- Error responses must not contain credential values.

### CORS and statelessness

- The installer is a static GitHub Pages site on a different origin from the deployer, so the deployer answers CORS preflight requests and allows the installer origin to call `POST /api/step` from the browser. CORS is a browser mechanism, not an authentication boundary: the real authorization is the user's own Cloudflare/Telegram credentials in each request, which is also why the deployer can be public and stateless.
- The deployer **does not store or log** the credentials it receives, keeps no sessions and holds no user data between requests. The installer page likewise does not persist credentials beyond the flow. The only durable copy of the Cloudflare API token is the Worker secret written into the user's own Worker during the `secrets` step (see the security note below).
