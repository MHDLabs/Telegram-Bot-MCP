import { upsertTelegramMessage } from "./store.js";

export function telegramMessageArchiveRecord(message) {
  const mediaKeys = ["photo", "video", "animation", "document", "audio", "voice", "video_note", "sticker"];
  let mediaType = null;
  let media = null;
  if (Array.isArray(message.photo) && message.photo.length) {
    mediaType = "photo";
    media = [...message.photo].sort((a, b) => (b.file_size ?? 0) - (a.file_size ?? 0))[0];
  } else {
    for (const key of mediaKeys) {
      if (message[key] && typeof message[key] === "object") {
        mediaType = key;
        media = message[key];
        break;
      }
    }
  }
  const content = {
    message_id: message.message_id,
    chat: message.chat,
    date: message.date ?? null,
    edit_date: message.edit_date ?? null,
    text: message.text ?? null,
    caption: message.caption ?? null,
    entities: message.entities ?? null,
    caption_entities: message.caption_entities ?? null,
    media_group_id: message.media_group_id ?? null,
    media_type: mediaType,
    media: media ? {
      file_id: media.file_id ?? null,
      file_unique_id: media.file_unique_id ?? null,
      file_size: media.file_size ?? null,
      width: media.width ?? null,
      height: media.height ?? null,
    } : null,
    media_items: Array.isArray(message.photo)
      ? message.photo.map((item) => ({
          type: "photo",
          file_id: item.file_id ?? null,
          file_unique_id: item.file_unique_id ?? null,
        }))
      : media ? [{
          type: mediaType,
          file_id: media.file_id ?? null,
          file_unique_id: media.file_unique_id ?? null,
        }] : [],
    rich_message: message.rich_message ?? null,
    reply_markup: message.reply_markup ?? null,
    from: message.from ? {
      id: message.from.id ?? null,
      username: message.from.username ?? null,
    } : null,
  };
  return {
    chat_id: String(message.chat.id),
    message_id: message.message_id,
    chat_type: message.chat.type ?? null,
    message_date: message.date ?? null,
    edit_date: message.edit_date ?? null,
    from_user_id: message.from?.id !== undefined ? String(message.from.id) : null,
    text: message.text ?? null,
    caption: message.caption ?? null,
    content,
    file_id: media?.file_id ?? null,
    file_unique_id: media?.file_unique_id ?? null,
    media_type: mediaType,
  };
}

async function archiveCopiedMessage(db, options, result, now) {
  const destinationChatId = options.destinationChatId;
  const numericDestination = Number(destinationChatId);
  if (typeof destinationChatId !== "string" ||
      !/^-?\d{1,20}$/u.test(destinationChatId) ||
      !Number.isSafeInteger(numericDestination) ||
      !Number.isInteger(result?.message_id) || result.message_id < 0) {
    throw new Error("Telegram returned an invalid MessageId or destination.");
  }
  if (result.message_id === 0) return { message_id: 0, chat_id: numericDestination, archived: false };

  const sourceContent = options.sourceContent;
  const content = sourceContent && typeof sourceContent === "object" && !Array.isArray(sourceContent)
    ? JSON.parse(JSON.stringify(sourceContent))
    : {
        message_id: options.sourceMessageId,
        chat: { id: Number(options.sourceChatId), type: null },
        date: null,
        edit_date: null,
        text: null,
        caption: null,
        media_type: null,
        media: null,
        media_items: [],
        rich_message: null,
        reply_markup: null,
      };

  const sourceMedia = {
    media_type: content.media_type ?? null,
    media: content.media ?? null,
    media_items: Array.isArray(content.media_items) ? content.media_items : [],
    rich_message: content.rich_message ?? null,
  };
  content.message_id = result.message_id;
  content.chat = { id: numericDestination, type: null, username: null, title: null };
  content.date = Number.isInteger(result.date) ? result.date : now;
  content.edit_date = null;
  content.from = null;
  content.media_group_id = null;
  content.reply_markup = options.replyMarkup ?? null;
  content.copy_snapshot_partial = true;
  content.copied_from = {
    chat_id: String(options.sourceChatId),
    message_id: options.sourceMessageId,
    ...sourceMedia,
  };
  content.media_type = null;
  content.media = null;
  content.media_items = [];
  content.rich_message = null;
  content.rich_media = [];
  content.file_id = null;
  content.file_unique_id = null;
  if (options.caption !== undefined) {
    content.caption = options.caption ?? null;
    content.caption_entities = options.captionEntities ?? null;
  }

  await upsertTelegramMessage(db, {
    chat_id: destinationChatId,
    message_id: result.message_id,
    chat_type: null,
    message_date: content.date,
    edit_date: null,
    from_user_id: null,
    text: content.text ?? null,
    caption: content.caption ?? null,
    content,
    file_id: null,
    file_unique_id: null,
    media_type: content.media_type ?? null,
  }, now, "mcp_copy");

  return {
    message_id: result.message_id,
    chat_id: numericDestination,
    archived: true,
    archive_partial: true,
  };
}

export async function archiveTelegramResult(db, method, result, now, options = {}) {
  if (method === "copyMessage") return archiveCopiedMessage(db, options.copy ?? {}, result, now);
  if (method === "sendMediaGroup" &&
      (!Array.isArray(result) || result.length < 2 || result.length > 10 ||
       result.some((message) => message?.chat?.id === undefined ||
         !Number.isInteger(message.message_id)))) {
    throw new Error("Telegram returned an invalid sendMediaGroup result; the album could not be archived safely.");
  }

  const messages = Array.isArray(result) ? result : [result];
  const archived = [];
  for (const message of messages) {
    if (message?.chat?.id === undefined || !Number.isInteger(message.message_id)) continue;
    await upsertTelegramMessage(db, telegramMessageArchiveRecord(message), now, options.source ?? "mcp");
    archived.push(message);
  }
  const first = archived[0];
  return {
    message_id: first?.message_id ?? null,
    ...(method === "sendMediaGroup" ? { message_ids: archived.map((message) => message.message_id) } : {}),
    chat_id: first?.chat?.id ?? options.chatId ?? null,
    archived: archived.length > 0,
  };
}

export async function archiveTelegramEditFallback(db, row, field, value, now) {
  let content = {};
  try { content = JSON.parse(row.content_json); }
  catch { throw new Error("The archived message snapshot is invalid."); }
  if (field === "text") content.text = value;
  else if (field === "caption") content.caption = value;
  else if (field === "markup") content.reply_markup = value ?? null;
  content.edit_date = now;
  await upsertTelegramMessage(db, {
    chat_id: row.chat_id,
    message_id: row.message_id,
    chat_type: row.chat_type,
    message_date: row.message_date,
    edit_date: now,
    from_user_id: row.from_user_id,
    text: content.text ?? null,
    caption: content.caption ?? null,
    content,
    file_id: row.file_id ?? null,
    file_unique_id: row.file_unique_id ?? null,
    media_type: row.media_type ?? null,
  }, now, "mcp_edit");
  return { message_id: row.message_id, chat_id: Number(row.chat_id), archived: true };
}
