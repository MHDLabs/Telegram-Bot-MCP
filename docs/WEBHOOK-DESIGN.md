# Telegram webhook design

## Purpose

The webhook receives updates Telegram delivers for the one bot connected to this Worker. It is not a general Telegram event archive and cannot recover updates that were never delivered or retained.

## Configuration lifecycle

- The deployment workflow derives a webhook secret from the Telegram bot token and installs it as the `TELEGRAM_WEBHOOK_SECRET` Worker secret.
- The workflow calls the Worker's internal setup route. The Worker calls Telegram `setWebhook` and then `getWebhookInfo` to verify the configured URL and requested update types.
- The default deployment configuration requests `message` and `callback_query`. These cover bot commands/messages and interactive admin-menu callbacks.
- The `set_webhook` MCP admin tool can change the allowed update list, but a subsequent deployment reapplies the default list.
- Manual deployment instructions are documented in [Operations](OPERATIONS.md).

## Request validation

For every webhook request:

1. Require POST on the exact `/webhook/telegram` route.
2. Require the expected `X-Telegram-Bot-Api-Secret-Token` header.
3. Compare the supplied value safely and reject missing or invalid values before parsing.
4. Enforce the 256 KiB request-body limit.
5. Parse JSON and validate the update object and integer update ID.
6. Deduplicate the update and claim a processing lease before performing handler work.
7. Never log the secret header or persist raw message contents.

The internal webhook setup route is separate from the public Telegram webhook route and requires the `X-Telegram-Setup-Secret` header.

## Deduplication and processing

- Enforce uniqueness on Telegram `update_id`.
- Persist an update record before returning success.
- Treat already-processed duplicate deliveries as accepted without repeating side effects.
- Use a retryable processing lease so a partial failure does not permanently suppress Telegram retries.
- Acknowledge OAuth approval/denial callback queries before running D1 consent lookups and authorization-code issuance, so Telegram's short callback deadline is not consumed by application work.
- Record update type, chat/user identifiers, processing state and audit provenance.
- Store only derived chat/contact metadata; do not persist the raw update JSON, message text, callback payloads or payment details.
- Acknowledge unknown update types as unsupported after recording their metadata.

## Observed data model

Store only fields needed by supported product features. Record source and first/last-seen timestamps. Distinguish observed data from a complete directory:

- User or chat details present in an update.
- Chat metadata queried through a supported Bot API method.
- Current bot membership or administrator status verified by a supported method.

Never imply that observed contacts or chats are complete. Do not infer hidden phone numbers, private details, historical membership or full message history.

## Privacy and delivery limits

- Telegram delivers only update types included in `allowed_updates`; the current default list does not include `poll_answer`.
- Group message visibility depends on bot membership, privacy mode, permissions and the update types Telegram is configured to deliver.
- A bot cannot start a private chat with a user who has not initiated contact.
- Webhook delivery and `getUpdates` polling cannot be used simultaneously for the same bot.
- Avoid storing message text by default and keep event retention bounded.
- Do not expose webhook payloads to MCP clients unless a specific scoped feature requires it.

## Required tests

Test invalid/missing secret, wrong method, oversized body, malformed JSON, invalid update shape, duplicate update ID, unsupported update type, persistence failure, retryable processing, idempotent audit events and safe logging.
