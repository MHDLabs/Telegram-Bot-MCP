# MCP tools

The MCP server exposes exactly 19 tools over Streamable HTTP at
`/mcp`. Every request must carry a valid OAuth access token bound to
the `{origin}/mcp` audience, an active grant, and the scope listed
for the tool. Scope checks run server-side in `executeTool` before
any Telegram call. There is no unrestricted Telegram Bot API proxy:
each tool maps to one allowlisted Bot API method in
`src/telegram.js`, and media is accepted by Telegram `file_id` only
(URLs are rejected).

Destructive and administrative tools require `confirm: true` in the
tool arguments. Without it, the call fails with an error and nothing
is sent or changed.

## Read tools — scope `telegram:read`

| Tool | Bot API method | Description |
| --- | --- | --- |
| `get_bot_info` | `getMe` | Bot identity (id, username, name). |
| `get_webhook_info` | `getWebhookInfo` | Current webhook URL presence and pending update count; secret and full URL are not returned. |
| `get_chat_info` | `getChat` | Chat title, type and metadata for a chat id. |
| `get_chat_member_count` | `getChatMemberCount` | Member count for a chat id. |
| `list_observed_chats` | — (D1) | Chats observed through the webhook, with provenance and first/last-seen timestamps. Supports limit/offset pagination. |
| `search_observed_contacts` | — (D1) | Search or list observed contacts by user ID, name or username. Supports limit/offset pagination; this is not a complete Telegram directory. |

## Send tools — scope `telegram:send`

| Tool | Bot API method | Description |
| --- | --- | --- |
| `send_message` | `sendMessage` | Plain text or HTML message. Optional `parse_mode`. |
| `send_rich_message` | `sendRichMessage` | Telegram Rich Message (HTML up to 32,768 Unicode code points, optional RTL layout and entity-detection control). |
| `send_photo` | `sendPhoto` | Photo by Telegram `file_id`; provide it as `photo` or `file_id`. Optional caption (up to 1024 Unicode code points). |
| `send_video` | `sendVideo` | Video by Telegram `file_id`; provide it as `video` or `file_id`. Optional caption (up to 1024 Unicode code points). |
| `send_document` | `sendDocument` | Document by Telegram `file_id`; provide it as `document` or `file_id`. Optional caption (up to 1024 Unicode code points). The original file name is retained for file IDs. |
| `send_location` | `sendLocation` | Latitude/longitude. |
| `send_poll` | `sendPoll` | Poll question and 2–10 options. |
| `forward_message` | `forwardMessage` | Forward a message using explicit numeric source and destination chat IDs. |

Send tools use D1-backed fixed-window rate limits per grant and tool: 30 calls per minute for send tools. Other tool scopes are limited to 120 calls per minute per grant and tool. See `docs/SPEC-NOTES.md`.

## Manage tools — scope `telegram:manage`, `confirm: true` required

| Tool | Bot API method | Description |
| --- | --- | --- |
| `edit_message_text` | `editMessageText` | Replace the text of a message the bot sent. |
| `delete_message` | `deleteMessage` | Delete a message. |
| `pin_message` | `pinChatMessage` | Pin a message in a chat, optionally without notification. |

## Admin tools — scope `telegram:admin`, `confirm: true` required

| Tool | Bot API method | Description |
| --- | --- | --- |
| `set_webhook` | `setWebhook` | Set the webhook URL and optional allowed update types. URL must be this Worker's exact HTTPS origin and webhook path. |
| `delete_webhook` | `deleteWebhook` | Remove the webhook. |

## Failure handling

- A Telegram `429` response surfaces `retry_after` in the error; the server does not retry blindly.
- Telegram API errors are reported without the bot token and without request bodies that could contain secrets.
- Validation failures (bad chat id, text too long, missing confirmation, missing scope) fail before any Telegram call.
- Successful send results include the Telegram `message_id`; `forward_message` returns the forwarded message id.

## Not exposed

Audio, voice, animation, stickers, media groups, keyboards, reply markup, file upload/download, `getUpdates` polling, poll-vote retrieval and all other Bot API methods are not exposed as MCP tools. Media sending accepts Telegram `file_id` only. See `docs/SPEC-NOTES.md` and `docs/TELEGRAM-CAPABILITIES.md`.
