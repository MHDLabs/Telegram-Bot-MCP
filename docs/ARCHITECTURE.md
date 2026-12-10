# Architecture

## Deployment model

Each user deploys one isolated Cloudflare Worker for one owner and one Telegram bot. The web panel, OAuth authorization endpoints, MCP endpoint and Telegram webhook belong to that installation and origin.

## Logical components

- **Web UI:** owner setup, login, dashboard, contacts, chats, bot settings, OAuth clients and event history.
- **Owner authentication:** protects the web panel and owner-only operations.
- **OAuth authorization server:** handles client registration/discovery as supported, consent, scoped grants, token refresh and revocation.
- **MCP resource server:** validates bearer tokens, audience, scopes and tool permissions on every request.
- **Telegram adapter:** typed operations over the official Bot API; no generic unrestricted method proxy.
- **Webhook receiver:** validates Telegram's configured secret token, accepts selected update types and deduplicates updates.
- **Persistence:** D1 for relational records and event history; KV only where appropriate for OAuth/session state. Add Queues or Durable Objects only when a measured requirement justifies them.

## Data flow

Inbound updates are authenticated at the webhook boundary, validated, deduplicated by update ID and persisted before asynchronous processing where needed. Outbound actions pass through MCP authentication, scope checks, input validation and rate controls before reaching Telegram.

## Operational constraints

- Webhook and getUpdates polling are mutually exclusive for a bot.
- Bot API does not expose arbitrary full chat history or a complete historical directory of users/groups.
- A dashboard must label observed records with source and first/last-seen timestamps.
- Keep the initial deployment small. Do not provision every Cloudflare product in advance.
- Preserve a single-file Worker release only if the panel assets and migrations can be packaged and deployed reliably; document any additional D1/KV setup.
