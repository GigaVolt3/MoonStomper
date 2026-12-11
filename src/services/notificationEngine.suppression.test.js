import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'libsql';
import { createNotificationEngine } from './notificationEngine.js';


function fakeGuild() {
  const members = new Map();
  const channels = new Map();
  const makeMember = (id, displayName, opts = {}) => ({
    id,
    displayName,
    user: { username: opts.username || displayName.toLowerCase() },
    presence: opts.presence,
    roles: { cache: new Set(opts.roles || []) },
    permissionsFor: undefined
  });
  return {
    name: 'Test Guild',
    members: { cache: members },
    roles: { cache: new Map() },
    channels: { cache: channels },
    _addMember: (id, displayName, opts) => members.set(id, makeMember(id, displayName, opts)),
    _addChannel: (id, name, viewAll = true) =>
      channels.set(id, { id, name, permissionsFor: () => ({ has: () => viewAll }) })
  };
}

function setup({ guild = null, pushSend = undefined, engineOpts = {} } = {}) {
  const mem = new Database(':memory:');
  mem.exec(`
    CREATE TABLE user_notification_settings (
      user_id TEXT PRIMARY KEY, settings_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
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
      level TEXT NOT NULL, updated_at INTEGER,
      PRIMARY KEY (user_id, guild_id, channel_id));
  `);
  const client = { guilds: { cache: new Map(guild ? [['g1', guild]] : []) } };
  const events = [];
  const engine = createNotificationEngine({
    memoryGet: async (sql, args = []) => mem.prepare(sql).get(...args) ?? null,
    memoryAll: async (sql, args = []) => mem.prepare(sql).all(...args),
    memoryRun: async (sql, args = []) => mem.prepare(sql).run(...args),
    getClientInstance: () => client,
    markTableDirty: vi.fn(),
    defaultChannelLevel: 'mentions',
    ...(pushSend ? { pushSend } : {}),
    ...engineOpts
  });
  engine.subscribe('u_mage', (ev) => events.push(['u_mage', ev]));
  return { mem, engine, client, events };
}

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

function msg(overrides = {}) {
  return {
    message_id: '111100000000000001',
    author_id: 'u_elf',
    username: 'Elfy',
    avatar: null,
    content: 'yo @Mage come here',
    created_at: Date.now(),
    ...overrides
  };
}

function seedUnread(mem, userId, n, channelId = 'c1') {
  for (let i = 0; i < n; i++) {
    mem.prepare(`INSERT INTO user_notifications
      (id, user_id, category, title, message, data_json, is_read, created_at, guild_id, channel_id, message_id)
      VALUES (?, ?, 'message', 't', 'm', '{}', 0, ?, 'g1', ?, ?)`)
      .run(`seed_${channelId}_${i}`, userId, Date.now(), channelId, `m${i}`);
  }
}

describe('notificationEngine anti-spam suppression', () => {
  let guild;
  let pushSend;

  beforeEach(() => {
    guild = fakeGuild();
    guild._addChannel('c1', 'general');
    guild._addMember('u_elf', 'Elfy');
    guild._addMember('u_mage', 'Mage');
    pushSend = vi.fn(async () => ({ ok: true }));
  });

  it('pauses toasts + pushes at the backlog cap, resumes after read', async () => {
    const ctx = setup({ guild, pushSend });
    seedUnread(ctx.mem, 'u_mage', 5);
    mem2tokens(ctx.mem);

    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg({ message_id: '222200000000000002' })
    });

    expect(created).toHaveLength(1);
    const stored = ctx.mem.prepare('SELECT is_read, data_json FROM user_notifications WHERE id = ?')
      .get(created[0]);
    expect(stored.is_read).toBe(0);
    expect(JSON.parse(stored.data_json).delivery.suppressed).toBe('backlog');

    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(0);
    expect(pushSend).not.toHaveBeenCalled();


    await ctx.engine.markRead('u_mage', { all: true });
    const created2 = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg({ message_id: '333300000000000003' })
    });
    expect(created2).toHaveLength(1);
    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(1);
    await tick();
    expect(pushSend).toHaveBeenCalledTimes(1);
  });

  it('open channel stores read rows with no toast and no push', async () => {
    const ctx = setup({ guild, pushSend });
    mem2tokens(ctx.mem);

    const opened = await ctx.engine.markChannelOpen('u_mage', 'g1', 'c1');
    expect(opened.open).toBe(true);
    expect(ctx.engine.isChannelOpen('u_mage', 'g1', 'c1')).toBe(true);

    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg()
    });
    expect(created).toHaveLength(1);
    const stored = ctx.mem.prepare('SELECT is_read, data_json FROM user_notifications WHERE id = ?')
      .get(created[0]);
    expect(stored.is_read).toBe(1);
    expect(JSON.parse(stored.data_json).delivery.suppressed).toBe('channel-open');
    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(0);
    expect(pushSend).not.toHaveBeenCalled();

    ctx.engine.markChannelClosed('u_mage', 'g1', 'c1');
    expect(ctx.engine.isChannelOpen('u_mage', 'g1', 'c1')).toBe(false);
    const created2 = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg({ message_id: '444400000000000004' })
    });
    expect(created2).toHaveLength(1);
    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(1);
  });

  it('markChannelOpen clears only that channel, badge state emitted', async () => {
    const ctx = setup({ guild });
    seedUnread(ctx.mem, 'u_mage', 2, 'c1');
    seedUnread(ctx.mem, 'u_mage', 3, 'c2');

    const res = await ctx.engine.markChannelOpen('u_mage', 'g1', 'c1');
    expect(res.marked).toBe(2);
    expect(res.unread).toBe(3);
    const remaining = ctx.mem.prepare(
      'SELECT channel_id, COUNT(*) c FROM user_notifications WHERE user_id = ? AND is_read = 0 GROUP BY channel_id'
    ).all('u_mage');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].channel_id).toBe('c2');

    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(0);
    expect(ctx.events.filter(([, ev]) => ev.type === 'state')).toHaveLength(1);
    ctx.engine.markChannelClosed('u_mage', 'g1', 'c1');
  });

  it('discord-active suppresses toast as well as push', async () => {
    const isUserActive = vi.fn(async () => true);
    const ctx = setup({ guild, pushSend, engineOpts: { isUserActive } });
    mem2tokens(ctx.mem);

    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg()
    });
    expect(created).toHaveLength(1);

    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(0);
    expect(ctx.events.filter(([, ev]) => ev.type === 'state').length).toBeGreaterThan(0);
    expect(pushSend).not.toHaveBeenCalled();
    expect(isUserActive).toHaveBeenCalledWith('u_mage');
  });

  it('per-user pushBacklogCap override is honored (0 disables)', async () => {
    const ctx = setup({ guild, pushSend });
    ctx.mem.prepare(`INSERT INTO user_notification_settings (user_id, settings_json, updated_at)
      VALUES ('u_mage', ?, ?)`)
      .run(JSON.stringify({ smartRules: { pushBacklogCap: 0 } }), Date.now());
    seedUnread(ctx.mem, 'u_mage', 9);

    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg()
    });
    expect(created).toHaveLength(1);
    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(1);
  });

  it('dm dispatch bypasses discord-active AND backlog gates', async () => {
    const isUserActive = vi.fn(async () => true);
    const ctx = setup({ guild, pushSend, engineOpts: { isUserActive } });
    seedUnread(ctx.mem, 'u_mage', 9);
    mem2tokens(ctx.mem);

    const { notifId, delivery } = await ctx.engine.dispatchNotification({
      userId: 'u_mage',
      id: 'dm_conv1_42_u_mage',
      category: 'dm',
      subType: 'dm',
      title: 'Elfy',
      message: 'hello there',
      priority: 'high',
      data: {
        conversationId: 'conv1',
        sender: { id: 'u_elf', displayName: 'Elfy' },
        messageId: '42',
        deepLink: { view: 'messages', conversationId: 'conv1', messageId: '42' }
      }
    });
    expect(delivery.alert).toBe(true);
    await tick(60);

    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(1);
    expect(pushSend).toHaveBeenCalledTimes(1);
    const pushArg = pushSend.mock.calls[0][0];
    expect(pushArg.data.conversationId).toBe('conv1');
    expect(pushArg.data.subType).toBe('dm');
    expect(JSON.parse(pushArg.data.deepLink).conversationId).toBe('conv1');

    const row = ctx.mem.prepare('SELECT category, is_read FROM user_notifications WHERE id = ?')
      .get(notifId);
    expect(row.category).toBe('dm');
    expect(row.is_read).toBe(0);
    // Direct rows never consult Discord presence.
    expect(isUserActive).not.toHaveBeenCalled();
  });

  it('vc_call dispatch bypasses backlog and carries urgent priority to push', async () => {
    const ctx = setup({ guild, pushSend, engineOpts: { isUserActive: vi.fn(async () => true) } });
    seedUnread(ctx.mem, 'u_mage', 9);
    mem2tokens(ctx.mem);

    await ctx.engine.dispatchNotification({
      userId: 'u_mage',
      category: 'vc_call',
      subType: 'vc_call',
      title: 'Elfy',
      message: 'Elfy is calling you',
      priority: 'urgent',
      data: { conversationId: 'conv1', deepLink: { view: 'messages', conversationId: 'conv1' } }
    });
    await tick(60);

    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(pushSend.mock.calls[0][0].data.priority).toBe('urgent');
    expect(pushSend.mock.calls[0][0].data.subType).toBe('vc_call');
  });

  it('markDirectRead clears only that conversation dm/call rows', async () => {
    const ctx = setup({ guild, pushSend });
    await ctx.engine.dispatchNotification({
      userId: 'u_mage', id: 'dm_conv1_1_u_mage', category: 'dm', subType: 'dm',
      title: 'Elfy', message: 'a', priority: 'high',
      data: { conversationId: 'conv1' }
    });
    await ctx.engine.dispatchNotification({
      userId: 'u_mage', id: 'dm_conv2_2_u_mage', category: 'dm', subType: 'dm',
      title: 'Elfy', message: 'b', priority: 'high',
      data: { conversationId: 'conv2' }
    });
    await ctx.engine.dispatchNotification({
      userId: 'u_mage', id: 'call_conv1_u_mage', category: 'vc_call', subType: 'vc_call',
      title: 'Elfy', message: 'calling', priority: 'urgent',
      data: { conversationId: 'conv1' }
    });

    const res = await ctx.engine.markDirectRead('u_mage', 'conv1');
    expect(res.marked).toBe(2);
    expect(res.unread).toBe(1);

    const again = await ctx.engine.markDirectRead('u_mage', 'conv1');
    expect(again.marked).toBe(0);
  });

  it('master disabled stores row with alert=false: no toast, no push', async () => {
    const ctx = setup({ guild, pushSend });
    ctx.mem.prepare(`INSERT INTO user_notification_settings (user_id, settings_json, updated_at)
      VALUES ('u_mage', ?, ?)`).run(JSON.stringify({ masterEnabled: false }), Date.now());
    mem2tokens(ctx.mem);

    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg()
    });
    expect(created).toHaveLength(1);
    const stored = ctx.mem.prepare('SELECT data_json FROM user_notifications WHERE id = ?').get(created[0]);
    expect(JSON.parse(stored.data_json).delivery.alert).toBe(false);
    expect(JSON.parse(stored.data_json).delivery.reason).toBe('master_disabled');
    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(0);
    await tick(60);
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('mobilePushEnabled=false blocks FCM push but keeps the in-app event', async () => {
    const ctx = setup({ guild, pushSend });
    ctx.mem.prepare(`INSERT INTO user_notification_settings (user_id, settings_json, updated_at)
      VALUES ('u_mage', ?, ?)`).run(JSON.stringify({ mobilePushEnabled: false }), Date.now());
    mem2tokens(ctx.mem);

    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg()
    });
    expect(created).toHaveLength(1);
    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(1);
    await tick(60);
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('guild-muted (APK isMuted shape) drops channel-message rows entirely', async () => {
    const ctx = setup({ guild, pushSend });
    ctx.mem.prepare(`INSERT INTO user_server_notification_settings (user_id, guild_id, settings_json, updated_at)
      VALUES ('u_mage', 'g1', ?, ?)`).run(JSON.stringify({ isMuted: true }), Date.now());
    mem2tokens(ctx.mem);

    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg()
    });
    expect(created).toHaveLength(0);
    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(0);
    await tick(60);
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('dispatchNotification honors guild mute saved in APK shape (isMuted)', async () => {
    const ctx = setup({ guild, pushSend });
    ctx.mem.prepare(`INSERT INTO user_server_notification_settings (user_id, guild_id, settings_json, updated_at)
      VALUES ('u_mage', 'g1', ?, ?)`).run(JSON.stringify({ isMuted: true, mentionsEnabled: true }), Date.now());
    mem2tokens(ctx.mem);

    const { delivery } = await ctx.engine.dispatchNotification({
      userId: 'u_mage', category: 'mention', subType: 'mention',
      title: 'Mention', message: 'hi', guildId: 'g1', channelId: 'c1'
    });
    expect(delivery.alert).toBe(false);
    expect(delivery.reason).toBe('server_muted');
    await tick(60);
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('route-merged prefs blob: APK mentionsEnabled=false beats default categories.mentions=true', async () => {
    const ctx = setup({ guild, pushSend });
    // Shape actually stored by the settings route: web defaults merged with
    // the APK flat payload, both key sets present.
    ctx.mem.prepare(`INSERT INTO user_server_notification_settings (user_id, guild_id, settings_json, updated_at)
      VALUES ('u_mage', 'g1', ?, ?)`)
      .run(JSON.stringify({
        muted: false, isMuted: false,
        categories: { events: true, tournaments: true, announcements: true, membership_requests: true, mentions: true },
        eventsEnabled: true, tournamentsEnabled: true, mentionsEnabled: false
      }), Date.now());
    mem2tokens(ctx.mem);

    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg()
    });
    expect(created).toHaveLength(1);
    const stored = ctx.mem.prepare('SELECT data_json FROM user_notifications WHERE id = ?').get(created[0]);
    expect(JSON.parse(stored.data_json).delivery.alert).toBe(false);
    expect(JSON.parse(stored.data_json).delivery.reason).toBe('server_category_disabled');
    expect(ctx.events.filter(([, ev]) => ev.type === 'notif')).toHaveLength(0);
    await tick(60);
    expect(pushSend).not.toHaveBeenCalled();

    const { delivery } = await ctx.engine.dispatchNotification({
      userId: 'u_mage', category: 'mention', subType: 'mention',
      title: 'Mention', message: 'hi', guildId: 'g1', channelId: 'c1'
    });
    expect(delivery.alert).toBe(false);
    expect(delivery.reason).toBe('server_category_disabled');
  });

  function mem2tokens(mem) {
    mem.prepare(`INSERT INTO user_push_tokens
      (id, user_id, platform, token, device_id, created_at, updated_at)
      VALUES ('tok1', 'u_mage', 'android', 'fcm_token_abc', 'd1', ?, ?)`)
      .run(Date.now(), Date.now());
  }
});
