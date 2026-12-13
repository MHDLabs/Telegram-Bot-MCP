# Runtime requirements

The project is intentionally designed for one personal owner and one Telegram bot.

- Telegram is the only admin interface.
- The first private `/start` registers the admin chat.
- Approval and denial of OAuth requests happen through Telegram inline buttons.
- MCP requests require OAuth authorization and the scopes granted to that client.
- OAuth uses authorization code + PKCE S256 and exact registered redirect URI matching.
- The webhook validates Telegram's configured secret token.
- Keep the Telegram bot token in Worker secrets.
- Use the official typed Bot API adapter; do not expose an unrestricted method proxy.
- Keep webhook processing and stored observations bounded.

There is no owner password, password hashing, web login, browser session, CSRF form or admin dashboard.
