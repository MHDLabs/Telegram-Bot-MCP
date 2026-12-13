# Telegram admin

There are no web admin accounts, passwords, password hashes, browser sessions or web dashboard.

## First start

Open the bot in a private Telegram chat and send `/start`. The first private chat is stored as the single admin for this installation. The bot then opens its interactive management menu.

Use `/menu` or `/help` to reopen the menu.

## Approval flow

1. An MCP client opens `/oauth/authorize`.
2. The Worker validates the OAuth parameters and sends the app name, requested scopes and redirect target to the registered admin chat.
3. The browser shows a small waiting page.
4. The owner taps **Approve** or **Deny** in Telegram.
5. On approval, the Worker creates the authorization code and the browser automatically redirects to the client's registered callback. On denial, the client receives `access_denied`.

A pending request expires after five minutes.

## Menu sections

The bot menu provides pending approvals, client management, active grant revocation, bot status, observed chats, recent updates, audit events and data cleanup.

The admin identity is stored in the `telegram_admin` D1 row. This is a one-admin personal installation, not a multi-user account system.
