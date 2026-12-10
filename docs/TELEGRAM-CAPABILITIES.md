# Telegram Bot API capability boundaries

This document is a capability map, not a claim that every Bot API feature is implemented in this MCP server.

## Messaging

The current MCP server implements:

- `send_message` for plain text and Telegram's regular HTML parse mode.
- `send_rich_message` for Telegram Rich Messages using the official `sendRichMessage` method and the `InputRichMessage.html` field.
- Optional right-to-left layout through `is_rtl`.
- Optional automatic entity-detection control through `skip_entity_detection`.

Telegram Rich HTML supports structured headings, paragraphs, lists, tables, block quotations, collapsible details, code blocks, footers, dividers, links, date/time elements, formulas and supported rich buttons. The Rich Message text limit is 32768 Unicode code points. CSS and JavaScript are not supported. Rich HTML buttons do not imply that this MCP server receives callback updates.

Other potential Bot API families include media, media groups, documents, audio, voice, video, animation, stickers, locations, polls, quizzes, contact and venue messages, inline/reply keyboards, callbacks, message edits/deletions and supported forwarding/copy operations. These are not exposed by the current MCP tools unless explicitly listed above.

## Bot and chat management

Depending on Bot API permissions and methods, a bot may inspect its own identity, webhook status, commands, supported profile/settings, chat metadata, member counts and selected member/admin information. Administrative operations require the bot to have the relevant rights.

## Inbound updates

A webhook can receive only the update types configured for it and visible to the bot. Group privacy mode affects which messages are delivered. Some member updates require appropriate bot privileges and explicit allowed-update configuration.

## Hard limits

- A bot cannot start a private chat with a user who has not initiated contact.
- The Bot API does not offer a general endpoint for downloading arbitrary complete chat history.
- There is no general complete directory of every user or group the bot has ever encountered.
- Group message visibility depends on privacy mode, membership, permissions and update configuration.
- Webhook delivery and getUpdates polling cannot be used simultaneously for the same bot.
- Some operations and fields depend on Bot API version and client support.

## Implementation rule

Before adding a capability, verify the current official Bot API method, permissions, limits and update behavior. Add a typed tool only when the use case is clear; do not expose a generic method proxy.
