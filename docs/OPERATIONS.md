# Operations

This guide covers installing, deploying and operating one single-owner Telegram Bot MCP deployment. It describes the current implementation on `main`, not the historical v1.0.0 prototype.

## Free-tier deployment

The project is designed to fit Cloudflare Workers Free and D1 Free while usage remains within the quotas and restrictions Cloudflare publishes at deployment time. Cloudflare can change those limits; usage above a free-tier allowance may be restricted or require a different plan. This project does not guarantee unlimited free operation.

- **Cloudflare Workers** — the Worker in `wrangler.jsonc` (`name: telegram-bot-mcp`).
- **Cloudflare D1** — the single D1 binding `DB` (`database_name: telegram-bot-mcp`).

No Durable Objects, Queues, R2, KV, Workers AI or paid add-ons are required by the current implementation.

## Prerequisites

- Node.js 22 or newer.
- A Cloudflare account with Workers and D1 access.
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

Never commit `.dev.vars` or any real secret. See [Testing](TESTING.md) for test coverage and limitations.

## Worker runtime compatibility

The Worker uses `agents@0.35.1` for MCP HTTP handling. Cloudflare's Agents SDK requires the `nodejs_compat` compatibility flag. It is enabled in `wrangler.jsonc`; keep it when changing the compatibility date or upgrading Agents. Source maps are uploaded so production exceptions can be mapped to source files during diagnosis.

## Create the D1 database

`wrangler.jsonc` ships with a placeholder `database_id`. The deploy workflow creates `telegram-bot-mcp` when it does not exist: `scripts/ensure-d1.mjs` lists the account's D1 databases, creates the database if absent and writes its ID into the workflow workspace. The repository keeps the placeholder.

For local development, create the database once and replace the placeholder in your local `wrangler.jsonc`:

```sh
npx wrangler d1 create telegram-bot-mcp
# Copy the printed database_id into wrangler.jsonc.
npx wrangler d1 migrations apply telegram-bot-mcp --remote
```

The current schema is in `migrations/0001_initial.sql`. It creates owner, session, OAuth, webhook, observed-data and audit tables. Migration application is idempotent. Never edit an applied migration; add a new numbered migration instead.

## Worker secrets

Set these directly on the Worker with `wrangler secret put`. Never place their values in source, workflow files or chat.

| Secret | Purpose |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Required Telegram Bot API token. |
| `OWNER_BOOTSTRAP_SECRET` | Gates the one-time owner setup at `/setup`. |
| `OWNER_RECOVERY_SECRET` | Gates owner recovery at `/recover`. |
| `TELEGRAM_WEBHOOK_SECRET` | Validates Telegram webhook updates. The webhook fails closed until configured. |

The deploy workflow passes only `TELEGRAM_BOT_TOKEN` from repository secrets. Configure the other three secrets directly on the Worker before completing owner setup or webhook configuration.

## Production deployment

Production deploys automatically on every push to `main`. The workflow `.github/workflows/deploy.yml` also supports a manual `workflow_dispatch` for an intentional redeploy. Pull requests and pushes to other branches do not deploy to production.

Each production push runs `npm run check` and `npm run compat` before applying D1 migrations and deploying the Worker. It then runs post-deploy smoke tests for `/health`, root redirection, D1-backed `/setup`, OAuth discovery and the anonymous MCP authorization challenge. A deployment is successful only when those checks pass. If any required repository secret is missing, the workflow fails instead of reporting a successful no-op.

Configure these GitHub Actions repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `TELEGRAM_BOT_TOKEN`

There is no GitHub Environment approval gate configured. Treat every push to `main` as a production change. Protect `main` with pull-request reviews and required CI checks if you do not want unreviewed commits to deploy.

It does not configure owner bootstrap, recovery or webhook secrets.

After deployment:

1. Verify the deployment workflow's smoke-test step passed.
2. Set `OWNER_BOOTSTRAP_SECRET`, `OWNER_RECOVERY_SECRET` and `TELEGRAM_WEBHOOK_SECRET` on the Worker.
3. Open `/setup`, enter the bootstrap secret and choose an owner password of 12–256 characters.
4. Log in at `/login` and inspect the owner dashboard at `/dashboard`.
5. Connect an MCP client using the OAuth authorization flow.

The `/health` version field reports the deployed source commit SHA (local development reports `development`). A successful CI run or Wrangler dry run is not proof of a live production deployment. The post-deploy smoke test verifies the basic live routes, not a third-party MCP client or real Telegram delivery.

## Telegram webhook

Configure the webhook with the same secret as `TELEGRAM_WEBHOOK_SECRET`:

```sh
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d "url=https://<worker-domain>/webhook/telegram" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

The Worker validates the secret header before parsing the body, enforces a streamed 256 KB body limit and deduplicates by `update_id`. Updates use a processing lease: failed side effects mark the row retryable and Telegram receives HTTP 503 rather than a false success. Webhook audit records are idempotent. Message text is not stored; only update type, chat/contact metadata and update provenance are persisted. Configure `allowed_updates` in Telegram to receive update families excluded by default, including `chat_member` and reaction updates.

## Owner recovery

`POST /recover` with the recovery secret deletes the owner row, all sessions, OAuth grants, authorization codes and access/refresh tokens, and reopens `/setup`. OAuth clients, observed data and audit events are retained. Recovery is destructive and operator-controlled; there is no unauthenticated recovery path.

## Dashboard maintenance

Dashboard actions require an owner session, CSRF token and matching Origin:

- Revoke an OAuth grant (also revokes its tokens).
- Revoke an OAuth client (also revokes its grants and tokens).
- Delete observed chats, contacts and updates.
- Clear audit events.

## Backup, upgrade and rollback

- **Backup:** export the D1 database before upgrades with `npx wrangler d1 export telegram-bot-mcp`. There is no automated backup.
- **Restore:** restore procedures have not been verified end-to-end; test recovery on a non-production database before relying on it.
- **Upgrade:** push changes to `main`; the workflow runs checks, applies numbered migrations and deploys automatically. Migration `0002_webhook_reliability.sql` adds webhook processing leases and a unique webhook-audit key.
- **Rollback:** revert the offending commit and push the revert to `main` to deploy the previous source state. D1 schema changes are not rolled back automatically; restore or forward-fix decisions are owner-operated.

## Troubleshooting

- **1101 Worker threw exception:** check the deployment version and `wrangler tail`. The current project requires `nodejs_compat` for the Agents SDK; verify that the deployed version includes this flag. The deploy workflow captures sanitized exception names before smoke tests; raw request headers, cookies, bearer tokens and webhook secrets are never copied into public Actions logs.
- **D1 migration returns `incomplete input`:** runtime migrations execute each parsed SQL statement separately with `prepare().run()`. Do not pass comment-prefixed, multi-line migration scripts directly to `D1Database.exec()`.
- **401 on `/mcp`:** the token is missing, expired, revoked or has the wrong audience/scope. Repeat OAuth authorization in the MCP client.
- **503 on `/webhook/telegram`:** `TELEGRAM_WEBHOOK_SECRET` is not set on the Worker.
- **/setup says already configured:** an owner exists. Log in or use recovery.
- **Bot status unavailable:** the Telegram API call failed, the token is invalid or Telegram is rate-limiting the bot. The dashboard does not show the token.
- **npm audit returns HTTP 403 `policy_denied`:** the registry policy blocks audit requests in some restricted networks. Run the audit from an unrestricted network; this is an unverified check, not a passing audit.

## Known limitations

See [Specification notes](SPEC-NOTES.md) for protocol limitations and [Evidence](../EVIDENCE.md) for what has and has not been verified live.
