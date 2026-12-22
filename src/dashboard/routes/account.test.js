import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import os from 'os';
import path from 'path';

let tempDir;
let db;
let server;
let baseUrl;
let otpByKey;
let deliveryResult;
let approvedGuildIds = ['guild-admin-1'];
let restPermissions = async () => null;
let mockClient = null;
let customResolveUser = null;
let sendOtpImpl = null;

function decodeCookieClaims(cookie) {
  const raw = String(cookie || '').split(';')[0].replace(/^jwt_token=/, '');
  const payload = raw.split('.')[1];
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

function makeAdminMockClient({ ready = true, onReadyRegister = null } = {}) {
  const guildId = 'guild-admin-1';
  const member = {
    permissions: { has: (p) => p === 'Administrator' }
  };
  const guild = {
    id: guildId,
    ownerId: '999999999999999999',
    members: {
      cache: new Map([['100000000000000201', member]]),
      fetch: async () => member
    }
  };
  return {
    isDummy: false,
    isReady: () => ready,
    once: (event, cb) => { if (onReadyRegister) onReadyRegister(event, cb); },
    guilds: { cache: new Map([[guildId, guild]]) }
  };
}

function startServer(app) {
  return new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = 'http://127.0.0.1:' + server.address().port;
      resolve();
    });
  });
}

async function cleanup() {
  for (const table of ['revoked_sessions', 'user_blocks', 'otp_verifications', 'conversation_members', 'messages', 'app_users']) {
    await db.appRun('DELETE FROM ' + table);
  }
}

async function request(pathname, options = {}) {
  const headers = Object.assign({}, options.headers || {});
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(baseUrl + pathname, Object.assign({}, options, { headers }));
  let data = {};
  try { data = await response.json(); } catch (e) { /* empty */ }
  const cookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  return {
    status: response.status,
    data,
    cookie: cookies.map(value => value.split(';')[0]).join('; ')
  };
}

async function signup(username, password) {
  const start = await request('/api/account/signup/request', {
    method: 'POST',
    body: JSON.stringify({
      discordId: '100000000000000201',
      username,
      displayName: 'The Wanderer',
      password
    })
  });
  if (start.status !== 200) throw new Error('signup start failed: ' + JSON.stringify(start.data));
  const otp = otpByKey.get('100000000000000201:signup');
  const verified = await request('/api/account/signup/verify', {
    method: 'POST',
    body: JSON.stringify({ discordUserId: '100000000000000201', otp })
  });
  if (verified.status !== 200) throw new Error('signup verify failed: ' + JSON.stringify(verified.data));
  return verified;
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-account-routes-'));
  process.env.MOONSTOMPER_APP_DB = path.join(tempDir, 'test.db');
  process.env.JWT_SECRET = 'test-secret';
  process.env.OTP_SECRET = 'test-otp-secret';
  vi.resetModules();
  db = await import('../../database/appChatDb.js');
  const { registerAccountRoutes } = await import('./account.js');

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  registerAccountRoutes(app, {
    JWT_SECRET: 'test-secret',
    OWNER_ID: 'owner-1',
    getClientInstance: () => mockClient,
    getApprovedGuildIds: async () => approvedGuildIds,
    getGuildPermissions: (guildId, userId) => restPermissions(guildId, userId),
    getIp: () => '127.0.0.1',
    resolveUser: async (identifier, opts) => {
      if (customResolveUser) return customResolveUser(identifier, opts);
      return {
        ok: true,
        user: {
          id: '100000000000000201',
          username: 'wanderer',
          globalName: 'The Wanderer',
          avatar: 'https://example.com/avatar.png'
        }
      };
    },
    sendOtp: async (args) => {
      if (sendOtpImpl) return sendOtpImpl(args);
      const { discordUserId, code, purpose } = args;
      otpByKey.set(String(discordUserId) + ':' + String(purpose), String(code));
      return deliveryResult;
    }
  });
  await startServer(app);
});

beforeEach(async () => {
  otpByKey = new Map();
  deliveryResult = { ok: true };
  approvedGuildIds = ['guild-admin-1'];
  restPermissions = async () => null;
  mockClient = makeAdminMockClient();
  customResolveUser = null;
  sendOtpImpl = null;
  await cleanup();
});

afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
  db.closeAppDb();
  try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* Windows may still hold the WAL file. */ }
});

describe('account routes', () => {
  it('signs up with an OTP, issues a session and exposes /me', async () => {
    const start = await request('/api/account/signup/request', {
      method: 'POST',
      body: JSON.stringify({
        discordId: '100000000000000201',
        username: 'MoonWalker',
        displayName: 'The Wanderer',
        password: 'Moonlight9'
      })
    });
    expect(start.status).toBe(200);
    expect(start.data).toMatchObject({ ok: true, discordUser: { discordUserId: '100000000000000201' } });
    expect(start.data.resendAfterSeconds).toBeGreaterThan(0);

    const otp = otpByKey.get('100000000000000201:signup');
    expect(otp).toMatch(/^\d{6}$/);

    const wrong = await request('/api/account/signup/verify', {
      method: 'POST',
      body: JSON.stringify({ discordUserId: '100000000000000201', otp: otp === '000000' ? '111111' : '000000' })
    });
    expect(wrong.status).toBe(400);
    expect(wrong.data.code).toBe('OTP_INVALID');

    const verified = await request('/api/account/signup/verify', {
      method: 'POST',
      body: JSON.stringify({ discordUserId: '100000000000000201', otp })
    });
    expect(verified.status).toBe(200);
    // Canonical identity is the Discord handle ('wanderer' from the resolved
    // Discord user); the chosen app username is kept as appUsername.
    expect(verified.data.user).toMatchObject({ username: 'wanderer', appUsername: 'moonwalker', displayName: 'The Wanderer' });
    expect(verified.cookie).toContain('jwt_token=');

    const me = await request('/api/account/me', { headers: { Cookie: verified.cookie } });
    expect(me.status).toBe(200);
    expect(me.data).toMatchObject({ authenticated: true, user: { discordUserId: '100000000000000201' } });
    expect(me.data.user.password_hash).toBeUndefined();
  });

  it('logs in by username or Discord ID and logs out', async () => {
    await signup('moonwalker', 'Moonlight9');

    const byUsername = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'MoonWalker', password: 'Moonlight9' })
    });
    expect(byUsername.status).toBe(200);
    expect(byUsername.cookie).toContain('jwt_token=');

    const byId = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '100000000000000201', password: 'Moonlight9' })
    });
    expect(byId.status).toBe(200);

    const bad = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'moonwalker', password: 'wrong-pass1' })
    });
    expect(bad.status).toBe(401);

    const logout = await request('/api/account/logout', {
      method: 'POST',
      headers: { Cookie: byUsername.cookie }
    });
    expect(logout.status).toBe(200);
    expect(logout.cookie).toContain('jwt_token=');

    const revoked = await request('/api/account/me', { headers: { Cookie: byUsername.cookie } });
    expect(revoked.status).toBe(401);
    const otherSession = await request('/api/account/me', { headers: { Cookie: byId.cookie } });
    expect(otherSession.status).toBe(200);
  });

  it('persists logout revocations across a database reopen and ignores invalid tokens', async () => {
    await signup('moonwalker', 'Moonlight9');
    const login = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'moonwalker', password: 'Moonlight9' })
    });
    expect(login.status).toBe(200);

    const bogus = await request('/api/account/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer not-a-real-jwt' }
    });
    expect(bogus.status).toBe(200);
    const storedBogus = await db.appAll('SELECT token_key FROM revoked_sessions');
    expect(storedBogus).toHaveLength(0);

    const logout = await request('/api/account/logout', {
      method: 'POST',
      headers: { Cookie: login.cookie }
    });
    expect(logout.status).toBe(200);
    const stored = await db.appAll('SELECT token_key FROM revoked_sessions');
    expect(stored.length).toBeGreaterThan(0);

    // Simulate a process restart: memory cache is cleared, DB rows remain.
    db.closeAppDb();
    const me = await request('/api/account/me', { headers: { Cookie: login.cookie } });
    expect(me.status).toBe(401);
  });

  it('answers a reset request without waiting for Discord DM delivery errors or latency', async () => {
    await signup('moonwalker', 'Moonlight9');
    let finished = false;
    sendOtpImpl = async ({ discordUserId, code, purpose }) => {
      otpByKey.set(String(discordUserId) + ':' + String(purpose), String(code));
      await new Promise((resolve) => setTimeout(resolve, 600));
      finished = true;
      return { ok: false, code: 'DM_CLOSED', error: 'DMs closed.' };
    };
    const started = Date.now();
    const response = await request('/api/account/reset/request', {
      method: 'POST',
      body: JSON.stringify({ discordId: 'wanderer' })
    });
    const elapsed = Date.now() - started;
    expect(response.status).toBe(200);
    expect(response.data).toMatchObject({ ok: true, discordUser: { username: 'wanderer', globalName: null, avatar: null } });
    expect(elapsed).toBeLessThan(300);
    expect(finished).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(finished).toBe(true);
    const remaining = await db.appAll(
      'SELECT id FROM otp_verifications WHERE discord_user_id = ? AND consumed_at IS NULL',
      ['100000000000000201']
    );
    expect(remaining).toHaveLength(0);
  });

  it('resets a password through a Discord OTP using Discord username or ID', async () => {
    await signup('moonwalker', 'Moonlight9');

    const start = await request('/api/account/reset/request', {
      method: 'POST',
      body: JSON.stringify({ discordId: 'wanderer' })
    });
    expect(start.status).toBe(200);
    expect(start.data.discordUser).toMatchObject({ username: 'wanderer', globalName: null, avatar: null });
    expect(start.data.discordUser.discordUserId).not.toBe('100000000000000201');
    const otp = otpByKey.get('100000000000000201:password_reset');
    expect(otp).toMatch(/^\d{6}$/);

    const reset = await request('/api/account/reset/verify', {
      method: 'POST',
      body: JSON.stringify({
        discordUserId: start.data.discordUser.discordUserId,
        otp,
        password: 'NewMoonlight9'
      })
    });
    expect(reset.status).toBe(200);
    expect(reset.cookie).toContain('jwt_token=');

    const oldLogin = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'wanderer', password: 'Moonlight9' })
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'wanderer', password: 'NewMoonlight9' })
    });
    expect(newLogin.status).toBe(200);
  });

  it('returns the same neutral reset response for existing and unknown accounts', async () => {
    await signup('moonwalker', 'Moonlight9');
    const existing = await request('/api/account/reset/request', {
      method: 'POST',
      body: JSON.stringify({ discordId: 'wanderer' })
    });
    customResolveUser = async () => ({ ok: false, code: 'UNKNOWN_USER', error: 'Not found.' });
    const unknown = await request('/api/account/reset/request', {
      method: 'POST',
      body: JSON.stringify({ discordId: 'wait_what_not_a_user' })
    });
    expect(existing.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(existing.data).toMatchObject({
      ok: true,
      discordUser: { username: 'wanderer', globalName: null, avatar: null }
    });
    expect(unknown.data).toMatchObject({
      ok: true,
      discordUser: { username: 'wait_what_not_a_user', globalName: null, avatar: null }
    });
    expect(Object.keys(existing.data.discordUser).sort()).toEqual(Object.keys(unknown.data.discordUser).sort());
    expect(existing.data.discordUser.discordUserId).not.toBe('100000000000000201');
    expect(unknown.data.discordUser.discordUserId).not.toBe('100000000000000201');
  });

  it('reports closed Discord DMs with an invite URL', async () => {
    deliveryResult = {
      ok: false,
      code: 'DM_CLOSED',
      error: 'DMs are closed.',
      inviteUrl: 'https://discord.gg/moon'
    };
    const response = await request('/api/account/signup/request', {
      method: 'POST',
      body: JSON.stringify({
        discordId: '100000000000000201',
        username: 'moonwalker',
        displayName: 'The Wanderer',
        password: 'Moonlight9'
      })
    });
    expect(response.status).toBe(502);
    expect(response.data).toMatchObject({ code: 'DM_CLOSED', inviteUrl: 'https://discord.gg/moon' });
  });

  it('requires a session for /me and profile updates', async () => {
    const me = await request('/api/account/me');
    expect(me.status).toBe(401);
    const profile = await request('/api/account/profile', {
      method: 'PATCH',
      body: JSON.stringify({ displayName: 'Nope' })
    });
    expect(profile.status).toBe(401);
  });

  it('updates the authenticated profile', async () => {
    const session = await signup('moonwalker', 'Moonlight9');
    const profile = await request('/api/account/profile', {
      method: 'PATCH',
      headers: { Cookie: session.cookie },
      body: JSON.stringify({ displayName: 'Lunar Walker', bio: 'On the moon.' })
    });
    expect(profile.status).toBe(200);
    expect(profile.data).toMatchObject({ ok: true, user: { displayName: 'Lunar Walker', bio: 'On the moon.' } });
  });

  it('auto-provisions Discord OAuth users and requires Discord DM OTP to set a password', async () => {
    const { signAuthToken } = await import('../authTokens.js');
    const oauthToken = signAuthToken(
      { userId: '100000000000000299', username: 'discord_first', role: 'user' },
      { expiresIn: '1h', secret: 'test-secret' }
    );
    const me = await request('/api/account/me', {
      headers: { Authorization: 'Bearer ' + oauthToken }
    });
    expect(me.status).toBe(200);
    expect(me.data.authenticated).toBe(true);
    expect(me.data.user.discordUserId).toBe('100000000000000299');
    expect(me.data.user.hasPassword).toBe(false);

    const directBlocked = await request('/api/account/password/set', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + oauthToken },
      body: JSON.stringify({ password: 'Starlight9' })
    });
    expect(directBlocked.status).toBe(400);
    expect(directBlocked.data.code).toBe('OTP_REQUIRED');

    const reqOtp = await request('/api/account/password/request', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + oauthToken },
      body: JSON.stringify({ password: 'Starlight9' })
    });
    expect(reqOtp.status).toBe(200);
    const otp = otpByKey.get('100000000000000299:password_reset');
    expect(otp).toMatch(/^\d{6}$/);

    const verifyPw = await request('/api/account/password/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + oauthToken },
      body: JSON.stringify({ otp })
    });
    expect(verifyPw.status).toBe(200);
    expect(verifyPw.data.user.hasPassword).toBe(true);

    const pwLoginByDiscordName = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'discord_first', password: 'Starlight9' })
    });
    expect(pwLoginByDiscordName.status).toBe(200);
    expect(pwLoginByDiscordName.data.user.discordUserId).toBe('100000000000000299');
  });

  it('fetches server_admin role on password login and signup issue', async () => {
    mockClient = makeAdminMockClient();
    const session = await signup('moonwalker', 'Moonlight9');
    const signupClaims = decodeCookieClaims(session.cookie);
    expect(signupClaims.role).toBe('server_admin');
    expect(signupClaims.managedGuilds).toContain('guild-admin-1');
    expect(session.data.user.role).toBe('server_admin');

    const login = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'moonwalker', password: 'Moonlight9' })
    });
    expect(login.status).toBe(200);
    const claims = decodeCookieClaims(login.cookie);
    expect(claims.role).toBe('server_admin');
    expect(claims.managedGuilds).toContain('guild-admin-1');
    expect(login.data.user.role).toBe('server_admin');

    const me = await request('/api/account/me', { headers: { Cookie: login.cookie } });
    expect(me.data.user.role).toBe('server_admin');
  });

  it('rejects app login when the member is not in an approved guild', async () => {
    await signup('moonwalker', 'Moonlight9');
    approvedGuildIds = [];
    const denied = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'moonwalker', password: 'Moonlight9' })
    });
    expect(denied.status).toBe(403);
    expect(denied.data.code).toBe('GUILD_APPROVAL_REQUIRED');
  });

  it('resolves password-login authority through Discord REST when no bot cache exists', async () => {
    await signup('moonwalker', 'Moonlight9');
    mockClient = null;
    restPermissions = async () => ({ owner: false, admin: true, manageGuild: false });
    const login = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'moonwalker', password: 'Moonlight9' })
    });
    expect(login.status).toBe(200);
    expect(decodeCookieClaims(login.cookie).role).toBe('server_admin');
    expect(login.data.user.managedGuilds).toContain('guild-admin-1');
  });

  it('keeps OAuth authority after setting and using a password', async () => {
    const { signAuthToken } = await import('../authTokens.js');
    const oauthToken = signAuthToken(
      { userId: '100000000000000201', username: 'wanderer', role: 'server_admin', managedGuilds: ['guild-admin-1'], sharedGuilds: ['guild-admin-1'] },
      { expiresIn: '1h', secret: 'test-secret' }
    );
    await request('/api/account/me', { headers: { Authorization: 'Bearer ' + oauthToken } });
    const reqOtp = await request('/api/account/password/request', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + oauthToken },
      body: JSON.stringify({ password: 'Starlight9' })
    });
    expect(reqOtp.status).toBe(200);
    const otp = otpByKey.get('100000000000000201:password_reset');
    const verifyPw = await request('/api/account/password/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + oauthToken },
      body: JSON.stringify({ otp })
    });
    expect(verifyPw.status).toBe(200);
    const login = await request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'wanderer', password: 'Starlight9' })
    });
    expect(login.status).toBe(200);
    const claims = decodeCookieClaims(login.cookie);
    expect(claims.role).toBe('server_admin');
    expect(claims.managedGuilds).toContain('guild-admin-1');
    expect(claims.sharedGuilds).toContain('guild-admin-1');
  });

  it('waits for the Discord client to become ready before resolving guild role', async () => {
    await signup('moonwalker', 'Moonlight9');
    let readyCb = null;
    const client = makeAdminMockClient({
      ready: false,
      onReadyRegister: (_event, cb) => { readyCb = cb; }
    });
    client.guilds.cache = new Map();
    mockClient = client;

    const loginPromise = request('/api/account/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'moonwalker', password: 'Moonlight9' })
    });
    await new Promise((r) => setTimeout(r, 100));
    const guildId = 'guild-admin-1';
    const member = { permissions: { has: (p) => p === 'Administrator' } };
    client.guilds.cache.set(guildId, {
      id: guildId,
      ownerId: '999999999999999999',
      members: { cache: new Map([['100000000000000201', member]]), fetch: async () => member }
    });
    readyCb?.();

    const login = await loginPromise;
    expect(login.status).toBe(200);
    expect(decodeCookieClaims(login.cookie).role).toBe('server_admin');
  });
});
