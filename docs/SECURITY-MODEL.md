# Security model

## Current release warning

**v1.0.0 is unauthenticated and unsafe for public or sensitive use.** Anyone who can reach its MCP endpoint may invoke the messaging tools through the configured bot. Tool descriptions are not authorization controls.

## Target trust boundaries

1. Browser to owner panel.
2. MCP client to MCP resource server.
3. Telegram webhook to Worker.
4. Worker to Telegram Bot API.
5. Worker to D1 and other explicitly approved storage.

## Required controls

- One-time owner setup; no public account registration.
- Secure owner password verification, server-side sessions, CSRF protection, secure cookie attributes and operator-controlled recovery.
- OAuth authorization code with PKCE S256, exact redirect URI checks, resource/audience binding, token expiry and revocation.
- Validate scopes and owner permissions on every tool call, not only during consent.
- Keep bot token and webhook secret in Worker secrets.
- Validate Telegram webhook secret before accepting updates.
- Validate chat IDs, message structures, file sizes/types and all user-controlled values.
- Apply request and operation rate controls; handle Telegram 429 responses safely.
- Require explicit confirmation for destructive, administrative and bulk operations.
- Redact tokens, authorization headers, cookies and sensitive message content from logs.
- Use D1 migrations, transactions and bounded retention.

## Authorization separation

Owner panel access is not equivalent to MCP client consent. Each client receives a separate grant and only the scopes approved by the owner. Read tools and write tools remain distinct.

## Known Telegram limitations

The bot cannot initiate a private conversation with a user who has not started it. The Bot API does not provide complete arbitrary chat history or a complete list of all historical group members. Observed data must be labeled with its source and timestamps.
