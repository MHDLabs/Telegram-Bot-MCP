# Security model

## Current release warning

**v1.0.0 is unauthenticated and unsafe for public or sensitive use.** Anyone who can reach its MCP endpoint may invoke `send_message` through the configured bot. Do not treat tool descriptions as authorization.

## Target trust boundaries

1. Browser to owner panel.
2. MCP client to MCP resource server.
3. Telegram webhook to Worker.
4. Worker to Telegram Bot API.
5. Worker to persistent storage.

## Required controls

- Owner-only initial setup; no public account registration.
- Secure owner sessions, CSRF protection for browser mutations, secure cookie attributes and session revocation.
- OAuth authorization code flow with PKCE S256, exact redirect URI checks, resource/audience binding, token expiry and revocation.
- Validate scopes and owner permissions on every tool call, not only during consent.
- Keep bot token in a Worker secret. Never expose it in HTML, JSON, logs, MCP results or client-side storage.
- Validate Telegram webhook secret token using the expected request header and reject invalid requests.
- Validate chat IDs, message structures, file sizes/types and all user-controlled values.
- Rate-limit per installation, operation and destination; use queues for controlled bulk sends.
- Require explicit confirmation for destructive, administrative and bulk operations.
- Redact tokens, authorization headers and sensitive message content from logs.

## Authorization separation

Owner panel access is not equivalent to MCP client consent. Each client receives a separate grant and only the scopes approved by the owner. Read tools and write tools remain distinct.

## Known Telegram limitations

The bot cannot initiate a private conversation with a user who has not started it. The Bot API does not provide complete arbitrary chat history or a complete list of all historical group members.
