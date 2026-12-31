# Telegram admin

There are no web admin accounts, passwords, password hashes, browser sessions or web dashboard.

## First start and current limitation

Open the bot in a private Telegram chat and send `/start`. The first private chat is stored as the single admin for this installation. The bot then opens its interactive management menu.

Use `/menu` or `/help` to reopen the menu.

The initial first-`/start` registration is a bootstrap mechanism, not a complete account recovery or admin-transfer system. Once initialized, admin actions must be restricted to the registered chat and Telegram user. A safe owner transfer/recovery mechanism is planned for Phase 6; do not attempt recovery by allowing an arbitrary user to re-run `/start`.

## Approval flow

1. An MCP client opens `/oauth/authorize`.
2. The Worker validates the OAuth parameters and sends the app name, human-readable requested-scope descriptions and redirect target to the registered admin chat.
3. The browser shows a small waiting page.
4. When the owner taps **Approve** or **Deny**, the Worker immediately acknowledges the inline-button callback.
5. The Worker completes the consent decision and updates the Telegram message. On approval, it creates the authorization code and the browser automatically redirects to the client's registered callback. On denial, the client receives `access_denied`.

A pending request expires after five minutes.

## Menu sections

The bot menu provides pending approvals, client management, active grant revocation, bot status, observed chats, recent updates, audit events and data cleanup.

The admin identity is stored in the `telegram_admin` D1 row. This is a one-admin personal installation, not a multi-user account system.

## Security boundary

- Every administrative callback must verify both the registered Telegram chat and user identity.
- OAuth approval is owner-controlled; MCP clients cannot approve themselves or silently expand their scopes.
- The four archive-content tools require `telegram:archive`, separate from `telegram:read`. Existing clients must reconnect and request explicit owner approval for that scope.
- Admin actions do not bypass tool validation, scope checks or explicit confirmation.
- Never expose the bot token, webhook secret, OAuth tokens or authorization codes in menu text or audit records.
