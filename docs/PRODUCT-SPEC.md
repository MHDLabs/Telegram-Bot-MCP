# Product specification

## Product positioning

Telegram Bot MCP is a personal, OAuth-protected MCP server that turns one Telegram bot into an actionable interface for AI agents. After the owner approves an MCP client in Telegram, connected agents can use typed tools to send messages and supported media, create polls, forward or copy messages, edit supported bot messages, manage selected message state and interact with the supported Telegram Bot API surface.

A key differentiator is `send_rich_message`, which exposes Telegram's official Rich Message Bot API. Agents can send structured Telegram Rich HTML such as headings, lists, tables, collapsible details, quotations, code, formulas, links and supported rich buttons, including right-to-left layouts. This does not require the owner to buy Telegram Premium personally and does not unlock unrelated Premium-only restrictions such as custom emoji eligibility.

## Current release

The latest stable release is [v2.3.1](https://github.com/MHDLabs/Telegram-Bot-MCP/releases/tag/v2.3.1), published on 31 December 2026. It provides **40 typed, scoped MCP tools** and D1 schema version **12**.

The service includes a bounded 30-day local archive of selected messages and immutable pre-edit snapshots. Four archive-content tools require the dedicated `telegram:archive` scope, separate from `telegram:read`; existing clients must reconnect and approve that scope.

The service runs on Cloudflare Workers and D1. The self-service installer provisions an independent installation in the user's own Cloudflare account. Free-tier use is a design target, not a promise of unlimited operation; Cloudflare and Telegram usage limits still apply.

## Product definition

One installation consists of one owner, one Telegram bot, one Cloudflare Worker and one D1 database. It is a Telegram Bot API controller and OAuth-protected MCP server, not a hosted multi-tenant SaaS product or Telegram userbot.

## Product surfaces

1. **Telegram admin bot:** the owner-facing management interface, with interactive menus and the Update Center.
2. **OAuth authorization:** a short browser waiting page connected to Telegram approve/deny callbacks.
3. **MCP server:** 40 typed Telegram Bot API tools protected by per-client OAuth scopes.
4. **Telegram webhook:** delivers bot commands, menu callbacks and supported observed updates.
5. **Self-service installer:** Persian, right-to-left GitHub Pages app that accepts Cloudflare and Telegram credentials and performs a stepwise deployment.
6. **Central Deployer:** stateless Cloudflare Worker that executes one installation step per request and does not host user bots or D1 data.
7. **Independent user Worker + D1:** application runtime and persistent installation state in the user's account.
8. **Release/OTA distribution:** immutable GitHub Releases with Worker bundle, manifest and SHA-256 checksum; the installed Worker checks releases every six hours.

## Installer behavior

The current public installer fixes both Worker and D1 names to `telegram-bot-mcp`. It automatically detects the Cloudflare account from the supplied token and creates a Webhook Secret if one is omitted. If an existing Worker or D1 with the fixed name is found, the installer offers Force Deploy (replace Worker, retain existing binding/data), Delete and fresh install (destructive after two-step confirmation), or Cancel.

Force Deploy and delete-and-fresh-install were live-tested by the owner for the standard-name layout. Nonstandard D1 bindings, shared same-name resources and custom Cron Triggers require separate review; the installer is not a general resource migration tool. See [Self-Service](SELF-SERVICE.md).

## Core behavior

- The first eligible private `/start` registers the single admin unless `TELEGRAM_ADMIN_ID` restricts bootstrap.
- `/menu` opens the Telegram management menu.
- OAuth Authorization Code + PKCE S256 and Telegram owner consent protect MCP access.
- Approve issues the authorization code; Deny returns `access_denied`.
- Pending approval requests expire after five minutes.
- The menu manages clients, active grants, bot status, observed chats, updates, audit events, maintenance and the Update Center.
- Archive-content tools require `telegram:archive`; `telegram:read` alone does not grant access to archived content.
- The Update Center provides manual check, manual application and automatic-update preference controls.

## Non-goals

Multi-user administration, web-based owner accounts, passwords, browser sessions, hosted multi-tenant SaaS, Telegram userbot/MTProto behavior, arbitrary Telegram API proxying and complete Telegram message history.

## Operational and security notes

Autonomous OTA requires the user's Cloudflare API Token to be stored as a Worker secret in that user's account. This is an explicitly deferred security trade-off, not a least-privilege or independently audited design. The service has no built-in owner transfer/recovery workflow. The installer health check confirms Worker responsiveness and webhook registration but does not itself query the live D1 migration registry.