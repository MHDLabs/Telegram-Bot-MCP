# Product specification

## Product definition

Telegram Bot MCP is a self-hosted owner panel and OAuth-protected MCP interface for one Telegram bot per Cloudflare Worker deployment. Each owner deploys and operates an independent installation. This is not a hosted multi-tenant SaaS and not a Telegram userbot.

## Product surfaces

1. **Owner web panel:** one-time setup, login, status, bot settings, observed contacts and chats, webhook health, event history and connected MCP clients.
2. **OAuth authorization:** consent hosted by the same installation, independent grants per MCP client, least-privilege scopes and revocation.
3. **MCP server:** typed tools and resources for reading bot state and performing explicitly authorized bot operations.
4. **Telegram integration:** official Bot API calls and inbound updates delivered through a verified webhook.
5. **Operations:** migrations, retention, audit events, backup/restore and controlled deployment.

## Core requirements

- One owner and one bot token per deployment.
- Owner authentication and MCP client authorization are separate.
- Keep the bot token server-side in Worker secrets; never return it to a browser or MCP client.
- Deny unauthenticated MCP access by default.
- Every tool declares and enforces a required OAuth scope.
- Show only contacts and chats actually observed or queried through supported Bot API methods.
- Distinguish current API facts from locally stored observations.
- Provide typed message composition for supported text, rich content, media and polls.
- Keep destructive and broadcast actions separate from read-only operations and require suitable authorization/confirmation.
- Keep all repository documentation in English. Do not create translated or parallel-language documentation files.

## Product quality goals

- Minimal operational footprint and low recurring cost.
- Clear installation and upgrade path for a single owner.
- Safe defaults and least privilege.
- Reproducible tests and deployment.
- Honest capability descriptions that match Telegram Bot API limitations.

## Out of scope

Multi-tenant hosting, userbot/MTProto behavior, scraping arbitrary chat history, listing all historical group members, unrestricted proxying of the Telegram Bot API, public account registration and external identity-provider dependency.
