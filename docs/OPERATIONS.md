# Operations

This guide covers installing, deploying and operating one single-owner
Telegram Bot MCP deployment. It describes the shipped implementation,
not the v1.0.0 baseline. The implementation plan and acceptance
criteria remain in `docs/IMPLEMENTATION-PLAN.md` and
`docs/ACCEPTANCE-CRITERIA.md`.

## Free-tier-only deployment

Deployment runs **completely free on Cloudflare infrastructure, with no
cost and no credit card required**. Only Cloudflare free-tier
capabilities are used:

- **Cloudflare Workers (free tier)** — the Worker in `wrangler.jsonc`
  (`name: telegram-bot-mcp`).
- **Cloudflare D1 (free tier)** — the single D1 binding `DB`
  (`database_name: telegram-bot-mcp`) in `wrangler.jsonc`.

No paid Cloudflare feature, paid binding, paid plan, or
credit-card-gated capability is introduced or required: no Durable
Objects, no Queues, no R2, no KV, no Workers AI, and no paid add-ons.
Stay within the free-tier limits published by Cloudflare at deployment
time; this project does not quote quota numbers that Cloudflare may
change. The `observability.enabled: true` setting in `wrangler.jsonc`
uses the Worker logs included with the free tier; it adds no binding
and no paid service.

## Prerequisites

- Node.js 22 or newer (verified with Node v24.22.1, npm 10.9.4).
- A Cloudflare account on the free tier (no credit card required).
- A Telegram bot token from BotFather.
- `wrangler` is a devDependency; use `npx wrangler` from the repository.

## Local development

```sh
npm ci
cp .dev.vars.example .dev.vars
# Put a test bot token and test-only secrets in .dev.vars.
npm run dev
npm run check
npm run compat
```

Never commit `.dev.vars` or any real secret. `npm run check` runs the
full test suite; `npm run compat` runs 23 handler-level compatibility
checks (see `EVIDENCE.md`). `npm run dev` serves the Worker locally
through Wrangler.

## Create the D1 database (automatic in the deploy workflow)

`wrangler.jsonc` ships with a placeholder `database_id`
(`00000000-0000-0000-0000-000000000000`). The deploy workflow
creates the database automatically when it is missing: before
applying migrations it runs `scripts/ensure-d1.mjs`, which lists the
account's D1 databases, creates `telegram-bot-mcp` (free tier) only
when no database with that name exists, and writes the real
`database_id` into the workspace copy of `wrangler.jsonc` for that
run. The repository copy keeps the placeholder; no manual database
creation is needed for deployment. For local development, create the
database once with the commands below and replace the placeholder in
your own copy:

```sh
npx wrangler d1 create telegram-bot-mcp
# Copy the printed database_id into wrangler.jsonc, replacing the placeholder.
npx wrangler d1 migrations apply telegram-bot-mcp --remote
```

The migration in `migrations/0001_initial.sql` is the only schema
version. It creates the owner, session, OAuth, webhook, observed-data
and audit tables, and records itself in `_migrations`. Applying it
twice is safe: already-applied migrations are skipped. Do not edit an
applied migration; add a new numbered migration instead.

## Worker secrets (owner-operated)

Set these with `wrangler secret put` from the owner's own terminal.
Never put secret values in source, workflow files, or chat.

| Secret | Purpose |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Telegram Bot API token (required). |
| `OWNER_BOOTSTRAP_SECRET` | Gates the one-time owner setup at `/setup`. |
| `OWNER_RECOVERY_SECRET` | Gates recovery at `/recover`. |
| `TELEGRAM_WEBHOOK_SECRET` | Validates the Telegram webhook. Required before the webhook accepts updates; without it the webhook fails closed with 503. |

The GitHub Actions deploy workflow passes only `TELEGRAM_BOT_TOKEN`
from repository secrets. The other three secrets must be set directly
on the Worker with `wrangler secret put`. Rotating a secret means
re-running `wrangler secret put` for that name; no code change is
needed.

## Deployment gating

Production deployment is **not** automatic. The deploy workflow
(`.github/workflows/deploy.yml`) runs only on manual
`workflow_dispatch` from the GitHub Actions tab. Ordinary pushes and
pull requests never deploy. No GitHub Environment protection rule is
configured; the manual trigger is the only gate, so treat a manual
dispatch as the deployment approval.

Deployment order for a manual run:

1. Push the code to `main` (or the branch being deployed).
2. Apply D1 migrations (the workflow runs
   `npx wrangler d1 migrations apply telegram-bot-mcp --remote`
   before deploying, when deployment secrets are configured).
3. Dispatch the workflow manually.
4. Verify `GET /health` returns `{"ok":true,"service":"telegram-bot-mcp","version":"1.0.0","schema":1}`.
5. Complete owner setup (below) before connecting any MCP client.

## First-time owner setup

1. Open `https://<worker-domain>/setup` in a browser.
2. Enter the bootstrap secret and choose an owner password
   (12–256 characters).
3. Log in at `/login`. The setup page closes permanently after a
   successful setup. The dashboard at `/dashboard` shows bot status,
   OAuth clients and grants, observed chats, updates and audit events.

If setup must be repeated, use recovery (below). There are no default
credentials and no unauthenticated reset.

## Telegram webhook

Set the webhook from the dashboard's guidance or with the Bot API
directly, using the same secret configured as
`TELEGRAM_WEBHOOK_SECRET`:

```sh
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d "url=https://<worker-domain>/webhook/telegram" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

The Worker validates the secret header before parsing the body,
enforces a 256 KB body limit, and deduplicates by `update_id`.
Message text is never stored; only chat/contact metadata and update
provenance are persisted. Use the `delete_webhook` MCP tool (admin
scope, confirmation required) or the Bot API to remove a webhook.

## Owner recovery

`POST /recover` with the recovery secret deletes the owner row, all
sessions, OAuth grants, authorization codes and access/refresh
tokens, and reopens `/setup`. OAuth clients, observed data and audit
events are kept. Recovery is a destructive, owner-only operation;
there is no unauthenticated recovery path and no permanent backdoor.

## Dashboard maintenance

All dashboard actions are `POST /dashboard/action` requests protected
by a session cookie, a CSRF token and an Origin check:

- Revoke an OAuth grant (also revokes its tokens).
- Revoke an OAuth client (also revokes its grants and tokens).
- Delete observed chats/contacts/updates.
- Clear audit events.

## Backup, upgrade and rollback

- **Backup:** export the D1 database before upgrades with
  `npx wrangler d1 export telegram-bot-mcp`. There is no automated
  backup in this project; backups are the owner's responsibility.
  Backup and restore have not been verified end-to-end in this
  environment (see `EVIDENCE.md`).
- **Upgrade:** pull the new code, apply any new migrations with
  `npx wrangler d1 migrations apply telegram-bot-mcp --remote`,
  then deploy manually. Migrations are additive; never edit an
  applied migration file.
- **Rollback:** redeploy the previous Worker version with
  `npx wrangler deployments` / `wrangler rollback` as documented by
  Cloudflare. The D1 schema is not rolled back automatically; a
  rollback that needs an older schema is an owner decision, not an
  automated step.

## Troubleshooting

- `401` on `/mcp` with a `WWW-Authenticate` challenge: the request
  has no valid token, or the token's audience/scope/grant is wrong.
  Re-run OAuth authorization in the MCP client.
- `503` on `/webhook/telegram`: `TELEGRAM_WEBHOOK_SECRET` is not
  set on the Worker. Set it with `wrangler secret put`.
- `/setup` shows "already configured": an owner exists. Log in, or
  use recovery with the recovery secret.
- Dashboard shows bot status "unavailable": the Telegram API call
  failed (bad token, network, or rate limit). The dashboard never
  shows the bot token.
- `npm audit` is blocked by a registry policy in restricted
  networks (HTTP 403 `policy_denied`). Run it from an unrestricted
  network; it is not a code failure.

## Known limitations

See `docs/SPEC-NOTES.md` for protocol limitations (CIMD fetching,
in-memory rate limits) and unimplemented Telegram features. See
`EVIDENCE.md` for what has and has not been verified live.
