import crypto from 'crypto';
import { LRUCache } from 'lru-cache';
import { signAuthToken, verifyAuthToken } from '../authTokens.js';
import { computeGuildClaims } from '../guildClaims.js';
import { getGuildMemberPermissions } from '../discordGuildAccess.js';
import { getClientIp } from '../../utils/clientIp.js';
import { tokenFromRequest } from '../middleware/appAuth.js';
import { resolveDiscordUser, sendOtpDM, getInviteUrl } from '../../services/discordOtp.js';
import {
  OTP_TTL_MS,
  RESEND_COOLDOWN_MS,
  authenticateAppUser,
  createAppUser,
  createOtpRecord,
  ensureAccountForSession,
  findAppUserByDiscordUsername,
  getAppUser,
  getAppUserByUsername,
  hashPassword,
  invalidateOtp,
  isDiscordSnowflake,
  normalizeUsername,
  publicUser,
  sessionPayload,
  setAppUserPassword,
  updateAppUserPassword,
  updateAppUserProfile,
  usernameTaken,
  validateDisplayName,
  validatePassword,
  validateUsername,
  verifyOtpRecord
} from '../../services/appAccounts.js';
import { isSessionRevoked, revokeSessionToken } from '../../database/appChatDb.js';
import { closeUserConnections, closeSessionConnections } from '../../services/messagingHub.js';

const SESSION_TTL = '30d';
const SESSION_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

function cookieOptions(req) {
  return {
    httpOnly: true,
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    sameSite: 'lax',
    maxAge: SESSION_MAX_AGE,
    path: '/'
  };
}

function dmFailurePayload(result) {
  return {
    error: result.error || 'Discord could not deliver your code.',
    code: result.code || 'DM_FAILED',
    inviteUrl: result.inviteUrl || getInviteUrl(),
    instructions: result.code === 'DM_CLOSED'
      ? 'Join the MoonStomper Discord server. Then open Discord → User Settings → Privacy & Safety → enable "Direct Messages from server members", and request a new code.'
      : undefined
  };
}

function maskDiscordUser(user) {
  if (!user) return null;
  return {
    discordUserId: user.id,
    username: user.username,
    globalName: user.globalName || null,
    avatar: user.avatar || null
  };
}

export function registerAccountRoutes(app, deps = {}) {
  const {
    JWT_SECRET,
    OWNER_ID,
    getClientInstance = () => null,
    resolveUser = resolveDiscordUser,
    sendOtp = sendOtpDM,
    getIp = getClientIp,
    getGuildPermissions = getGuildMemberPermissions,
    getApprovedGuildIds = async () => {
      const { memoryAll } = await import('../../database/turso.js');
      const rows = await memoryAll("SELECT guild_id FROM guild_approval WHERE status = 'approved'");
      return (rows || []).map((row) => row.guild_id);
    }
  } = deps;

  const ownerIdStr = String(OWNER_ID || '').trim();
  // Opaque reset tickets keep the old app reset flow working without naming the account.
  const resetTickets = new LRUCache({ max: 5000, ttl: 15 * 60 * 1000 });

  function issueSession(req, res, user, extras = {}) {
    const role = extras.role || (String(user.discord_user_id) === ownerIdStr && ownerIdStr ? 'owner' : 'user');
    const token = signAuthToken(
      { ...sessionPayload(user, { ...extras, role }), jti: crypto.randomUUID() },
      { expiresIn: SESSION_TTL, secret: JWT_SECRET }
    );
    res.cookie('jwt_token', token, cookieOptions(req));
    return token;
  }

  function verifySessionToken(token) {
    const claims = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
    if (isSessionRevoked(claims, token)) {
      const err = new Error('Your session has expired. Sign in again.');
      err.name = 'SessionRevokedError';
      throw err;
    }
    return claims;
  }

  function isSessionError(e) {
    return e?.name === 'JsonWebTokenError'
      || e?.name === 'TokenExpiredError'
      || e?.name === 'SessionRevokedError';
  }

  async function waitForClientReady(client, timeoutMs = 6000) {
    if (!client || client.isDummy || typeof client.once !== 'function') return;
    if (typeof client.isReady === 'function' && client.isReady()) return;
    if (client.guilds?.cache?.size > 0) return;
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      timer.unref?.();
      client.once('ready', () => { clearTimeout(timer); resolve(); });
    }).catch(() => null);
  }

  async function resolveLiveGuildClaims(discordUserId) {
    const uid = String(discordUserId || '');
    const client = getClientInstance();
    // Dashboard binds before Discord login finishes; logging in during that
    // startup window used to bake role='user' into the 30-day JWT. Wait
    // briefly for the gateway/cache instead of silently downgrading.
    await waitForClientReady(client);
    const approvedGuildIds = await getApprovedGuildIds();
    const approved = new Set((approvedGuildIds || []).map(String));
    const memberships = [];
    const live = client && !client.isDummy ? client : null;

    for (const guildId of approved) {
      let membership = null;
      const guild = live?.guilds?.cache?.get(guildId);
      if (guild) {
        try {
          const member = guild.members?.cache?.get(uid) || await guild.members?.fetch?.(uid).catch(() => null);
          const perms = member?.permissions;
          if (member && typeof perms?.has === 'function') {
            membership = {
              id: guildId,
              member: true,
              owner: String(guild.ownerId || '') === uid,
              admin: perms.has('Administrator'),
              manageGuild: perms.has('ManageGuild'),
            };
          }
        } catch {}
      }

      // Web-only nodes run a dummy Discord client, so fall back to the bot
      // REST API instead of downgrading a valid OAuth-level admin to user.
      if (!membership) {
        try {
          const rest = await getGuildPermissions(guildId, uid);
          if (rest) membership = { id: guildId, member: true, ...rest };
        } catch {}
      }

      if (membership) memberships.push(membership);
    }

    return computeGuildClaims({ userId: uid, ownerId: ownerIdStr, memberships, approvedGuildIds });
  }

  function denyUnapprovedGuild(res) {
    return res.status(403).json({
      error: 'You must be a member of an approved MoonStomper server to sign in.',
      code: 'GUILD_APPROVAL_REQUIRED'
    });
  }

  const LOGIN_IDENTIFIER_MAX_ATTEMPTS = 20;
  const loginAttempts = new Map();
  function loginKeys(ip, identifier = '') {
    const keys = [`ip:${String(ip || 'unknown')}`];
    const id = String(identifier || '').trim().toLowerCase();
    if (id) keys.push(`id:${id}`);
    return keys;
  }
  function pruneLoginAttempts(now) {
    for (const [key, entry] of loginAttempts) {
      if (now - entry.start > LOGIN_WINDOW_MS) loginAttempts.delete(key);
    }
    while (loginAttempts.size > 10000) {
      loginAttempts.delete(loginAttempts.keys().next().value);
    }
  }
  function loginRateLimited(ip, identifier = '') {
    const now = Date.now();
    for (const key of loginKeys(ip, identifier)) {
      const entry = loginAttempts.get(key);
      if (!entry || now - entry.start > LOGIN_WINDOW_MS) {
        loginAttempts.set(key, { count: 0, start: now });
        pruneLoginAttempts(now);
        continue;
      }
      const max = key.startsWith('id:') ? LOGIN_IDENTIFIER_MAX_ATTEMPTS : LOGIN_MAX_ATTEMPTS;
      if (entry.count >= max) return true;
    }
    return false;
  }
  function noteLoginFailure(ip, identifier = '') {
    for (const key of loginKeys(ip, identifier)) {
      const entry = loginAttempts.get(key) || { count: 0, start: Date.now() };
      entry.count += 1;
      loginAttempts.set(key, entry);
    }
  }

  const cleanup = setInterval(() => {
    const cutoff = Date.now() - LOGIN_WINDOW_MS;
    for (const [key, entry] of loginAttempts) {
      if (entry.start < cutoff) loginAttempts.delete(key);
    }
  }, 5 * 60 * 1000);
  cleanup.unref?.();

  app.post('/api/account/signup/request', async (req, res) => {
    try {
      const body = req.body || {};
      const identifier = String(body.discordId || body.identifier || '').trim();
      if (!identifier) return res.status(400).json({ error: 'Enter your Discord User ID or username.', field: 'discordId' });

      const usernameCheck = validateUsername(body.username);
      if (!usernameCheck.ok) return res.status(400).json({ error: usernameCheck.error, field: 'username' });
      const passwordCheck = validatePassword(body.password);
      if (!passwordCheck.ok) return res.status(400).json({ error: passwordCheck.error, field: 'password' });
      const nameCheck = validateDisplayName(body.displayName, usernameCheck.username);
      if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error, field: 'displayName' });

      if (await usernameTaken(usernameCheck.username)) {
        return res.status(409).json({ error: 'That username is already taken.', code: 'USERNAME_TAKEN', field: 'username' });
      }
      if (isDiscordSnowflake(identifier) && await getAppUser(identifier)) {
        return res.status(409).json({ error: 'An account already exists for this Discord user. Try logging in.', code: 'ALREADY_REGISTERED' });
      }

      const resolved = await resolveUser(identifier, { client: getClientInstance() });
      if (!resolved.ok) {
        const status = resolved.code === 'BOT_OFFLINE' ? 503 : (resolved.code === 'UNKNOWN_USER' ? 404 : 400);
        return res.status(status).json({
          error: resolved.error,
          code: resolved.code,
          inviteUrl: resolved.code === 'DM_CLOSED' ? getInviteUrl() : undefined
        });
      }

      const discordUser = resolved.user;
      if (await getAppUser(discordUser.id)) {
        return res.status(409).json({ error: 'An account already exists for this Discord user. Try logging in.', code: 'ALREADY_REGISTERED' });
      }

      const passwordHash = await hashPassword(passwordCheck.password);
      const otpRecord = await createOtpRecord({
        discordUserId: discordUser.id,
        purpose: 'signup',
        ip: getIp(req),
        payload: {
          username: usernameCheck.username,
          displayName: nameCheck.displayName,
          passwordHash,
          avatar: discordUser.avatar,
          discordUsername: discordUser.username
        }
      });
      if (!otpRecord.ok) {
        return res.status(429).json({
          error: 'Too many code requests. Try again in a few minutes.',
          code: 'RATE_LIMITED',
          retryAfterSeconds: Math.ceil((otpRecord.retryAfterMs || 0) / 1000)
        });
      }

      const delivery = await sendOtp({
        discordUserId: discordUser.id,
        code: otpRecord.otp,
        purpose: 'signup',
        client: getClientInstance()
      });
      if (!delivery.ok) {
        await invalidateOtp(otpRecord.id);
        const status = delivery.code === 'BOT_OFFLINE' ? 503 : 502;
        return res.status(status).json(dmFailurePayload(delivery));
      }

      return res.json({
        ok: true,
        discordUser: maskDiscordUser(discordUser),
        expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
        resendAfterSeconds: Math.round(RESEND_COOLDOWN_MS / 1000)
      });
    } catch (e) {
      console.error('[Account] signup request failed:', e);
      return res.status(500).json({ error: 'Could not start sign-up. Please try again.' });
    }
  });

  app.post('/api/account/signup/verify', async (req, res) => {
    try {
      const { discordUserId, otp } = req.body || {};
      if (!isDiscordSnowflake(discordUserId)) {
        return res.status(400).json({ error: 'Discord user ID is required.', code: 'INVALID_IDENTIFIER' });
      }
      if (!/^\d{6}$/.test(String(otp || ''))) {
        return res.status(400).json({ error: 'Enter the 6-digit code from Discord.', field: 'otp' });
      }

      const verified = await verifyOtpRecord({ discordUserId, purpose: 'signup', otp: String(otp) });
      if (!verified.ok) {
        const status = verified.code === 'OTP_EXPIRED' ? 410
          : verified.code === 'OTP_LOCKED' ? 429
            : verified.code === 'OTP_MISSING' || verified.code === 'OTP_USED' ? 410 : 400;
        return res.status(status).json({ error: verified.error, code: verified.code, attemptsLeft: verified.attemptsLeft });
      }

      const pending = verified.payload || {};
      if (!pending.username || !pending.passwordHash) {
        return res.status(400).json({ error: 'Your sign-up data expired. Please start again.', code: 'SIGNUP_EXPIRED' });
      }

      const guildClaims = await resolveLiveGuildClaims(discordUserId);
      if (!guildClaims.allowed) return denyUnapprovedGuild(res);

      const created = await createAppUser({
        discordUserId,
        username: pending.username,
        displayName: pending.displayName || pending.username,
        passwordHash: pending.passwordHash,
        avatar: pending.avatar,
        discordUsername: pending.discordUsername
      });
      if (!created.ok) {
        return res.status(created.code === 'USERNAME_TAKEN' ? 409 : 409).json({ error: created.error, code: created.code });
      }

      // createAppUser already awaited the GitHub upload of the new account.
      issueSession(req, res, created.user, guildClaims);
      return res.json({ ok: true, user: { ...publicUser(created.user), role: guildClaims.role, managedGuilds: guildClaims.managedGuilds, sharedGuilds: guildClaims.sharedGuilds } });
    } catch (e) {
      console.error('[Account] signup verify failed:', e);
      return res.status(500).json({ error: 'Could not finish sign-up. Please try again.' });
    }
  });

  app.post('/api/account/login', async (req, res) => {
    try {
      const { identifier, password } = req.body || {};
      if (!identifier || !password) {
        return res.status(400).json({ error: 'Enter your username or Discord ID and password.' });
      }
      const ip = getIp(req);
      if (loginRateLimited(ip, identifier)) {
        return res.status(429).json({ error: 'Too many login attempts. Please wait a few minutes.', code: 'RATE_LIMITED' });
      }

      const user = await authenticateAppUser(identifier, password);
      if (!user) {
        noteLoginFailure(ip, identifier);
        return res.status(401).json({ error: 'Invalid Discord username or password.', code: 'INVALID_CREDENTIALS' });
      }

      for (const key of loginKeys(ip, identifier)) loginAttempts.delete(key);
      const guildClaims = await resolveLiveGuildClaims(user.discord_user_id);
      if (!guildClaims.allowed) return denyUnapprovedGuild(res);
      issueSession(req, res, user, guildClaims);
      return res.json({ ok: true, user: { ...publicUser(user), role: guildClaims.role, managedGuilds: guildClaims.managedGuilds, sharedGuilds: guildClaims.sharedGuilds } });
    } catch (e) {
      console.error('[Account] login failed:', e);
      return res.status(500).json({ error: 'Could not sign in. Please try again.' });
    }
  });

  app.post('/api/account/reset/request', async (req, res) => {
    try {
      const identifier = String(req.body?.discordId || req.body?.identifier || '').trim().replace(/^@/, '');
      if (!identifier) return res.status(400).json({ error: 'Enter your Discord username or ID.', field: 'discordId' });

      let user = null;
      if (isDiscordSnowflake(identifier)) {
        user = await getAppUser(identifier);
      } else {
        user = await findAppUserByDiscordUsername(identifier);
        if (!user) user = await getAppUserByUsername(normalizeUsername(identifier));
      }

      if (!user) {
        const resolved = await resolveUser(identifier, { client: getClientInstance() });
        if (resolved?.ok && resolved.user?.id) {
          user = await getAppUser(resolved.user.id);
        }
      }

      const neutralResponse = (targetId) => {
        const ticket = 'reset_' + crypto.randomBytes(24).toString('base64url');
        resetTickets.set(ticket, String(targetId));
        return res.json({
          ok: true,
          message: 'If that Discord account has a MoonStomper account, a reset code has been sent to its Discord DMs.',
          discordUser: {
            discordUserId: ticket,
            // Shown by the apps; only repeats what was typed, so it says nothing
            // about whether that account exists.
            username: identifier.slice(0, 64),
            globalName: null,
            avatar: null
          },
          expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
          resendAfterSeconds: Math.round(RESEND_COOLDOWN_MS / 1000)
        });
      };

      if (!user) {
        const syntheticId = 'nonuser_' + crypto.createHash('sha256').update(identifier.toLowerCase()).digest('hex').slice(0, 24);
        const record = await createOtpRecord({
          discordUserId: syntheticId,
          purpose: 'password_reset',
          flow: 'reset',
          ip: getIp(req)
        });
        if (!record.ok) {
          return res.status(429).json({
            error: 'Too many code requests. Try again in a few minutes.',
            code: 'RATE_LIMITED',
            retryAfterSeconds: Math.ceil((record.retryAfterMs || 0) / 1000)
          });
        }
        return neutralResponse(syntheticId);
      }

      const otpRecord = await createOtpRecord({
        discordUserId: user.discord_user_id,
        purpose: 'password_reset',
        flow: 'reset',
        ip: getIp(req)
      });
      if (!otpRecord.ok) {
        return res.status(429).json({
          error: 'Too many code requests. Try again in a few minutes.',
          code: 'RATE_LIMITED',
          retryAfterSeconds: Math.ceil((otpRecord.retryAfterMs || 0) / 1000)
        });
      }

      const deliveryTask = Promise.resolve()
        .then(() => sendOtp({
          discordUserId: user.discord_user_id,
          code: otpRecord.otp,
          purpose: 'password_reset',
          client: getClientInstance()
        }))
        .then(async (delivery) => {
          if (!delivery?.ok) {
            await invalidateOtp(otpRecord.id).catch(() => null);
            console.warn('[Account] reset code delivery failed:', delivery?.code || 'DM_FAILED');
          }
        })
        .catch(async (err) => {
          await invalidateOtp(otpRecord.id).catch(() => null);
          console.warn('[Account] reset code delivery failed:', err?.message || 'DM_FAILED');
        });
      deliveryTask.catch(() => null);

      return neutralResponse(user.discord_user_id);
    } catch (e) {
      console.error('[Account] reset request failed:', e);
      return res.status(500).json({ error: 'Could not send a reset code. Please try again.' });
    }
  });

  app.post('/api/account/reset/verify', async (req, res) => {
    try {
      const { discordUserId, otp, password } = req.body || {};
      const rawId = String(discordUserId || '').trim();
      if (!rawId) {
        return res.status(400).json({ error: 'Discord user ID is required.', code: 'INVALID_IDENTIFIER' });
      }
      if (!/^\d{6}$/.test(String(otp || ''))) {
        return res.status(400).json({ error: 'Enter the 6-digit code from Discord.', field: 'otp' });
      }
      const passwordCheck = validatePassword(password);
      if (!passwordCheck.ok) return res.status(400).json({ error: passwordCheck.error, field: 'password' });

      let resolvedDiscordUserId = rawId;
      let usedTicket = false;
      if (!isDiscordSnowflake(rawId)) {
        const ticketTarget = resetTickets.get(rawId);
        if (!ticketTarget) {
          return res.status(400).json({
            error: 'That reset code is not valid. Request a new one.',
            code: 'OTP_INVALID',
            attemptsLeft: 0
          });
        }
        resolvedDiscordUserId = String(ticketTarget);
        usedTicket = true;
      }

      const verified = await verifyOtpRecord({ discordUserId: resolvedDiscordUserId, purpose: 'password_reset', flow: 'reset', otp: String(otp) });
      if (!verified.ok) {
        const status = verified.code === 'OTP_EXPIRED' ? 410
          : verified.code === 'OTP_LOCKED' ? 429
            : verified.code === 'OTP_MISSING' || verified.code === 'OTP_USED' ? 410 : 400;
        return res.status(status).json({ error: verified.error, code: verified.code, attemptsLeft: verified.attemptsLeft });
      }

      const user = await getAppUser(resolvedDiscordUserId);
      if (!user) return res.status(404).json({ error: 'Account not found.', code: 'NO_ACCOUNT' });

      const passwordHash = await hashPassword(passwordCheck.password);
      const updated = await updateAppUserPassword(resolvedDiscordUserId, passwordHash);
      if (!updated) return res.status(500).json({ error: 'Could not update the password. Please try again.' });
      if (usedTicket) resetTickets.delete(rawId);
      closeUserConnections(resolvedDiscordUserId);

      const fresh = await getAppUser(resolvedDiscordUserId);
      const guildClaims = await resolveLiveGuildClaims(fresh.discord_user_id);
      if (!guildClaims.allowed) return denyUnapprovedGuild(res);
      issueSession(req, res, fresh, guildClaims);
      return res.json({ ok: true, user: { ...publicUser(fresh), role: guildClaims.role, managedGuilds: guildClaims.managedGuilds, sharedGuilds: guildClaims.sharedGuilds } });
    } catch (e) {
      console.error('[Account] reset verify failed:', e);
      return res.status(500).json({ error: 'Could not reset your password. Please try again.' });
    }
  });

  app.get('/api/account/me', async (req, res) => {
    const token = tokenFromRequest(req);
    if (!token) return res.status(401).json({ authenticated: false, code: 'NO_SESSION' });
    try {
      const claims = verifySessionToken(token);
      if (claims.isTestUser) return res.status(403).json({ authenticated: false, code: 'NO_APP_ACCOUNT' });
      const user = await ensureAccountForSession(claims);
      if (!user) return res.status(401).json({ authenticated: false, code: 'NO_APP_ACCOUNT' });
      return res.json({
        authenticated: true,
        user: {
          ...publicUser(user),
          role: claims.role || 'user',
          managedGuilds: claims.managedGuilds || [],
          sharedGuilds: claims.sharedGuilds || []
        }
      });
    } catch {
      return res.status(401).json({ authenticated: false, code: 'INVALID_SESSION' });
    }
  });

  app.post('/api/account/password/set', async (_req, res) => {
    return res.status(400).json({
      error: 'Discord OTP verification is required to set or reset a password.',
      code: 'OTP_REQUIRED'
    });
  });

  app.post('/api/account/password/request', async (req, res) => {
    try {
      const token = tokenFromRequest(req);
      if (!token) return res.status(401).json({ error: 'Sign in required.' });
      const claims = verifySessionToken(token);
      if (claims.isTestUser) return res.status(403).json({ error: 'Demo accounts cannot set a password.' });

      const user = await ensureAccountForSession(claims);
      if (!user) return res.status(404).json({ error: 'Account not found.' });

      const body = req.body || {};
      const passwordCheck = validatePassword(body.password);
      if (!passwordCheck.ok) return res.status(400).json({ error: passwordCheck.error, field: 'password' });

      let nextUsername = null;
      if (body.username !== undefined && String(body.username).trim() !== '') {
        const usernameCheck = validateUsername(body.username);
        if (!usernameCheck.ok) return res.status(400).json({ error: usernameCheck.error, field: 'username' });
        if (await usernameTaken(usernameCheck.username, user.discord_user_id)) {
          return res.status(409).json({ error: 'That username is already taken.', code: 'USERNAME_TAKEN', field: 'username' });
        }
        nextUsername = usernameCheck.username;
      }

      const passwordHash = await hashPassword(passwordCheck.password);
      const otpRecord = await createOtpRecord({
        discordUserId: user.discord_user_id,
        purpose: 'password_reset',
        flow: 'set',
        payload: {
          action: 'password_set',
          passwordHash,
          ...(nextUsername ? { username: nextUsername } : {})
        },
        ip: getIp(req)
      });
      if (!otpRecord.ok) {
        return res.status(429).json({
          error: 'Too many code requests. Try again in a few minutes.',
          code: 'RATE_LIMITED',
          retryAfterSeconds: Math.ceil((otpRecord.retryAfterMs || 0) / 1000)
        });
      }

      const delivery = await sendOtp({
        discordUserId: user.discord_user_id,
        code: otpRecord.otp,
        purpose: 'password_reset',
        client: getClientInstance()
      });
      if (!delivery.ok) {
        await invalidateOtp(otpRecord.id);
        const status = delivery.code === 'BOT_OFFLINE' ? 503 : 502;
        return res.status(status).json(dmFailurePayload(delivery));
      }

      return res.json({
        ok: true,
        discordUser: {
          discordUserId: user.discord_user_id,
          username: user.discord_username || user.username,
          globalName: user.display_name,
          avatar: user.avatar
        },
        expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
        resendAfterSeconds: Math.round(RESEND_COOLDOWN_MS / 1000)
      });
    } catch (e) {
      if (isSessionError(e)) {
        return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
      }
      console.error('[Account] password OTP request failed:', e);
      return res.status(500).json({ error: 'Could not send a verification code. Please try again.' });
    }
  });

  app.post('/api/account/password/verify', async (req, res) => {
    try {
      const token = tokenFromRequest(req);
      if (!token) return res.status(401).json({ error: 'Sign in required.' });
      const claims = verifySessionToken(token);
      if (claims.isTestUser) return res.status(403).json({ error: 'Demo accounts cannot set a password.' });

      const user = await ensureAccountForSession(claims);
      if (!user) return res.status(404).json({ error: 'Account not found.' });

      const body = req.body || {};
      const otp = String(body.otp || '').trim();
      if (!/^\d{6}$/.test(otp)) {
        return res.status(400).json({ error: 'Enter the 6-digit code from Discord.', field: 'otp' });
      }

      const verified = await verifyOtpRecord({
        discordUserId: user.discord_user_id,
        purpose: 'password_reset',
        flow: 'set',
        otp
      });
      if (!verified.ok) {
        const status = verified.code === 'OTP_EXPIRED' ? 410
          : verified.code === 'OTP_LOCKED' ? 429
            : verified.code === 'OTP_MISSING' || verified.code === 'OTP_USED' ? 410 : 400;
        return res.status(status).json({ error: verified.error, code: verified.code, attemptsLeft: verified.attemptsLeft });
      }

      const passwordHash = verified.payload?.passwordHash || null;
      if (!passwordHash) {
        return res.status(400).json({ error: 'Password data expired. Please request a new code.', code: 'OTP_MISSING' });
      }

      const nextUsername = verified.payload?.username || user.username;
      if (normalizeUsername(nextUsername) !== normalizeUsername(user.username)
        && await usernameTaken(nextUsername, user.discord_user_id)) {
        return res.status(409).json({ error: 'That username is already taken.', code: 'USERNAME_TAKEN', field: 'username' });
      }
      let updated = false;
      try {
        // Wait for the new password to reach GitHub before answering, so a
        // restart right after this request cannot revert it.
        updated = await setAppUserPassword(user.discord_user_id, { passwordHash, username: nextUsername });
      } catch (e) {
        if (e?.code === 'SQLITE_CONSTRAINT' || /SQLITE_CONSTRAINT/i.test(String(e?.message || ''))) {
          return res.status(409).json({ error: 'That username is already taken.', code: 'USERNAME_TAKEN', field: 'username' });
        }
        throw e;
      }
      if (!updated) {
        return res.status(500).json({ error: 'Could not verify code and save password.' });
      }
      closeUserConnections(user.discord_user_id);

      const fresh = await getAppUser(user.discord_user_id);
      // Recompute live role instead of copying the (possibly stale/downgraded)
      // claims baked into the token this request arrived with.
      const guildClaims = await resolveLiveGuildClaims(fresh.discord_user_id);
      if (!guildClaims.allowed) return denyUnapprovedGuild(res);
      issueSession(req, res, fresh, guildClaims);
      return res.json({ ok: true, user: { ...publicUser(fresh), role: guildClaims.role, managedGuilds: guildClaims.managedGuilds, sharedGuilds: guildClaims.sharedGuilds } });
    } catch (e) {
      if (isSessionError(e)) {
        return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
      }
      console.error('[Account] password OTP verify failed:', e);
      return res.status(500).json({ error: 'Could not verify code and save password.' });
    }
  });

  app.patch('/api/account/profile', async (req, res) => {
    try {
      const token = tokenFromRequest(req);
      if (!token) return res.status(401).json({ error: 'Sign in required.' });
      const claims = verifySessionToken(token);
      if (claims.isTestUser) return res.status(403).json({ error: 'No app account.', code: 'NO_APP_ACCOUNT' });
      await ensureAccountForSession(claims);

      const body = req.body || {};
      let displayName;
      if (body.displayName !== undefined) {
        const check = validateDisplayName(body.displayName);
        if (!check.ok) return res.status(400).json({ error: check.error, field: 'displayName' });
        displayName = check.displayName;
      }
      const bio = body.bio !== undefined ? String(body.bio).slice(0, 280) : undefined;
      const theme = body.theme === 'light' || body.theme === 'dark' ? body.theme : undefined;
      let avatar;
      if (body.avatar !== undefined) {
        const value = String(body.avatar || '').trim();
        if (value && !/^https?:\/\//i.test(value)) {
          return res.status(400).json({ error: 'Avatar must be an http(s) URL.', field: 'avatar' });
        }
        avatar = value.slice(0, 500);
      }

      const updated = await updateAppUserProfile(claims.userId, { displayName, bio, avatar, theme });
      if (!updated) return res.status(404).json({ error: 'Account not found.' });
      return res.json({ ok: true, user: publicUser(updated) });
    } catch (e) {
      if (isSessionError(e)) {
        return res.status(401).json({ error: 'Your session has expired. Sign in again.' });
      }
      console.error('[Account] profile update failed:', e);
      return res.status(500).json({ error: 'Could not update your profile.' });
    }
  });

  app.post('/api/account/logout', async (req, res) => {
    const token = tokenFromRequest(req);
    if (token) {
      let claims = null;
      try {
        claims = verifyAuthToken(token, { secret: JWT_SECRET, ownerId: OWNER_ID });
      } catch {}
      if (claims) {
        await revokeSessionToken(token, claims).catch(() => null);
        closeSessionConnections(claims, token);
      }
    }
    res.clearCookie('jwt_token', { path: '/' });
    res.json({ ok: true });
  });
}