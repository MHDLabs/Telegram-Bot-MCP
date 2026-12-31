# Product specification

## Product positioning

Telegram Bot MCP is a personal MCP server that turns one Telegram bot into an actionable tool for AI agents. After OAuth authorization, connected agents can use the bot to send messages and supported media, create polls, forward or copy messages, edit supported bot messages, manage selected message state and interact with Telegram's supported Bot API features.

A key differentiator is send_rich_message, which exposes Telegram's official Rich Message Bot API. Agents can send structured HTML content such as headings, lists, tables, collapsible details, quotations, code, formulas, links and supported rich buttons, including right-to-left layout for Persian. It does not require the owner to buy Telegram Premium personally and does not unlock unrelated Premium-only restrictions such as custom emoji eligibility.

The latest published v2.1.0 release provides 33 typed, scoped MCP tools and D1 schema v5. The current v2.2.0 source candidate provides 40 tools and D1 schema v11. It includes a bounded 30-day local message archive whose four content-reading tools require the dedicated telegram:archive scope. Existing clients must reconnect and approve that scope. The service runs on Cloudflare Workers and D1 and is designed to fit their Free plans, subject to usage limits.

## Product definition

One Telegram bot, one owner and one Cloudflare Worker installation. It is a Telegram Bot API controller and OAuth-protected MCP server, not a hosted multi-tenant SaaS product or Telegram userbot.

## Product surfaces

1. **Telegram admin bot:** the only management interface, built from interactive menus.
2. **OAuth authorization:** a short browser waiting page connected to Telegram approve/deny callbacks.
3. **MCP server:** typed Telegram Bot API tools protected by OAuth scopes.
4. **Telegram webhook:** delivers bot commands, menu callbacks and supported observed updates.
5. **Persistence and operations:** D1 with append-only numbered migrations, bounded retention and automated deployment.

## Core behavior

- The first private /start registers the single admin chat.
- /menu opens the Telegram management menu.
- OAuth authorization requests are sent to the admin chat with app identity, scope descriptions and redirect target.
- Approve issues the authorization code; deny returns access_denied.
- Pending approval requests expire after five minutes.
- The menu manages clients, active grants, bot status, observed chats, updates, audit events and data cleanup.
- Archive-content tools require telegram:archive; telegram:read alone does not grant access.
- The browser does not host an owner panel or password login.

## Non-goals

Multi-user administration, web-based owner accounts, passwords, browser sessions, hosted multi-tenant SaaS, Telegram userbot/MTProto behavior, arbitrary Telegram API proxying and complete Telegram message history.
