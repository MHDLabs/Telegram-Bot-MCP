# Architecture

## Product and deployment model

Each installation serves one owner and one Telegram bot from one isolated Cloudflare Worker. The panel, owner authentication, OAuth authorization server, MCP resource server and Telegram webhook share the installation's origin. This is a self-hosted single-owner product, not a hosted multi-tenant SaaS and not a Telegram userbot.

## Runtime components

- **HTTP router:** explicit route and method dispatch, security headers, request size limits and consistent error handling.
- **Owner web panel:** setup, login, dashboard, bot connection, observed chats, OAuth clients, grants, events and settings.
- **Owner authentication:** one-time bootstrap, password-based owner credential, secure server-side sessions and recovery controls.
- **OAuth authorization server:** authorization code with PKCE S256, registered clients, consent, scoped grants, token rotation and revocation.
- **MCP resource server:** validates bearer token, issuer, audience, expiry, client grant and required scopes on every request.
- **Telegram adapter:** typed operations over the official Bot API. Never expose an arbitrary method proxy.
- **Webhook receiver:** validates Telegram's webhook secret header, filters allowed updates and deduplicates update IDs.
- **D1 persistence:** source of truth for owner state, sessions, OAuth clients and grants, webhook updates, observed chats and audit events.
- **Background processing:** start with bounded synchronous work and D1-backed processing where practical. Add Queues or Durable Objects only when measured reliability or concurrency needs justify them.

## Data flow

### Browser

Browser requests pass through owner-session validation. Mutating requests additionally require CSRF protection and same-origin validation. The browser never receives the Telegram bot token, OAuth signing secrets or raw refresh tokens.

### MCP

An MCP request must pass bearer-token validation, issuer and audience checks, expiry and revocation checks, grant lookup, scope authorization, input validation and operation-specific rate controls before any Telegram API call. Read-only and write operations are separate tools.

### Telegram updates

The webhook validates the configured secret token before parsing an update. Updates are validated and deduplicated by Telegram update ID. Persist the accepted event before acknowledging it when durable processing is required. Do not promise complete chat history or a complete directory of Telegram users.

### Outbound Telegram calls

The typed Telegram adapter applies method-specific input validation, timeouts, response parsing, safe error mapping and rate-limit handling. It must not leak the bot token through URLs, logs, thrown errors or client responses.

## Storage decisions

- D1 is the only required persistent database and the source of truth.
- Do not add KV for sessions, OAuth state or cache until a documented performance or consistency requirement exists.
- Store hashes of session and refresh tokens, not their raw values.
- Keep secrets in Worker secrets, never in D1 or static assets.
- Add R2 only if a concrete file-storage requirement cannot be met with Telegram file identifiers and direct Bot API operations.

## Route namespace

The implementation should reserve and document these route families:

| Route | Purpose |
| --- | --- |
| `/` | Owner panel entry |
| `/setup` | One-time owner bootstrap |
| `/login`, `/logout` | Owner authentication |
| `/dashboard/*` | Owner-only panel views and actions |
| `/oauth/authorize` | Authorization and consent |
| `/oauth/token` | Token exchange and refresh |
| `/oauth/revoke` | Token revocation |
| `/.well-known/oauth-authorization-server` | Authorization server metadata |
| `/.well-known/oauth-protected-resource` | Protected resource metadata |
| `/mcp` | Authenticated MCP endpoint |
| `/webhook/telegram` | Telegram update receiver |
| `/health` | Minimal non-sensitive health status |

Exact methods, status codes and response shapes are defined in [API contracts](API-CONTRACTS.md). Do not expose private dashboard data from public health or metadata endpoints.

## Deployment and compatibility

The current deployment workflow deploys on every push to `main`. That behavior must be changed before substantial implementation lands: pull-request validation must be separate from production deployment, and production deployment must require an explicit protected action or approved release. Do not let an incomplete feature branch deploy to the live Worker.

The existing single-file release artifact is not automatically sufficient once static panel assets and D1 migrations are introduced. Update deployment and release packaging before claiming the new installation is reproducible.

## Telegram constraints

- Webhook delivery and `getUpdates` polling are mutually exclusive for a bot.
- A bot cannot initiate a private conversation with a user who has not started it.
- The Bot API does not expose arbitrary complete chat history or a complete historical member directory.
- Visibility depends on privacy mode, chat membership, permissions and allowed update types.
- Store observed facts with source and first/last-seen timestamps; never present observations as complete Telegram account data.
