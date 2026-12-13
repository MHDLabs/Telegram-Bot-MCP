// Owner authentication: one-time bootstrap, password verification,
// server-side sessions, CSRF + Origin checks, D1-backed login throttling,
// and operator-controlled recovery. Owner identity is separate from
// OAuth client authorization.
import {
  hashPassword,
  randomToken,
  sha256Hex,
  timingSafeEqual,
  verifyPassword,
} from "./crypto.js";
import {
  checkRateLimit,
  clearRateLimit,
  createOwner,
  createSession,
  deleteOwnerAndCredentials,
  getOwner,
  getSession,
  recordLoginAttempt,
  revokeAllGrants,
  revokeSession,
  touchSession,
} from "./store.js";
import { nowSeconds } from "./db.js";
import { parseCookies } from "./http.js";

export const SESSION_IDLE_SECONDS = 3600;
export const SESSION_ABSOLUTE_SECONDS = 24 * 3600;
export const LOGIN_ATTEMPT_LIMIT = 5;
export const LOGIN_ATTEMPT_WINDOW_SECONDS = 15 * 60;
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;

export async function isSetupComplete(db) {
  const owner = await getOwner(db);
  return owner !== null && owner !== undefined;
}

async function secretMatches(submitted, expected) {
  if (!expected || typeof submitted !== "string") return false;
  const submittedHash = await sha256Hex(submitted);
  const expectedHash = await sha256Hex(expected);
  return timingSafeEqual(submittedHash, expectedHash);
}

export async function setupOwner(db, env, bootstrapSecret, password) {
  if (!env.OWNER_BOOTSTRAP_SECRET) {
    return { error: "setup_unavailable", status: 503 };
  }
  if (!(await secretMatches(bootstrapSecret, env.OWNER_BOOTSTRAP_SECRET))) {
    return { error: "invalid_bootstrap_secret", status: 403 };
  }
  if (await isSetupComplete(db)) {
    return { error: "setup_complete", status: 409 };
  }
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return { error: "weak_password", status: 400 };
  }
  const now = nowSeconds();
  const passwordHash = await hashPassword(password);
  const created = await createOwner(db, passwordHash, now);
  if (!created) return { error: "setup_complete", status: 409 };
  return { ok: true };
}

export async function checkLoginAllowed(db, ipHash, now) {
  return checkRateLimit(db, "login:" + ipHash, LOGIN_ATTEMPT_LIMIT, LOGIN_ATTEMPT_WINDOW_SECONDS, now);
}

export async function authenticateOwner(db, password, ipHash) {
  const now = nowSeconds();
  const owner = await getOwner(db);
  if (!owner) return { ok: false, noOwner: true };
  const valid = await verifyPassword(password, owner.password_hash);
  await recordLoginAttempt(db, ipHash, valid, now);
  if (valid) await clearRateLimit(db, "login:" + ipHash);
  return { ok: valid };
}

export async function startSession(db) {
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const now = nowSeconds();
  await createSession(db, {
    tokenHash: await sha256Hex(token),
    csrfToken,
    createdAt: now,
    lastSeenAt: now,
    idleExpiresAt: now + SESSION_IDLE_SECONDS,
    absoluteExpiresAt: now + SESSION_ABSOLUTE_SECONDS,
  });
  return { token, csrfToken };
}

// Validates the session cookie server-side and extends the idle expiry.
// Returns the session row, or null when there is no usable session.
export async function validateSession(db, request) {
  const cookies = parseCookies(request);
  const token = cookies.session;
  if (!token) return null;
  const session = await getSession(db, await sha256Hex(token));
  if (!session || session.revoked_at !== null && session.revoked_at !== undefined) {
    return null;
  }
  const now = nowSeconds();
  if (session.idle_expires_at <= now || session.absolute_expires_at <= now) {
    return null;
  }
  await touchSession(db, session.token_hash, now, now + SESSION_IDLE_SECONDS);
  return session;
}

export async function endSession(db, request) {
  const cookies = parseCookies(request);
  if (cookies.session) {
    await revokeSession(db, await sha256Hex(cookies.session), nowSeconds());
  }
}

// State-changing browser requests always require a session-bound CSRF token.
// Origin is strict when supplied. Fetch Metadata rejects cross-site requests,
// while same-site and user-initiated ("none") contexts still rely on the
// unguessable session-bound token rather than being rejected categorically.
export function csrfFailureReason(request, session, form) {
  if (!session) return "missing_session";

  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return "origin_mismatch";

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") return "cross_site_request";
  if (fetchSite && !["same-origin", "same-site", "none"].includes(fetchSite)) {
    return "unsupported_fetch_metadata";
  }

  const submitted = form?.csrf_token;
  if (typeof submitted !== "string") return "missing_token";
  if (!timingSafeEqual(submitted, session.csrf_token)) return "token_mismatch";
  return null;
}

export function validateCsrf(request, session, form) {
  return csrfFailureReason(request, session, form) === null;
}

export async function recoverInstallation(db, env, recoverySecret) {
  if (!env.OWNER_RECOVERY_SECRET) {
    return { error: "recovery_unavailable", status: 503 };
  }
  if (!(await secretMatches(recoverySecret, env.OWNER_RECOVERY_SECRET))) {
    return { error: "invalid_recovery_secret", status: 403 };
  }
  const now = nowSeconds();
  await revokeAllGrants(db, now);
  await deleteOwnerAndCredentials(db, now);
  return { ok: true };
}
