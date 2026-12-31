# MCP tools

The MCP server exposes exactly **40 typed tools** over Streamable HTTP at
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
| `get_admin_info` | D1 | Registered admin identity and default private destination. |
| `get_webhook_info` | `getWebhookInfo` | Webhook status without exposing the URL or secret. |
| `get_chat_info` | `getChat` | Chat metadata for a numeric chat ID. |
| `resolve_username_to_id` | Telegram `getChat` + D1 | Resolve public channel/supergroup usernames or exact previously observed usernames. |
| `list_public_channel_posts` | Public `t.me/s` preview | Read recent public channel post previews without bot membership. |
| `get_chat_member_count` | `getChatMemberCount` | Chat member count. |
| `list_observed_chats` | D1 | Paginated chats observed through webhook updates. |
| `search_observed_contacts` | D1 | Paginated observed contacts searchable by ID, name or username; not a global directory. |
| `list_observed_callback_queries` | D1 | Unacknowledged MCP-namespaced callback IDs/data from the last 24 hours. |
| `get_file_info` | `getFile` | File metadata without exposing the tokenized download URL or server path. |
| `download_file` | `getFile` + file endpoint | Returns base64 content for files up to 4 MiB. The bot token and download URL are never returned. |

## Archive tools — scope `telegram:archive`

| Tool | Source | Description |
| --- | --- | --- |
| `list_archived_messages` | D1 | Paginated messages observed in one numeric chat during the 30-day local retention window. |
| `get_archived_message` | D1 | Read one archived message and its stored content metadata. |
| `find_archived_message_by_file_id` | D1 | Find the latest archived message whose retained history referenced a reusable Telegram media `file_id`, including earlier revisions. |
| `list_archived_message_versions` | D1 | List retained pre-edit snapshots for one archived message. |

Existing OAuth grants do not include `telegram:archive`. A client must reconnect and approve it before reading archive content.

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
| `forward_message` | `forwardMessage` | Forward an existing message accessible to the bot; source IDs remain explicit while destination defaults to the registered admin private chat. |
| `copy_message` | `copyMessage` | Copy an existing message accessible to the bot without forward attribution; supports a replacement caption, caption entities or HTML parse mode, caption placement, and an explicit inline keyboard. |
| `answer_callback_query` | `answerCallbackQuery` | Acknowledge a callback query, optionally showing a short notification or alert. |
| `upload_document` | `sendDocument` multipart | Upload base64 content as a document; maximum decoded size 8 MiB. Bytes are sent directly in the Telegram multipart request and are not persisted to D1 for review. |

The `copy_message` destination archive is reconstructed from the locally archived source because Telegram returns only a `MessageId`, not the complete destination `Message`. The destination archive is marked as a partial snapshot: source media metadata and file IDs are retained only under `copied_from` provenance and are not indexed as destination media. The source album identifier is cleared and only an explicitly supplied keyboard is stored. A `message_id` of zero is reported as successful but is not archived because it is not addressable yet.

All send tools require explicit user intent. If chat_id is omitted, the server resolves the registered admin's private chat as the default destination. Use get_admin_info to inspect the registered admin; the admin must first start the bot privately with /start. Supply an explicit numeric chat_id only when the user chooses another recipient, group or channel. Never guess or invent chat IDs. A bot cannot initiate a private conversation with a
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
  entities, media metadata, structured Rich Message content and nested media
  file IDs, and the message's inline `reply_markup`.
  Callback data contained in an archived inline keyboard is therefore part
  of that archived content. The full raw webhook request body is not stored.
- Separate MCP callback telemetry stores only `mcp:`-namespaced callback
  routing data; callback-query records are retained for up to 24 hours.
  Telegram inline keyboard callback data is limited to 64 UTF-8 bytes.
- Reply keyboards and inline keyboards are distinct Telegram structures.
  Only the validated button fields described by the tool schema are accepted.
- Webhook setup and the `set_webhook` tool subscribe only to update types
  supported by this Worker. `shipping_query` and `pre_checkout_query` are
  rejected because their required payment-answer handlers are not implemented.
- Reply/thread options use Telegram's `reply_parameters` and
  `message_thread_id` fields. The bot must have access to the target chat or
  forum topic.

## Failure handling

- All `telegram:send` tools share a fixed 60-second limit of 30 weighted units
  per OAuth grant, regardless of tool name. Each `send_media_group` item
  consumes one unit; other send-scope tool calls consume one unit.
- Telegram `429` responses surface `retry_after`; the server does not retry
  blindly. A Telegram `4xx` rejection is reported as a definitive
  `delivery_status: "failed"`.
- Timeouts, network failures, unreadable successful/5xx responses and HTTP
  `5xx` responses return `delivery_status: "unknown"`: Telegram may already
  have accepted the operation. Agents must not retry automatically; inspect
  the destination before retrying.
- Telegram API errors are reported without the bot token or tokenized file URL.
- Validation failures, missing scopes and missing confirmation fail before
  any Telegram call.
- Successful message sends return the Telegram message ID.
- Telegram does not provide a general-purpose remote file deletion method.
  `get_file_info` and `download_file` provide metadata and retrieval.
  `upload_document` sends its bytes directly in the Telegram multipart request;
  upload bytes are not staged in D1 for review.


## Full argument reference

The runtime tool descriptions include the corresponding operating instructions. This section records the complete argument surface so a tool consumer can work offline.

### Read tools

| Tool | Arguments | Behavior / output |
|---|---|---|
| get_bot_info | None | getMe identity metadata. |
| get_admin_info | None | Registered Telegram admin user_id/chat_id and default private destination; read-only. |
| get_webhook_info | None | Safe webhook status, pending count and last error metadata; never exposes webhook URL/secret. |
| get_chat_info | chat_id: numeric ID or public @username | getChat metadata. Does not resolve arbitrary private user usernames. |
| resolve_username_to_id | username 5-32 alphanumeric/underscore, optional @ | Public channel/supergroup resolution or exact observed username match; not arbitrary private users. |
| list_public_channel_posts | channel_username without @; limit 1-20 default 10; optional before_message_id | Public t.me/s HTML preview only; returns available post text/metadata and links. |
| get_chat_member_count | numeric chat_id | Current member count only. |
| list_observed_chats | limit 1-100 default 50; offset 0-10000 default 0 | Chats observed through supported webhook updates, not a global directory. |
| search_observed_contacts | optional query 1-128; limit 1-100 default 50; offset 0-10000 default 0 | Search/paginate contacts already observed by the bot. |
| list_observed_callback_queries | limit 1-100 default 50; offset 0-10000 default 0 | Unacknowledged callback IDs/data only for callback_data beginning mcp:, retained up to 24 hours. |
| get_file_info | reusable file_id | getFile metadata; no tokenized download URL/path. |
| download_file | reusable file_id | Base64 bytes up to 4 MiB; do not expose unless requested. |

### Archive tools

| Tool | Arguments | Behavior / output |
|---|---|---|
| list_archived_messages | chat_id required; limit 1-100 default 50; offset 0-10000 default 0 | Chat-scoped archive page with has_more and next_offset. 30-day local coverage only. |
| get_archived_message | chat_id numeric; message_id positive integer | One archived message with selected text/caption/media/reply_markup metadata. |
| find_archived_message_by_file_id | file_id required | Finds latest archived message state whose retained history referenced that reusable file_id. |
| list_archived_message_versions | chat_id; positive message_id; limit 1-50 default 20 | Retained pre-edit snapshots for 30 days. |

All four archive tools require telegram:archive. Existing OAuth grants must be renewed with that scope approved before these calls can succeed.

### Send tools

| Tool | Arguments | Constraints |
|---|---|---|
| send_message | optional chat_id; text 1-4096; optional parse_mode='HTML'; optional message_thread_id; reply_parameters; reply_markup | Plain text by default. reply_parameters: positive message_id, optional chat_id, allow_sending_without_reply, quote max 1024, quote_parse_mode='HTML', quote_position >=0. |
| send_rich_message | optional chat_id; html; is_rtl; skip_entity_detection; media[] | HTML max 32768 Unicode code points; media max 10 unique IDs, types photo/video/document/audio/animation/voice; exactly one file_id or content_base64; upload requires filename/content_type; max 8 MiB total. See RICH-MESSAGES.md. |
| send_photo | optional chat_id; exactly one photo or file_id; optional caption max 1024; thread/reply/reply_markup | Existing reusable file_id only. |
| send_video | optional chat_id; exactly one video or file_id; optional caption max 1024; thread/reply/reply_markup | Existing reusable file_id only; no base64 upload. |
| send_document | optional chat_id; exactly one document or file_id; optional caption max 1024; thread/reply/reply_markup | Existing reusable file_id only; use upload_document for new bytes. |
| send_audio | optional chat_id; exactly one audio or file_id; optional caption max 1024; thread/reply/reply_markup | Existing reusable file_id only; no upload. |
| send_voice | optional chat_id; exactly one voice or file_id; optional caption max 1024; thread/reply/reply_markup | Existing reusable file_id only; no upload. |
| send_animation | optional chat_id; exactly one animation/file_id/content_base64; upload filename + content_type; optional caption/thread/reply/reply_markup | Upload content_type image/gif or video/mp4; shared decoded max 8 MiB. |
| send_sticker | optional chat_id; exactly one sticker/file_id/content_base64; upload filename + content_type; thread/reply/reply_markup | No caption. Upload content_type image/webp, application/x-tgsticker or video/webm; max 8 MiB. |
| send_media_group | optional chat_id; media array 2-10 of type photo/video/document/audio and reusable media file_id; optional caption max 1024 and parse_mode='HTML' per item; optional message_thread_id/reply_parameters | No URL or upload path; document/audio groups must be homogeneous. |
| send_location | optional chat_id; latitude -90..90; longitude -180..180; optional thread/reply/reply_markup | Use grounded coordinates only. |
| send_poll | optional chat_id; question 1-300; 2-10 string options of 1-100 each; optional thread/reply/reply_markup | The server converts each string into an `InputPollOption` object with a `text` field. Basic poll schema only. |
| forward_message | optional destination chat_id; source from_chat_id; positive message_id; optional destination message_thread_id | Keeps forward attribution. |
| copy_message | optional destination chat_id; source from_chat_id; positive message_id; optional caption max 1024, parse_mode='HTML', message_thread_id | Copies without forward attribution. |
| answer_callback_query | callback_query_id; optional text max 200; show_alert; cache_time 0-86400 | Acknowledges MCP-namespaced callback; does not execute associated business action. |
| upload_document | optional chat_id; filename; content_base64; optional content_type/caption/thread/reply/reply_markup | Filename 1-128 ASCII letters/digits/dot/underscore/space/hyphen; decoded max 8 MiB; multipart sendDocument immediately; upload bytes are not retained in D1. |

Common thread/reply fields where shown:
- message_thread_id: optional positive forum/private-topic integer.
- reply_parameters: positive message_id; optional numeric chat_id; allow_sending_without_reply; quote max 1024; quote_parse_mode='HTML'; quote_position non-negative.
- reply_markup: one of inline keyboard, reply keyboard, remove_keyboard or force_reply where the specific tool schema includes it.

### Manage tools

| Tool | Arguments | Constraints |
|---|---|---|
| edit_message_text | chat_id; positive message_id; text 1-4096; optional parse_mode='HTML'; optional inline reply_markup; confirm=true | Original must be in local archive; the edit is applied immediately after confirm=true and a pre-edit snapshot is preserved. |
| edit_message_caption | chat_id; positive message_id; optional caption max 1024; optional parse_mode='HTML'; optional inline reply_markup; confirm=true | Original must be archived; the edit is applied immediately after confirm=true and a pre-edit snapshot is preserved. |
| edit_message_reply_markup | chat_id; positive message_id; optional reply_markup.inline_keyboard; confirm=true | Up to 100 rows and 8 buttons per row; empty array removes inline buttons; original must be archived; the change is applied immediately after confirm=true. |
| delete_message | chat_id; positive message_id; confirm=true | Direct destructive mutation; Telegram time/permission restrictions apply. |
| pin_message | chat_id; positive message_id; optional disable_notification; confirm=true | Requires bot pin rights/admin permission. |
| unpin_message | chat_id; positive message_id; confirm=true | Requires explicit message_id; unpins exactly one message. |

### Admin tools

| Tool | Arguments | Constraints |
|---|---|---|
| set_webhook | HTTPS url; optional allowed_updates array max 30; confirm=true | URL must equal this Worker's exact origin and /webhook/telegram route; Worker secret must already be configured and is injected server-side. |
| delete_webhook | optional drop_pending_updates; confirm=true | false/omitted retains pending updates; true discards them. |

## Direct-send and confirmation behavior

All telegram:send tools execute the requested Bot API operation immediately when invoked. They do not create a browser preview, a pending approval request, or an admin callback. Tool invocation is the send action, so the agent must verify the user's explicit intent, exact destination and payload before calling it.

The three message-edit tools also apply their change immediately, but retain their required confirm: true argument, require an archived bot message, preserve a pre-edit snapshot, and use a short-lived lock to prevent concurrent edits. Delete, pin, unpin and webhook operations remain direct mutations with their own confirm: true gates and permission checks.

The OAuth authorization flow is separate: a browser waiting page may still poll for an explicit approval or denial from the registered Telegram admin when an MCP client connects. Read-only public-channel preview is also independent of message sending.
