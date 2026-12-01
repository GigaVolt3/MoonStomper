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

  function mem2tokens(mem) {
    mem.prepare(`INSERT INTO user_push_tokens
      (id, user_id, platform, token, device_id, created_at, updated_at)
      VALUES ('tok1', 'u_mage', 'android', 'fcm_token_abc', 'd1', ?, ?)`)
      .run(Date.now(), Date.now());
  }
});
