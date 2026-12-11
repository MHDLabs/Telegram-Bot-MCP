// D1 storage operations. Only hashes of session, authorization-code,
// access, and refresh tokens are stored; raw values never reach D1.
// Conditional UPDATEs (checked via meta.changes) make code consumption
// and refresh rotation safe without relying on transaction APIs that
// differ between D1 and the test adapter.

export async function getOwner(db) {
  return db.prepare("SELECT * FROM owner WHERE id = 1").first();
}

export async function createOwner(db, passwordHash, now) {
  const result = await db
    .prepare(
      "INSERT INTO owner (id, password_hash, created_at, updated_at, setup_complete) VALUES (1, ?, ?, ?, 1)",
    )
    .bind(passwordHash, now, now)
    .run();
  return result.meta?.changes === 1;
}

export async function recordLoginAttempt(db, ipHash, succeeded, now) {
  await db
    .prepare(
      "INSERT INTO login_attempts (ip_hash, attempted_at, succeeded) VALUES (?, ?, ?)",
    )
    .bind(ipHash, now, succeeded ? 1 : 0)
    .run();
  // Bounded cleanup: keep the table small.
  await db
    .prepare("DELETE FROM login_attempts WHERE attempted_at < ?")
    .bind(now - 86400)
    .run();
}

export async function countRecentFailedLogins(db, ipHash, since) {
  const found = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM login_attempts WHERE ip_hash = ? AND attempted_at >= ? AND succeeded = 0",
    )
    .bind(ipHash, since)
    .first();
  return found?.n ?? 0;
}

export async function createSession(db, session) {
  await db
    .prepare(
      "INSERT INTO owner_sessions (token_hash, csrf_token, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL)",
    )
    .bind(
      session.tokenHash,
      session.csrfToken,
      session.createdAt,
      session.lastSeenAt,
      session.idleExpiresAt,
      session.absoluteExpiresAt,
    )
    .run();
}

export async function getSession(db, tokenHash) {
  return db
    .prepare("SELECT * FROM owner_sessions WHERE token_hash = ?")
    .bind(tokenHash)
    .first();
}

export async function touchSession(db, tokenHash, now, idleExpiresAt) {
  await db
    .prepare(
      "UPDATE owner_sessions SET last_seen_at = ?, idle_expires_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    )
    .bind(now, idleExpiresAt, tokenHash)
    .run();
}

export async function revokeSession(db, tokenHash, now) {
  await db
    .prepare(
      "UPDATE owner_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    )
    .bind(now, tokenHash)
    .run();
}

export async function revokeAllSessions(db, now) {
  await db
    .prepare("UPDATE owner_sessions SET revoked_at = ? WHERE revoked_at IS NULL")
    .bind(now)
    .run();
}

export async function deleteOwnerAndCredentials(db, now) {
  // Recovery: remove the owner, sessions, grants, codes, and tokens.
  // Registered clients, observed data, and audit events are kept.
  await db.prepare("DELETE FROM oauth_access_tokens").run();
  await db.prepare("DELETE FROM oauth_refresh_tokens").run();
  await db.prepare("DELETE FROM oauth_authorization_codes").run();
  await db.prepare("DELETE FROM oauth_grants").run();
  await db.prepare("DELETE FROM owner_sessions").run();
  await db.prepare("DELETE FROM owner WHERE id = 1").run();
  return now;
}

// D1-backed fixed-window rate limiting. Returns true when the call is
// allowed. The window row is created on first use.
export async function checkRateLimit(db, key, limit, windowSeconds, now) {
  const existing = await db
    .prepare("SELECT * FROM rate_limits WHERE key = ?")
    .bind(key)
    .first();
  if (!existing || existing.window_start + windowSeconds <= now) {
    await db
      .prepare(
        "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) " +
        "ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1",
      )
      .bind(key, now)
      .run();
    return true;
  }
  if (existing.count >= limit) return false;
  await db
    .prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?")
    .bind(key)
    .run();
  return true;
}

export async function createClient(db, client) {
  await db
    .prepare(
      "INSERT INTO oauth_clients (client_id, display_name, redirect_uris, client_type, secret_hash, cimd_url, created_at, updated_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
    )
    .bind(
      client.clientId,
      client.displayName ?? null,
      JSON.stringify(client.redirectUris),
      client.clientType,
      client.secretHash ?? null,
      client.cimdUrl ?? null,
      client.createdAt,
      client.createdAt,
    )
    .run();
}

export async function getClient(db, clientId) {
  return db
    .prepare("SELECT * FROM oauth_clients WHERE client_id = ?")
    .bind(clientId)
    .first();
}

export async function listClients(db) {
  const result = await db
    .prepare("SELECT * FROM oauth_clients ORDER BY created_at ASC")
    .all();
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
  await db
    .prepare(
      "UPDATE oauth_access_tokens SET revoked_at = ? WHERE client_id = ? AND revoked_at IS NULL",
    )
    .bind(now, clientId)
    .run();
  await db
    .prepare(
      "UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE client_id = ? AND revoked_at IS NULL",
    )
    .bind(now, clientId)
    .run();
  await db
    .prepare("DELETE FROM oauth_authorization_codes WHERE client_id = ?")
    .bind(clientId)
    .run();
  await db
    .prepare(
      "UPDATE oauth_grants SET revoked_at = ? WHERE client_id = ? AND revoked_at IS NULL",
    )
    .bind(now, clientId)
    .run();
  await db.prepare("DELETE FROM oauth_clients WHERE client_id = ?").bind(clientId).run();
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

export async function listGrants(db) {
  const result = await db
    .prepare("SELECT * FROM oauth_grants ORDER BY consented_at DESC")
    .all();
  return result.results ?? [];
}

export async function revokeGrant(db, grantId, now) {
  await db
    .prepare(
      "UPDATE oauth_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    )
    .bind(now, grantId)
    .run();
  await db
    .prepare(
      "UPDATE oauth_access_tokens SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL",
    )
    .bind(now, grantId)
    .run();
  await db
    .prepare(
      "UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL",
    )
    .bind(now, grantId)
    .run();
  await db.prepare("DELETE FROM oauth_authorization_codes WHERE grant_id = ?").bind(grantId).run();
}

export async function revokeAllGrants(db, now) {
  await db
    .prepare("UPDATE oauth_grants SET revoked_at = ? WHERE revoked_at IS NULL")
    .bind(now)
    .run();
  await db
    .prepare("UPDATE oauth_access_tokens SET revoked_at = ? WHERE revoked_at IS NULL")
    .bind(now)
    .run();
  await db
    .prepare("UPDATE oauth_refresh_tokens SET revoked_at = ? WHERE revoked_at IS NULL")
    .bind(now)
    .run();
  await db.prepare("DELETE FROM oauth_authorization_codes").run();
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

// Atomically consumes a code: only the first exchange succeeds.
export async function consumeAuthorizationCode(db, codeHash, now) {
  const found = await db
    .prepare("SELECT * FROM oauth_authorization_codes WHERE code_hash = ?")
    .bind(codeHash)
    .first();
  if (!found) return null;
  const result = await db
    .prepare(
      "UPDATE oauth_authorization_codes SET consumed_at = ? WHERE code_hash = ? AND consumed_at IS NULL AND expires_at > ?",
    )
    .bind(now, codeHash, now)
    .run();
  if ((result.meta?.changes ?? 0) !== 1) return null;
  return found;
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
  await db
    .prepare(
      "INSERT INTO oauth_refresh_tokens (token_hash, grant_id, client_id, family_id, audience, scopes, issued_at, expires_at, revoked_at, replaced_by_hash, reused_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)",
    )
    .bind(
      token.tokenHash,
      token.grantId,
      token.clientId,
      token.familyId,
      token.audience,
      token.scopes,
      token.issuedAt,
      token.expiresAt,
    )
    .run();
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
  const result = await db
    .prepare(
      "INSERT OR IGNORE INTO telegram_updates (update_id, update_type, received_at, processed_at, status, chat_id, user_id, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      update.updateId,
      update.updateType,
      update.receivedAt,
      update.processedAt,
      update.status,
      update.chatId ?? null,
      update.userId ?? null,
      update.source ?? "webhook",
    )
    .run();
  return (result.meta?.changes ?? 0) === 1;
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

export async function listChats(db, limit = 100) {
  const result = await db
    .prepare("SELECT * FROM telegram_chats ORDER BY last_seen_at DESC LIMIT ?")
    .bind(limit)
    .all();
  return result.results ?? [];
}

export async function listUpdates(db, limit = 100) {
  const result = await db
    .prepare("SELECT * FROM telegram_updates ORDER BY update_id DESC LIMIT ?")
    .bind(limit)
    .all();
  return result.results ?? [];
}

export async function deleteObservedData(db) {
  await db.prepare("DELETE FROM telegram_updates").run();
  await db.prepare("DELETE FROM telegram_chats").run();
  await db.prepare("DELETE FROM telegram_contacts").run();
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

// Bounded expiry cleanup. Returns the number of rows removed.
export async function cleanupExpired(db, now) {
  let removed = 0;
  const codes = await db
    .prepare("DELETE FROM oauth_authorization_codes WHERE expires_at < ?")
    .bind(now)
    .run();
  removed += codes.meta?.changes ?? 0;
  for (const table of ["oauth_access_tokens", "oauth_refresh_tokens"]) {
    const result = await db
      .prepare(`DELETE FROM ${table} WHERE expires_at < ? AND revoked_at IS NULL`)
      .bind(now)
      .run();
    removed += result.meta?.changes ?? 0;
  }
  await db
    .prepare("DELETE FROM owner_sessions WHERE (idle_expires_at < ? OR absolute_expires_at < ?) AND revoked_at IS NULL")
    .bind(now, now)
    .run();
  return removed;
}
