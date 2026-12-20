# Agent message guide

This guide defines how an MCP agent should choose Telegram message structures. The server validates message sizes and required fields; this guide is not an authorization boundary.

## Choose the simplest format

- Plain text for short messages.
- Telegram HTML with `send_message` for basic formatting.
- Telegram Rich HTML with `send_rich_message` for structured layouts and advanced formatting.
- Dedicated media or poll tools for files, albums, polls and quizzes when those tools are available.
- Never assume browser HTML, CSS, arbitrary JavaScript or Markdown tables render as native Telegram UI.

## Rich content

Use `send_rich_message` with the `html` field. Set `is_rtl=true` for Persian or other right-to-left content.

Telegram Rich HTML supports documented tags for headings, paragraphs, lists, tables, code, quotations, collapsible details, footers, dividers, links, time, math, and supported buttons. Rich Message HTML is not browser HTML: CSS and JavaScript are not supported, and unsupported tags may cause Telegram to reject the message.

Example:

```json
{
  "chat_id": "123456789",
  "html": "<h2>Midnight</h2><p><b>00:00</b></p><blockquote>A new page begins.</blockquote><details><summary>More</summary><p>A quiet thought.</p></details>",
  "is_rtl": false
}
```

The maximum Rich Message text length is 32768 Unicode code points. Keep tables compact and use clear headers. Telegram clients may render features differently. Rich HTML buttons are presentation controls; this server does not receive or process callback updates.

## Rich Messages in practice

Use `send_rich_message` when an agent needs to deliver a self-contained, structured message rather than a short chat reply. The tool calls Telegram's official `sendRichMessage` Bot API method and accepts Telegram Rich HTML in the `html` field. Set `is_rtl=true` for Persian and other right-to-left content.

Supported structures include headings, paragraphs, ordered and unordered lists, tables, block quotations, collapsible details, formatted code, links, date/time elements, formulas and supported rich buttons. This makes Rich Messages useful for AI-generated reports, summaries, tutorials, structured announcements and long-form answers that benefit from hierarchy and readable layout.

The Rich Message body is limited to 32,768 Unicode code points. Telegram Rich HTML is not browser HTML: CSS and JavaScript are not supported. Keep tables concise and do not assume every Telegram client renders every element identically.

The official bot Rich Message method does not require the bot owner to buy a personal Telegram Premium subscription. This is not a bypass for all Premium-only features: custom emoji and other separately restricted Telegram features remain subject to Telegram's platform rules.

## Agent behavior

1. Ask for a destination if the user has not supplied an unambiguous numeric chat ID.
2. Never guess a numeric chat ID from a username.
3. Preview long, bulk, destructive or externally visible actions and request confirmation.
4. Use media tools for files; do not encode arbitrary file contents into message text.
5. Respect API limits and handle Telegram errors without blind retries.
6. Do not claim a message was sent until the Telegram API confirms success.
7. Do not silently replace a failed Rich Message with regular HTML; explain the Telegram API error instead.

## Capability caveat

Available structures depend on the Bot API version and the receiving Telegram client. The agent must not invent support for a feature that the connected server does not advertise.


## Rich Messages in practice

Use `send_rich_message` when an agent needs to deliver a self-contained, structured message rather than a short chat reply. The tool calls Telegram's official `sendRichMessage` Bot API method and accepts Telegram Rich HTML in the `html` field. Set `is_rtl=true` for Persian and other right-to-left content.

Supported structures include headings, paragraphs, ordered and unordered lists, tables, block quotations, collapsible details, formatted code, links, date/time elements, formulas and supported rich buttons. This makes Rich Messages useful for AI-generated reports, summaries, tutorials, structured announcements and long-form answers that benefit from hierarchy and readable layout.

The Rich Message body is limited to 32,768 Unicode code points. Telegram Rich HTML is not browser HTML: CSS and JavaScript are not supported. Keep tables concise and do not assume every Telegram client renders every element identically.

The official bot Rich Message method does not require the bot owner to buy a personal Telegram Premium subscription. This is not a bypass for all Premium-only features: custom emoji and other separately restricted Telegram features remain subject to Telegram's platform rules.
