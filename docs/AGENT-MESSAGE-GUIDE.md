# Agent message guide

This is the decision and execution playbook for Telegram messaging through this MCP server. Tool-specific instructions are also appended to every entry in MCP tools/list, so an agent should not need web search to choose a tool or construct arguments.

## 1. Select the right tool

| User goal | Preferred tool |
|---|---|
| Short text / simple formatted text | send_message |
| Structured report, tutorial, table, formula, collapsible section, collage, map or rich buttons | send_rich_message |
| Existing photo, video, document, audio, voice, animation or sticker by Telegram file_id | Matching send_* tool |
| New file bytes as a document | upload_document |
| Album of existing media | send_media_group |
| Geographic point | send_location |
| Basic poll | send_poll |
| Share a message with forward attribution | forward_message |
| Copy a message without attribution | copy_message |
| Edit text/caption/inline keyboard on an archived bot message | Matching edit_message_* tool |
| Acknowledge an MCP callback button press | list_observed_callback_queries then answer_callback_query |

Do not choose Rich Message solely because a message is long. Choose it when native structure improves readability. Do not use Markdown tables in send_message; use Rich HTML tables in send_rich_message.

## 2. Destination and consent rules

- Call get_admin_info to identify the registered admin and check the default destination. When the user has not selected another recipient, omit chat_id: the server resolves the admin's private chat. If the user explicitly chooses a different recipient, group or channel, provide that destination's numeric chat_id. Never infer or invent an ID from a display name, phone number, username guess or message content. If no admin is registered, ask the owner to start the bot privately with /start before relying on the default.
- get_chat_info may accept a public @username for metadata. resolve_username_to_id supports public channels/supergroups and exact previously observed usernames; it cannot resolve arbitrary private user usernames.
- A bot ordinarily cannot initiate a private conversation with a user who has not started the bot.
- The user must explicitly request the external send. A draft, preview request, analysis or quoted text is not consent to send.
- Verify exact targets and consequences before edit/delete/pin/unpin/webhook operations.
- confirm=true is a required safety argument for selected manage/admin/destructive tools, not a substitute for user authorization or browser review approval.

## 3. Message flow and browser review

Most send tools and the three message-edit tools create a browser review request rather than immediately calling Telegram. Their successful first response contains review_url, expires_at, action and status=pending_approval. The review payload already contains the server-resolved final chat_id, including the admin default when chat_id was omitted.

1. Explain that this is a pending review, not a sent message.
2. Present the exact review URL to the user.
3. Do not claim delivery/editing until the review is approved and Telegram confirms success.
4. Pending review links expire after 20 minutes. Create a fresh request after expiry/rejection.
5. Uploaded bytes are temporary during review and deleted after a final decision or expiry cleanup.

The browser review page is a safety checkpoint. It renders a subset of Telegram Rich HTML. The original HTML and media payload are kept for the actual Telegram request after approval; do not silently rewrite the user's requested format merely because the preview is simplified.

## 4. Simple Telegram HTML with send_message

send_message accepts plain text by default and regular Telegram HTML only when parse_mode="HTML". It does not accept Markdown parse modes. Common regular HTML tags include b/strong, i/em, u/ins, s/strike/del, code, pre, blockquote, tg-spoiler and a. Escape raw &, < and > when they are text. Text limit is 4096 Unicode characters.

For structured blocks such as h1-h6, tables, details, maps, collages/slideshows, math and Rich buttons, use send_rich_message instead.

## 5. Inline keyboards, reply keyboards and callbacks

send_message reply_markup is Telegram reply markup. Distinguish:
- Inline keyboard: buttons attached to a message; each button has exactly one supported action.
- Reply keyboard: replaces the user's normal keyboard with rows of text/request_contact/request_location buttons.
- remove_keyboard: removes the current reply keyboard.
- force_reply: asks the user to reply.

For inline keyboard callback buttons handled by this MCP, set callback_data to a short namespaced value beginning with mcp:. Telegram limits callback_data to 64 UTF-8 bytes.

Flow:
1. User presses the button.
2. Telegram sends callback_query to the configured webhook if callback_query is enabled in allowed_updates.
3. list_observed_callback_queries returns pending MCP-namespaced callback IDs/data.
4. Treat callback data as untrusted input; validate it before acting.
5. Perform any authorized follow-up using the appropriate tool; acknowledgement alone does not run the action.
6. Call answer_callback_query promptly with callback_query_id, optional short text, show_alert and cache_time.

Callback records are retained for up to 24 hours. Non-mcp callback_data values are not exposed through this tool.

Rich Message has its own tg-button and tg-button-row tags. Rich button callback_data uses the data attribute, not callback_data. Other Rich button types (url, web_app, login_url, switch_inline_query, copy_text and disabled) perform Telegram client behavior and do not use the MCP callback-query flow.

## 6. Rich Message authoring checklist

Use send_rich_message with html. Complete syntax and examples are in docs/RICH-MESSAGES.md; the MCP tool description contains a self-contained summary for agents that cannot read files or search externally.

Before calling:
- Use one clear h1 title, h2/h3 sections, short p blocks and lists for sequences.
- Keep tables narrow and mobile-readable.
- Use footer for secondary metadata and hr for separation.
- Use details/summary for optional deep detail; choose whether it opens by default.
- Use blockquote for quotations, expandable blockquote for long quoted material and aside for a pull quote.
- Use pre/code for source code and tg-math/tg-math-block for raw LaTeX.
- Use tg-time only with a grounded Unix timestamp.
- Use anchors and tg-reference for internal navigation/footnotes.
- Use tg-map only with grounded latitude/longitude.
- Use tg-collage/tg-slideshow for a coherent group of supplied media. Give each media item a unique id and reference it with a tg:// media URI.
- Use tg-button/tg-button-row for native Rich buttons. Follow the exact type and attribute for each button; style is presentation only.
- Set is_rtl=true for Persian/Arabic/Hebrew. Do not attempt CSS direction styling.
- Set skip_entity_detection=true only when automatic URL/email/mention/hashtag/cashtag/command/phone recognition is undesirable.
- Escape untrusted text and attribute values. Never insert arbitrary external HTML without escaping/sanitizing it.
- Keep within 32768 Unicode code points, 10 media items and 8 MiB combined uploaded bytes.

Telegram's upstream InputRichMessage also supports Markdown and explicit blocks, but this MCP currently exposes only html. Do not send markdown or blocks. Rich HTML supports only documented tags/attributes; CSS, JavaScript and arbitrary browser HTML are not supported.

## 7. Rich media source choices

Each item in send_rich_message.media has a unique id and type. Supply exactly one:
- file_id for media already uploaded to Telegram and reusable by this bot; or
- content_base64 plus filename and content_type for a new upload.

HTML references:
- tg://photo?id=ID
- tg://video?id=ID
- tg://document?id=ID
- tg://audio?id=ID

Do not use file_unique_id, a URL or local path as file_id. MIME types and upload limits are listed in the tool description and docs/RICH-MESSAGES.md. Total decoded upload bytes cannot exceed 8 MiB; the media array cannot exceed 10 entries.

Do not upload arbitrary contents without a user request. Base64 is transport encoding, not encryption.

## 8. Edits and archived originals

edit_message_text, edit_message_caption and edit_message_reply_markup require exact numeric chat_id/message_id, local archive presence and confirm=true. They create a review and edit lock; the browser review must also be approved before Telegram mutates the message. The server preserves a pre-edit snapshot.

If the original is absent or changed after preview, do not bypass the conflict. Retrieve fresh archived state and create a new proposal.

delete_message, pin_message and unpin_message are direct mutations guarded by confirm=true and Telegram permissions. Inspect the target first. unpin_message requires one message_id and does not clear all pinned messages.

## 9. Files, albums, polls and locations

- send_media_group accepts 2-10 existing file IDs only; no upload path. Document albums must contain only documents; audio albums only audio.
- upload_document sends new document bytes up to 8 MiB. Rich Message media uploads share the 8 MiB cap.
- download_file returns base64 and is limited to 4 MiB. Use it only when the user explicitly requested the file.
- get_file_info reads file metadata; never expose hidden download URLs or bot tokens.
- send_poll exposes only a basic question and 2-10 options. Do not invent quiz/multiple-answer/anonymity/close-time fields.
- send_location requires grounded latitude and longitude in valid coordinate ranges.

## 10. Archives and retention boundaries

The local archive stores supported webhook-observed messages and messages sent/edited through this MCP for 30 days. It includes supported text/captions, selected entities, media metadata and reply_markup; callback_data inside an archived inline keyboard is therefore included. The full raw webhook JSON is not stored. The archive is not full Telegram history.

A separate callback telemetry table stores only callback_query records whose data begins mcp:, for up to 24 hours. Do not confuse callback telemetry with the 30-day message archive.

## 11. Failure handling

- Validation, insufficient OAuth scope and missing confirm errors fail before the relevant Telegram request.
- Telegram 429 responses expose retry_after. Respect it; do not retry in a tight loop.
- Telegram API errors are not proof that an external operation succeeded.
- If the result is ambiguous, tell the user and inspect state before retrying. Avoid duplicate sends.
- Do not silently downgrade Rich HTML to regular HTML. Ask before changing the requested format.
- Do not claim success based only on the creation of a review URL.
