# Product specification

## Product positioning: a personal Telegram tool server for agents

Telegram Bot MCP is a personal MCP server that turns one Telegram bot into an actionable tool for AI agents. After OAuth authorization, connected agents can use the bot to send messages to private chats and channels the bot is permitted to access, deliver media, create polls, forward or copy messages, edit supported bot messages, manage selected message state and interact with Telegram's supported Bot API features.

A key differentiator is `send_rich_message`, which exposes Telegram's official Rich Message API. Agents can send structured HTML content such as headings, lists, tables, collapsible details, quotations, code, formulas, links and supported rich buttons, including right-to-left layout for Persian. This is useful for reports, tutorials, summaries and formatted announcements. The Rich Message Bot API does not require the owner to buy Telegram Premium personally; it does not unlock unrelated Premium-only restrictions such as custom emoji eligibility.

The v2.1.0 release provides 33 typed, scoped MCP tools. The service runs on Cloudflare Workers and D1 and is designed to fit their Free plans, subject to Cloudflare's usage limits. It is not an unlimited hosting promise and does not provide a generic unrestricted Telegram API proxy.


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


## Product positioning: a personal Telegram tool server for agents

Telegram Bot MCP is a personal MCP server that turns one Telegram bot into an actionable tool for AI agents. After OAuth authorization, connected agents can use the bot to send messages to private chats and channels the bot is permitted to access, deliver media, create polls, forward or copy messages, edit supported bot messages, manage selected message state and interact with Telegram's supported Bot API features.

A key differentiator is `send_rich_message`, which exposes Telegram's official Rich Message API. Agents can send structured HTML content such as headings, lists, tables, collapsible details, quotations, code, formulas, links and supported rich buttons, including right-to-left layout for Persian. This is useful for reports, tutorials, summaries and formatted announcements. The Rich Message Bot API does not require the owner to buy Telegram Premium personally; it does not unlock unrelated Premium-only restrictions such as custom emoji eligibility.

The v2.1.0 release provides 33 typed, scoped MCP tools. The service runs on Cloudflare Workers and D1 and is designed to fit their Free plans, subject to Cloudflare's usage limits. It is not an unlimited hosting promise and does not provide a generic unrestricted Telegram API proxy.
