import { describe, it, expect, vi, afterEach } from 'vitest';
import Database from 'libsql';
import { createNotificationEngine, evaluateDelivery } from './notificationEngine.js';
import { buildPushBody, sendFcmPush, resetFcmTokenCache } from './fcmSender.js';
import { DEFAULT_NOTIFICATION_SETTINGS } from './notificationDefaults.js';
import { registerCodeDiscordListener } from './codeDiscordPoster.js';
import { renderNameplateSVG } from '../utils/nameplate.js';
import { testApiKey } from '../utils/maintenance.js';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

function engineWith({ canPing = false, canView = true, cached = true } = {}) {
  const names = ['author', 'reader'];
  const members = new Map(names.map((id) => [id, { id, displayName: id, user: { username: id }, roles: { cache: new Set() } }]));
  const channel = { id: 'c1', name: 'chat', permissionsFor: (m) => ({ has: () => (m.id === 'author' ? canPing : canView) }) };
  const guild = {
    name: 'G', members: { cache: members }, roles: { cache: new Map() },
    channels: { cache: new Map(cached ? [['c1', channel]] : []), fetch: async () => { throw new Error('unknown'); } }
  };
  const mem = new Database(':memory:');
  mem.exec(`CREATE TABLE user_notification_settings (user_id TEXT PRIMARY KEY, settings_json TEXT, updated_at INTEGER);
    CREATE TABLE user_notifications (id TEXT PRIMARY KEY, user_id TEXT, category TEXT, title TEXT, message TEXT, data_json TEXT,
      is_read INTEGER DEFAULT 0, created_at INTEGER, guild_id TEXT, channel_id TEXT, message_id TEXT);
    CREATE TABLE user_push_tokens (id TEXT PRIMARY KEY, user_id TEXT, platform TEXT, token TEXT, device_id TEXT, created_at INTEGER, updated_at INTEGER);`);
  const pushSend = vi.fn(async () => ({ ok: true }));
  const engine = createNotificationEngine({
    memoryGet: async (sql, args = []) => mem.prepare(sql).get(...args) ?? null,
    memoryAll: async (sql, args = []) => mem.prepare(sql).all(...args),
    memoryRun: async (sql, args = []) => mem.prepare(sql).run(...args),
    getClientInstance: () => ({ guilds: { cache: new Map([['g1', guild]]) } }),
    markTableDirty: () => {}, defaultChannelLevel: 'mentions', pushSend
  });
  return { engine, mem, pushSend };
}
const recipients = (engine, text) => engine.resolveRecipients({ guildId: 'g1', channelId: 'c1', text, authorId: 'author' });

describe('who gets a chat notification', () => {
  it('follows Discord for @everyone', async () => {
    expect(await recipients(engineWith({ canPing: false }).engine, '@everyone hi')).toEqual([]);
    expect(await recipients(engineWith({ canPing: true }).engine, '@everyone hi')).toHaveLength(1);
  });

  it('stays silent when the channel is hidden or unknown', async () => {
    expect(await recipients(engineWith().engine, '@reader hi')).toHaveLength(1);
    expect(await recipients(engineWith({ canView: false }).engine, '@reader hi')).toEqual([]);
    expect(await recipients(engineWith({ cached: false }).engine, '@reader hi')).toEqual([]);
  });
});

describe('quiet hours', () => {
  const at = (iso, quiet) => evaluateDelivery(
    { ...DEFAULT_NOTIFICATION_SETTINGS, smartRules: { ...DEFAULT_NOTIFICATION_SETTINGS.smartRules, quietHours: { enabled: true, start: '22:00', end: '08:00', ...quiet } } },
    { now: new Date(iso) }
  ).alert;

  it('use the clock of the person', () => {
    expect(at('2026-12-22T18:00:00Z', { timeZone: 'Asia/Kolkata' })).toBe(false);
    expect(at('2026-12-22T04:00:00Z', { timeZone: 'Asia/Kolkata' })).toBe(true);
    expect(at('2026-12-22T18:00:00Z', { utcOffsetMinutes: 330 })).toBe(false);
    expect(at('2026-12-22T18:00:00Z', { utcOffsetMinutes: 0 })).toBe(true);
  });
});

describe('push messages', () => {
  it('show no content when previews are off', async () => {
    const { engine, mem, pushSend } = engineWith();
    mem.prepare("INSERT INTO user_notification_settings VALUES ('reader', ?, 1)").run(JSON.stringify({ previewEnabled: false }));
    mem.prepare("INSERT INTO user_push_tokens VALUES ('t', 'reader', 'android', 'tok', null, 1, 1)").run();
    await engine.dispatchNotification({ userId: 'reader', id: 'n1', category: 'dm', subType: 'dm', title: 'Bo', message: 'secret' });
    await engine.dispatchNotification({ userId: 'reader', id: 'n1', category: 'dm', subType: 'dm', title: 'Bo', message: 'secret' });
    await vi.waitFor(() => expect(pushSend).toHaveBeenCalled());
    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(pushSend.mock.calls[0][0]).toMatchObject({ hidden: true, title: 'MoonStomper', message: 'New notification' });
    expect(buildPushBody({ token: 't', title: 'a', message: 'b', hidden: true }).message.android.notification.visibility).toBe('PRIVATE');
  });

  it('share one token request', async () => {
    resetFcmTokenCache();
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const env = { FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b', private_key: privateKey, project_id: 'p' }) };
    let tokenCalls = 0;
    const fetchImpl = async (url, init) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      if (url.includes('oauth2')) { tokenCalls++; return Response.json({ access_token: 'x', expires_in: 3600 }); }
      return Response.json({});
    };
    const sent = await Promise.all([1, 2, 3].map(() => sendFcmPush({ token: 't', title: 'a', message: 'b' }, { env, fetchImpl })));
    expect(sent.every((r) => r.ok)).toBe(true);
    expect(tokenCalls).toBe(1);
    resetFcmTokenCache();
  });
});

describe('redeem codes', () => {
  it('are posted once when two updates arrive together', async () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE code_sync_state (id INTEGER PRIMARY KEY, stale INTEGER);
      CREATE TABLE guild_code_channels (guild_id TEXT PRIMARY KEY, channel_id TEXT, enabled INTEGER, last_posted_at INTEGER);
      CREATE TABLE posted_codes (guild_id TEXT, code TEXT, message_id TEXT, posted_at INTEGER, PRIMARY KEY (guild_id, code));
      INSERT INTO guild_code_channels VALUES ('g1', 'c1', 1, 0);`);
    const send = vi.fn(async () => { await new Promise((r) => setTimeout(r, 10)); return { id: 'm' }; });
    const bus = new EventEmitter();
    registerCodeDiscordListener({ channels: { fetch: async () => ({ send }) } }, { bus, db, markDirty: () => {}, throttleMs: 0, isEnabled: () => true, isActiveFn: () => true });
    const handler = bus.listeners(bus.eventNames()[0])[0];
    await Promise.all([1, 2].map(() => handler({ codes: [{ code: 'WWM1' }] })));
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('maintenance and rendering', () => {
  it('drops a key only when Groq refuses it', async () => {
    for (const [status, keep] of [[200, true], [401, false], [429, true], [503, true]]) {
      globalThis.fetch = async () => new Response('{}', { status });
      expect(await testApiKey('gsk_x'), String(status)).toBe(keep);
    }
  });

  it('writes profile text as text', () => {
    const svg = renderNameplateSVG({ bio: 'a & b</text><script>', loadout: {} }, 'x<y');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('a &#38; b');
  });

  it('removes keys from the log file and shortens lines', async () => {
    const { redactLogLine } = await import('../utils/hourlyLogger.js');
    const line = redactLogLine('key gsk_abcdefghijklmnop Authorization: Bearer abc.def-ghi password="hunter22" user=ann');
    expect(line).not.toMatch(/gsk_abc|abc\.def|hunter22/);
    expect(line).toContain('user=ann');
    expect(redactLogLine('x'.repeat(5000)).length).toBeLessThan(1100);
  });
});
