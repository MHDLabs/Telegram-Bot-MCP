# MCP tools

The MCP server exposes exactly 18 tools over Streamable HTTP at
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
| `get_webhook_info` | `getWebhookInfo` | Current webhook URL and pending update count. |
| `get_chat_info` | `getChat` | Chat title, type and metadata for a chat id. |
| `get_chat_member_count` | `getChatMemberCount` | Member count for a chat id. |
| `list_observed_chats` | — (D1) | Chats and contacts observed through the webhook, with provenance and first/last-seen timestamps. No message text is returned. |

Read tools cause no Telegram side effects.

## Send tools — scope `telegram:send`

| Tool | Bot API method | Description |
| --- | --- | --- |
| `send_message` | `sendMessage` | Plain text or HTML message. Optional `parse_mode`, `thread_id`, `disable_notification`. |
| `send_rich_message` | `sendRichMessage` | Telegram Rich Message (HTML up to 32,768 Unicode code points, optional RTL layout, optional entity detection). |
| `send_photo` | `sendPhoto` | Photo by Telegram `file_id`, optional caption. |
| `send_video` | `sendVideo` | Video by Telegram `file_id`, optional caption. |
| `send_document` | `sendDocument` | Document by Telegram `file_id`, optional caption and filename. |
| `send_location` | `sendLocation` | Latitude/longitude, optional live period and accuracy. |
| `send_poll` | `sendPoll` | Poll question, options (2–10), optional anonymity and type. |
| `forward_message` | `forwardMessage` | Forward a message from one observed chat to another. |

Send tools are rate-limited per grant (30 per minute per tool, in
memory per isolate; see `docs/SPEC-NOTES.md`).

## Manage tools — scope `telegram:manage`, `confirm: true` required

| Tool | Bot API method | Description |
| --- | --- | --- |
| `edit_message_text` | `editMessageText` | Replace the text of a sent message. |
| `delete_message` | `deleteMessage` | Delete a message. |
| `pin_message` | `pinChatMessage` | Pin a message in a chat, optionally without notification. |

## Admin tools — scope `telegram:admin`, `confirm: true` required

| Tool | Bot API method | Description |
| --- | --- | --- |
| `set_webhook` | `setWebhook` | Set the webhook URL and optional secret token. The URL must be HTTPS. |
| `delete_webhook` | `deleteWebhook` | Remove the webhook. |

## Failure handling

- A Telegram `429` response surfaces `retry_after` in the error;
  the server does **not** retry blindly.
- Telegram API errors are reported without the bot token and
  without request bodies that could contain secrets.
- Validation failures (bad chat id, text too long, missing
  confirmation, missing scope) fail before any Telegram call.
- The tool result for a successful send includes the Telegram
  `message_id`; for `forward_message`, the forwarded message id.

## Not exposed

Audio, voice, animation, stickers, media groups, keyboards, reply
markup, file upload/download, `getUpdates` polling and all other
Bot API methods are not exposed as tools. See
`docs/SPEC-NOTES.md`.
