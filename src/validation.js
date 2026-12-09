export function validateTelegramText(value) {
  if (typeof value !== "string") return "The message text must be a string.";
  if (value.trim().length === 0) return "The message text cannot be empty.";
  if (Array.from(value).length > 4096) {
    return "The message exceeds Telegram's 4096-character limit.";
  }
  return null;
}

export function validateTelegramChatId(value) {
  return typeof value === "string" && /^-?\d{1,20}$/u.test(value);
}
