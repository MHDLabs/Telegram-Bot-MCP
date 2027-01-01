# Architecture

> **Current release:** [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1), 40 typed MCP tools, D1 schema version 12. The self-service installer and central Deployer are published and deployed. See [Self-Service](SELF-SERVICE.md) and [Verification evidence](../EVIDENCE.md).

## Product model

One installation contains one Telegram bot, one owner/admin, one Cloudflare Worker and one D1 database. The Worker, D1 data, Telegram credentials and OAuth grants live in the user's Cloudflare account. This is not a shared multi-tenant SaaS service or a Telegram userbot.

## Runtime components

- **HTTP router:** health, OAuth, webhook and MCP routes.
- **Telegram admin bot:** first eligible private `/start` registers the admin; interactive menus manage the installation.
- **OAuth authorization server:** validates requests, sends approval messages to Telegram, issues authorization codes and handles tokens and revocation.
- **OAuth waiting page:** polls a short-lived request ID and redirects after the Telegram decision.
- **MCP resource server:** validates OAuth access tokens, client grants and per-tool scopes.
- **Telegram adapter:** typed calls to the supported Telegram Bot API surface.
- **Webhook receiver:** accepts Telegram updates and inline-button callbacks.
- **D1:** persists OAuth data, Telegram admin state, pending approvals, observed updates, audit events, rate limits, the bounded 30-day message archive and OTA `update_state`.

## Self-service distribution architecture

```text
GitHub Releases ── worker.js + manifest.json + SHA-256
       │
       ├── GitHub Pages ── static Persian installer
       │                         │ per-step HTTPS requests
       │                         ▼
       │                  Central Deployer Worker
       │                         │ Cloudflare + Telegram APIs
       │                         ▼
       └────────────────── User's own Cloudflare account
                            ├── Telegram Bot MCP Worker
                            └── D1 database
```

- **Installer:** `site/`, published at [mhdlabs.github.io/Telegram-Bot-MCP](https://mhdlabs.github.io/Telegram-Bot-MCP/). Vanilla HTML, CSS and JavaScript; credentials are kept in page memory for the flow and are not written to browser storage.
- **Central Deployer:** `deployer/`, deployed at [telegram-bot-mcp-deployer.mhdlab.workers.dev](https://telegram-bot-mcp-deployer.mhdlab.workers.dev/). Stateless, no D1 and no per-user installation records. It executes one installation step per request.
- **User Worker:** deployed from the verified release bundle into the user's account.
- **User D1:** independent persistence for that installation. The central Deployer never hosts user bot data.
- **Release distribution:** immutable GitHub Releases contain `worker.js`, `manifest.json` and a SHA-256 checksum. Installer and OTA verify the bundle before deployment.

## Installer and existing-installation flow

The installer uses fixed names (`telegram-bot-mcp`) and performs `validate`, `database`, `release`, `deploy`, `secrets`, `cron`, `webhook` and `verify` through real Deployer API calls. The UI detects an existing Worker/D1 by those names and pauses before changes.

The fix branch resolves the existing Worker's actual D1 binding by UUID before Force Deploy and retains that same binding/data, then refreshes supplied secrets and webhook settings. Delete and fresh install is explicitly destructive: after two UI confirmations it verifies the exact D1 identity and checks other Worker references before deleting. A shared, mismatched or unverifiable D1 stops the operation without a DELETE. Cancel performs no installation change.

The Deployer API retains an `adopt` mode for compatibility, but the current UI does not expose an Install/Adopt toggle. It uses Force Deploy or Delete and fresh install for an existing named installation.

**Operational edge cases:** the UI fixes the target Worker name and fresh-install D1 name, but the fix branch preserves an unambiguous existing D1 binding even when that database has a different name. A same-name D1 already used by another Worker is not reused. Delete checks the exact D1 UUID and Worker references before the first DELETE. The account-wide reference scan is limited to 40 other Workers under the Free-plan subrequest budget; larger or incompletely paginated accounts fail closed. It also fails closed if Cloudflare reports a non-default environment whose D1 bindings cannot be inspected safely. The fix branch merges the project's Cron schedules with existing custom triggers.

## Data flow

### Admin interaction

Telegram sends updates to `/webhook/telegram`. The Worker validates the configured webhook secret, processes supported update types, and routes admin messages/callbacks to the registered admin identity.

### OAuth authorization

The browser opens `/oauth/authorize`. After validation, the Worker stores a short-lived pending request and sends details to the admin in Telegram. The waiting page polls `/oauth/poll/{id}`. Approve issues a code and redirects to the registered callback; Deny returns `access_denied`.

### MCP

Every MCP request passes OAuth token validation and the required scope checks before a tool executes. Archive-content tools require `telegram:archive`; `telegram:read` alone does not grant archived message content.

## HTTP routes

| Route | Purpose |
| --- | --- |
| `/` | Minimal service information |
| `/health` | Service/version and source schema-version response; does not itself apply migrations or inspect the live migration table |
| `/internal/verify-installation` | Fix-branch installer endpoint, secret-protected by `TELEGRAM_WEBHOOK_SECRET`; applies migrations and checks the actual `_migrations` registry |
| `/webhook/telegram` | Telegram messages and callbacks |
| `/oauth/authorize` | Start Telegram approval |
| `/oauth/poll/{id}` | Poll approval result |
| `/oauth/token` | Exchange code or refresh token |
| `/oauth/revoke` | Revoke an owned token/grant |
| `/oauth/register` | Dynamic client registration fallback |
| `/mcp` | OAuth-protected MCP resource |
| `/.well-known/oauth-authorization-server` | Authorization-server metadata |
| `/.well-known/oauth-protected-resource` | Protected-resource metadata |

## OTA updates and scheduled work

The user Worker's Cron Triggers are:

| Cron (UTC) | Task |
| --- | --- |
| `*/15 * * * *` | Remove legacy message-review requests/upload chunks left by older releases. |
| `17 3 * * *` | Daily OAuth/archive retention cleanup. |
| `23 */6 * * *` | Check GitHub Releases for a newer stable version; notify the admin once per version and auto-apply when enabled. |

The updater verifies the release manifest and `worker.js` SHA-256, then creates a Cloudflare Worker Version and Deployment while preserving existing bindings and secrets. The update deployment does not change script-level Cron Triggers. The Telegram Update Center (🔄 آپدیت‌ها) provides manual checking, manual application and the auto-update preference.

Migrations 0001–0012 are append-only and run when a D1-backed route or scheduled handler invokes the migration registry. The fix branch adds `/internal/verify-installation` for the installer: it authenticates with the existing Webhook Secret, applies pending migrations and checks the actual `_migrations` registry. The public `/health` response still reports the source schema constant only. The new Deployer Verify step requires a new Worker release that contains this route; publish that release before deploying the updated Deployer.

## Configuration and trust boundaries

User Worker plain variables: `APP_VERSION`, `SERVICE_VERSION`, `WORKER_NAME`, `AUTO_UPDATE` and optional `TELEGRAM_ADMIN_ID`. Secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

The installer sends credentials to the public Deployer per request. The Deployer is stateless and does not maintain a credential database; the user's Cloudflare API token is ultimately stored as a secret in that user's Worker so OTA can deploy new versions. This is a known security-deferred design and is not claimed to be least privilege or independently audited.

## CI/CD deployment behavior

- CI runs on pushes and pull requests using Node.js 24, unit tests, compatibility tests, Gitleaks and npm audit.
- Push to `main` deploys the central Deployer and publishes GitHub Pages.
- The old direct deployment of the maintainer's primary Worker is manual-only through `workflow_dispatch` with `confirm_legacy=LEGACY`.
- Tag pushes matching `v*` build release artifacts and attach them to the matching GitHub Release.
- `main` is unprotected by owner preference; no branch-protection or protected-environment approval gate is claimed.

The D1 verification endpoint and Deployer safety fixes described above are implemented on the unmerged fix branch and CI-tested, not deployed. The published v2.3.1 Worker bundle does not contain `/internal/verify-installation`. Publish the compatible Worker bundle before deploying the matching central Deployer. See [Operations](OPERATIONS.md), [Testing](TESTING.md), [Security model](SECURITY-MODEL.md) and [Self-Service](SELF-SERVICE.md).