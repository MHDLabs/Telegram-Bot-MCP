export function validateTelegramText(value) {
  if (typeof value !== "string") return "The message text must be a string.";
  if (value.trim().length === 0) return "The message text cannot be empty.";
  if (Array.from(value).length > 4096) {
    return "The message exceeds Telegram's 4096-character limit.";
  }
  return null;
}

export function validateTelegramCaption(value) {
  if (typeof value !== "string") return "The caption must be a string.";
  if (value.length === 0) return "The caption cannot be empty.";
  if (Array.from(value).length > 1024) {
    return "The caption exceeds Telegram's 1024-character limit.";
  }
  return null;
}

export function validateRichMessageHtml(value) {
  if (typeof value !== "string") return "The Rich Message HTML must be a string.";
  if (value.trim().length === 0) return "The Rich Message HTML cannot be empty.";
  if (Array.from(value).length > 32768) {
    return "The Rich Message exceeds Telegram's 32768-character limit.";
  }
  return null;
}

export function validateTelegramChatId(value) {
  return typeof value === "string" && /^-?\d{1,20}$/u.test(value);
}
