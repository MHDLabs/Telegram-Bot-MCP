# Architecture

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
