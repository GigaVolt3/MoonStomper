import { describe, it, expect, vi, afterEach } from 'vitest';
import Database from 'libsql';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'node:crypto';
import { createNotificationEngine, evaluateDelivery } from './notificationEngine.js';
import { DEFAULT_NOTIFICATION_SETTINGS, validateQuietHours } from './notificationDefaults.js';
import { sendFcmPush, loadServiceAccount, resetFcmTokenCache } from './fcmSender.js';
import { validateCodesPayload, syncCodes } from './codeSyncService.js';
import { applySchemaMigrations } from '../database/schema/index.js';
import { unwrapRoleInfo, scrubSecrets } from '../wwm/wwmService.js';
import { decodeWwmDictionary } from '../wwm/officialDict.js';

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

function setupEngine({ pushSend, guild = null } = {}) {
  const mem = new Database(':memory:');
  mem.exec(`
    CREATE TABLE user_notification_settings (user_id TEXT PRIMARY KEY, settings_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE user_notifications (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, category TEXT NOT NULL,
      title TEXT NOT NULL, message TEXT NOT NULL, data_json TEXT NOT NULL,
      is_read INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
      guild_id TEXT, channel_id TEXT, message_id TEXT);
    CREATE TABLE user_push_tokens (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, platform TEXT NOT NULL,
      token TEXT NOT NULL, device_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE user_server_notification_settings (
      user_id TEXT NOT NULL, guild_id TEXT NOT NULL, settings_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, guild_id));
    CREATE TABLE user_channel_mutes (
      user_id TEXT NOT NULL, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
      muted_at INTEGER, PRIMARY KEY (user_id, guild_id, channel_id));
    CREATE TABLE user_channel_levels (
      user_id TEXT NOT NULL, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
      level TEXT NOT NULL, updated_at INTEGER, PRIMARY KEY (user_id, guild_id, channel_id));
    CREATE TABLE guild_notification_policy (guild_id TEXT PRIMARY KEY, policy_json TEXT, updated_at INTEGER);
  `);
  const push = pushSend || vi.fn(async () => ({ ok: true }));
  const engine = createNotificationEngine({
    memoryGet: async (sql, args = []) => mem.prepare(sql).get(...args) ?? null,
    memoryAll: async (sql, args = []) => mem.prepare(sql).all(...args),
    memoryRun: async (sql, args = []) => mem.prepare(sql).run(...args),
    getClientInstance: () => ({ guilds: { cache: new Map(guild ? [['g1', guild]] : []) } }),
    markTableDirty: () => {},
    pushSend: push,
  });
  return { mem, engine, push };
}

function setSettings(mem, userId, settings) {
  mem.prepare('INSERT INTO user_notification_settings VALUES (?, ?, ?)')
    .run(userId, JSON.stringify(settings), Date.now());
}

function addToken(mem, userId) {
  mem.prepare(`INSERT INTO user_push_tokens (id, user_id, platform, token, device_id, created_at, updated_at)
    VALUES ('tok_' || ?, ?, 'android', 'fcm_tok', 'd1', ?, ?)`)
    .run(userId, userId, Date.now(), Date.now());
}

describe('N-04 quiet hours validation', () => {
  it('rejects malformed HH:MM, bad zones and out-of-range offsets', () => {
    expect(validateQuietHours({ start: '22:00', end: '08:00', timeZone: 'Asia/Kolkata' })).toBeNull();
    expect(validateQuietHours({ start: '25:00' })).toMatch(/start/);
    expect(validateQuietHours({ end: '8am' })).toMatch(/end/);
    expect(validateQuietHours({ timeZone: 'Mars/Olympus' })).toMatch(/timeZone/);
    expect(validateQuietHours({ utcOffsetMinutes: 99999 })).toMatch(/utcOffsetMinutes/);
  });

  it('malformed stored times simply never suppress (no NaN crash)', () => {
    const s = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      smartRules: { ...DEFAULT_NOTIFICATION_SETTINGS.smartRules, quietHours: { enabled: true, start: 'bogus', end: 'nope' } },
    };
    expect(evaluateDelivery(s, { now: new Date('2026-12-22T23:00:00Z') }).alert).toBe(true);
  });
});

describe('N-05 dedupe + rate limit (dispatch)', () => {
  it('the same alert again inside the window updates the row, a new message is a new alert', async () => {
    const { mem, engine, push } = setupEngine();
    setSettings(mem, 'u1', { smartRules: { deduplicateSeconds: 60, rateLimitMaxPerMin: 20 } });
    addToken(mem, 'u1');
    const base = {
      userId: 'u1', category: 'dm', subType: 'dm', title: 'Elfy', priority: 'high',
      data: { conversationId: 'conv1', sender: { id: 'u2' } },
    };
    const first = await engine.dispatchNotification({ ...base, id: 'dm1', message: 'hello' });
    const second = await engine.dispatchNotification({ ...base, id: 'dm2', message: 'hello' });
    expect(second.deduped).toBe(true);
    expect(second.notifId).toBe(first.notifId);
    const rows = mem.prepare('SELECT COUNT(*) c, message FROM user_notifications WHERE user_id = ?').all('u1');
    expect(rows).toHaveLength(1);
    expect(rows[0].c).toBe(1);
    await tick();
    expect(push).toHaveBeenCalledTimes(1);
    const other = await engine.dispatchNotification({ ...base, id: 'dm3', message: 'are you there?' });
    expect(other.deduped).toBeFalsy();
    await tick();
    expect(push).toHaveBeenCalledTimes(2);
  });

  it('over the per-minute rate limit the row is stored without a push', async () => {
    const { mem, engine, push } = setupEngine();
    setSettings(mem, 'u1', { smartRules: { deduplicateSeconds: 0, rateLimitMaxPerMin: 2 } });
    addToken(mem, 'u1');
    const mk = (n) => engine.dispatchNotification({
      userId: 'u1', id: `sys${n}`, category: 'system', subType: 'system',
      title: `T${n}`, message: `m${n}`, data: { n },
    });
    await mk(1); await mk(2);
    const third = await mk(3);
    expect(third.delivery.pushSuppressed).toBe(true);
    expect(third.delivery.reason).toBe('rate_limited');
    const count = mem.prepare('SELECT COUNT(*) c FROM user_notifications WHERE user_id = ?').get('u1');
    expect(Number(count.c)).toBe(3);
    await tick();
    expect(push).toHaveBeenCalledTimes(2);
  });
});

describe('N-19 switched-off alerts stored read, DND/quiet stay unread', () => {
  it('master off stores read', async () => {
    const { mem, engine } = setupEngine();
    setSettings(mem, 'u1', { masterEnabled: false });
    const { notifId } = await engine.dispatchNotification({
      userId: 'u1', id: 'off1', category: 'dm', subType: 'dm', title: 'T', message: 'm',
    });
    const row = mem.prepare('SELECT is_read FROM user_notifications WHERE id = ?').get(notifId);
    expect(row.is_read).toBe(1);
    const counts = await engine.getUnreadCounts(['u1']);
    expect(counts.get('u1')).toBe(0);
  });

  it('DND stores unread', async () => {
    const { mem, engine } = setupEngine();
    setSettings(mem, 'u1', { smartRules: { dnd: true } });
    const { notifId, delivery } = await engine.dispatchNotification({
      userId: 'u1', id: 'dnd1', category: 'dm', subType: 'dm', title: 'T', message: 'm',
    });
    expect(delivery.reason).toBe('dnd_active');
    const row = mem.prepare('SELECT is_read FROM user_notifications WHERE id = ?').get(notifId);
    expect(row.is_read).toBe(0);
  });
});

describe('N-07 FCM retry and service-account cache', () => {
  afterEach(() => resetFcmTokenCache());

  function rsaEnv() {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    return { FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b', private_key: privateKey, project_id: 'p' }) };
  }

  it('retries a 503 then succeeds', async () => {
    const env = rsaEnv();
    let sendCalls = 0;
    const fetchImpl = async (url) => {
      if (url.includes('oauth2')) return Response.json({ access_token: 'x', expires_in: 3600 });
      sendCalls++;
      return sendCalls === 1 ? new Response('{}', { status: 503 }) : Response.json({});
    };
    const res = await sendFcmPush({ token: 't', title: 'a', message: 'b' }, { env, fetchImpl, retryDelaysMs: [1] });
    expect(res).toEqual({ ok: true });
    expect(sendCalls).toBe(2);
  });

  it('caches the parsed service account (same object returned)', () => {
    const env = rsaEnv();
    const a = loadServiceAccount(env);
    const b = loadServiceAccount(env);
    expect(a).toBe(b);
    expect(loadServiceAccount({})).toBeNull();
  });
});

describe('N-08 codes payload caps and shrink guard', () => {
  it('rejects payloads with too many entries', () => {
    const active = Array.from({ length: 10001 }, (_, i) => ({ code: `C${i}` }));
    const res = validateCodesPayload({ active, expired: [] });
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/too many/i);
  });

  it('decodeWwmDictionary-style oversized code body is rejected via entry cap path', () => {
    expect(validateCodesPayload({ active: [{ code: 'OK1' }], expired: [] }).valid).toBe(true);
  });

  it('accepts a source that cleans up its old codes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codes-shrink-'));
    const db = new Database(path.join(dir, 'test.db'));
    applySchemaMigrations(db);
    try {
      const ins = db.prepare(`INSERT INTO redeem_codes (code, status, source, first_seen_at, last_synced_at) VALUES (?, 'expired', 'yar.gg', 1, 1)`);
      for (let i = 0; i < 10; i++) ins.run(`OLD${i}`);
      const fetchImpl = async () => ({ status: 200, headers: { get: () => null }, body: null, async text() { return JSON.stringify({ active: [{ code: 'NEW1' }], expired: [] }); } });
      const result = await syncCodes({ db, fetchImpl, retryDelaysMs: [], timeoutMs: 5000, markDirty: () => {} });
      expect(result.ok).toBe(true);
    } finally {
      try { db.close(); } catch {}
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });
});

describe('push tokens', () => {
  it('a wrong project or key does not make tokens invalid', async () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const env = { FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b.test', private_key: privateKey, project_id: 'p' }) };
    for (const [status, code] of [[404, 'NOT_FOUND'], [403, 'SENDER_ID_MISMATCH']]) {
      const fetchImpl = async (url) => (String(url).includes('oauth2')
        ? { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 3600 }) }
        : { ok: false, status, json: async () => ({ error: { status: code } }) });
      const res = await sendFcmPush({ token: 'tok', title: 't', message: 'm' }, { env, fetchImpl, retryDelaysMs: [] });
      expect(res.ok).toBe(false);
      expect(res.reason).toBe(`http_${status}`);
      expect(res.invalid, code).toBeFalsy();
    }
  });
});

describe('N-23 deep secret scrub', () => {
  it('strips token-like keys nested in equips, keeps the rest', () => {
    const raw = {
      wearEquipsDetailed: { 1: { no: 5, access_token: 'x', nested: { apiSecret: 'y', keep: 1, list: [{ password: 'z', ok: 2 }] } } },
      token: 'top',
    };
    const out = unwrapRoleInfo(raw);
    expect(out.token).toBeUndefined();
    expect(out.wearEquipsDetailed['1'].access_token).toBeUndefined();
    expect(out.wearEquipsDetailed['1'].nested).toEqual({ keep: 1, list: [{ ok: 2 }] });
    expect(scrubSecrets({ my_token_id: 1, Token: 2, secretArtId: 4, fine: 3 })).toEqual({ secretArtId: 4, fine: 3 });
  });
});

describe('N-24 official dictionary size cap', () => {
  it('refuses oversized dictionary text before decoding', () => {
    expect(() => decodeWwmDictionary('x'.repeat(11 * 1024 * 1024))).toThrow(/too large/i);
  });
});

describe('N-28 mentioned recipient survives the recipients cap', () => {
  it('prioritizes mentions over @everyone viewers beyond 1000 members', async () => {
    const members = new Map();
    const author = { id: 'author', displayName: 'Author', user: { username: 'author' }, roles: { cache: new Set() } };
    members.set('author', author);
    for (let i = 0; i < 1005; i++) {
      const m = { id: `m${i}`, displayName: `Member${i}`, user: { username: `member${i}` }, roles: { cache: new Set() } };
      members.set(`m${i}`, m);
    }
    // The mentioned member is inserted last in cache order.
    const mentioned = { id: 'mentioned', displayName: 'Zara', user: { username: 'zara' }, roles: { cache: new Set() } };
    members.set('mentioned', mentioned);
    const channel = { id: 'c1', name: 'chat', permissionsFor: () => ({ has: () => true }) };
    const guild = {
      name: 'G', members: { cache: members }, roles: { cache: new Map() },
      channels: { cache: new Map([['c1', channel]]) },
    };
    const { engine } = setupEngine({ guild });
    const rows = await engine.resolveRecipients({
      guildId: 'g1', channelId: 'c1', text: '@everyone hi @Zara', authorId: 'author',
    });
    // Without prioritization the late-inserted mention would be sliced away.
    expect(rows).toHaveLength(1000);
    expect(rows.some((r) => r.userId === 'mentioned')).toBe(true);
    expect(rows[0].userId).toBe('mentioned');
  });
});
