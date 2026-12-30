# Telegram Rich Messages: complete agent reference

This is the offline reference for the HTML mode exposed by this MCP server. It separates Telegram's current Rich HTML syntax from the smaller set of parameters accepted by this project. It is not browser HTML.

Official references:
- https://core.telegram.org/bots/api#rich-messages
- https://core.telegram.org/bots/api#sendrichmessage
- https://core.telegram.org/bots/api-changelog

Checked against the official Bot API documentation on 2026-12-29. Telegram can extend the feature set; update this catalogue only after checking the official current syntax.

## 1. What this MCP actually accepts

Use send_rich_message. The project calls sendRichMessage and sends the html representation of InputRichMessage plus optional media, is_rtl and skip_entity_detection.

| Field | Required | Meaning |
|---|---:|---|
| chat_id | No | Optional numeric Telegram chat/user ID. When omitted, the server uses the registered admin's private chat. Use an explicit numeric ID only when the user chooses another recipient, group or channel; usernames are not accepted here. |
| html | Yes | Telegram Rich HTML. Runtime maximum: 32,768 Unicode code points. |
| is_rtl | No | Boolean. Set true for Persian, Arabic, Hebrew and other right-to-left layouts. |
| skip_entity_detection | No | Boolean. When true, suppresses automatic detection of URLs, emails, usernames, hashtags, cashtags, bot commands and phone numbers. |
| media | No | Up to 10 typed media descriptors, described in section 7. |

Important distinction: Telegram's upstream InputRichMessage also supports markdown and blocks, but this MCP currently exposes only html. Do not send markdown, blocks, parse_mode, reply_markup, message_thread_id or reply_parameters to send_rich_message; they are not in its schema.

When chat_id is omitted, the server resolves the registered admin's private chat before creating the browser review, so the review shows the final numeric destination. get_admin_info is available to identify the registered admin. A successful initial tool call creates a browser review request. It returns status=pending_approval, review_url and expires_at. That is not delivery. Telegram receives the original message only after the user approves the review page. Pending review URLs expire after 20 minutes.

## 2. Inline text tags

| Tag(s) | Result | Example |
|---|---|---|
| b, strong | Bold | <b>Important</b> |
| i, em | Italic | <i>Emphasis</i> |
| u, ins | Underline | <u>Underlined</u> |
| s, strike, del | Strikethrough | <s>Removed</s> |
| code | Monospace inline code | <code>message_id</code> |
| mark | Marked/highlighted text | <mark>Key value</mark> |
| sub | Subscript | H<sub>2</sub>O |
| sup | Superscript | x<sup>2</sup> |
| tg-spoiler | Spoiler concealment | <tg-spoiler>Hidden</tg-spoiler> |

Use only documented combinations and valid nesting. Do not add CSS classes or inline styles to control appearance.

## 3. Headings, paragraphs and block structure

- h1 through h6: section headings, decreasing in hierarchy.
- p: paragraph.
- hr: horizontal divider.
- footer: secondary closing or metadata text.
- pre: preformatted code block. For syntax highlighting, nest code with a language class, e.g. <pre><code class="language-python">print("hello")</code></pre>. A language class on standalone code is not a language selector.
- blockquote: quotation. Add cite for attribution when appropriate.
- blockquote expandable: collapsible quotation.
- aside: pull quote; cite can identify its author.
- details with summary: collapsible section; open makes it initially expanded.
- ul / ol / li: unordered and ordered lists. Ordered lists support start, type and reversed; list items can use value and type. Allowed ordered-list type values are a, A, i, I and 1.
- input type=checkbox inside li: checked or unchecked checklist item. This is display content, not an interactive form field.

Use semantic nesting. Do not use div, span, section, article, style, script or arbitrary custom elements unless Telegram explicitly lists them.

## 4. Tables

Supported structure: table, caption, tr, th and td. Telegram supports table-level bordered, striped and compact attributes; cells support colspan, rowspan, align=left|center|right and valign=top|middle|bottom. Keep tables narrow and readable on mobile. Table cells may contain inline formatting only; do not put nested blocks, lists, maps or media inside a cell.

~~~html
<table bordered striped>
  <caption>Service status</caption>
  <tr><th>Component</th><th>Status</th></tr>
  <tr><td>API</td><td><b>Online</b></td></tr>
  <tr><td>Queue</td><td>Pending</td></tr>
</table>
~~~

## 5. Anchors, references, links and entities

- <a href="https://example.com"> opens an HTTPS link.
- mailto: and tel: create email and phone links.
- tg://user?id=123456789 creates a Telegram user mention by numeric user ID. Mention behavior can depend on chat relationship and privacy.
- <a name="chapter-1"></a> defines a document anchor; link to it with href="#chapter-1".
- <tg-reference name="note-1">...</tg-reference> defines referenced text; link to its reference anchor with href="#note-1".
- <tg-emoji emoji-id="...">👍</tg-emoji> renders a custom emoji when eligible. Keep the visible emoji fallback. Custom emoji remain subject to Telegram eligibility; Rich Messages do not bypass Premium/custom emoji restrictions.
- <img src="tg://emoji?id=..."> is another documented custom-emoji representation.
- <tg-time unix="1647531900" format="wDT">22:45 tomorrow</tg-time> creates a date/time entity. unix is Unix seconds. format follows r|w?[dD]?[tT]?. r is relative and cannot be combined with other tokens; w is localized weekday; d is short date; D is long date; t is short time; T is long time. Empty format leaves visible text while permitting localized date presentation.
- <tg-math>...</tg-math> is inline mathematical notation. Formula content is raw LaTeX.
- <tg-math-block>...</tg-math-block> is a standalone mathematical block. Formula content is raw LaTeX.

Telegram also detects plain URLs, emails, @mentions, hashtags, cashtags, bot commands, phone numbers and bank-card patterns unless skip_entity_detection=true. Do not rely on detection when exact linking is required; use supported explicit tags.

## 6. Media and visual blocks

Telegram Rich HTML supports separate media elements: img, video, audio and tg-document. They are block media, not inline text. figure can group media with figcaption; cite inside figcaption identifies a source/credit. The tg-spoiler attribute can conceal supported media.

Other blocks:
- tg-map with lat and long; optional zoom. Example: <tg-map lat="50.1109" long="8.6821" zoom="13"/>.
- tg-collage groups multiple media blocks into a collage; it can include a figcaption.
- tg-slideshow groups media into a slideshow; it can include a figcaption.
- figcaption belongs to figure/collage/slideshow; cite may be used for credit.

Direct HTTPS media URLs are part of Telegram's HTML Rich Message syntax. For media supplied through this MCP, prefer the explicit media array and tg:// references below so file identity and upload data are explicit.

## 7. MCP media array: exact schema

Every media item has:

| Field | Required condition | Meaning |
|---|---|---|
| id | Always | Unique identifier, 1-64 characters, only A-Z, a-z, 0-9, underscore and hyphen. Unique within this message. |
| type | Always | photo, video, document, audio, animation or voice. |
| file_id | One source | Existing reusable Telegram file_id valid for this bot. |
| content_base64 | One source | Base64-encoded new file bytes. |
| filename | Upload only | Required with content_base64; 1-128 ASCII letters/digits/dot/underscore/space/hyphen. |
| content_type | Upload only | Required with content_base64; MIME type. |
| caption | Optional | Caption for this media item, maximum 1024 characters. |

Exactly one of file_id or content_base64 must be supplied. filename and content_type are invalid with file_id. Reference item IDs in HTML using:
- photo: tg://photo?id=MEDIA_ID
- video: tg://video?id=MEDIA_ID
- document: tg://document?id=MEDIA_ID
- audio: tg://audio?id=MEDIA_ID

MIME restrictions for new uploads:

| type | Accepted content_type |
|---|---|
| photo | image/jpeg, image/png, image/webp |
| video | video/mp4 |
| document | A syntactically valid MIME type; Telegram still validates actual compatibility. |
| audio | audio/mpeg, audio/mp4, audio/ogg, audio/wav, audio/flac, audio/aac |
| animation | image/gif, video/mp4 |
| voice | audio/ogg, audio/mpeg, audio/mp4 |

The MCP input descriptor keeps the public type name `voice`, but translates it to Telegram's `InputMediaVoiceNote` discriminator `voice_note` when constructing the request. At most 10 media items are accepted. All base64 uploads combined must decode to 8 MiB or less. This is a project limit, not Telegram's general platform ceiling. An uploaded media item requires filename and content_type. The descriptor accepts file_id, not an HTTP URL.

~~~json
{
  "chat_id": "123456789",
  "html": "<h2>Trip album</h2><figure><img src=\"tg://photo?id=cover\"/><figcaption>Old town</figcaption></figure>",
  "is_rtl": false,
  "media": [
    { "id": "cover", "type": "photo", "file_id": "REUSABLE_FILE_ID" }
  ]
}
~~~

For a new upload, replace file_id with content_base64 and also set filename and content_type. A placeholder base64 string is not a real upload. Never invent file IDs.

## 8. Rich buttons and button rows

Buttons are part of the HTML Rich Message body, not the top-level reply_markup field. A button can be inline in prose or grouped inside tg-button-row. Row alignment is left, center or right. Telegram documents button rows containing 1-8 buttons.

Styles: primary, success, danger and link. Style affects presentation only; it is not authorization and does not prove an action succeeded.

| type | Main attributes | Behavior |
|---|---|---|
| url | url | Opens a URL or supported Telegram deep link. |
| callback_data | data | Sends callback data to the bot; use mcp: prefix for this project's callback observation path. |
| web_app | url | Opens a Mini App in supported contexts, normally a private chat. |
| login_url | url, forward-text, request-write-access | Login URL flow; domain setup and platform restrictions apply. |
| switch_inline_query | query | Opens inline mode with a prepared query. |
| switch_inline_query_current_chat | query | Uses inline mode in the current chat. |
| switch_inline_query_chosen_chat | query plus allow-user-chats / allow-bot-chats / allow-group-chats / allow-channel-chats | Lets user choose a target chat for inline mode. |
| copy_text | text | Copies supplied text. |
| disabled | none | Displays a disabled button. |

Button text may contain plain text, supported custom emoji and date/time entities. Do not put block-level media or arbitrary HTML inside button text.

~~~html
<p>Choose an action:</p>
<tg-button-row align="center">
  <tg-button type="url" style="primary" url="https://example.com">Open site</tg-button>
  <tg-button type="callback_data" style="success" data="mcp:status:123">Refresh status</tg-button>
</tg-button-row>
~~~

For callback_data buttons, this MCP exposes only values beginning exactly with mcp:. The flow is: user presses button; Telegram sends callback_query through the webhook (ensure callback_query is included in allowed_updates if configuring the webhook); list_observed_callback_queries returns pending IDs/data; the agent validates and interprets the payload; then answer_callback_query acknowledges the press. The acknowledgement only clears the Telegram spinner or shows a short notification/alert. It does not execute the requested business action. The agent must separately perform any authorized follow-up. Callback telemetry is retained for up to 24 hours. Other callback_data values are not exposed by this tool.

Non-callback types such as url, web_app, login_url, switch_inline_query and copy_text perform their Telegram client behavior; they do not create this MCP callback-query flow.

## 9. HTML correctness and entities

Escape user-provided text before inserting it into HTML. Raw ampersand, less-than and greater-than must be escaped as &amp;, &lt; and &gt; when they are not markup. Quote and escape attribute values. Never interpolate untrusted text directly into a tag or attribute.

Supported named HTML entities: &amp;lt;, &amp;gt;, &amp;amp;, &amp;quot;, &amp;apos;, &amp;nbsp;, &amp;hellip;, &amp;mdash;, &amp;ndash;, &amp;lsquo;, &amp;rsquo;, &amp;ldquo; and &amp;rdquo;. Numerical entities are supported. Unknown named entities may be rejected.

Only Telegram's documented tags/attributes are supported. No CSS, style attributes, JavaScript, scripts, browser DOM, arbitrary SVG, custom web components or browser layout. Telegram clients can render features differently; design mobile-first and avoid pixel-perfect assumptions.

## 10. Limits, review behavior and troubleshooting

- Runtime HTML limit: 32,768 Unicode code points. Keep a safe margin.
- The Zod input schema permits a broader UTF-16 string length; handler validation enforces the code-point limit.
- At most 10 media entries and 8 MiB decoded upload bytes combined.
- Upload filenames and MIME types are validated before review; unsupported media/MIME combinations fail before Telegram is called.
- Uploaded bytes are held temporarily in the review request and deleted after a terminal decision or expiry cleanup. Pending review links expire after 20 minutes.
- A review URL means pending approval, not sent. The user must approve the browser review. If rejected, expired or changed, no Telegram message is delivered.
- Telegram API errors are surfaced; do not automatically fall back to send_message because that silently discards rich layout.
- The browser review renderer has a narrower HTML allow-list than Telegram Rich HTML. It safely renders a subset of basic formatting, paragraphs, headings, lists, quotes and safe links. Advanced blocks such as maps, collages, tables, rich buttons, time, math and embedded media may be escaped or simplified there. The exact original HTML is sent to Telegram after approval.
- The review page's separate keyboard preview displays top-level reply_markup for tools that accept it; send_rich_message has no top-level reply_markup field. Its tg-button/tg-button-row buttons are part of rich HTML and are not represented in that separate preview.
- Telegram must support the feature on the recipient client and the bot must have permission to send attached media. A valid schema does not guarantee Telegram will accept the payload.
- Rich Messages do not bypass eligibility for custom emoji or other restricted Telegram features.

## 11. Complete Persian status report example

~~~json
{
  "chat_id": "123456789",
  "is_rtl": true,
  "skip_entity_detection": false,
  "html": "<h1>گزارش وضعیت</h1><p><b>وضعیت:</b> <mark>آماده</mark></p><hr/><h2>جزئیات</h2><ul><li>سرویس: فعال</li><li>صف: <tg-spoiler>نیازمند بررسی</tg-spoiler></li></ul><table bordered><tr><th>بخش</th><th>نتیجه</th></tr><tr><td>API</td><td><b>OK</b></td></tr></table><details><summary>جزئیات فنی</summary><pre><code class=\"language-json\">{\"ready\":true}</code></pre></details><tg-math-block>E = mc^2</tg-math-block><footer>آخرین بررسی: <tg-time unix=\"1798588800\" format=\"wDT\">زمان بررسی</tg-time></footer><tg-button-row align=\"center\"><tg-button type=\"callback_data\" style=\"primary\" data=\"mcp:report:refresh\">به‌روزرسانی</tg-button><tg-button type=\"url\" url=\"https://example.com\">مستندات</tg-button></tg-button-row>"
}
~~~

The example illustrates syntax only. Replace IDs, timestamp, URLs and business values with grounded values. The callback sample needs a working webhook and later agent callback handling; it does not refresh anything automatically.
