// D1 storage operations. Only hashes of authorization codes and OAuth
// tokens are stored; raw bearer values never reach D1.
// Related multi-row mutations use D1 batch() for atomic commit/rollback.

// The first private Telegram /start claims this single-user installation.
export async function claimTelegramAdmin(db, { chatId, userId, createdAt }) {
  await db.prepare(
    "INSERT OR IGNORE INTO telegram_admin (id, chat_id, user_id, created_at) VALUES (1, ?, ?, ?)",
  ).bind(String(chatId), String(userId), createdAt).run();
  return getTelegramAdmin(db);
}

export async function getTelegramAdmin(db) {
  return db.prepare("SELECT chat_id, user_id, created_at FROM telegram_admin WHERE id = 1").first();
}

export async function createPendingAuthorization(
  db, { id, requestJson, createdAt, expiresAt }, maxPending = null,
) {
  if (Number.isSafeInteger(maxPending) && maxPending > 0) {
    const result = await db.prepare(
      "INSERT INTO oauth_pending_authorizations (id, request_json, status, created_at, expires_at) " +
      "SELECT ?, ?, 'pending', ?, ? WHERE (" +
      "SELECT COUNT(*) FROM oauth_pending_authorizations WHERE status = 'pending' AND expires_at > ?" +
      ") < ?",
    ).bind(id, requestJson, createdAt, expiresAt, createdAt, maxPending).run();
    return (result.meta?.changes ?? 0) === 1;
  }

  await db.prepare(
    "INSERT INTO oauth_pending_authorizations (id, request_json, status, created_at, expires_at) VALUES (?, ?, 'pending', ?, ?)",
  ).bind(id, requestJson, createdAt, expiresAt).run();
  return true;
}

export async function getPendingAuthorization(db, id) {
  return db.prepare("SELECT * FROM oauth_pending_authorizations WHERE id = ?").bind(id).first();
}

export async function listPendingAuthorizations(db, now, limit = 20) {
  const result = await db.prepare(
    "SELECT * FROM oauth_pending_authorizations WHERE status = 'pending' AND expires_at > ? ORDER BY created_at DESC LIMIT ?",
  ).bind(now, limit).all();
  return result.results ?? [];
}

export async function claimPendingAuthorization(db, id, action, now) {
  const status = action === "approve" ? "approving" : "denying";
  const result = await db.prepare(
    "UPDATE oauth_pending_authorizations SET status = ? WHERE id = ? AND status = 'pending' AND expires_at > ?",
  ).bind(status, id, now).run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function finishPendingAuthorization(db, id, status, redirectUrl, resolvedAt) {
  const result = await db.prepare(
    "UPDATE oauth_pending_authorizations SET status = ?, redirect_url = ?, resolved_at = ? WHERE id = ? AND status IN ('approving', 'denying')",
  ).bind(status, redirectUrl, resolvedAt, id).run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function resetPendingAuthorization(db, id) {
  await db.prepare(
    "UPDATE oauth_pending_authorizations SET status = 'pending' WHERE id = ? AND status IN ('approving', 'denying')",
  ).bind(id).run();
}

export async function expirePendingAuthorization(db, id, now) {
  await db.prepare(
    "UPDATE oauth_pending_authorizations SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'pending' AND expires_at <= ?",
  ).bind(now, id, now).run();
}

export async function createTelegramMenuAction(db, { id, action, target, createdAt, expiresAt }) {
  await db.prepare(
    "INSERT INTO telegram_menu_actions (id, action, target, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
  ).bind(id, action, target ?? null, createdAt, expiresAt).run();
}

export async function deleteMessageReviewMenuActions(db, tokenHash) {
  await db.prepare(
    "DELETE FROM telegram_menu_actions WHERE target = ? AND action IN ('message_review_approve', 'message_review_reject', 'message_review_changes')",
  ).bind(tokenHash).run();
}

export async function getTelegramMenuAction(db, id) {
  return db.prepare("SELECT * FROM telegram_menu_actions WHERE id = ?").bind(id).first();
}

export async function deleteTelegramMenuAction(db, id) {
  await db.prepare("DELETE FROM telegram_menu_actions WHERE id = ?").bind(id).run();
}

// Fixed-window counter shared by registration and MCP request paths.
export async function checkRateLimit(db, key, limit, windowSeconds, now) {
  await db.prepare("DELETE FROM rate_limits WHERE window_start < ?")
    .bind(now - 86400).run();
  const result = await db.prepare(
    "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) " +
    "ON CONFLICT(key) DO UPDATE SET " +
    "window_start = CASE WHEN rate_limits.window_start + ? <= ? THEN excluded.window_start ELSE rate_limits.window_start END, " +
    "count = CASE WHEN rate_limits.window_start + ? <= ? THEN 1 ELSE rate_limits.count + 1 END " +
    "WHERE rate_limits.window_start + ? <= ? OR rate_limits.count < ?",
  ).bind(
    key, now,
    windowSeconds, now,
    windowSeconds, now,
    windowSeconds, now, limit,
  ).run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function clearRateLimit(db, key) {
  await db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
}

export async function createClient(db, client) {
  await db.prepare(
    "INSERT INTO oauth_clients (client_id, display_name, redirect_uris, client_type, secret_hash, cimd_url, created_at, updated_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
  ).bind(
    client.clientId,
    client.displayName ?? null,
    JSON.stringify(client.redirectUris),
    client.clientType,
    client.secretHash ?? null,
    client.cimdUrl ?? null,
    client.createdAt,
    client.createdAt,
  ).run();
}

export async function getClient(db, clientId) {
  return db.prepare("SELECT * FROM oauth_clients WHERE client_id = ?")
    .bind(clientId).first();
}

export async function listClients(db, limit = 100) {
  const result = await db.prepare("SELECT * FROM oauth_clients ORDER BY created_at DESC LIMIT ?")
    .bind(limit).all();
  return result.results ?? [];
}

export async function touchClient(db, clientId, now) {
  await db
    .prepare(
      "UPDATE oauth_clients SET last_used_at = ?, updated_at = ? WHERE client_id = ?",
    )
    .bind(now, now, clientId)
    .run();
}

export async function deleteClientAndRevoke(db, clientId, now) {
  await db.batch([
    db.prepare("DELETE FROM oauth_access_tokens WHERE client_id = ?").bind(clientId),
    db.prepare("DELETE FROM oauth_refresh_tokens WHERE client_id = ?").bind(clientId),
    db.prepare("DELETE FROM oauth_authorization_codes WHERE client_id = ?").bind(clientId),
    db.prepare("DELETE FROM oauth_grants WHERE client_id = ?").bind(clientId),
    db.prepare("DELETE FROM oauth_clients WHERE client_id = ?").bind(clientId),
  ]);
  return now;
}

export async function createGrant(db, grant) {
  await db
    .prepare(
      "INSERT INTO oauth_grants (id, client_id, scopes, resource, consented_at, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)",
    )
    .bind(grant.id, grant.clientId, grant.scopes, grant.resource, grant.consentedAt)
    .run();
}

export async function findActiveGrant(db, clientId, scopes, resource) {
  return db
    .prepare(
      "SELECT * FROM oauth_grants WHERE client_id = ? AND scopes = ? AND resource = ? AND revoked_at IS NULL ORDER BY consented_at DESC LIMIT 1",
    )
    .bind(clientId, scopes, resource)
    .first();
}

export async function getGrant(db, grantId) {
  return db
    .prepare("SELECT * FROM oauth_grants WHERE id = ?")
    .bind(grantId)
    .first();
}

export async function listGrants(db, limit = 100) {
  const result = await db.prepare("SELECT * FROM oauth_grants ORDER BY consented_at DESC LIMIT ?")
    .bind(limit).all();
  return result.results ?? [];
}

export async function listActiveGrants(db, limit = 100) {
  const result = await db.prepare("SELECT * FROM oauth_grants WHERE revoked_at IS NULL ORDER BY consented_at DESC LIMIT ?")
    .bind(limit).all();
  return result.results ?? [];
}

export async function revokeGrant(db, grantId, now) {
  await db.batch([
    db.prepare("UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now, grantId),
    db.prepare("UPDATE oauth_access_tokens SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL").bind(now, grantId),
    db.prepare("UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL").bind(now, grantId),
    db.prepare("DELETE FROM oauth_authorization_codes WHERE grant_id = ?").bind(grantId),
  ]);
}

export async function revokeAllGrants(db, now) {
  await db.batch([
    db.prepare("UPDATE oauth_grants SET revoked_at = ? WHERE revoked_at IS NULL").bind(now),
    db.prepare("UPDATE oauth_access_tokens SET revoked_at = ? WHERE revoked_at IS NULL").bind(now),
    db.prepare("UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE revoked_at IS NULL").bind(now),
    db.prepare("DELETE FROM oauth_authorization_codes"),
  ]);
}

export async function createAuthorizationCode(db, code) {
  await db
    .prepare(
      "INSERT INTO oauth_authorization_codes (code_hash, client_id, grant_id, redirect_uri, code_challenge, code_challenge_method, resource, scopes, created_at, expires_at, consumed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
    )
    .bind(
      code.codeHash,
      code.clientId,
      code.grantId,
      code.redirectUri,
      code.codeChallenge,
      code.codeChallengeMethod,
      code.resource,
      code.scopes,
      code.createdAt,
      code.expiresAt,
    )
    .run();
}

export async function getAuthorizationCode(db, codeHash) {
  return db.prepare("SELECT * FROM oauth_authorization_codes WHERE code_hash = ?").bind(codeHash).first();
}

export async function consumeAuthorizationCode(db, codeHash, now) {
  const found = await getAuthorizationCode(db, codeHash);
  if (!found) return null;
  const result = await db.prepare(
    "UPDATE oauth_authorization_codes SET consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL AND expires_at > ?",
  ).bind(now, codeHash, now).run();
  if ((result.meta?.changes ?? 0) !== 1) return null;
  return found;
}

export async function restoreAuthorizationCode(db, codeHash, consumedAt) {
  await db.prepare("UPDATE oauth_authorization_codes SET consumed_at = NULL WHERE code_hash = ? AND consumed_at = ?")
    .bind(codeHash, consumedAt).run();
}

export async function createAccessToken(db, token) {
  await db
    .prepare(
      "INSERT INTO oauth_access_tokens (token_hash, grant_id, client_id, audience, scopes, issued_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
    )
    .bind(
      token.tokenHash,
      token.grantId,
      token.clientId,
      token.audience,
      token.scopes,
      token.issuedAt,
      token.expiresAt,
    )
    .run();
}

export async function getAccessToken(db, tokenHash) {
  return db
    .prepare("SELECT * FROM oauth_access_tokens WHERE token_hash = ?")
    .bind(tokenHash)
    .first();
}

export async function revokeAccessToken(db, tokenHash, now) {
  await db
    .prepare(
      "UPDATE oauth_access_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    )
    .bind(now, tokenHash)
    .run();
}

export async function createRefreshToken(db, token) {
  await db.prepare("INSERT INTO oauth_refresh_tokens (token_hash, grant_id, client_id, family_id, audience, scopes, issued_at, expires_at, revoked_at, replaced_by_hash, reused_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)")
    .bind(token.tokenHash, token.grantId, token.clientId, token.familyId, token.audience, token.scopes, token.issuedAt, token.expiresAt).run();
}

export async function createTokenPair(db, access, refresh, audit) {
  const statements = [
    db.prepare("INSERT INTO oauth_access_tokens (token_hash, grant_id, client_id, audience, scopes, issued_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)")
      .bind(access.tokenHash, access.grantId, access.clientId, access.audience, access.scopes, access.issuedAt, access.expiresAt),
    db.prepare("INSERT INTO oauth_refresh_tokens (token_hash, grant_id, client_id, family_id, audience, scopes, issued_at, expires_at, revoked_at, replaced_by_hash, reused_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)")
      .bind(refresh.tokenHash, refresh.grantId, refresh.clientId, refresh.familyId, refresh.audience, refresh.scopes, refresh.issuedAt, refresh.expiresAt),
  ];
  if (audit) statements.push(db.prepare(
    "INSERT INTO audit_events (event_type, actor, target, outcome, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(audit.eventType, audit.actor, audit.target ?? null, audit.outcome,
    audit.metadata ? JSON.stringify(audit.metadata) : null, audit.createdAt));
  const results = await db.batch(statements);
  if (results.slice(0,2).some((r) => (r.meta?.changes ?? 0) !== 1)) throw new Error("Token pair persistence failed.");
}

export async function rotateRefreshToken(db, { oldHash, newHash, now, access, refresh, audit }) {
  const statements = [
    db.prepare("UPDATE oauth_refresh_tokens SET revoked_at = ?, replaced_by_hash = ? WHERE token_hash = ? AND revoked_at IS NULL AND replaced_by_hash IS NULL").bind(now, newHash, oldHash),
    db.prepare("INSERT INTO oauth_access_tokens (token_hash, grant_id, client_id, audience, scopes, issued_at, expires_at, revoked_at) SELECT ?, ?, ?, ?, ?, ?, ?, NULL WHERE EXISTS (SELECT 1 FROM oauth_refresh_tokens WHERE token_hash = ? AND replaced_by_hash = ? AND revoked_at = ?)")
      .bind(access.tokenHash, access.grantId, access.clientId, access.audience, access.scopes, access.issuedAt, access.expiresAt, oldHash, newHash, now),
    db.prepare("INSERT INTO oauth_refresh_tokens (token_hash, grant_id, client_id, family_id, audience, scopes, issued_at, expires_at, revoked_at, replaced_by_hash, reused_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL WHERE EXISTS (SELECT 1 FROM oauth_refresh_tokens WHERE token_hash = ? AND replaced_by_hash = ? AND revoked_at = ?)")
      .bind(refresh.tokenHash, refresh.grantId, refresh.clientId, refresh.familyId, refresh.audience, refresh.scopes, refresh.issuedAt, refresh.expiresAt, oldHash, newHash, now),
  ];
  if (audit) statements.push(db.prepare(
    "INSERT INTO audit_events (event_type, actor, target, outcome, metadata, created_at) " +
    "SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (" +
    "SELECT 1 FROM oauth_refresh_tokens WHERE token_hash = ? AND replaced_by_hash = ? AND revoked_at = ?)",
  ).bind(audit.eventType, audit.actor, audit.target ?? null, audit.outcome,
    audit.metadata ? JSON.stringify(audit.metadata) : null, audit.createdAt, oldHash, newHash, now));
  const results = await db.batch(statements);
  return (results[0].meta?.changes ?? 0) === 1 && (results[1].meta?.changes ?? 0) === 1 && (results[2].meta?.changes ?? 0) === 1;
}

export async function getRefreshToken(db, tokenHash) {
  return db
    .prepare("SELECT * FROM oauth_refresh_tokens WHERE token_hash = ?")
    .bind(tokenHash)
    .first();
}

// Marks a refresh token as replaced by a new one. Returns false when the
// token was already replaced or revoked (rotation replay).
export async function replaceRefreshToken(db, oldHash, newHash, now) {
  const result = await db
    .prepare(
      "UPDATE oauth_refresh_tokens SET revoked_at = ?, replaced_by_hash = ? WHERE token_hash = ? AND revoked_at IS NULL AND replaced_by_hash IS NULL",
    )
    .bind(now, newHash, oldHash)
    .run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function markRefreshTokenReused(db, tokenHash, now) {
  await db
    .prepare("UPDATE oauth_refresh_tokens SET reused_at = ? WHERE token_hash = ?")
    .bind(now, tokenHash)
    .run();
}

export async function revokeRefreshTokenFamily(db, familyId, now) {
  await db
    .prepare(
      "UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL",
    )
    .bind(now, familyId)
    .run();
}

export async function insertTelegramUpdate(db, update) {
  const result = await db.prepare("INSERT OR IGNORE INTO telegram_updates (update_id, update_type, received_at, processed_at, status, chat_id, user_id, source) VALUES (?, ?, ?, NULL, 'pending', ?, ?, ?)")
    .bind(update.updateId, update.updateType, update.receivedAt, update.chatId ?? null, update.userId ?? null, update.source ?? "webhook").run();
  return (result.meta?.changes ?? 0) === 1;
}
export async function getTelegramUpdate(db, updateId) {
  return db.prepare("SELECT * FROM telegram_updates WHERE update_id = ?").bind(updateId).first();
}
export async function claimTelegramUpdate(db, updateId, now, leaseSeconds = 60) {
  const result = await db.prepare(
    "UPDATE telegram_updates SET status = 'processing', attempts = attempts + 1, processing_at = ? " +
    "WHERE update_id = ? AND (status IN ('pending', 'failed') OR " +
    "(status = 'processing' AND COALESCE(processing_at, 0) <= ?)) RETURNING attempts",
  ).bind(now, updateId, now - leaseSeconds).all();
  return result.results?.[0]?.attempts ?? null;
}
export async function completeTelegramUpdate(db, updateId, status, now, attempt) {
  const result = await db.prepare(
    "UPDATE telegram_updates SET status = ?, processed_at = ?, processing_at = NULL " +
    "WHERE update_id = ? AND status = 'processing' AND attempts = ?",
  ).bind(status, now, updateId, attempt).run();
  return (result.meta?.changes ?? 0) === 1;
}
export async function failTelegramUpdate(db, updateId, attempt) {
  const result = await db.prepare(
    "UPDATE telegram_updates SET status = 'failed', processing_at = NULL " +
    "WHERE update_id = ? AND status = 'processing' AND attempts = ?",
  ).bind(updateId, attempt).run();
  return (result.meta?.changes ?? 0) === 1;
}
export async function logWebhookUpdate(db, update) {
  await db.prepare("INSERT INTO audit_events (event_type, actor, target, outcome, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(event_type, target) WHERE event_type = 'telegram.update_received' DO NOTHING")
    .bind("telegram.update_received", "telegram", String(update.updateId), update.outcome, JSON.stringify(update.metadata), update.createdAt).run();
}

export async function upsertChat(db, chat, now) {
  await db
    .prepare(
      "INSERT INTO telegram_chats (chat_id, type, title, username, source, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(chat_id) DO UPDATE SET type = excluded.type, title = excluded.title, username = excluded.username, last_seen_at = excluded.last_seen_at",
    )
    .bind(chat.chatId, chat.type ?? null, chat.title ?? null, chat.username ?? null, chat.source, now, now)
    .run();
}

export async function upsertContact(db, contact, now) {
  await db
    .prepare(
      "INSERT INTO telegram_contacts (user_id, first_name, last_name, username, source, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(user_id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, username = excluded.username, last_seen_at = excluded.last_seen_at",
    )
    .bind(contact.userId, contact.firstName ?? null, contact.lastName ?? null, contact.username ?? null, contact.source, now, now)
    .run();
}

export async function listChats(db, limit = 100, offset = 0) {
  const result = await db
    .prepare("SELECT * FROM telegram_chats ORDER BY last_seen_at DESC LIMIT ? OFFSET ?")
    .bind(limit, offset)
    .all();
  return result.results ?? [];
}

export async function listContacts(db, query = null, limit = 50, offset = 0) {
  const normalized = typeof query === "string" ? query.trim() : "";
  if (!normalized) {
    const result = await db.prepare(
      "SELECT * FROM telegram_contacts ORDER BY last_seen_at DESC LIMIT ? OFFSET ?",
    ).bind(limit, offset).all();
    return result.results ?? [];
  }

  const escaped = normalized.replace(/[\\%_]/gu, (character) => "\\" + character);
  const pattern = "%" + escaped + "%";
  const result = await db.prepare(
    "SELECT * FROM telegram_contacts WHERE " +
    "CAST(user_id AS TEXT) LIKE ? ESCAPE '\\' OR " +
    "COALESCE(first_name, '') LIKE ? ESCAPE '\\' OR " +
    "COALESCE(last_name, '') LIKE ? ESCAPE '\\' OR " +
    "COALESCE(username, '') LIKE ? ESCAPE '\\' " +
    "ORDER BY last_seen_at DESC LIMIT ? OFFSET ?",
  ).bind(pattern, pattern, pattern, pattern, limit, offset).all();
  return result.results ?? [];
}

export async function recordCallbackQuery(db, callback, now) {
  const message = callback?.message;
  const chatId = message?.chat?.id !== undefined ? String(message.chat.id) : null;
  const userId = callback?.from?.id !== undefined ? String(callback.from.id) : null;
  const messageId = Number.isInteger(message?.message_id) ? message.message_id : null;
  const callbackData = typeof callback?.data === "string" &&
    callback.data.startsWith("mcp:") &&
    new TextEncoder().encode(callback.data).byteLength <= 64
    ? callback.data : null;
  await db.prepare(
    "INSERT OR IGNORE INTO telegram_callback_queries (callback_query_id, chat_id, user_id, message_id, callback_data, received_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(String(callback.id), chatId, userId, messageId, callbackData, now).run();
}

export async function listPendingCallbackQueries(db, limit = 50, offset = 0) {
  const cutoff = Math.floor(Date.now() / 1000) - 86400;
  const result = await db.prepare(
    "SELECT callback_query_id, chat_id, user_id, message_id, callback_data, received_at FROM telegram_callback_queries WHERE callback_data IS NOT NULL AND answered_at IS NULL AND received_at >= ? ORDER BY received_at DESC LIMIT ? OFFSET ?",
  ).bind(cutoff, limit, offset).all();
  return result.results ?? [];
}

export async function markCallbackQueryAnswered(db, callbackQueryId, now) {
  await db.prepare(
    "UPDATE telegram_callback_queries SET answered_at = ? WHERE callback_query_id = ? AND answered_at IS NULL",
  ).bind(now, String(callbackQueryId)).run();
}

export async function listUpdates(db, limit = 100) {
  const result = await db
    .prepare("SELECT * FROM telegram_updates ORDER BY update_id DESC LIMIT ?")
    .bind(limit)
    .all();
  return result.results ?? [];
}


const MESSAGE_RETENTION_SECONDS = 30 * 24 * 60 * 60;

function archivedMediaEntries(content) {
  if (!content || typeof content !== "object") return [];
  const richMediaEntries = [];
  const richMediaTypes = new Set(["animation", "audio", "document", "photo", "video", "voice_note"]);
  const richMediaFields = {
    animation: "animation",
    audio: "audio",
    document: "document",
    photo: "photo",
    video: "video",
    voice_note: "voice_note",
  };
  const visitRichMessage = (value, inheritedType = null) => {
    if (Array.isArray(value)) {
      for (const item of value) visitRichMessage(item, inheritedType);
      return;
    }
    if (!value || typeof value !== "object") return;
    const type = richMediaTypes.has(value.type) ? value.type : inheritedType;
    if (typeof value.file_id === "string" && value.file_id) {
      richMediaEntries.push({type, file_id:value.file_id, file_unique_id:value.file_unique_id ?? null});
    }
    for (const [key, child] of Object.entries(value)) {
      const childType = Object.hasOwn(richMediaFields,key) ? richMediaFields[key] : type;
      visitRichMessage(child, childType);
    }
  };
  visitRichMessage(content.rich_message);
  const candidates = [
    ...(Array.isArray(content.media_items) ? content.media_items : []),
    ...(Array.isArray(content.rich_media) ? content.rich_media : []),
    ...(content.media && typeof content.media === "object" ? [content.media] : []),
    ...richMediaEntries,
  ];
  const byFileId = new Map();
  for (const item of candidates) {
    if (!item || typeof item !== "object" || typeof item.file_id !== "string" || !item.file_id) continue;
    if (!byFileId.has(item.file_id)) {
      byFileId.set(item.file_id, {
        file_id: item.file_id,
        file_unique_id: typeof item.file_unique_id === "string" ? item.file_unique_id : null,
        media_type: typeof item.type === "string" ? item.type :
          (typeof content.media_type === "string" ? content.media_type : null),
      });
    }
  }
  return [...byFileId.values()];
}

// This table is a historical index: keep file IDs from earlier archived
// revisions so a caller can still find the message by a previously observed
// Telegram file_id. Rows are removed only when the parent message expires.
export async function indexTelegramMessageFiles(db, chatId, messageId, content, now) {
  const files = archivedMediaEntries(content);
  if (!files.length) return 0;
  const statements = files.map((file, ordinal) => db.prepare(
    "INSERT OR IGNORE INTO telegram_message_files (chat_id, message_id, file_id, file_unique_id, media_type, ordinal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(String(chatId), Number(messageId), file.file_id, file.file_unique_id, file.media_type, ordinal, now));
  await db.batch(statements);
  return files.length;
}


export async function getTelegramMessage(db, chatId, messageId) {
  return db.prepare(
    "SELECT * FROM telegram_messages WHERE chat_id = ? AND message_id = ? AND expires_at > ?",
  ).bind(String(chatId), Number(messageId), Math.floor(Date.now() / 1000)).first();
}

export async function findTelegramMessageByFileId(db, fileId) {
  return db.prepare(
    "SELECT m.* FROM telegram_message_files f JOIN telegram_messages m ON m.chat_id = f.chat_id AND m.message_id = f.message_id WHERE f.file_id = ? AND m.expires_at > ? ORDER BY m.updated_at DESC LIMIT 1",
  ).bind(String(fileId), Math.floor(Date.now() / 1000)).first();
}

export async function listArchivedMessages(db, chatId, limit = 50, offset = 0) {
  const result = await db.prepare(
    "SELECT chat_id, message_id, chat_type, message_date, edit_date, text, caption, media_type, file_id, revision, source, updated_at FROM telegram_messages WHERE chat_id = ? AND expires_at > ? ORDER BY message_id DESC LIMIT ? OFFSET ?",
  ).bind(String(chatId), Math.floor(Date.now() / 1000), limit, offset).all();
  return result.results ?? [];
}

export async function upsertTelegramMessage(db, message, now, source = "webhook") {
  const chatId = String(message.chat_id);
  const messageId = Number(message.message_id);
  const content = message.content ?? {};
  const contentJson = JSON.stringify(content);
  const existing = await db.prepare(
    "SELECT content_json, revision, created_at FROM telegram_messages WHERE chat_id = ? AND message_id = ?",
  ).bind(chatId, messageId).first();
  const expiresAt = now + MESSAGE_RETENTION_SECONDS;
  if (!existing) {
    await db.prepare(
      "INSERT INTO telegram_messages (chat_id, message_id, chat_type, message_date, edit_date, from_user_id, text, caption, content_json, file_id, file_unique_id, media_type, revision, source, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)",
    ).bind(chatId, messageId, message.chat_type ?? null, message.message_date ?? null,
      message.edit_date ?? null, message.from_user_id ?? null, message.text ?? null,
      message.caption ?? null, contentJson, message.file_id ?? null,
      message.file_unique_id ?? null, message.media_type ?? null, source, now, now, expiresAt).run();
    await indexTelegramMessageFiles(db, chatId, messageId, content, now);
    return { revision: 1, changed: true };
  }
  if (existing.content_json === contentJson) {
    await db.prepare(
      "UPDATE telegram_messages SET updated_at = ?, expires_at = ?, source = ? WHERE chat_id = ? AND message_id = ?",
    ).bind(now, expiresAt, source, chatId, messageId).run();
    await indexTelegramMessageFiles(db, chatId, messageId, content, now);
    return { revision: existing.revision, changed: false };
  }
  const nextRevision = Number(existing.revision) + 1;
  await db.batch([
    db.prepare(
      "INSERT OR IGNORE INTO telegram_message_versions (chat_id, message_id, revision, content_json, snapshot_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(chatId, messageId, existing.revision, existing.content_json, now, expiresAt),
    db.prepare(
      "UPDATE telegram_messages SET chat_type = ?, message_date = ?, edit_date = ?, from_user_id = ?, text = ?, caption = ?, content_json = ?, file_id = ?, file_unique_id = ?, media_type = ?, revision = ?, source = ?, updated_at = ?, expires_at = ? WHERE chat_id = ? AND message_id = ?",
    ).bind(message.chat_type ?? null, message.message_date ?? null, message.edit_date ?? null,
      message.from_user_id ?? null, message.text ?? null, message.caption ?? null, contentJson,
      message.file_id ?? null, message.file_unique_id ?? null, message.media_type ?? null,
      nextRevision, source, now, expiresAt, chatId, messageId),
  ]);
  await indexTelegramMessageFiles(db, chatId, messageId, content, now);
  return { revision: nextRevision, changed: true };
}

export async function recordTelegramMessageVersion(db, chatId, messageId, now) {
  const current = await getTelegramMessage(db, chatId, messageId);
  if (!current) return null;
  await db.prepare(
    "INSERT OR IGNORE INTO telegram_message_versions (chat_id, message_id, revision, content_json, snapshot_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(String(chatId), Number(messageId), current.revision, current.content_json, now,
    now + MESSAGE_RETENTION_SECONDS).run();
  return current;
}

export async function listTelegramMessageVersions(
  db,
  chatId,
  messageId,
  limit = 20,
  now = Math.floor(Date.now() / 1000),
) {
  const result = await db.prepare(
    "SELECT revision, content_json, snapshot_at, expires_at FROM telegram_message_versions WHERE chat_id = ? AND message_id = ? AND expires_at > ? ORDER BY revision DESC LIMIT ?",
  ).bind(String(chatId), Number(messageId), now, limit).all();
  return result.results ?? [];
}


export async function claimMessageEditLock(db, chatId, messageId, tokenHash, grantId, now, ttlSeconds = 20 * 60 + 60) {
  const result = await db.prepare(
    "INSERT INTO telegram_message_edit_locks (chat_id, message_id, token_hash, grant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(chat_id, message_id) DO UPDATE SET token_hash = excluded.token_hash, grant_id = excluded.grant_id, created_at = excluded.created_at, expires_at = excluded.expires_at WHERE telegram_message_edit_locks.expires_at <= ? OR telegram_message_edit_locks.token_hash = excluded.token_hash",
  ).bind(String(chatId), Number(messageId), tokenHash, grantId, now, now + ttlSeconds, now).run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function releaseMessageEditLock(db, chatId, messageId, tokenHash) {
  const result = await db.prepare(
    "DELETE FROM telegram_message_edit_locks WHERE chat_id = ? AND message_id = ? AND token_hash = ?",
  ).bind(String(chatId), Number(messageId), tokenHash).run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function createMessageReviewRequest(db, request) {
  const statements = [
    db.prepare(
      "INSERT INTO message_review_requests (token_hash, grant_id, required_scope, action, payload_json, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)",
    ).bind(request.tokenHash, request.grantId, request.requiredScope, request.action,
      JSON.stringify(request.payload), request.createdAt, request.expiresAt),
  ];
  for (const chunk of request.uploadChunks ?? []) {
    statements.push(db.prepare(
      "INSERT INTO message_review_upload_chunks (token_hash, upload_index, chunk_index, content_base64, created_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(request.tokenHash, chunk.uploadIndex, chunk.chunkIndex, chunk.contentBase64, request.createdAt));
  }
  await db.batch(statements);
}

export async function getMessageReviewRequest(db, tokenHash, includeUploads = true) {
  const row = await db.prepare("SELECT * FROM message_review_requests WHERE token_hash = ?")
    .bind(tokenHash).first();
  if (!row || !includeUploads) return row;

  let payload;
  try { payload = JSON.parse(row.payload_json); } catch { return row; }
  const uploads = payload?.telegram?.uploads;
  if (!Array.isArray(uploads) || !uploads.some((upload) => Number.isSafeInteger(upload?.chunk_count))) {
    return row;
  }

  const stored = await db.prepare(
    "SELECT upload_index, chunk_index, content_base64 FROM message_review_upload_chunks WHERE token_hash = ? ORDER BY upload_index, chunk_index",
  ).bind(tokenHash).all();
  const grouped = new Map();
  for (const chunk of stored.results ?? []) {
    if (!grouped.has(chunk.upload_index)) grouped.set(chunk.upload_index, []);
    grouped.get(chunk.upload_index)[chunk.chunk_index] = chunk.content_base64;
  }

  for (const [uploadIndex, upload] of uploads.entries()) {
    if (!Number.isSafeInteger(upload?.chunk_count)) continue;
    const parts = grouped.get(uploadIndex) ?? [];
    const expectedParts = Array.from({ length: upload.chunk_count }, (_item, index) => parts[index]);
    if (parts.length !== upload.chunk_count ||
        expectedParts.some((part) => typeof part !== "string" || part.length === 0)) {
      throw new Error("Stored review upload is incomplete.");
    }
    upload.content_base64 = expectedParts.join("");
  }
  return { ...row, payload_json: JSON.stringify(payload) };
}

export async function awaitMessageReviewAdmin(db, tokenHash, feedback, now) {
  const result = await db.prepare(
    "UPDATE message_review_requests SET admin_requested_at = ?, feedback = ? WHERE token_hash = ? AND status = 'pending' AND admin_requested_at IS NULL AND expires_at > ?",
  ).bind(now, feedback || null, tokenHash, now).run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function resetMessageReviewAdmin(db, tokenHash) {
  await db.prepare(
    "UPDATE message_review_requests SET admin_requested_at = NULL, feedback = NULL WHERE token_hash = ? AND status = 'pending' AND admin_requested_at IS NOT NULL",
  ).bind(tokenHash).run();
}

export async function claimMessageReviewRequest(db, tokenHash, now) {
  const result = await db.prepare(
    "UPDATE message_review_requests SET status = 'processing', decided_at = ? WHERE token_hash = ? AND status = 'pending' AND admin_requested_at IS NOT NULL AND expires_at > ?",
  ).bind(now, tokenHash, now).run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function finishMessageReviewRequest(db, tokenHash, status, now, options = {}) {
  const results = await db.batch([
    db.prepare(
      "UPDATE message_review_requests SET status = ?, decided_at = ?, feedback = ?, result_json = ? WHERE token_hash = ? AND status IN ('pending', 'processing')",
    ).bind(status, now, options.feedback ?? null,
      options.result ? JSON.stringify(options.result) : null, tokenHash),
    db.prepare(
      "DELETE FROM message_review_upload_chunks WHERE token_hash = ? AND EXISTS (SELECT 1 FROM message_review_requests WHERE token_hash = ? AND status IN ('approved', 'rejected', 'changes_requested', 'failed', 'expired'))",
    ).bind(tokenHash, tokenHash),
  ]);
  return (results?.[0]?.meta?.changes ?? 0) === 1;
}

// Approval processing performs bounded D1 work and Telegram requests. Keep
// a 30-minute stale-processing grace period so scheduled cleanup does not
// reclaim an ordinary in-flight approval.
const MESSAGE_REVIEW_PROCESSING_LEASE_SECONDS = 30 * 60;

export async function cleanupExpiredMessageReviewUploads(db, now) {
  const results = await db.batch([
    db.prepare(
      "UPDATE message_review_requests SET status = 'expired', decided_at = ? WHERE status = 'pending' AND expires_at <= ?",
    ).bind(now, now),
    db.prepare(
      "UPDATE message_review_requests SET status = 'failed', decided_at = ?, feedback = " +
      "'Approval processing timed out; create a fresh review request.' " +
      "WHERE status = 'processing' AND decided_at IS NOT NULL AND decided_at <= ?",
    ).bind(now, now - MESSAGE_REVIEW_PROCESSING_LEASE_SECONDS),
    db.prepare(
      "DELETE FROM message_review_upload_chunks WHERE NOT EXISTS (SELECT 1 FROM message_review_requests r WHERE r.token_hash = message_review_upload_chunks.token_hash) OR EXISTS (SELECT 1 FROM message_review_requests r WHERE r.token_hash = message_review_upload_chunks.token_hash AND r.status IN ('approved', 'rejected', 'changes_requested', 'failed', 'expired'))",
    ),
  ]);
  return (results?.[2]?.meta?.changes ?? 0);
}

export async function findObservedUsername(db, username) {
  const normalized = String(username).replace(/^@/u, "");
  const contacts = await db.prepare(
    "SELECT user_id AS id, NULL AS type, username, NULL AS title FROM telegram_contacts WHERE username = ? COLLATE NOCASE ORDER BY last_seen_at DESC LIMIT 10",
  ).bind(normalized).all();
  const chats = await db.prepare(
    "SELECT chat_id AS id, type, username, title FROM telegram_chats WHERE username = ? COLLATE NOCASE ORDER BY last_seen_at DESC LIMIT 10",
  ).bind(normalized).all();
  const rows = [...(contacts.results ?? []), ...(chats.results ?? [])];
  return [...new Map(rows.map((item) => [String(item.id), item])).values()].slice(0, 10);
}

export async function deleteObservedData(db) {
  await db.batch([
    db.prepare("DELETE FROM message_review_upload_chunks"),
    db.prepare("DELETE FROM message_review_requests"),
    db.prepare("DELETE FROM telegram_message_edit_locks"),
    db.prepare("DELETE FROM telegram_message_files"),
    db.prepare("DELETE FROM telegram_message_versions"),
    db.prepare("DELETE FROM telegram_messages"),
    db.prepare("DELETE FROM telegram_callback_queries"),
    db.prepare("DELETE FROM telegram_updates"),
    db.prepare("DELETE FROM telegram_chats"),
    db.prepare("DELETE FROM telegram_contacts"),
  ]);
}

export async function logAudit(db, event) {
  await db
    .prepare(
      "INSERT INTO audit_events (event_type, actor, target, outcome, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      event.eventType,
      event.actor,
      event.target ?? null,
      event.outcome,
      event.metadata ? JSON.stringify(event.metadata) : null,
      event.createdAt,
    )
    .run();
}

export async function listAuditEvents(db, limit = 100) {
  const result = await db
    .prepare("SELECT * FROM audit_events ORDER BY id DESC LIMIT ?")
    .bind(limit)
    .all();
  return result.results ?? [];
}

export async function clearAuditEvents(db) {
  await db.prepare("DELETE FROM audit_events").run();
}

// Opportunistic retention keeps the free-tier D1 database bounded.
export async function cleanupExpired(db, now) {
  let removed = 0;
  const statements = [
    ["DELETE FROM oauth_authorization_codes WHERE expires_at <= ?", [now]],
    ["DELETE FROM oauth_access_tokens WHERE expires_at <= ?", [now]],
    ["DELETE FROM oauth_refresh_tokens WHERE expires_at <= ?", [now]],
    ["DELETE FROM rate_limits WHERE window_start < ?", [now - 86400]],
    ["DELETE FROM oauth_pending_authorizations WHERE expires_at < ?", [now - 86400]],
    ["DELETE FROM telegram_menu_actions WHERE expires_at < ?", [now]],
    ["DELETE FROM audit_events WHERE created_at < ?", [now - 7776000]],
    ["DELETE FROM telegram_callback_queries WHERE received_at < ?", [now - 86400]],
    ["DELETE FROM telegram_updates WHERE received_at < ?", [now - 2592000]],
    ["DELETE FROM telegram_message_versions WHERE expires_at <= ?", [now]],
    // Pending requests expire at expires_at. Processing requests are handled
    // by cleanupExpiredMessageReviewUploads after their 30-minute lease;
    // never remove an in-flight approval merely because its review URL expired.
    ["DELETE FROM message_review_requests WHERE (status = 'pending' AND expires_at <= ?) OR (status IN ('approved', 'rejected', 'changes_requested', 'failed', 'expired') AND decided_at < ?)", [now, now - 86400]],
    ["DELETE FROM message_review_upload_chunks WHERE NOT EXISTS (SELECT 1 FROM message_review_requests r WHERE r.token_hash = message_review_upload_chunks.token_hash)", []],
    ["DELETE FROM telegram_message_edit_locks WHERE expires_at <= ?", [now]],
    ["DELETE FROM telegram_messages WHERE expires_at <= ?", [now]],
    ["DELETE FROM telegram_message_files WHERE NOT EXISTS (SELECT 1 FROM telegram_messages m WHERE m.chat_id = telegram_message_files.chat_id AND m.message_id = telegram_message_files.message_id)", []],
    ["DELETE FROM telegram_chats WHERE last_seen_at < ?", [now - 15552000]],
    ["DELETE FROM telegram_contacts WHERE last_seen_at < ?", [now - 15552000]],
    ["DELETE FROM oauth_grants WHERE revoked_at IS NOT NULL AND revoked_at < ? AND NOT EXISTS (SELECT 1 FROM oauth_access_tokens t WHERE t.grant_id = oauth_grants.id) AND NOT EXISTS (SELECT 1 FROM oauth_refresh_tokens t WHERE t.grant_id = oauth_grants.id) AND NOT EXISTS (SELECT 1 FROM oauth_authorization_codes c WHERE c.grant_id = oauth_grants.id)", [now - 7776000]],
  ];
  for (const [sql, values] of statements) {
    const result = await db.prepare(sql).bind(...values).run();
    removed += result.meta?.changes ?? 0;
  }
  return removed;
}
