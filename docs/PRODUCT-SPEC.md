# Product specification

## Product definition

Telegram Bot MCP is a self-hosted control panel and MCP interface for one Telegram bot per Cloudflare Worker deployment. Each owner deploys and operates their own instance. This is not a hosted multi-tenant SaaS and not a Telegram userbot.

## Product surfaces

1. **Owner web panel:** setup, owner authentication, status, bot settings, known contacts and chats, webhook health, logs and connected MCP clients.
2. **OAuth authorization:** consent UI hosted by the same installation, independent grants per MCP client, scoped access and revocation.
3. **MCP server:** narrowly defined tools and resources for reading status and performing explicitly authorized bot operations.
4. **Telegram integration:** Bot API calls and inbound updates delivered through a verified webhook.

## Core requirements

- One owner and one bot token per deployment.
- Keep the bot token server-side; never return it to a browser or MCP client.
- Show only contacts and chats actually observed or queried through supported Bot API methods.
- Distinguish current API facts from locally stored observations.
- Provide message composition for text, rich content, media and polls.
- Give agents a concise message-formatting guide and strict input schemas.
- Keep destructive and broadcast actions separate from read-only operations and require suitable authorization/confirmation.
- Keep all repository documentation in English. Do not create translated or parallel-language documentation files.

## Out of scope

Multi-tenant hosting, userbot/MTProto behavior, scraping arbitrary chat history, listing all historical group members, and unrestricted proxying of the Telegram Bot API.
