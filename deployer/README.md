# Telegram Bot MCP Deployer

Stateless central Cloudflare Worker behind the GitHub Pages self-service
installer. It holds no database and stores no user credentials: each
request carries the user's own Cloudflare API token (and, for install,
Telegram bot token), uses it only for that request, and never logs or
echoes it.

## Endpoints

- `GET /health` — `{ ok, service, version }`
- `GET /api/release` — latest stable GitHub Release of
  `MHDLabs/Telegram-Bot-MCP` plus its `manifest.json` summary.
- `POST /api/step` — executes one installation step per call so installer
  progress is real:
  `{ step, mode: "install" | "adopt", config, state }` where `config` is
  `{ cloudflareApiToken, cloudflareAccountId, telegramBotToken, adminId,
  webhookSecret, workerName, databaseName, autoUpdate }` and `state`
  carries non-secret hints returned by earlier steps
  (`databaseId`, `workerUrl`, `version`, ...).

Steps, in order: `validate`, `database`, `release`, `deploy`, `secrets`,
`cron`, `webhook`, `verify`.

- **install** creates the D1 database (or reuses an exact-name match),
  deploys the latest verified release bundle as a new Worker Version,
  sets secrets, cron triggers (`*/15 * * * *`, `17 3 * * *`,
  `23 */6 * * *`), registers the Telegram webhook and verifies `/health`.
- **adopt** connects an existing Worker: bindings and the bound D1 are
  preserved, nothing is created or deleted, and Telegram secrets are only
  set when provided. This enables OTA on legacy installations.

Errors are structured: `{ ok: false, step, error: { code, message,
upstream_status? } }` and never contain token values.

## Deploy (maintainer)

```sh
npx wrangler deploy -c deployer/wrangler.jsonc
```

Free tier only (Workers, no D1). See `docs/SELF-SERVICE.md` for the full
architecture, token guidance and the deferred security-hardening note.
