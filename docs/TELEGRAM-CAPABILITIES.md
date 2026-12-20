# Telegram Bot API capability boundaries

This document is a capability map, not a claim that every Bot API feature is implemented in this MCP server.

## Messaging

The current MCP server implements:

- `send_message` for plain text and Telegram's regular HTML parse mode.
- `send_rich_message` for Telegram Rich Messages using the official `sendRichMessage` method and the `InputRichMessage.html` field.
- `send_message` with validated inline keyboards, reply keyboards, reply parameters and forum topic threading.
- Audio, voice, animation and sticker delivery by reusable Telegram `file_id`, plus 2–10 item media albums.
- Message copying, caption editing, inline-keyboard editing/removal and callback-query acknowledgement.
- Multipart document upload (8 MiB cap), file metadata lookup and base64 download (4 MiB cap).
- Optional right-to-left layout through `is_rtl`.
- Optional automatic entity-detection control through `skip_entity_detection`.

Telegram Rich HTML supports structured headings, paragraphs, lists, tables, block quotations, collapsible details, code blocks, footers, dividers, links, date/time elements, formulas and supported rich buttons. The Rich Message text limit is 32768 Unicode code points. CSS and JavaScript are not supported. Rich HTML buttons do not imply that this MCP server receives callback updates.

The `send_rich_message` tool calls Telegram's official `sendRichMessage` Bot API method. The Rich Message bot capability does not require the bot owner to purchase a personal Telegram Premium subscription. This does not unlock every Premium-only feature: custom emoji and other separately restricted capabilities remain subject to Telegram's own eligibility and API rules.

Other potential Bot API families include quizzes, contact and venue messages, arbitrary file uploads for all media types, inline mode, payment flows, chat/member administration, reactions and additional message methods. These are not exposed unless explicitly listed above.

## Bot and chat management

Depending on Bot API permissions and methods, a bot may inspect its own identity, webhook status, commands, supported profile/settings, chat metadata, member counts and selected member/admin information. Administrative operations require the bot to have the relevant rights.

## Inbound updates

The webhook recognizes and records these Bot API update families: messages and edits, channel posts and edits, business connections/messages/deletions, guest messages, message reactions and reaction counts, inline/chosen-inline results, callback queries, widget/shared-widget queries, shipping and pre-checkout queries, paid-media purchases, polls and poll answers, bot/chat membership, join requests, chat boosts, managed-bot changes, subscription changes and stopped message generation.

Only update ID/type, chat ID, user IDs, derived chat/contact metadata and audit provenance are stored. For callback queries, a separate short-lived table stores the opaque callback-query ID, chat/user/message identifiers and timestamps. Only callback data explicitly prefixed with `mcp:` is retained (maximum 64 UTF-8 bytes) for up to 24 hours; other callback payloads, raw update JSON, message text, widget data and payment details are not persisted. Admin commands and menu callbacks are recorded as `handled`; supported update families without an application handler are recorded as `observed`; unknown update types are recorded as `unsupported`. All three terminal states are acknowledged and deduplicated.

Telegram does not deliver every update by default. In particular, `chat_member`, `message_reaction` and `message_reaction_count` must be included explicitly in `allowed_updates`; relevant bot permissions are also required. The MCP `set_webhook` tool accepts up to 30 allowed update types. Group privacy mode and bot permissions still control what can be observed.

## Hard limits

- A bot cannot start a private chat with a user who has not initiated contact.
- The Bot API does not offer a general endpoint for downloading arbitrary complete chat history.
- There is no general complete directory of every user or group the bot has ever encountered.
- Group message visibility depends on privacy mode, membership, permissions and update configuration.
- Webhook delivery and getUpdates polling cannot be used simultaneously for the same bot.
- Some operations and fields depend on Bot API version and client support.

## Implementation rule

Before adding a capability, verify the current official Bot API method, permissions, limits and update behavior. Add a typed tool only when the use case is clear; do not expose a generic method proxy.
