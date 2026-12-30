// Update types this Worker can actually process.
export const SUPPORTED_TYPES = new Set([
  "message", "edited_message", "channel_post", "edited_channel_post",
  "business_connection", "business_message", "edited_business_message",
  "deleted_business_messages", "guest_message", "message_reaction",
  "message_reaction_count", "inline_query", "chosen_inline_result",
  "callback_query", "widget_query", "shared_widget_query",
  "purchased_paid_media", "poll", "poll_answer", "my_chat_member",
  "chat_member", "chat_join_request", "chat_boost", "removed_chat_boost",
  "managed_bot", "subscription", "stopped_message_generation",
]);
// Telegram requires an immediate answer to these queries. This MCP does not
// expose payment checkout handlers, so it must not subscribe to them.
export const PAYMENT_RESPONSE_REQUIRED_UPDATE_TYPES = new Set([
  "shipping_query",
  "pre_checkout_query",
]);
