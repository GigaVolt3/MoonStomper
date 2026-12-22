import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { appGet, appAll, appRun, setSessionValidAfterCache } from '../database/appChatDb.js';
import { markAppChatDirty, requestPrioritySyncNow } from '../database/appChatGithubSync.js';
import { getProfile, hasProfile, saveProfile } from '../database/db.js';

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
  if (!hash || String(hash).startsWith('!')) {
    await bcrypt.compare(String(password || ''), DUMMY_HASH).catch(() => false);
    return false;
  }
  const ok = await bcrypt.compare(String(password || ''), hash).catch(() => false);
  return ok;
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

function safePlayerCard(userId) {
  try {
    if (!hasProfile(String(userId))) return null;
    const profile = getProfile(String(userId));
    if (!profile) return null;
    return {
      gameUsername: profile.game_username || '',
      gameUid: profile.game_uid || '',
      sect: profile.sect || '',
      primaryWeapon: profile.loadout?.primary || profile.primary_weapon || '',
      secondaryWeapon: profile.loadout?.secondary || profile.secondary_weapon || '',
      bio: profile.bio || ''
    };
  } catch {
    return null;
  }
}

export function publicUser(user, cardOverride = undefined) {
  if (!user) return null;
  const playerCard = cardOverride !== undefined ? cardOverride : safePlayerCard(user.discord_user_id);
  const displayName = (playerCard && playerCard.gameUsername) ? playerCard.gameUsername : user.display_name;
  const bio = (playerCard && playerCard.bio) ? playerCard.bio : (user.bio || '');
  return {
    discordUserId: user.discord_user_id,
    // Canonical public identity is the Discord handle, identical no matter
    // whether the user signed in via Discord OAuth or ID/password.
    username: user.discord_username || user.username,
    appUsername: user.username,
    displayName,
    avatar: user.avatar || null,
    discordUsername: user.discord_username || null,
    bio,
    theme: user.theme || 'dark',
    hasPassword: Boolean(user.password_hash && !String(user.password_hash).startsWith('!')),
    playerCard,
    createdAt: user.created_at,
    lastSeenAt: user.last_seen_at || null
  };
}

export function sessionPayload(user, extras = {}) {
  const playerCard = safePlayerCard(user.discord_user_id);
  return {
    userId: user.discord_user_id,
    // Match the Discord OAuth token shape: `username` is the Discord handle
    // in both login methods. The MoonStomper app username stays available
    // as `appUsername` (and remains a valid password-login identifier).
    username: user.discord_username || user.username,
    appUsername: user.username,
    discordUsername: user.discord_username || null,
    displayName: (playerCard && playerCard.gameUsername) || user.display_name,
    avatar: user.avatar || null,
    role: extras.role || 'user',
    managedGuilds: extras.managedGuilds || [],
    sharedGuilds: extras.sharedGuilds || [],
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

export async function createOtpRecord({ discordUserId, purpose, flow = '', payload = null, ip = '' }) {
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
    'UPDATE otp_verifications SET consumed_at = ? WHERE discord_user_id = ? AND purpose = ? AND flow = ? AND consumed_at IS NULL',
    [now, uid, purpose, String(flow || '')]
  );

  const otp = generateOtp();
  const id = crypto.randomUUID();
  const expiresAt = now + OTP_TTL_MS;
  await appRun(
    `INSERT INTO otp_verifications
      (id, discord_user_id, otp_hash, purpose, flow, expires_at, attempts, max_attempts, payload, request_ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    [id, uid, hashOtp(otp, uid), purpose, String(flow || ''), expiresAt, OTP_MAX_ATTEMPTS,
      payload ? JSON.stringify(payload) : null, String(ip || ''), now]
  );

  return { ok: true, id, otp, expiresAt, cooldownMs: RESEND_COOLDOWN_MS };
}

export async function verifyOtpRecord({ discordUserId, purpose, flow = '', otp }) {
  const uid = String(discordUserId || '');
  const row = await appGet(
    `SELECT * FROM otp_verifications
     WHERE discord_user_id = ? AND purpose = ? AND flow = ? AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [uid, purpose, String(flow || '')]
  );
  if (!row) return { ok: false, code: 'OTP_MISSING', error: 'No active code. Please request a new one.' };
  if (Number(row.expires_at) <= Date.now()) {
    await appRun('UPDATE otp_verifications SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL', [Date.now(), row.id]);
    return { ok: false, code: 'OTP_EXPIRED', error: 'That code has expired. Request a new one.' };
  }
  if (Number(row.attempts) >= Number(row.max_attempts)) {
    return { ok: false, code: 'OTP_LOCKED', error: 'Too many incorrect attempts. Request a new code.' };
  }

  const claim = await appGet(
    `UPDATE otp_verifications
     SET attempts = attempts + 1
     WHERE id = ? AND consumed_at IS NULL AND attempts < max_attempts
     RETURNING attempts, max_attempts`,
    [row.id]
  );
  if (!claim) {
    const latest = await appGet('SELECT consumed_at FROM otp_verifications WHERE id = ?', [row.id]);
    if (latest?.consumed_at) {
      return { ok: false, code: 'OTP_USED', error: 'That code was already used. Request a new one.' };
    }
    return { ok: false, code: 'OTP_LOCKED', error: 'Too many incorrect attempts. Request a new code.' };
  }

  const attempts = Number(claim.attempts);
  const maxAttempts = Number(claim.max_attempts);
  if (!safeEqualHex(row.otp_hash, hashOtp(otp, uid))) {
    if (attempts >= maxAttempts) {
      return { ok: false, code: 'OTP_LOCKED', error: 'Too many incorrect attempts. Request a new code.' };
    }
    return {
      ok: false,
      code: 'OTP_INVALID',
      error: `Incorrect code. ${maxAttempts - attempts} attempt(s) left.`,
      attemptsLeft: maxAttempts - attempts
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
  // Password-bearing write: back up to GitHub immediately, not after the
  // 2-3min priority debounce — a restart inside that window drops the account.
  await requestPrioritySyncNow().catch(() => null);
  try {
    if (!hasProfile(uid)) {
      saveProfile(uid, { game_username: displayName || username }, discordUsername || username);
    }
  } catch {}
  return { ok: true, user: await getAppUser(uid) };
}

function sanitizeHandleCandidate(raw, fallbackId) {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 28);
  if (cleaned.length >= 3 && !/^\d+$/.test(cleaned)) return cleaned;
  return `user_${String(fallbackId).slice(-8)}`;
}

export async function ensureAccountForSession(claims = {}) {
  const uid = String(claims?.userId || '').trim();
  if (!uid || claims?.isTestUser) return null;

  const card = safePlayerCard(uid);
  const preferredDisplay = (card && card.gameUsername)
    || String(claims.displayName || claims.username || 'Wanderer').trim().slice(0, 48)
    || 'Wanderer';
  const preferredBio = (card && card.bio) || '';
  const avatar = claims.avatar || null;
  // `claims.username` means different things per session source: the Discord
  // handle on OAuth tokens, the MoonStomper app username on password tokens
  // (sessionPayload). Only an explicit `discordUsername` claim may overwrite
  // the stored Discord username of an existing account; `claims.username`
  // is only a fallback when creating a brand-new row.
  const explicitDiscordUsername = claims.discordUsername || null;
  const discordUsername = explicitDiscordUsername || claims.username || null;
  const now = Date.now();

  const existing = await getAppUser(uid);
  if (existing) {
    const nextDisplay = (card && card.gameUsername) ? card.gameUsername : existing.display_name;
    const nextBio = (card && card.bio) ? card.bio : existing.bio;
    const nextAvatar = avatar || existing.avatar;
    const nextDiscordName = explicitDiscordUsername || existing.discord_username;
    if (
      nextDisplay !== existing.display_name ||
      nextBio !== existing.bio ||
      nextAvatar !== existing.avatar ||
      nextDiscordName !== existing.discord_username
    ) {
      await appRun(
        `UPDATE app_users SET display_name = ?, bio = ?, avatar = ?, discord_username = ?, updated_at = ?
         WHERE discord_user_id = ?`,
        [nextDisplay, nextBio, nextAvatar, nextDiscordName, now, uid]
      );
      markAppChatDirty({ priority: true });
      return getAppUser(uid);
    }
    return existing;
  }

  let candidate = sanitizeHandleCandidate(claims.username, uid);
  if (await usernameTaken(candidate, uid)) {
    candidate = `${candidate.slice(0, 22)}_${uid.slice(-4)}`;
    if (await usernameTaken(candidate, uid)) {
      candidate = `u_${uid}`;
    }
  }

  await appRun(
    `INSERT INTO app_users
      (discord_user_id, username, display_name, password_hash, avatar, discord_username, bio, created_at, updated_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [uid, candidate, preferredDisplay, '!oauth-only', avatar, discordUsername, preferredBio, now, now, now]
  );
  markAppChatDirty({ priority: true });
  return getAppUser(uid);
}

export async function syncPlayerCardToAppUser(userId, { gameUsername, bio, username } = {}) {
  const uid = String(userId || '').trim();
  if (!uid) return null;
  const user = await getAppUser(uid);
  if (!user) return null;
  const now = Date.now();
  await appRun(
    `UPDATE app_users SET display_name = ?, bio = ?, discord_username = ?, updated_at = ?
     WHERE discord_user_id = ?`,
    [
      gameUsername ? String(gameUsername).trim().slice(0, 48) : user.display_name,
      bio !== undefined ? String(bio).slice(0, 280) : user.bio,
      username ? String(username) : user.discord_username,
      now,
      uid
    ]
  );
  requestPrioritySyncNow().catch(() => null);
  return getAppUser(uid);
}

export async function authenticateAppUser(identifier, password) {
  const raw = String(identifier || '').trim().replace(/^@/, '');
  // An identifier can match one account's Discord username and another
  // account's app username. Try every candidate and accept the one whose
  // password actually verifies, instead of failing on the first hit.
  const candidates = [];
  const seen = new Set();
  const addCandidate = (user) => {
    if (user && !seen.has(user.discord_user_id)) {
      seen.add(user.discord_user_id);
      candidates.push(user);
    }
  };
  if (isDiscordSnowflake(raw)) {
    addCandidate(await getAppUser(raw));
  } else {
    addCandidate(await findAppUserByDiscordUsername(raw));
    addCandidate(await getAppUserByUsername(raw));
  }
  if (!candidates.length) {
    await verifyPassword(password, DUMMY_HASH);
    return null;
  }
  for (const user of candidates) {
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) continue;
    const now = Date.now();
    await appRun('UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE discord_user_id = ?', [now, now, user.discord_user_id]);
    return { ...user, last_login_at: now };
  }
  return null;
}

export async function setAppUserPassword(discordUserId, { passwordHash, username = null } = {}) {
  const uid = String(discordUserId);
  const now = Date.now();
  const validAfter = Math.floor(now / 1000);
  const result = username
    ? await appRun(
      `UPDATE app_users SET username = ?, password_hash = ?, updated_at = ?, sessions_valid_after = ?
       WHERE discord_user_id = ?`,
      [username, passwordHash, now, validAfter, uid]
    )
    : await appRun(
      `UPDATE app_users SET password_hash = ?, updated_at = ?, sessions_valid_after = ?
       WHERE discord_user_id = ?`,
      [passwordHash, now, validAfter, uid]
    );
  if (result?.changes) {
    setSessionValidAfterCache(uid, validAfter);
    await requestPrioritySyncNow().catch(() => null);
    return true;
  }
  return false;
}

export async function updateAppUserPassword(discordUserId, passwordHash) {
  return setAppUserPassword(discordUserId, { passwordHash });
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
  // Explicit user profile save: priority-sync now so a restart within the
  // 15-25min regular window cannot revert displayName/bio/avatar/theme.
  requestPrioritySyncNow().catch(() => null);
  try {
    if (displayName !== undefined || bio !== undefined) {
      saveProfile(
        String(discordUserId),
        {
          ...(displayName !== undefined ? { game_username: displayName } : {}),
          ...(bio !== undefined ? { bio } : {})
        },
        user.discord_username || user.username
      );
    }
  } catch {}
  return getAppUser(discordUserId);
}

export async function touchAppUserPresence(discordUserId) {
  if (!discordUserId) return;
  await appRun('UPDATE app_users SET last_seen_at = ? WHERE discord_user_id = ?', [Date.now(), String(discordUserId)]);
}