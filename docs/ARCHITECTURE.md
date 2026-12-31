# Architecture

> Status: the latest published release is v2.1.0 (D1 schema version 5, 33 tools). The v2.3.0 source candidate (40 tools, schema version 12) adds the self-service platform described at the end of this document; it is not published or deployed yet, and the installer/deployer URLs are pending. See [SELF-SERVICE.md](SELF-SERVICE.md).

## Product model

One Cloudflare Worker serves one Telegram bot, one D1 database and one Telegram admin. Telegram is the only owner interface. The browser is used only for the OAuth handoff and a minimal waiting page.

## Runtime components

- **HTTP router:** health, OAuth, webhook and MCP routes.
- **Telegram admin bot:** first private `/start` registers the admin chat; interactive menus manage the installation.
- **OAuth authorization server:** validates authorization requests, sends approval messages to Telegram, issues authorization codes and handles tokens and revocation.
- **OAuth waiting page:** polls a short-lived request ID and redirects after the Telegram decision.
- **MCP resource server:** validates the OAuth access token and its grant scopes before serving a tool.
- **Telegram adapter:** typed calls to the official Bot API.
- **Webhook receiver:** accepts Telegram messages and inline-button callbacks.
- **D1:** stores OAuth data, Telegram admin identity, pending approvals, menu actions, observed updates, audit events, rate limits and selected message content/media metadata in the bounded 30-day archive.

## Data flow

### Admin interaction

Telegram sends messages and inline-button callbacks to `/webhook/telegram`. The Worker compares the sender with the registered admin and renders the selected menu or applies the requested action.

### OAuth authorization

The browser opens `/oauth/authorize`. After validation, the Worker stores a five-minute pending request and sends the details to the admin chat. The waiting page polls `/oauth/poll/{id}`. Approve creates a code and stores the callback URL; deny stores an `access_denied` callback URL. The page then redirects automatically.

### MCP

Every MCP request passes through OAuth token validation and the required scope checks before tool execution. Archive-content tools require the separate telegram:archive scope; telegram:read does not grant archive access.

## Storage

D1 is the only persistent database. Migration 0003 adds Telegram admin and pending-request tables and removes the old owner/password/session tables. Existing OAuth clients and grants remain intact.

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Minimal service information |
| `/health` | Worker and schema status |
| `/webhook/telegram` | Telegram messages and callbacks |
| `/oauth/authorize` | Start Telegram approval |
| `/oauth/poll/{id}` | Poll approval result |
| `/oauth/token` | Exchange code or refresh token |
| `/oauth/revoke` | Revoke OAuth token |
| `/oauth/register` | Dynamic client registration |
| `/mcp` | Protected MCP resource |
| `/.well-known/oauth-authorization-server` | Authorization-server metadata |
| `/.well-known/oauth-protected-resource` | Protected-resource metadata |

## Self-service platform (v2.3.0 source candidate)

The v2.3.0 candidate adds a distribution layer around the same single-owner Worker; it does not change the product model above. Full detail is in [SELF-SERVICE.md](SELF-SERVICE.md).

- **Installer (`site/`, GitHub Pages):** static page that collects the user's Cloudflare and Telegram credentials in the browser and drives installation one real step per request: `validate`, `database`, `release`, `deploy`, `secrets`, `cron`, `webhook`, `verify`.
- **Deployer Worker (`deployer/`, `telegram-bot-mcp-deployer`):** stateless central Worker exposing `POST /api/step`. It executes exactly one step per call against the Cloudflare/Telegram APIs using credentials supplied with that request, and stores and logs nothing. CORS allows the installer origin; authorization is the user's own credentials, not the origin.
- **Independent user Workers:** each installation is deployed into the user's own Cloudflare account with its own D1 database, on the Workers + D1 free tier only. The central components never host user bots or data.
- **Adoption:** existing installations can be adopted in place. The existing Worker, D1 database, OAuth state and message archive are preserved, nothing is deleted, and secrets are written only when the user provides them.
- **Release distribution:** GitHub Releases of `MHDLabs/Telegram-Bot-MCP` carry `manifest.json` (built by `scripts/build-manifest.mjs`) and `worker.js` with a SHA-256 checksum, consumed by both the installer and the OTA updater.

## Over-the-air updates and scheduled work (v2.3.0 source candidate)

The user Worker's scheduled handler runs three cron triggers:

| Cron (UTC) | Task |
| --- | --- |
| `*/15` | Legacy message-review cleanup (unchanged). |
| `17 3` | Daily OAuth/archive retention cleanup (unchanged). |
| `23 */6 * * *` | OTA update check against GitHub Releases (new in v2.3.0). |

The OTA check compares the latest release manifest with the running version, records state in the `update_state` table (migration 0012, schema version 12), and notifies the Telegram admin once per available version. Applying an update verifies the `worker.js` SHA-256 against `manifest.json`, then creates a new version/deployment through the Cloudflare Worker Versions and Deployments APIs while preserving the D1 binding, secrets and cron triggers. The Telegram Update Center menu (🔄 آپدیت‌ها) exposes check, manual update and an auto-update toggle.

In-Worker migrations 1–12 run automatically for fresh and existing databases, so neither installation nor OTA updates need a Wrangler migration run. Migrations remain append-only.

Configuration on the user Worker: plain variables `APP_VERSION`, `SERVICE_VERSION`, `WORKER_NAME`, `AUTO_UPDATE` and optional `TELEGRAM_ADMIN_ID` (restricts who may claim the admin role); secrets `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Honest security note: autonomous OTA in this phase stores a broad Cloudflare API token as a Worker secret by design; use a dedicated token scoped to Workers Scripts Edit, D1 Edit and Account Settings Read, with rotate/revoke guidance in [SELF-SERVICE.md](SELF-SERVICE.md). Tokens sent to the deployer are per-request and are not stored or logged by the deployer or installer page.

Until the platform is published and verified, the maintainer's legacy GitHub Actions deployment remains the production path: a push to `main` currently still triggers it.
