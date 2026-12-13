# Product specification

## Product definition

Telegram Bot MCP is a personal Telegram Bot API controller and OAuth-protected MCP server for one bot and one owner on Cloudflare Workers + D1.

## Product surfaces

1. **Telegram admin bot:** the only management interface, built from interactive inline menus.
2. **OAuth authorization:** a short browser waiting page connected to Telegram approve/deny callbacks.
3. **MCP server:** typed Telegram Bot API tools protected by OAuth scopes.
4. **Telegram webhook:** delivers bot commands, menu callbacks and observed updates.
5. **Operations:** numbered D1 migrations and automated deployment.

## Core behavior

- The first private `/start` registers the single admin chat.
- `/menu` opens the Telegram management menu.
- OAuth authorization requests are sent to the admin chat with app identity, scopes and redirect target.
- Approve issues the authorization code; deny returns `access_denied`.
- Pending approval requests expire after five minutes.
- The menu manages clients, active grants, bot status, observed chats, updates, audit events and data cleanup.
- The browser does not host an owner panel or password login.

## Non-goals

Multi-user administration, web-based owner accounts, passwords, browser sessions, hosted multi-tenant SaaS, Telegram userbot/MTProto behavior and arbitrary Telegram API proxying.
