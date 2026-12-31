# Manual Cloudflare deployment: v1.0.0 prototype

> [!CAUTION]
> This guide applies only to the historical **v1.0.0** `worker.js` release artifact. That artifact exposes an unauthenticated MCP endpoint. Anyone who can reach it may use the configured bot to send messages. Do not deploy it for public, shared or sensitive use.

**Do not use this page to install the current product.** The current stable release is v2.3.1 and the supported user-facing installation path is the [self-service installer](https://mhdlabs.github.io/Telegram-Bot-MCP/). It provisions an OAuth-protected Worker and D1 in the user's own Cloudflare account. See [Self-Service](docs/SELF-SERVICE.md) and [Operations](docs/OPERATIONS.md).

The maintainer's direct deployment of the primary Worker is a separate legacy workflow and is manual-only. It requires GitHub Actions `workflow_dispatch` with the exact `confirm_legacy=LEGACY` input. A normal push to `main` deploys the central Deployer and GitHub Pages, not the primary Worker.

## When this guide is useful

Use the steps below only for isolated testing of the old prototype, with a disposable Telegram bot and an access boundary such as Cloudflare Access.

## Steps

1. Download `worker.js` from the [v1.0.0 release](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v1.0.0).
2. In the Cloudflare dashboard, create a disposable Worker and paste the bundle into its editor.
3. Add `TELEGRAM_BOT_TOKEN` as a Worker secret. Never put it in the source.
4. Deploy the Worker and verify that the MCP endpoint is reachable only through your chosen access boundary.
5. Configure the MCP client with the Worker URL.

## Limitations

This prototype provides outbound `send_message` and `send_rich_message` only. It has no OAuth, owner dashboard, webhook ingestion, database, recipient authorization or application-level rate limits. The v1.0.0 bundle must not be treated as secure merely because the Worker token is stored as a secret.

For the current implementation, follow [Self-Service](docs/SELF-SERVICE.md), [Operations](docs/OPERATIONS.md), [MCP tools](docs/MCP-TOOLS.md) and [Security requirements](docs/SECURITY-REQUIREMENTS.md).