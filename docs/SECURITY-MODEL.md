# Security model

This is a single-owner personal installation. The owner interface is the private Telegram chat registered by the first `/start`.

## Control boundaries

- Telegram admin actions are accepted only from the registered admin chat and user.
- OAuth clients receive separate grants and only the scopes approved through Telegram.
- The MCP endpoint requires an OAuth access token.
- The Telegram webhook requires the configured webhook secret.
- The bot token remains a Worker secret and is never returned to the browser or MCP client.

## OAuth behavior

The authorization server uses authorization code + PKCE S256, state, exact redirect URI matching, short-lived single-use authorization codes, scoped grants, token expiry and revocation.

## Admin behavior

There is no web dashboard, password login, owner-password hashing, browser session or browser consent form. The browser waiting page only polls the result of a Telegram approval request.

## Telegram behavior

The bot uses the official Telegram Bot API. Menu actions are handled from Telegram inline-button callbacks. Message text is not stored as part of the observed update records.
