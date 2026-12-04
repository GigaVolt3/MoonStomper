import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { appGet, appAll, appRun } from '../database/appChatDb.js';

export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_REQUEST_WINDOW_MS = 10 * 60 * 1000;
export const OTP_MAX_REQUESTS = 3;
export const RESEND_COOLDOWN_MS = 60 * 1000;

const BCRYPT_ROUNDS = 12;
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
const DISCORD_ID_RE = /^\d{15,20}$/;

const DUMMY_HASH = '$2b$12$umZJC8C1dMCVJFHW4cbMOeZWr8fKeMMvpdeoPTbmJxyZj9n4ObsDq';

function otpSecret() {
  const secret = process.env.OTP_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('OTP_SECRET or JWT_SECRET must be configured');
  return secret;
}

export function isDiscordSnowflake(value) {
  return DISCORD_ID_RE.test(String(value || '').trim());
}

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

export function validateUsername(value) {
  const username = normalizeUsername(value);
  if (!USERNAME_RE.test(username)) {
    return { ok: false, error: 'Username must be 3-32 characters using letters, numbers, dots, dashes or underscores.' };
  }
  if (/^\d+$/.test(username)) {
    return { ok: false, error: 'Username cannot be only numbers.' };
  }
  return { ok: true, username };
}

export function validatePassword(value) {
  const password = String(value || '');
  if (password.length < 8) return { ok: false, error: 'Password must be at least 8 characters.' };
  if (password.length > 128) return { ok: false, error: 'Password must be 128 characters or fewer.' };
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, error: 'Password must contain at least one letter and one number.' };
  }
  return { ok: true, password };
}

export function validateDisplayName(value, fallback = '') {
  const name = String(value || '').trim() || String(fallback || '').trim();
  if (name.length > 48) return { ok: false, error: 'Display name must be 48 characters or fewer.' };
  return { ok: true, displayName: name || 'Wanderer' };
}

export async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password, hash) {
  const target = hash || DUMMY_HASH;
  const ok = await bcrypt.compare(String(password || ''), target).catch(() => false);
  return Boolean(hash) && ok;
}

export function generateOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashOtp(otp, discordUserId) {
  return crypto.createHmac('sha256', otpSecret())
    .update(`${String(otp)}:${String(discordUserId)}`)
    .digest('hex');
}

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a || ''), 'hex');
  const right = Buffer.from(String(b || ''), 'hex');
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

export function publicUser(user) {
  if (!user) return null;
  return {
    discordUserId: user.discord_user_id,
    username: user.username,
    displayName: user.display_name,
    avatar: user.avatar || null,
    discordUsername: user.discord_username || null,
    bio: user.bio || '',
    theme: user.theme || 'dark',
    createdAt: user.created_at,
    lastSeenAt: user.last_seen_at || null
  };
}

export function sessionPayload(user) {
  return {
    userId: user.discord_user_id,
    username: user.username,
    displayName: user.display_name,
    avatar: user.avatar || null,
    role: 'user',
    appAccount: true
  };
}

export async function getAppUser(discordUserId) {
  return appGet('SELECT * FROM app_users WHERE discord_user_id = ?', [String(discordUserId)]);
}

export async function getAppUserByUsername(username) {
  return appGet('SELECT * FROM app_users WHERE username = ? COLLATE NOCASE', [normalizeUsername(username)]);
}

export async function findAppUserByDiscordUsername(discordUsername) {
  return appGet('SELECT * FROM app_users WHERE discord_username = ? COLLATE NOCASE', [String(discordUsername || '')]);
}

export async function usernameTaken(username, exceptDiscordId = '') {
  const row = await appGet(
    'SELECT discord_user_id FROM app_users WHERE username = ? COLLATE NOCASE AND discord_user_id <> ?',
    [normalizeUsername(username), String(exceptDiscordId)]
  );
  return Boolean(row);
}

export async function countRecentOtpRequests({ discordUserId, ip }) {
  const since = Date.now() - OTP_REQUEST_WINDOW_MS;
  const rows = await appAll(
    'SELECT discord_user_id, request_ip FROM otp_verifications WHERE created_at >= ?',
    [since]
  );
  const uid = String(discordUserId || '');
  const ipKey = String(ip || '');
  let byUser = 0;
  let byIp = 0;
  for (const row of rows) {
    if (uid && row.discord_user_id === uid) byUser++;
    if (ipKey && row.request_ip === ipKey) byIp++;
  }
  return { byUser, byIp, max: OTP_MAX_REQUESTS };
}

export async function createOtpRecord({ discordUserId, purpose, payload = null, ip = '' }) {
  const uid = String(discordUserId);
  const limits = await countRecentOtpRequests({ discordUserId: uid, ip });
  if (limits.byUser >= OTP_MAX_REQUESTS || limits.byIp >= OTP_MAX_REQUESTS) {
    return { ok: false, code: 'RATE_LIMITED', retryAfterMs: OTP_REQUEST_WINDOW_MS };
  }

  const now = Date.now();
  await appRun(
    'DELETE FROM otp_verifications WHERE expires_at < ? OR (consumed_at IS NOT NULL AND consumed_at < ?)',
    [now - OTP_TTL_MS, now - 24 * 60 * 60 * 1000]
  );

  await appRun(
    'UPDATE otp_verifications SET consumed_at = ? WHERE discord_user_id = ? AND purpose = ? AND consumed_at IS NULL',
    [now, uid, purpose]
  );

  const otp = generateOtp();
  const id = crypto.randomUUID();
  const expiresAt = now + OTP_TTL_MS;
  await appRun(
    `INSERT INTO otp_verifications
      (id, discord_user_id, otp_hash, purpose, expires_at, attempts, max_attempts, payload, request_ip, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    [id, uid, hashOtp(otp, uid), purpose, expiresAt, OTP_MAX_ATTEMPTS,
      payload ? JSON.stringify(payload) : null, String(ip || ''), now]
  );

  return { ok: true, id, otp, expiresAt, cooldownMs: RESEND_COOLDOWN_MS };
}

export async function verifyOtpRecord({ discordUserId, purpose, otp }) {
  const uid = String(discordUserId || '');
  const row = await appGet(
    `SELECT * FROM otp_verifications
     WHERE discord_user_id = ? AND purpose = ? AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [uid, purpose]
  );
  if (!row) return { ok: false, code: 'OTP_MISSING', error: 'No active code. Please request a new one.' };
  if (Number(row.expires_at) <= Date.now()) {
    await appRun('UPDATE otp_verifications SET consumed_at = ? WHERE id = ?', [Date.now(), row.id]);
    return { ok: false, code: 'OTP_EXPIRED', error: 'That code has expired. Request a new one.' };
  }
  if (Number(row.attempts) >= Number(row.max_attempts)) {
    return { ok: false, code: 'OTP_LOCKED', error: 'Too many incorrect attempts. Request a new code.' };
  }

  const attempts = Number(row.attempts) + 1;
  if (!safeEqualHex(row.otp_hash, hashOtp(otp, uid))) {
    await appRun('UPDATE otp_verifications SET attempts = ? WHERE id = ?', [attempts, row.id]);
    if (attempts >= Number(row.max_attempts)) {
      return { ok: false, code: 'OTP_LOCKED', error: 'Too many incorrect attempts. Request a new code.' };
    }
    return {
      ok: false,
      code: 'OTP_INVALID',
      error: `Incorrect code. ${Number(row.max_attempts) - attempts} attempt(s) left.`,
      attemptsLeft: Number(row.max_attempts) - attempts
    };
  }

  const consumedAt = Date.now();
  const result = await appRun(
    'UPDATE otp_verifications SET consumed_at = ?, attempts = ? WHERE id = ? AND consumed_at IS NULL',
    [consumedAt, attempts, row.id]
  );
  if (!result?.changes) {
    return { ok: false, code: 'OTP_USED', error: 'That code was already used. Request a new one.' };
  }

  let payload = null;
  if (row.payload) {
    try { payload = JSON.parse(row.payload); } catch { payload = null; }
  }
  return { ok: true, payload, consumedAt };
}

export async function invalidateOtp(id) {
  if (!id) return;
  await appRun('UPDATE otp_verifications SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL', [Date.now(), id]);
}

export async function createAppUser({
  discordUserId, username, displayName, passwordHash, avatar, discordUsername
}) {
  const uid = String(discordUserId);
  const existing = await getAppUser(uid);
  if (existing) return { ok: false, code: 'ALREADY_REGISTERED', error: 'An account already exists for this Discord user.' };
  if (await usernameTaken(username)) {
    return { ok: false, code: 'USERNAME_TAKEN', error: 'That username is already taken.' };
  }
  const now = Date.now();
  await appRun(
    `INSERT INTO app_users
      (discord_user_id, username, display_name, password_hash, avatar, discord_username, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [uid, normalizeUsername(username), displayName, passwordHash, avatar || null,
      discordUsername || null, now, now]
  );
  return { ok: true, user: await getAppUser(uid) };
}

export async function authenticateAppUser(identifier, password) {
  const raw = String(identifier || '').trim();
  let user = null;
  if (isDiscordSnowflake(raw)) {
    user = await getAppUser(raw);
  } else {
    user = await getAppUserByUsername(raw);
  }
  if (!user) {
    await verifyPassword(password, DUMMY_HASH);
    return null;
  }
  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) return null;
  const now = Date.now();
  await appRun('UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE discord_user_id = ?', [now, now, user.discord_user_id]);
  return { ...user, last_login_at: now };
}

export async function updateAppUserPassword(discordUserId, passwordHash) {
  const now = Date.now();
  const result = await appRun(
    'UPDATE app_users SET password_hash = ?, updated_at = ? WHERE discord_user_id = ?',
    [passwordHash, now, String(discordUserId)]
  );
  return Boolean(result?.changes);
}

export async function updateAppUserProfile(discordUserId, { displayName, bio, avatar, theme } = {}) {
  const user = await getAppUser(discordUserId);
  if (!user) return null;
  const now = Date.now();
  await appRun(
    `UPDATE app_users SET display_name = ?, bio = ?, avatar = ?, theme = ?, updated_at = ?
     WHERE discord_user_id = ?`,
    [
      displayName !== undefined ? displayName : user.display_name,
      bio !== undefined ? bio : user.bio,
      avatar !== undefined ? avatar : user.avatar,
      theme !== undefined ? theme : user.theme,
      now,
      String(discordUserId)
    ]
  );
  return getAppUser(discordUserId);
}

export async function touchAppUserPresence(discordUserId) {
  if (!discordUserId) return;
  await appRun('UPDATE app_users SET last_seen_at = ? WHERE discord_user_id = ?', [Date.now(), String(discordUserId)]);
}