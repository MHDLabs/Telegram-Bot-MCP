# Telegram Bot API capability boundaries

This document separates (1) capabilities implemented by this MCP server, (2) Rich HTML syntax forwarded to Telegram, and (3) upstream Bot API features not exposed as MCP inputs.

## Messaging methods implemented by this MCP

- send_message: plain text or regular Telegram HTML; inline/reply keyboards, reply parameters and forum topics.
- send_rich_message: official sendRichMessage using InputRichMessage.html; is_rtl, skip_entity_detection and up to 10 media descriptors using reusable file IDs or bounded uploads.
- send_photo, send_video, send_document: existing Telegram reusable file_id only.
- send_audio, send_voice: existing file_id only.
- send_animation, send_sticker: reusable file_id or bounded base64 upload using the permitted MIME types.
- send_media_group: album of 2-10 existing photo/video/document/audio file IDs; no URL/upload path.
- upload_document: multipart upload from base64 bytes, maximum 8 MiB.
- send_location and send_poll: current narrow typed schemas only.
- forward_message and copy_message: explicit from_chat_id/message_id source identifiers; destination chat_id may be omitted to use the registered admin private chat or supplied explicitly when the user selects another target.
- edit_message_text, edit_message_caption, edit_message_reply_markup: archived bot messages only, preview/review and explicit confirmation.
- delete_message, pin_message and unpin_message: typed single-message operations; confirmation and Telegram permissions apply.
- list_observed_callback_queries / answer_callback_query: MCP-namespaced callback telemetry and acknowledgement.
- get_file_info / download_file: metadata and bounded retrieval; download maximum 4 MiB.

All sends and the three supported edit flows create an expiring browser review. The Telegram mutation happens only after review approval. Direct destructive/admin operations have their own confirm=true gate. See docs/MCP-TOOLS.md for every input and constraint.

## Rich Message HTML surface forwarded to Telegram

send_rich_message forwards the original html payload to Telegram. Use only currently documented Telegram Rich HTML tags. The current upstream Rich HTML surface includes:

- Inline text: b, strong, i, em, u, ins, s, strike, del, code, mark, sub, sup, tg-spoiler.
- Links and references: a href/name, tg-reference, tg-emoji, img src for supported emoji/media forms, tg-time.
- Math: tg-math and tg-math-block; formula bodies are raw LaTeX.
- Structure: h1-h6, p, footer, hr, ul, ol, li, pre, blockquote, expandable blockquote, aside, details, summary.
- Checklists: input type=checkbox inside list items.
- Tables: table, caption, tr, th, td; table attributes bordered/striped/compact; cell attributes colspan, rowspan, align and valign.
- Figures/media: img, video, audio, tg-document, figure, figcaption, cite, tg-map, tg-collage, tg-slideshow.
- Rich controls: tg-button and tg-button-row. Types: url, callback_data, web_app, login_url, switch_inline_query, switch_inline_query_current_chat, switch_inline_query_chosen_chat, copy_text and disabled. Styles: primary, success, danger and link.
- Date-time format uses r|w?[dD]?[tT]?: relative r cannot combine with other tokens; w weekday, d short date, D long date, t short time, T long time.

Full syntax, attributes, examples, escaping rules and MCP attachment schema are in docs/RICH-MESSAGES.md.

## Important boundaries inside Rich Messages

- The upstream API accepts html, markdown or blocks in InputRichMessage, but this MCP exposes only html. Markdown and blocks are not accepted tool arguments.
- The MCP media array accepts explicit Telegram file_id or base64 uploads. It does not accept arbitrary URLs as media descriptor values. HTTP/HTTPS media URLs are part of Telegram Rich HTML source syntax where supported.
- The MCP media array allows up to 10 items and 8 MiB combined base64 upload bytes; these are project limits.
- Rich HTML buttons are passed in html. They are not represented by the separate top-level reply_markup field.
- For Rich button callback_data, use the data attribute and mcp: prefix if the agent expects to retrieve the callback through list_observed_callback_queries. Telegram must deliver callback_query through allowed_updates. This tool is not a general callback bus.
- Rich button url/web_app/login_url/switch_inline_query/copy_text/disabled types perform their own client behavior; they do not create the MCP callback flow.
- Custom emoji remain subject to Telegram's independent eligibility and Premium restrictions. Rich Messages do not bypass those requirements.

## Browser review rendering is deliberately narrower

The message-review page sanitizes Rich HTML using a restricted allow-list for safe previewing. It preserves basic formatting, paragraphs, headings, lists, blockquotes, inline code and safe links. Advanced tags such as media elements, tg-map, tg-collage, tg-slideshow, tg-button/tg-button-row, table, details, tg-time, tg-math, footer, references and custom emoji are not guaranteed to render faithfully; they can appear escaped or simplified.

This is a preview-only limitation. The original Rich HTML and media descriptors are retained in the review payload and sent to Telegram after approval. A simplified browser preview does not mean the actual Telegram message will be simplified. The preview also does not fully validate rendering on every Telegram client.

## Inbound updates and history

The webhook recognizes many Bot API update families. For callback queries, a separate short-lived table stores the opaque callback query ID, chat/user/message identifiers and timestamps only for callback_data beginning with mcp:. Callback records are retained for up to 24 hours. Other callback data is not exposed through this MCP tool.

The local message archive retains supported messages seen by the webhook and messages sent/edited through this MCP server for 30 days. It includes supported text/captions, selected entities, media metadata, structured `Message.rich_message` content with nested media file IDs, and reply_markup, so callback_data contained in archived inline-keyboard reply_markup is included. The full raw webhook body is not stored. The archive is not complete Telegram history.

Webhook setup excludes `shipping_query` and `pre_checkout_query` because this MCP does not implement `answerShippingQuery` or `answerPreCheckoutQuery`. The manual `set_webhook` tool also rejects unsupported update types. Do not use this bot for Telegram payment checkout.

Telegram's `copyMessage` response contains only a `MessageId`. The local destination archive is therefore a partial reconstruction, marks this limitation explicitly, and keeps source media identifiers as provenance rather than claiming they are destination file IDs.

## Features not exposed as MCP tools

Do not infer that every Bot API method is available because upstream Telegram supports it. Examples not exposed by current typed tools include arbitrary Bot API method proxying, full chat history, global user discovery, general contact/venue messaging, inline query answering, payments, chat/member administration, arbitrary upload for every media method, bulk delete/copy operations, Rich Markdown input, explicit Rich Blocks input, Rich Message streaming drafts, and full Rich Message editing. Add a dedicated typed tool only after separate implementation and testing.

## Official sources

- Bot API and Rich HTML: https://core.telegram.org/bots/api#rich-messages
- sendRichMessage: https://core.telegram.org/bots/api#sendrichmessage
- Bot API changelog: https://core.telegram.org/bots/api-changelog

This describes this branch's implementation, not a promise that all Bot API methods/features are exposed.
