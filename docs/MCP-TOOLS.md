# MCP tools

The MCP server exposes exactly **39 typed tools** over Streamable HTTP at
`/mcp`. Every request must carry a valid OAuth access token bound to the
`{origin}/mcp` audience, an active grant, and the scope listed for the tool.
Scope checks run server-side in `executeTool` before any Telegram call.
There is no unrestricted Telegram Bot API proxy.

Destructive and administrative tools require `confirm: true` in their
arguments. Without it, the call fails and nothing is sent or changed.

## Read tools — scope `telegram:read`

| Tool | Bot API / source | Description |
| --- | --- | --- |
| `get_bot_info` | `getMe` | Bot identity. |
| `get_webhook_info` | `getWebhookInfo` | Webhook status without exposing the URL or secret. |
| `get_chat_info` | `getChat` | Chat metadata for a numeric chat ID. |
| `list_archived_messages` | D1 | Paginated messages observed in one numeric chat during the 30-day local retention window. |
| `get_archived_message` | D1 | Read one archived message and its stored content metadata. |
| `find_archived_message_by_file_id` | D1 | Find the latest archived message whose retained history referenced a reusable Telegram media `file_id`, including earlier revisions. |
| `list_archived_message_versions` | D1 | List retained pre-edit snapshots for one archived message. |
| `resolve_username_to_id` | Telegram `getChat` + D1 | Resolve public channel/supergroup usernames or exact previously observed usernames. |
| `list_public_channel_posts` | Public `t.me/s` preview | Read recent public channel post previews without bot membership. |
| `get_chat_member_count` | `getChatMemberCount` | Chat member count. |
| `list_observed_chats` | D1 | Paginated chats observed through webhook updates. |
| `search_observed_contacts` | D1 | Paginated observed contacts searchable by ID, name or username; not a global directory. |
| `list_observed_callback_queries` | D1 | Unacknowledged MCP-namespaced callback IDs/data from the last 24 hours. |
| `get_file_info` | `getFile` | File metadata without exposing the tokenized download URL or server path. |
| `download_file` | `getFile` + file endpoint | Returns base64 content for files up to 4 MiB. The bot token and download URL are never returned. |

## Send tools — scope `telegram:send`

| Tool | Bot API | Description |
| --- | --- | --- |
| `send_message` | `sendMessage` | Text/HTML message; supports inline keyboards, reply keyboards, reply parameters and forum topics. |
| `send_rich_message` | `sendRichMessage` | Structured Telegram Rich Message HTML, including RTL options. |
| `send_photo` | `sendPhoto` | Photo by reusable Telegram `file_id`. |
| `send_video` | `sendVideo` | Video by reusable Telegram `file_id`. |
| `send_document` | `sendDocument` | Document by reusable Telegram `file_id`. |
| `send_audio` | `sendAudio` | MP3/M4A audio by `file_id`, with optional caption. |
| `send_voice` | `sendVoice` | Voice message by `file_id` (OGG/OPUS, MP3 or M4A). |
| `send_animation` | `sendAnimation` | GIF or silent MPEG-4 animation by `file_id`. |
| `send_sticker` | `sendSticker` | Telegram sticker by `file_id`. |
| `send_media_group` | `sendMediaGroup` | Album of 2–10 existing photo/video/document/audio file IDs. Document and audio albums must be homogeneous. |
| `send_location` | `sendLocation` | Latitude/longitude; supports forum topic and reply parameters. |
| `send_poll` | `sendPoll` | Poll with 2–10 options; supports forum topic and reply parameters. |
| `forward_message` | `forwardMessage` | Forward an existing message between explicit numeric chat IDs. |
| `copy_message` | `copyMessage` | Copy an existing message without forward attribution. |
| `answer_callback_query` | `answerCallbackQuery` | Acknowledge a callback query, optionally showing a short notification or alert. |
| `upload_document` | `sendDocument` multipart | Upload base64 content as a document; maximum decoded size 8 MiB. Bytes are held in temporary D1 chunks while review is pending, then deleted on a final decision or scheduled expiry cleanup. |

All send tools require explicit user intent and an explicit destination. Never
guess numeric chat IDs. A bot cannot initiate a private conversation with a
user who has not started it.

## Manage tools — scope `telegram:manage`, `confirm: true` required

| Tool | Bot API | Description |
| --- | --- | --- |
| `edit_message_text` | `editMessageText` | Edit a bot-sent text message. |
| `edit_message_caption` | `editMessageCaption` | Edit a message/media caption. |
| `edit_message_reply_markup` | `editMessageReplyMarkup` | Replace or remove an inline keyboard. |
| `delete_message` | `deleteMessage` | Delete a message. |
| `pin_message` | `pinChatMessage` | Pin a message; bot permissions apply. |
| `unpin_message` | `unpinChatMessage` | Unpin exactly one message by required message ID; does not clear all pinned messages. |

## Admin tools — scope `telegram:admin`, `confirm: true` required

| Tool | Bot API | Description |
| --- | --- | --- |
| `set_webhook` | `setWebhook` | Set this Worker's exact HTTPS webhook URL and optional update list. |
| `delete_webhook` | `deleteWebhook` | Remove the Telegram webhook. |

## Key constraints

- The local message archive stores messages delivered through supported webhook updates and messages sent/edited through this MCP server for 30 days. It is not complete Telegram history.
- `list_archived_messages` is restricted to one explicit numeric chat ID and uses bounded pagination; it returns metadata/text fields, not raw webhook payloads.
- Media file-ID tools accept Telegram reusable `file_id` values only, not
  `file_unique_id`, URLs or arbitrary paths. The file ID must be valid for
  this bot.
- Media groups accept existing file IDs only; multipart upload is supported
  by `upload_document`, not album items.
- Uploads are capped at 8 MiB per document. Downloads are capped at 4 MiB,
  below Telegram's platform download ceiling, to bound Worker memory and MCP
  response size.
- `download_file` returns base64 bytes. Never share its output unless the
  user explicitly requested the file.
- The 30-day local archive stores supported message text/captions, selected
  entities and media metadata, and the message's inline `reply_markup`.
  Callback data contained in an archived inline keyboard is therefore part
  of that archived content. The full raw webhook request body is not stored.
- Separate MCP callback telemetry stores only `mcp:`-namespaced callback
  routing data; callback-query records are retained for up to 24 hours.
  Telegram inline keyboard callback data is limited to 64 UTF-8 bytes.
- Reply keyboards and inline keyboards are distinct Telegram structures.
  Only the validated button fields described by the tool schema are accepted.
- Reply/thread options use Telegram's `reply_parameters` and
  `message_thread_id` fields. The bot must have access to the target chat or
  forum topic.

## Failure handling

- Telegram `429` responses surface `retry_after`; the server does not retry
  blindly.
- Telegram API errors are reported without the bot token or tokenized file URL.
- Validation failures, missing scopes and missing confirmation fail before
  any Telegram call.
- Successful message sends return the Telegram message ID.
- Telegram does not provide a general-purpose remote file deletion method.
  `get_file_info` and `download_file` provide metadata and retrieval.
  `upload_document` stores its bytes temporarily in D1 for the approval
  window (maximum 20 minutes); bytes are removed when the request reaches a
  final state, or by the 15-minute expiry sweep for abandoned pending reviews.
