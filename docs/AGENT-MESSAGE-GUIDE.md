# Agent message guide

This guide defines how an MCP agent should choose Telegram message structures. The server must validate all structures; this guide is not a security boundary.

## Choose the simplest format

- Plain text for short messages.
- Telegram HTML only when supported formatting is enough.
- Rich Message structured blocks when the Bot API supports the desired layout.
- Dedicated media or poll tools for files, albums, polls and quizzes.
- Never assume browser HTML, CSS, arbitrary JavaScript or Markdown tables render as native Telegram UI.

## Rich content guidance

When available in the deployed Bot API, use the documented Rich Message input modes and their official schema. Prefer typed blocks for headings, paragraphs, lists, quotes, code, tables, links and supported media. Set right-to-left direction for Persian content when the API supports it.

For tables, keep them compact, use clear headers and avoid wide datasets. If the target Telegram client cannot render the requested structure, fall back to a readable text representation.

## Agent behavior

1. Ask for a destination if the user has not supplied an unambiguous chat ID or selected a known chat.
2. Never guess a numeric chat ID from a username.
3. Preview long, bulk, destructive or externally visible actions and request confirmation.
4. Use media tools for files; do not encode arbitrary file contents into message text.
5. Respect API limits and handle Telegram errors without blind retries.
6. Do not claim a message was sent until the Telegram API confirms success.

## Capability caveat

Available structures depend on the Bot API version, the server implementation and the receiving Telegram client. The agent must not invent support for a feature that the connected server does not advertise.
