import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'libsql';
import jwt from 'jsonwebtoken';

vi.mock('../../database/appChatDb.js', async (original) => ({ ...(await original()) }));
import { registerNotificationRoutes, DEFAULT_NOTIFICATION_SETTINGS, mergeSettings } from './notifications.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import * as appChatDb from '../../database/appChatDb.js';




const JWT_SECRET = 'notifications-test-secret-0123456789abcdef';
const sign = (over = {}) => jwt.sign({
  userId: 'u123',
  username: 'TestGigaVolt',
  role: 'server_admin',
  sharedGuilds: [],
  managedGuilds: ['guild-123', 'g_moon'],
  ...over,
}, JWT_SECRET, { expiresIn: '1h' });

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    chunks: [],
    writableEnded: false,
    setHeader(k, v) { this.headers[k] = v; },
    flushHeaders() {},
    flush() {},
    write(chunk) { this.chunks.push(String(chunk)); },
    on() {},
    clearCookie() {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
  };
}

function parsedChunks(res) {
  return res.chunks
    .filter((c) => c.startsWith('data: '))
    .map((c) => JSON.parse(c.slice(6)));
}

describe('Notification API & Settings', () => {
  let routes;
  let mem;
  let fakeBot;
  let fakeGuild;

  beforeEach(() => {
    routes = { get: {}, post: {}, put: {}, delete: {} };
    mem = new Database(':memory:');


    mem.exec(`
      CREATE TABLE IF NOT EXISTS user_notification_settings (
        user_id TEXT PRIMARY KEY,
        settings_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        data_json TEXT NOT NULL,
        is_read INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        guild_id TEXT,
        channel_id TEXT
      );
      CREATE TABLE IF NOT EXISTS user_server_notification_settings (
        user_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        settings_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, guild_id)
      );
      CREATE TABLE IF NOT EXISTS guild_notification_policy (
        guild_id TEXT PRIMARY KEY,
        policy_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS guild_joining_policy (
        guild_id TEXT PRIMARY KEY,
        policy TEXT NOT NULL DEFAULT 'request_to_join',
        rules_text TEXT DEFAULT '',
        auto_invite_channel_id TEXT DEFAULT '',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS server_join_requests (
        id TEXT PRIMARY KEY,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        reason TEXT DEFAULT '',
        decision_by TEXT,
        decision_reason TEXT,
        invite_url TEXT,
        invite_expires_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS guild_approval (
        guild_id TEXT PRIMARY KEY,
        guild_name TEXT NOT NULL,
        guild_icon TEXT,
        status TEXT NOT NULL,
        approved_by TEXT,
        modules TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS user_discord_tokens (
        user_id TEXT PRIMARY KEY,
        access_token_enc TEXT NOT NULL,
        refresh_token_enc TEXT DEFAULT '',
        expires_at INTEGER DEFAULT 0,
        scopes TEXT DEFAULT '',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS profiles (
        user_id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        profile_data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);



    const adminMember = { permissions: { has: (p) => p === 'Administrator' } };
    const authClient = {
      isDummy: false,
      guilds: {
        cache: new Map([
          ['guild-123', { id: 'guild-123', members: { fetch: async () => adminMember } }],
          ['g_moon', { id: 'g_moon', members: { fetch: async () => adminMember } }],
        ]),
      },
    };
    const auth = createAuthMiddleware({
      JWT_SECRET,
      memoryDb: mem,
      discordAuthCache: new Map(),
      getClientInstance: () => authClient,
      OWNER_ID: 'owner-1',
      tursoHelpers: { memoryGet: async () => null },
    });

    const app = {
      get: (p, ...h) => { routes.get[p] = h; },
      post: (p, ...h) => { routes.post[p] = h; },
      put: (p, ...h) => { routes.put[p] = h; },
      delete: (p, ...h) => { routes.delete[p] = h; }
    };

    fakeGuild = {
      id: 'g_moon',
      name: 'Moon Sect Guild',
      memberCount: 42,
      ownerId: 'owner-1',
      iconURL: () => 'https://icon.png',
      members: {
        me: { id: 'bot-1' },
        cache: new Map(),
        add: vi.fn(async () => ({ id: 'u123' })),
      },
      channels: {
        cache: new Map([['chan-1', {
          id: 'chan-1',
          isTextBased: true,
          isVoiceBased: () => false,
          permissionsFor: () => ({ has: () => true }),
          createInvite: async () => ({ url: 'https://discord.gg/test-invite' }),
        }]]),
      },
    };
    const fakeOwnerUser = { id: 'owner-1', send: vi.fn(async () => ({})) };
    fakeBot = {
      guilds: { cache: new Map([['g_moon', fakeGuild]]) },
      users: {
        cache: new Map([['owner-1', fakeOwnerUser]]),
        fetch: async (id) => fakeOwnerUser.id === id ? fakeOwnerUser : null,
      },
    };

    const ctx = {
      requireAuth: auth.requireAuth,
      optionalAuth: auth.optionalAuth,
      requireGuildAccess: auth.requireGuildAccess,
      memoryGet: async (sql, args = []) => mem.prepare(sql).get(...args) ?? null,
      memoryAll: async (sql, args = []) => mem.prepare(sql).all(...args),
      memoryRun: async (sql, args = []) => mem.prepare(sql).run(...args),
      markTableDirty: vi.fn(),
      getClientInstance: () => fakeBot
    };

    registerNotificationRoutes(app, ctx);
  });

  async function invoke(method, path, req = {}) {
    const methodRoutes = routes[method.toLowerCase()] || {};
    let handlers = methodRoutes[path];
    const params = {};

    if (!handlers) {

      for (const [pattern, h] of Object.entries(methodRoutes)) {
        const regexStr = '^' + pattern.replace(/:([a-zA-Z0-9_]+)/g, '(?<$1>[^/]+)') + '$';
        const match = path.match(new RegExp(regexStr));
        if (match) {
          handlers = h;
          Object.assign(params, match.groups || {});
          break;
        }
      }
    }

    if (!handlers || !handlers.length) throw new Error(`Route not found: ${method} ${path}`);
    const res = mockRes();
    const { headers = {}, auth = true, ...rest } = req;
    const reqObj = {
      query: {}, body: {}, params: { ...params, ...(req.params || {}) }, on: () => {},
      headers: auth ? { authorization: `Bearer ${sign()}`, ...headers } : headers,
      ...rest
    };
    for (const h of handlers) {
      let nextCalled = false;
      const next = () => { nextCalled = true; };
      await h(reqObj, res, next);
      if (!nextCalled) break;
    }
    return res;
  }

  describe('mergeSettings', () => {
    it('deep merges nested settings correctly while preserving defaults', () => {
      const overrides = {
        masterEnabled: false,
        soundVolume: 0.5,
        voiceOverlay: {
          systemPiPEnabled: false,
          opacity: 0.8
        },
        categories: {
          dm: { level: 'important' }
        }
      };
      const merged = mergeSettings(DEFAULT_NOTIFICATION_SETTINGS, overrides);

      expect(merged.masterEnabled).toBe(false);
      expect(merged.soundVolume).toBe(0.5);
      expect(merged.position).toBe('bottom-right');
      expect(merged.voiceOverlay.systemPiPEnabled).toBe(false);
      expect(merged.voiceOverlay.opacity).toBe(0.8);
      expect(merged.voiceOverlay.enabled).toBe(true);
      expect(merged.categories.dm.level).toBe('important');
      expect(merged.categories.dm.sound).toBe(true);
    });
  });

  describe('GET /api/notifications/settings', () => {
    it('returns factory defaults for new user without saved settings', async () => {
      const res = await invoke('get', '/api/notifications/settings');
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.settings.masterEnabled).toBe(true);
      expect(res.body.settings.voiceOverlay.enabled).toBe(true);
      expect(res.body.settings.position).toBe('bottom-right');
    });

    it('returns merged settings when user has saved preferences', async () => {
      await invoke('post', '/api/notifications/settings', {
        body: { position: 'top-left', soundVolume: 0.3 }
      });

      const res = await invoke('get', '/api/notifications/settings');
      expect(res.statusCode).toBe(200);
      expect(res.body.settings.position).toBe('top-left');
      expect(res.body.settings.soundVolume).toBe(0.3);
      expect(res.body.settings.masterEnabled).toBe(true);
    });
  });

  describe('POST /api/notifications/settings', () => {
    it('validates and clamps ranges for volume and duration', async () => {
      const res = await invoke('post', '/api/notifications/settings', {
        body: {
          settings: {
            soundVolume: 2.5,
            durationSeconds: 120,
            position: 'invalid-pos'
          }
        }
      });

      expect(res.statusCode).toBe(200);
      expect(res.body.settings.soundVolume).toBe(1);
      expect(res.body.settings.durationSeconds).toBe(60);
      expect(res.body.settings.position).toBe('bottom-right');
    });
  });

  describe('POST /api/notifications/settings/reset', () => {
    it('resets user settings back to original defaults', async () => {
      await invoke('post', '/api/notifications/settings', {
        body: { position: 'top-right', masterEnabled: false }
      });

      const resetRes = await invoke('post', '/api/notifications/settings/reset');
      expect(resetRes.statusCode).toBe(200);
      expect(resetRes.body.settings.position).toBe('bottom-right');
      expect(resetRes.body.settings.masterEnabled).toBe(true);
    });
  });

  describe('Notifications History and Management', () => {
    it('creates test notifications and lists them in history', async () => {
      const testRes = await invoke('post', '/api/notifications/test', {
        body: { category: 'vc_call' }
      });

      expect(testRes.statusCode).toBe(200);
      expect(testRes.body.notification.category).toBe('vc_call');
      expect(testRes.body.notification.priority).toBe('urgent');

      const histRes = await invoke('get', '/api/notifications/history');
      expect(histRes.statusCode).toBe(200);
      expect(histRes.body.notifications.length).toBe(1);
      expect(histRes.body.unread).toBe(1);
      expect(histRes.body.notifications[0].title).toContain('Voice Call');
    });

    it('marks notifications as read and clears history', async () => {
      const testRes = await invoke('post', '/api/notifications/test', {
        body: { category: 'mention' }
      });
      const notifId = testRes.body.notification.id;


      const readRes = await invoke('post', '/api/notifications/history/read', {
        body: { id: notifId }
      });
      expect(readRes.statusCode).toBe(200);

      const histRes = await invoke('get', '/api/notifications/history');
      expect(histRes.body.unread).toBe(0);


      const delRes = await invoke('delete', '/api/notifications/history', {
        body: { all: true }
      });
      expect(delRes.statusCode).toBe(200);

      const emptyRes = await invoke('get', '/api/notifications/history');
      expect(emptyRes.body.notifications.length).toBe(0);
    });
  });

  describe('GET /api/notifications/unread', () => {
    it('returns authoritative unread count + rows', async () => {
      const none = await invoke('get', '/api/notifications/unread');
      expect(none.body.unread).toBe(0);

      await invoke('post', '/api/notifications/send', {
        body: { title: 'Hello', message: 'World' }
      });

      const res = await invoke('get', '/api/notifications/unread');
      expect(res.statusCode).toBe(200);
      expect(res.body.unread).toBe(1);
      expect(res.body.notifications[0].title).toBe('Hello');
      expect(res.body.notifications[0].channelId).toBeNull();
    });
  });

  describe('POST /api/notifications/history/read with ids array', () => {
    it('marks multiple notifications in one call', async () => {
      const a = await invoke('post', '/api/notifications/send', { body: { title: 'A', message: '1' } });
      const b = await invoke('post', '/api/notifications/send', { body: { title: 'B', message: '2' } });
      await invoke('post', '/api/notifications/send', { body: { title: 'C', message: '3' } });

      const res = await invoke('post', '/api/notifications/history/read', {
        body: { ids: [a.body.notificationId, b.body.notificationId] }
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.marked).toBe(2);
      expect(res.body.unread).toBe(1);

      const bad = await invoke('post', '/api/notifications/history/read', { body: {} });
      expect(bad.statusCode).toBe(400);
    });
  });

  describe('GET /api/notifications/stream (SSE)', () => {
    it('sends initial state + ready, then live notif events', async () => {
      const streamRes = await invoke('get', '/api/notifications/stream');
      expect(streamRes.headers['Content-Type']).toBe('text/event-stream');
      const initial = parsedChunks(streamRes);
      expect(initial[0]).toEqual({ type: 'state', unread: 0 });
      expect(initial[1]).toEqual({ type: 'ready' });

      const sendRes = await invoke('post', '/api/notifications/send', {
        body: { title: 'Live', message: 'event' }
      });
      expect(sendRes.statusCode).toBe(200);

      const events = parsedChunks(streamRes);
      const notif = events.find((e) => e.type === 'notif');
      expect(notif.notification.title).toBe('Live');
      const state = events.filter((e) => e.type === 'state').at(-1);
      expect(state.unread).toBe(1);
    });

    it('ends an open stream after the person signed out', async () => {
      vi.useFakeTimers();
      try {
        const signedOut = vi.spyOn(appChatDb, 'isSessionRevoked').mockReturnValue(false);
        const streamRes = await invoke('get', '/api/notifications/stream');
        streamRes.end = vi.fn(() => { streamRes.writableEnded = true; });
        vi.advanceTimersByTime(15000);
        expect(streamRes.end).not.toHaveBeenCalled();
        expect(streamRes.chunks.at(-1)).toContain('ping');
        signedOut.mockReturnValue(true);
        vi.advanceTimersByTime(15000);
        expect(streamRes.end).toHaveBeenCalledTimes(1);
        const sent = streamRes.chunks.length;
        vi.advanceTimersByTime(60000);
        expect(streamRes.chunks.length).toBe(sent);
        signedOut.mockRestore();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('per-channel read watermark', () => {
    it('stores snowflake ids as strings and updates monotonically', async () => {
      const first = await invoke('post', '/api/notifications/channel-read', {
        body: { guildId: 'g1', channelId: 'c1', lastReadId: '111100000000000009' }
      });
      expect(first.statusCode).toBe(200);
      expect(first.body.lastReadId).toBe('111100000000000009');

      const lower = await invoke('post', '/api/notifications/channel-read', {
        body: { guildId: 'g1', channelId: 'c1', lastReadId: '5' }
      });
      expect(lower.body.lastReadId).toBe('111100000000000009');

      const got = await invoke('get', '/api/notifications/channel-read', {
        query: { guild: 'g1', channel: 'c1' }
      });
      expect(got.body.lastReadId).toBe('111100000000000009');

      const missing = await invoke('get', '/api/notifications/channel-read', {
        query: { guild: 'g1', channel: 'c2' }
      });
      expect(missing.body.lastReadId).toBe('0');
    });
  });

  describe('per-conversation mutes', () => {
    it('mutes, lists, and unmutes a channel', async () => {
      const set = await invoke('post', '/api/notifications/mutes', {
        body: { guildId: 'g1', channelId: 'c1' }
      });
      expect(set.body.muted).toBe(true);

      const list = await invoke('get', '/api/notifications/mutes');
      expect(list.body.mutes).toHaveLength(1);
      expect(list.body.mutes[0]).toMatchObject({ guildId: 'g1', channelId: 'c1' });

      const del = await invoke('delete', '/api/notifications/mutes', {
        body: { guild: 'g1', channel: 'c1' }
      });
      expect(del.statusCode).toBe(200);
      const after = await invoke('get', '/api/notifications/mutes');
      expect(after.body.mutes).toHaveLength(0);
    });
  });

  describe('per-channel notification levels', () => {
    it('sets, lists, and clears a channel level', async () => {
      const bad = await invoke('post', '/api/notifications/levels', {
        body: { guildId: 'g1', channelId: 'c1', level: 'loud' }
      });
      expect(bad.statusCode).toBe(400);

      const set = await invoke('post', '/api/notifications/levels', {
        body: { guildId: 'g1', channelId: 'c1', level: 'mentions' }
      });
      expect(set.body).toMatchObject({ success: true, level: 'mentions' });

      const list = await invoke('get', '/api/notifications/levels', { query: { guild: 'g1', channel: 'c1' } });
      expect(list.body.levels).toHaveLength(1);
      expect(list.body.levels[0]).toMatchObject({ guildId: 'g1', channelId: 'c1', level: 'mentions' });
      expect(list.body.effective).toMatchObject({ level: 'mentions', scope: 'channel' });

      const clear = await invoke('delete', '/api/notifications/levels', {
        body: { guild: 'g1', channel: 'c1' }
      });
      expect(clear.statusCode).toBe(200);
      const after = await invoke('get', '/api/notifications/levels', { query: { guild: 'g1', channel: 'c1' } });
      expect(after.body.levels).toHaveLength(0);
      expect(after.body.effective.level).toBe('all');
    });

    it('server-level and global rows via scope wildcards', async () => {
      const srv = await invoke('post', '/api/notifications/levels', {
        body: { guildId: 'g1', channelId: '*', level: 'none' }
      });
      expect(srv.body.level).toBe('none');
      const glob = await invoke('post', '/api/notifications/levels', {
        body: { guildId: '*', channelId: '*', level: 'mentions' }
      });
      expect(glob.body.level).toBe('mentions');
      const eff = await invoke('get', '/api/notifications/levels', { query: { guild: 'g1', channel: 'c9' } });
      expect(eff.body.effective).toMatchObject({ level: 'none', scope: 'server' });
      const all = await invoke('get', '/api/notifications/levels');
      expect(all.body.levels).toHaveLength(2);
    });
  });

  describe('push-token registry', () => {
    it('registers, rejects bad tokens, and unregisters', async () => {
      const bad = await invoke('post', '/api/notifications/tokens', { body: { token: 'short' } });
      expect(bad.statusCode).toBe(400);

      const ok = await invoke('post', '/api/notifications/tokens', {
        body: { token: 'fcm-token-abcdef123456', platform: 'android', deviceId: 'pixel-7' }
      });
      expect(ok.statusCode).toBe(200);

      const del = await invoke('delete', '/api/notifications/tokens', {
        query: { token: 'fcm-token-abcdef123456' }
      });
      expect(del.statusCode).toBe(200);
    });

    it('diag reports FCM setup + registered devices without leaking tokens', async () => {
      await invoke('post', '/api/notifications/tokens', {
        body: { token: 'fcm-token-abcdef123456', platform: 'android', deviceId: 'pixel-7' }
      });

      const diag = await invoke('get', '/api/notifications/diag');
      expect(diag.statusCode).toBe(200);
      expect(typeof diag.body.fcmConfigured).toBe('boolean');
      expect(diag.body.tokenCount).toBe(1);
      expect(diag.body.tokens[0].deviceId).toBe('pixel-7');
      expect(diag.body.tokens[0].tokenPreview).toBeTruthy();
      expect(JSON.stringify(diag.body)).not.toContain('fcm-token-abcdef123456');
    });
  });

  describe('Unified Settings with PUT and normalized snake_case support', () => {
    it('accepts web dashboard snake_case payload via PUT /api/notifications/settings', async () => {
      const res = await invoke('put', '/api/notifications/settings', {
        body: {
          enabled: false,
          in_app_enabled: true,
          sound_enabled: false,
          push_enabled: true,
          dnd_enabled: true,
          categories: {
            event_reminders: false,
            guild_mentions: true
          }
        }
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.settings.masterEnabled).toBe(false);
      expect(res.body.settings.soundEnabled).toBe(false);
      expect(res.body.settings.mobilePushEnabled).toBe(true);
      expect(res.body.settings.smartRules.dnd).toBe(true);
      expect(res.body.settings.categories.events.enabled).toBe(false);
      expect(res.body.settings.categories.mention.enabled).toBe(true);


      const getRes = await invoke('get', '/api/notifications/settings');
      expect(getRes.body.settings.masterEnabled).toBe(false);
      expect(getRes.body.settings.categories.events.enabled).toBe(false);
    });
  });

  describe('Per-Server Notification Preferences & Administrative Policies', () => {
    it('lets every member of a server set their own preferences, but no outsider', async () => {
      const path = '/api/guild/guild-elsewhere/notifications/preferences';
      const outsider = await invoke('get', path, { headers: { authorization: `Bearer ${sign({ role: 'user', sharedGuilds: [], managedGuilds: [] })}` } });
      expect(outsider.statusCode).toBe(403);
      const member = await invoke('get', path, { headers: { authorization: `Bearer ${sign({ role: 'user', sharedGuilds: ['guild-elsewhere'], managedGuilds: [] })}` } });
      expect(member.statusCode).toBe(200);
    });

    it('manages per-server user notification preferences', async () => {

      const defRes = await invoke('get', '/api/guild/guild-123/notifications/preferences');
      expect(defRes.statusCode).toBe(200);
      expect(defRes.body.preferences.muted).toBe(false);
      expect(defRes.body.preferences.categories.events).toBe(true);


      const saveRes = await invoke('post', '/api/guild/guild-123/notifications/preferences', {
        body: { preferences: { muted: true, categories: { events: false } } }
      });
      expect(saveRes.statusCode).toBe(200);
      expect(saveRes.body.preferences.muted).toBe(true);
      expect(saveRes.body.preferences.categories.events).toBe(false);


      const getRes = await invoke('get', '/api/guild/guild-123/notifications/preferences');
      expect(getRes.body.preferences.muted).toBe(true);
      expect(getRes.body.preferences.categories.events).toBe(false);
    });

    it('manages server administrative notification policy', async () => {

      const defRes = await invoke('get', '/api/guild/guild-123/notifications/policy');
      expect(defRes.statusCode).toBe(200);
      expect(defRes.body.policy.events_enabled).toBe(true);


      const saveRes = await invoke('post', '/api/guild/guild-123/notifications/policy', {
        body: { policy: { events_enabled: false, admin_channel_id: 'chan-admin-1' } }
      });
      expect(saveRes.statusCode).toBe(200);
      expect(saveRes.body.policy.events_enabled).toBe(false);
      expect(saveRes.body.policy.admin_channel_id).toBe('chan-admin-1');


      const getRes = await invoke('get', '/api/guild/guild-123/notifications/policy');
      expect(getRes.body.policy.events_enabled).toBe(false);
    });

    it('understands the names the phone app uses for the policy switches', async () => {
      await invoke('put', '/api/guild/guild-123/notifications/policy', { body: { events_enabled: true, eventsEnabled: false } });
      const { policy } = (await invoke('get', '/api/guild/guild-123/notifications/policy')).body;
      expect(policy.events_enabled).toBe(false);
      expect(policy.eventsEnabled).toBe(false);
      expect(policy.tournamentsEnabled).toBe(true);
    });

    it('does not wipe the inbox when the id is empty', async () => {
      await invoke('post', '/api/notifications/test', { body: { category: 'mention' } });
      const slip = await invoke('delete', '/api/notifications/history', { body: { id: '' } });
      expect(slip.statusCode).toBe(400);
      expect((await invoke('get', '/api/notifications/history')).body.notifications).toHaveLength(1);
      // The phone app sends nothing at all to clear everything.
      const all = await invoke('delete', '/api/notifications/history');
      expect(all.body).toMatchObject({ success: true, unread: 0 });
      expect((await invoke('get', '/api/notifications/history')).body.notifications).toHaveLength(0);
    });

    it('drops an old time zone when the phone reports another offset', async () => {
      const save = (quietHours) => invoke('put', '/api/notifications/settings', { body: { smartRules: { quietHours } } });
      await save({ enabled: true, start: '22:00', end: '07:00', timeZone: 'Asia/Kolkata' });
      expect((await save({ utcOffsetMinutes: 330 })).body.settings.smartRules.quietHours.timeZone).toBe('Asia/Kolkata');
      expect((await save({ utcOffsetMinutes: -300 })).body.settings.smartRules.quietHours.timeZone).toBe('');
    });
  });

  describe('Server Discovery & Joining Policy Workflow', () => {
    beforeEach(() => {

      mem.prepare(`
        INSERT INTO guild_approval (guild_id, guild_name, guild_icon, status, approved_by, modules, updated_at)
        VALUES ('g_moon', 'Moon Sect Guild', 'https://icon.png', 'approved', 'u123', '{}', 1000)
      `).run();
    });

    it('discovers approved bot servers with joining policy and membership status', async () => {
      const disc = await invoke('get', '/api/servers/discover');
      expect(disc.statusCode).toBe(200);
      expect(disc.body.success).toBe(true);
      expect(disc.body.servers).toHaveLength(1);
      expect(disc.body.servers[0].id).toBe('g_moon');
      expect(disc.body.servers[0].joiningPolicy.policy).toBe('request_to_join');
      expect(disc.body.servers[0].userStatus).toBe('none');
      expect(disc.body.servers[0].requestId).toBeNull();
      expect(disc.body.servers[0].hasJoined).toBe(false);
    });

    it('submits a join request under request_to_join policy', async () => {
      const res = await invoke('post', '/api/servers/g_moon/join-request', {
        body: { reason: 'I am a traveling swordsman seeking a sect.' }
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.status).toBe('pending');
      expect(res.body.requestId).toBeTruthy();


      const myReqs = await invoke('get', '/api/servers/my-requests');
      expect(myReqs.body.requests).toHaveLength(1);
      expect(myReqs.body.requests[0].status).toBe('pending');


      const appRes = await invoke('post', '/api/guild/g_moon/join-requests/' + res.body.requestId + '/approve', {
        body: { reason: 'Welcome to the sect!' }
      });
      expect(appRes.statusCode).toBe(200);
      expect(appRes.body.status).toBe('approved');


      const myReqsAfter = await invoke('get', '/api/servers/my-requests');
      expect(myReqsAfter.body.requests[0].status).toBe('approved');
    });

    it('automatically approves join requests when policy is allow_automatically', async () => {

      await invoke('post', '/api/guild/g_moon/joining-policy', {
        body: { policy: 'allow_automatically' }
      });

      const res = await invoke('post', '/api/servers/g_moon/join-request', {
        body: { reason: 'Instant join' }
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.status).toBe('approved');
    });

    it('rejects join requests when policy is disable_joining', async () => {
      await invoke('post', '/api/guild/g_moon/joining-policy', {
        body: { policy: 'disable_joining' }
      });

      const res = await invoke('post', '/api/servers/g_moon/join-request', {
        body: { reason: 'Trying to join' }
      });
      expect(res.statusCode).toBe(403);
      expect(res.body.error).toContain('not accepting new members');
    });

    it('never lists unapproved guilds the bot merely sits in', async () => {
      fakeBot.guilds.cache.set('g_secret', { id: 'g_secret', name: 'Secret Guild', memberCount: 7 });
      const disc = await invoke('get', '/api/servers/discover');
      const ids = disc.body.servers.map(s => s.id);
      expect(ids).toContain('g_moon');
      expect(ids).not.toContain('g_secret');
    });

    it('notifies the Discord server owner (in-app + DM) on a pending request', async () => {
      const res = await invoke('post', '/api/servers/g_moon/join-request', {
        body: { reason: 'please let me in' }
      });
      expect(res.body.status).toBe('pending');

      const ownerRow = mem.prepare(
        "SELECT title FROM user_notifications WHERE user_id = 'owner-1' AND category = 'membership_requests'"
      ).get();
      expect(ownerRow?.title).toContain('Moon Sect Guild');

      const ownerUser = fakeBot.users.cache.get('owner-1');
      expect(ownerUser.send).toHaveBeenCalledTimes(1);
      expect(ownerUser.send.mock.calls[0][0]).toContain('join request');
    });

    it('bot-adds the user on auto-accept when a guilds.join token is stored', async () => {
      mem.prepare(`
        INSERT INTO user_discord_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scopes, updated_at)
        VALUES ('u123', 'test-access-token', '', ?, 'identify guilds guilds.join', 1000)
      `).run(Date.now() + 3600000);

      await invoke('post', '/api/guild/g_moon/joining-policy', {
        body: { policy: 'allow_automatically' }
      });

      const res = await invoke('post', '/api/servers/g_moon/join-request', {
        body: { reason: 'Instant join' }
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.status).toBe('approved');
      expect(res.body.added).toBe(true);
      expect(res.body.inviteUrl).toBeNull();
      expect(fakeGuild.members.add).toHaveBeenCalledWith('u123', { accessToken: 'test-access-token' });
    });

    it('bot-adds the user when an administrator approves the request', async () => {
      mem.prepare(`
        INSERT INTO user_discord_tokens (user_id, access_token_enc, refresh_token_enc, expires_at, scopes, updated_at)
        VALUES ('u123', 'test-access-token', '', ?, 'identify guilds guilds.join', 1000)
      `).run(Date.now() + 3600000);

      const res = await invoke('post', '/api/servers/g_moon/join-request', {
        body: { reason: 'Take me in' }
      });
      const appRes = await invoke('post', '/api/guild/g_moon/join-requests/' + res.body.requestId + '/approve', {
        body: {}
      });
      expect(appRes.statusCode).toBe(200);
      expect(appRes.body.added).toBe(true);
      expect(fakeGuild.members.add).toHaveBeenCalledTimes(1);
    });

    it('falls back to an invite when no bot-add token is stored', async () => {
      const res = await invoke('post', '/api/servers/g_moon/join-request', {
        body: { reason: 'Take me in' }
      });
      const appRes = await invoke('post', '/api/guild/g_moon/join-requests/' + res.body.requestId + '/approve', {
        body: {}
      });
      expect(appRes.body.added).toBe(false);
      expect(appRes.body.inviteUrl).toBe('https://discord.gg/test-invite');
      expect(fakeGuild.members.add).not.toHaveBeenCalled();
    });

    it('rejects join requests from users who are already members', async () => {
      fakeGuild.members.cache.set('u123', { id: 'u123' });
      const res = await invoke('post', '/api/servers/g_moon/join-request', {
        body: { reason: 'again?' }
      });
      expect(res.statusCode).toBe(409);
      expect(res.body.status).toBe('member');
    });
  });






  describe('real auth middleware wiring', () => {
    it('rejects an unauthenticated request with 401', async () => {
      const res = await invoke('get', '/api/notifications/settings', { auth: false });
      expect(res.statusCode).toBe(401);
      expect(res.body.error).toBe('Sign in required.');
    });

    it('rejects a fake token with 401', async () => {
      const res = await invoke('get', '/api/notifications/settings', {
        headers: { authorization: 'Bearer not-a-jwt' },
      });
      expect(res.statusCode).toBe(401);
    });

    it('rejects a non-admin token on a guild-admin policy route with 403', async () => {
      const userToken = sign({ role: 'user', managedGuilds: [] });
      const res = await invoke('get', '/api/guild/guild-123/notifications/policy', {
        headers: { authorization: `Bearer ${userToken}` },
      });
      expect(res.statusCode).toBe(403);
      expect(res.body.error).toContain('do not have permission');
    });

    it('rejects a server_admin token for a guild it does not manage with 403', async () => {
      const otherAdmin = sign({ managedGuilds: ['someone-elses-guild'] });
      const res = await invoke('get', '/api/guild/guild-123/notifications/policy', {
        headers: { authorization: `Bearer ${otherAdmin}` },
      });
      expect(res.statusCode).toBe(403);
      expect(res.body.error).toContain('do not have permission');
    });

    it('lets the real validator run only after auth passes', async () => {

      const anon = await invoke('post', '/api/notifications/tokens', {
        auth: false, body: { token: 'short' },
      });
      expect(anon.statusCode).toBe(401);


      const authed = await invoke('post', '/api/notifications/tokens', {
        body: { token: 'short' },
      });
      expect(authed.statusCode).toBe(400);
    });
  });
});
