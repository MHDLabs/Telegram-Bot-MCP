# Telegram webhook design

## Purpose

The webhook receives updates delivered by Telegram for the one bot connected to this Worker. It is not a general Telegram event archive and cannot recover updates that were never delivered or retained.

## Configuration lifecycle

- Generate a high-entropy webhook secret using a cryptographically secure random source.
- Store it as a Worker secret, not in D1 or browser-visible configuration.
- Configure Telegram's webhook URL over HTTPS and provide the secret token.
- Set an explicit `allowed_updates` list based on implemented features.
- Verify webhook status through the official Bot API and show a safe summary in the owner panel.
- Support deliberate secret rotation and webhook reconfiguration.
- Do not run `getUpdates` polling while webhook delivery is enabled.

## Request validation

For every request:

1. Require POST on the exact webhook route.
2. Require the expected Telegram secret-token header.
3. Compare the supplied value safely and reject missing or invalid values before parsing.
4. Enforce a bounded request body.
5. Parse JSON and validate the update structure and update ID.
6. Reject unsupported or unexpected update types safely.
7. Never log the secret header or full sensitive message payload.

A secret-token check authenticates possession of the configured webhook secret; it does not make arbitrary update payloads trustworthy. Validate every field before use.

## Deduplication and processing

- Enforce a unique constraint on Telegram `update_id`.
- Persist an accepted update before returning success when processing must survive Worker termination.
- Treat duplicate deliveries as already accepted and do not repeat side effects.
- Keep processing idempotent.
- Return promptly; do not perform unbounded Telegram calls or large work synchronously in the webhook request.
- Use a queue only when the delivery/processing requirements justify the additional Cloudflare service. If a queue is introduced, document retry, poison-message and retention behavior.

## Observed data model

Store only fields needed by supported product features. Record source and first/last-seen timestamps. Distinguish:
- User or chat details present in an update.
- Chat metadata queried through a supported Bot API method.
- Current bot membership or administrator status verified by a supported method.

Never imply that observed contacts or chats are complete. Do not infer hidden phone numbers, private details, historical membership or full message history.

## Privacy and retention

- Avoid storing message text by default.
- If a feature requires message content, document its purpose and retention before implementation.
- Bound event retention and provide owner deletion controls.
- Redact sensitive message content from logs and audit metadata.
- Do not expose webhook payloads to MCP clients unless a specific scoped feature requires it.

## Required tests

Test invalid/missing secret, wrong method, oversized body, malformed JSON, invalid update shape, duplicate update ID, unsupported update type, persistence failure, idempotent processing, secret rotation and safe logging.
