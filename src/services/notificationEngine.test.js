import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'libsql';
import { createNotificationEngine, evaluateDelivery } from './notificationEngine.js';
import { DEFAULT_NOTIFICATION_SETTINGS } from './notificationDefaults.js';


function fakeGuild() {
  const members = new Map();
  const roles = new Map();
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
    roles: { cache: roles },
    channels: { cache: channels },
    _addMember: (id, displayName, opts) => members.set(id, makeMember(id, displayName, opts)),
    _addRole: (id, name) => roles.set(id, { id, name }),
    _addChannel: (id, name, viewAll = true) =>
      channels.set(id, {
        id,
        name,
        permissionsFor: () => ({ has: () => viewAll })
      })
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
      is_read INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
  `);
  const client = {
    guilds: { cache: new Map(guild ? [['g1', guild]] : []) }
  };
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
  engine.subscribe('u_elf', (ev) => events.push(['u_elf', ev]));
  engine.subscribe('u_mage', (ev) => events.push(['u_mage', ev]));
  engine.subscribe('u_shadow', (ev) => events.push(['u_shadow', ev]));
  return { mem, engine, client, events };
}

function msg(overrides = {}) {
  return {
    message_id: '111100000000000001',
    author_id: 'u_elf',
    username: 'Elfy',
    avatar: null,
    content: 'hello world',
    created_at: Date.now(),
    ...overrides
  };
}

describe('notificationEngine', () => {
  let guild;
  let ctx;

  beforeEach(() => {
    guild = fakeGuild();
    guild._addChannel('c1', 'general');
    guild._addChannel('c2', 'secret', false);
    guild._addMember('u_elf', 'Elfy');
    guild._addMember('u_mage', 'Mage');
    guild._addMember('u_shadow', 'Shadow', { username: 'shadow_ace', presence: { status: 'online' } });
    ctx = setup({ guild });
  });

  describe('recipient resolution', () => {
    it('notifies individually mentioned members, excludes the author', async () => {
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c1', text: 'yo @Mage come here', authorId: 'u_elf'
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ userId: 'u_mage', subType: 'mention' });
    });

    it('matches username as well as display name, case-insensitive', async () => {
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c1', text: 'hey @SHADOW_ACE', authorId: 'u_elf'
      });
      expect(rows.map((r) => r.userId)).toContain('u_shadow');
    });

    it('does not match partial names (@Mage vs @Magester)', async () => {
      guild._addMember('u_magester', 'Magester');
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c1', text: 'ping @Mage', authorId: 'u_elf'
      });
      expect(rows.map((r) => r.userId)).toEqual(['u_mage']);
    });

    it('@everyone targets every member who can view the channel', async () => {
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c1', text: '@everyone standup in 5', authorId: 'u_elf'
      });
      expect(rows.map((r) => r.userId).sort()).toEqual(['u_mage', 'u_shadow']);
      expect(rows.every((r) => r.subType === 'everyone')).toBe(true);
    });

    it('@here skips offline members when presence is known', async () => {
      guild._addMember('u_afk', 'Afk', { presence: { status: 'offline' } });
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c1', text: '@here quick question', authorId: 'u_elf'
      });
      const ids = rows.map((r) => r.userId);
      expect(ids).toContain('u_shadow');
      expect(ids).not.toContain('u_afk');
      expect(ids).not.toContain('u_elf');
    });

    it('reply notifies the replied-to author', async () => {
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c1', text: 'agreed', authorId: 'u_elf',
        replyAuthorId: 'u_mage'
      });
      expect(rows).toEqual([{ userId: 'u_mage', subType: 'reply', priority: 2 }]);
    });

    it('role mention expands to role members', async () => {
      guild._addRole('r_mod', 'Mods');
      guild._addMember('u_mod', 'Modella', { roles: ['r_mod'] });
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c1', text: '@Mods please look', authorId: 'u_elf'
      });
      expect(rows.map((r) => r.userId)).toEqual(['u_mod']);
    });

    it('members without channel view are excluded', async () => {
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c2', text: '@Mage @everyone', authorId: 'u_elf'
      });
      expect(rows).toEqual([]);
    });

    it('dedupes one user matched by multiple rules at highest priority', async () => {
      const rows = await ctx.engine.resolveRecipients({
        guildId: 'g1', channelId: 'c1', text: '@everyone thanks @Mage', authorId: 'u_elf',
        replyAuthorId: 'u_mage'
      });
      const mage = rows.filter((r) => r.userId === 'u_mage');
      expect(mage).toHaveLength(1);
      expect(mage[0].subType).toBe('mention');
    });
  });

  describe('onStoredMessage persistence', () => {
    it('creates one notification per recipient, idempotent on re-store', async () => {
      const row = msg({ content: 'hey @Mage' });
      const first = await ctx.engine.onStoredMessage({ guildId: 'g1', channelId: 'c1', messageRow: row });
      const second = await ctx.engine.onStoredMessage({ guildId: 'g1', channelId: 'c1', messageRow: row });
      expect(first).toHaveLength(1);
      expect(second).toHaveLength(0);
      const rows = ctx.mem.prepare('SELECT * FROM user_notifications').all();
      expect(rows).toHaveLength(1);
      expect(rows[0].user_id).toBe('u_mage');
      expect(rows[0].category).toBe('mention');
      expect(rows[0].message_id).toBe(row.message_id);
      expect(rows[0].is_read).toBe(0);
    });

    it('never notifies the author about their own message', async () => {
      const created = await ctx.engine.onStoredMessage({
        guildId: 'g1', channelId: 'c1',
        messageRow: msg({ content: '@Elfy @Mage hi' })
      });
      expect(created).toHaveLength(1);
      expect(created[0]).toContain('u_mage');
      expect(created[0]).not.toContain('u_elf');
    });

    it('drops notifications for stale (backfilled) messages', async () => {
      const created = await ctx.engine.onStoredMessage({
        guildId: 'g1', channelId: 'c1',
        messageRow: msg({ content: '@Mage old', created_at: Date.now() - 60 * 60 * 1000 })
      });
      expect(created).toHaveLength(0);
      expect(ctx.mem.prepare('SELECT COUNT(*) c FROM user_notifications').get().c).toBe(0);
    });

    it('emits live notif + state events to the recipient only', async () => {
      await ctx.engine.onStoredMessage({ guildId: 'g1', channelId: 'c1', messageRow: msg({ content: '@Mage hi' }) });
      expect(ctx.events.filter(([uid]) => uid === 'u_mage').map(([, e]) => e.type)).toEqual(['notif', 'state']);
      expect(ctx.events.filter(([uid]) => uid === 'u_shadow')).toHaveLength(0);
      const notif = ctx.events.find(([uid, e]) => uid === 'u_mage' && e.type === 'notif')[1].notification;
      expect(notif.title).toBe('Mention in #general');
      expect(notif.message).toContain('Elfy: @Mage hi');
      expect(notif.deepLink).toMatchObject({ guildId: 'g1', channelId: 'c1' });
    });

    it('muted channel produces no rows for anyone', async () => {
      await ctx.engine.setChannelMute('u_mage', { guildId: 'g1', channelId: 'c1', muted: true });
      const created = await ctx.engine.onStoredMessage({
        guildId: 'g1', channelId: 'c1', messageRow: msg({ content: '@Mage @everyone hi' })
      });
      expect(created).toHaveLength(1);
      expect(created[0]).toContain('u_shadow');
      const mutes = await ctx.engine.listChannelMutes('u_mage', 'g1');
      expect(mutes).toEqual([{ guildId: 'g1', channelId: 'c1', mutedAt: expect.any(Number) }]);
    });

    it('DND recipient still gets a row but delivery.alert=false', async () => {
      ctx.mem.prepare(
        'INSERT INTO user_notification_settings (user_id, settings_json, updated_at) VALUES (?, ?, ?)'
      ).run('u_mage', JSON.stringify({ smartRules: { dnd: true } }), Date.now());
      const created = await ctx.engine.onStoredMessage({
        guildId: 'g1', channelId: 'c1', messageRow: msg({ content: '@Mage hi' })
      });
      expect(created).toHaveLength(1);
      const row = ctx.mem.prepare('SELECT data_json FROM user_notifications').get();
      const data = JSON.parse(row.data_json);
      expect(data.delivery.alert).toBe(false);
      expect(data.delivery.reason).toBe('dnd_active');



      expect(ctx.events.filter(([uid, e]) => uid === 'u_mage' && e.type === 'notif')).toHaveLength(0);
      expect(ctx.events.filter(([uid, e]) => uid === 'u_mage' && e.type === 'state').length).toBeGreaterThan(0);
    });

    it('disabled mention category suppresses alert but keeps the row', async () => {
      ctx.mem.prepare(
        'INSERT INTO user_notification_settings (user_id, settings_json, updated_at) VALUES (?, ?, ?)'
      ).run('u_mage', JSON.stringify({ categories: { mention: { enabled: false } } }), Date.now());
      const created = await ctx.engine.onStoredMessage({
        guildId: 'g1', channelId: 'c1', messageRow: msg({ content: '@Mage hi' })
      });
      expect(created).toHaveLength(1);
      const data = JSON.parse(ctx.mem.prepare('SELECT data_json FROM user_notifications').get().data_json);
      expect(data.delivery.reason).toBe('category_disabled');
    });
  });

  describe('read state', () => {
    beforeEach(async () => {
      guild._addChannel('c3', 'other');
      await ctx.engine.onStoredMessage({ guildId: 'g1', channelId: 'c1', messageRow: msg({ content: '@Mage one' }) });
      await ctx.engine.onStoredMessage({
        guildId: 'g1', channelId: 'c1',
        messageRow: msg({ message_id: '111100000000000002', content: '@Mage two' })
      });
      await ctx.engine.onStoredMessage({
        guildId: 'g1', channelId: 'c3',
        messageRow: msg({ message_id: '111100000000000003', content: '@Mage other-channel' })
      });
    });

    it('unread counts per user', async () => {
      const counts = await ctx.engine.getUnreadCounts(['u_mage', 'u_elf']);
      expect(counts.get('u_mage')).toBe(3);
      expect(counts.get('u_elf')).toBe(0);
    });

    it('channel read watermark clears only that channel', async () => {
      const res = await ctx.engine.markChannelRead('u_mage', {
        guildId: 'g1', channelId: 'c1', lastReadId: '111100000000000002'
      });
      expect(res.marked).toBe(2);
      const unread = await ctx.engine.getUnread('u_mage');
      expect(unread.total).toBe(1);
      expect(unread.notifications[0].channelId).toBe('c3');
      expect(await ctx.engine.getChannelRead('u_mage', 'g1', 'c1')).toBe('111100000000000002');

      await ctx.engine.markChannelRead('u_mage', { guildId: 'g1', channelId: 'c1', lastReadId: '5' });
      expect(await ctx.engine.getChannelRead('u_mage', 'g1', 'c1')).toBe('111100000000000002');

      const bad = await ctx.engine.markChannelRead('u_mage', { guildId: 'g1', channelId: 'c1', lastReadId: 'abc' });
      expect(bad.marked).toBe(0);
    });

    it('marking one notification read leaves others untouched', async () => {
      const unread = await ctx.engine.getUnread('u_mage');
      const target = unread.notifications.find((n) => n.channelId === 'c1');
      await ctx.engine.markRead('u_mage', { id: target.id });
      const after = await ctx.engine.getUnread('u_mage');
      expect(after.total).toBe(2);
      expect(after.notifications.find((n) => n.id === target.id)).toBeUndefined();
    });

    it('mark-all clears everything and emits state', async () => {
      ctx.events.length = 0;
      const res = await ctx.engine.markRead('u_mage', { all: true });
      expect(res.marked).toBe(3);
      expect(res.unread).toBe(0);
      const state = ctx.events.filter(([uid]) => uid === 'u_mage').at(-1)[1];
      expect(state).toMatchObject({ type: 'state', unread: 0, marked: 3 });
    });
  });

  describe('push token registry', () => {
    it('registers, upserts and unregisters device tokens', async () => {
      await ctx.engine.registerToken({ userId: 'u_mage', platform: 'android', token: 'abc123', deviceId: 'd1' });
      await ctx.engine.registerToken({ userId: 'u_mage', platform: 'android', token: 'abc123', deviceId: 'd2' });
      let rows = ctx.mem.prepare('SELECT * FROM user_push_tokens').all();
      expect(rows).toHaveLength(1);
      expect(rows[0].device_id).toBe('d2');
      await ctx.engine.unregisterToken({ userId: 'u_mage', token: 'abc123' });
      rows = ctx.mem.prepare('SELECT * FROM user_push_tokens').all();
      expect(rows).toHaveLength(0);
    });

    it('clears previous user registrations for the same token to prevent cross-user leak', async () => {
      await ctx.engine.registerToken({ userId: 'u_userA', platform: 'android', token: 'fcm_shared_token_123', deviceId: 'device-x' });
      let rowsA = ctx.mem.prepare('SELECT * FROM user_push_tokens WHERE user_id = ?').all('u_userA');
      expect(rowsA).toHaveLength(1);


      await ctx.engine.registerToken({ userId: 'u_userB', platform: 'android', token: 'fcm_shared_token_123', deviceId: 'device-x' });
      rowsA = ctx.mem.prepare('SELECT * FROM user_push_tokens WHERE user_id = ?').all('u_userA');
      const rowsB = ctx.mem.prepare('SELECT * FROM user_push_tokens WHERE user_id = ?').all('u_userB');

      expect(rowsA).toHaveLength(0);
      expect(rowsB).toHaveLength(1);
      expect(rowsB[0].user_id).toBe('u_userB');
    });

    it('caps tokens per user at 5, evicting the oldest', async () => {
      for (let i = 0; i < 7; i++) {
        await ctx.engine.registerToken({ userId: 'u_many', platform: 'android', token: `fcm_token_number_${i}`, deviceId: `dev-${i}` });
      }
      const rows = ctx.mem.prepare('SELECT * FROM user_push_tokens WHERE user_id = ?').all('u_many');
      expect(rows).toHaveLength(5);
      expect(rows.map((r) => r.token)).not.toContain('fcm_token_number_0');
      expect(rows.map((r) => r.token)).not.toContain('fcm_token_number_1');
    });
  });
});

describe('channel notification levels (all | mentions | none)', () => {
  let guild;

  function freshCtx(opts = {}) {
    guild = fakeGuild();
    guild._addChannel('c1', 'general');
    guild._addChannel('c2', 'random');
    guild._addMember('u_elf', 'Elfy');
    guild._addMember('u_mage', 'Mage');
    guild._addMember('u_shadow', 'Shadow', { username: 'shadow_ace' });

    return setup({ guild, engineOpts: { defaultChannelLevel: 'all', ...opts } });
  }

  const plainMsg = (over = {}) => ({
    message_id: '111100000000000001',
    author_id: 'u_elf', username: 'Elfy', avatar: null,
    content: 'hello', created_at: Date.now(), ...over
  });

  it('production default (all): every viewable member gets a row, author excluded', async () => {
    const ctx = freshCtx();
    const rows = await ctx.engine.resolveRecipients({
      guildId: 'g1', channelId: 'c1', text: 'random chatter', authorId: 'u_elf'
    });
    expect(rows.map((r) => r.userId).sort()).toEqual(['u_mage', 'u_shadow']);
    expect(rows.every((r) => r.subType === 'message' && r.priority === 0)).toBe(true);
  });

  it('explicit mention keeps higher subType under default all', async () => {
    const ctx = freshCtx();
    const rows = await ctx.engine.resolveRecipients({
      guildId: 'g1', channelId: 'c1', text: 'yo @Mage', authorId: 'u_elf'
    });
    expect(rows.find((r) => r.userId === 'u_mage')).toMatchObject({ subType: 'mention', priority: 3 });
    expect(rows.find((r) => r.userId === 'u_shadow')).toMatchObject({ subType: 'message' });
  });

  it('channel override "mentions" narrows that channel to explicit targets only', async () => {
    const ctx = freshCtx();
    await ctx.engine.setChannelLevel('u_shadow', { guildId: 'g1', channelId: 'c1', level: 'mentions' });
    const rows = await ctx.engine.resolveRecipients({
      guildId: 'g1', channelId: 'c1', text: 'hello @Mage', authorId: 'u_elf'
    });
    expect(rows.map((r) => r.userId)).toEqual(['u_mage']);

    const other = await ctx.engine.resolveRecipients({
      guildId: 'g1', channelId: 'c2', text: 'hello @Mage', authorId: 'u_elf'
    });
    expect(other.map((r) => r.userId).sort()).toEqual(['u_mage', 'u_shadow']);
  });

  it('channel override "none" drops even explicit mention targets', async () => {
    const ctx = freshCtx();
    await ctx.engine.setChannelLevel('u_mage', { guildId: 'g1', channelId: 'c1', level: 'none' });
    const rows = await ctx.engine.resolveRecipients({
      guildId: 'g1', channelId: 'c1', text: 'ping @Mage', authorId: 'u_elf'
    });
    expect(rows.map((r) => r.userId)).toEqual(['u_shadow']);
  });

  it('server row (guild, "*") applies to every channel in that guild', async () => {
    const ctx = freshCtx();
    await ctx.engine.setChannelLevel('u_shadow', { guildId: 'g1', channelId: '*', level: 'none' });
    const inC1 = await ctx.engine.resolveRecipients({ guildId: 'g1', channelId: 'c1', text: 'chatter', authorId: 'u_elf' });
    const inC2 = await ctx.engine.resolveRecipients({ guildId: 'g1', channelId: 'c2', text: 'chatter', authorId: 'u_elf' });
    expect(inC1.map((r) => r.userId)).toEqual(['u_mage']);
    expect(inC2.map((r) => r.userId)).toEqual(['u_mage']);
  });

  it('channel row re-widens after a server-level "none"', async () => {
    const ctx = freshCtx();
    await ctx.engine.setChannelLevel('u_shadow', { guildId: 'g1', channelId: '*', level: 'none' });
    await ctx.engine.setChannelLevel('u_shadow', { guildId: 'g1', channelId: 'c1', level: 'all' });
    const inC1 = await ctx.engine.resolveRecipients({ guildId: 'g1', channelId: 'c1', text: 'chatter', authorId: 'u_elf' });
    const inC2 = await ctx.engine.resolveRecipients({ guildId: 'g1', channelId: 'c2', text: 'chatter', authorId: 'u_elf' });
    expect(inC1.map((r) => r.userId).sort()).toEqual(['u_mage', 'u_shadow']);
    expect(inC2.map((r) => r.userId)).toEqual(['u_mage']);
  });

  it('global row ("*","*") applies everywhere until a wider-scoped row overrides', async () => {
    const ctx = freshCtx();
    await ctx.engine.setChannelLevel('u_shadow', { guildId: '*', channelId: '*', level: 'none' });
    const rows = await ctx.engine.resolveRecipients({ guildId: 'g1', channelId: 'c1', text: 'chatter', authorId: 'u_elf' });
    expect(rows.map((r) => r.userId)).toEqual(['u_mage']);
    await ctx.engine.setChannelLevel('u_shadow', { guildId: 'g1', channelId: 'c1', level: 'all' });
    const widened = await ctx.engine.resolveRecipients({ guildId: 'g1', channelId: 'c1', text: 'chatter', authorId: 'u_elf' });
    expect(widened.map((r) => r.userId).sort()).toEqual(['u_mage', 'u_shadow']);
  });

  it('getChannelLevel reports effective level + scope, channel > server > global > default', async () => {
    const ctx = freshCtx();
    expect(await ctx.engine.getChannelLevel('u_mage', 'g1', 'c1')).toEqual({ level: 'all', scope: 'default' });
    await ctx.engine.setChannelLevel('u_mage', { guildId: '*', channelId: '*', level: 'mentions' });
    expect(await ctx.engine.getChannelLevel('u_mage', 'g1', "c1")).toEqual({ level: 'mentions', scope: 'global' });
    await ctx.engine.setChannelLevel('u_mage', { guildId: 'g1', channelId: '*', level: 'none' });
    expect(await ctx.engine.getChannelLevel('u_mage', 'g1', 'c1')).toEqual({ level: 'none', scope: 'server' });
    await ctx.engine.setChannelLevel('u_mage', { guildId: 'g1', channelId: 'c1', level: 'all' });
    expect(await ctx.engine.getChannelLevel('u_mage', 'g1', 'c1')).toEqual({ level: 'all', scope: 'channel' });
  });

  it("level 'default' deletes the override and falls back to the wider scope", async () => {
    const ctx = freshCtx();
    await ctx.engine.setChannelLevel('u_mage', { guildId: 'g1', channelId: '*', level: 'none' });
    await ctx.engine.setChannelLevel('u_mage', { guildId: 'g1', channelId: 'c1', level: 'all' });
    expect((await ctx.engine.getChannelLevel('u_mage', 'g1', 'c1')).scope).toBe('channel');
    await ctx.engine.setChannelLevel('u_mage', { guildId: 'g1', channelId: 'c1', level: 'default' });
    expect(await ctx.engine.getChannelLevel('u_mage', 'g1', 'c1')).toEqual({ level: 'none', scope: 'server' });
    await ctx.engine.setChannelLevel('u_mage', { guildId: 'g1', channelId: '*', level: 'default' });
    expect(await ctx.engine.getChannelLevel('u_mage', 'g1', 'c1')).toEqual({ level: 'all', scope: 'default' });
    expect(await ctx.engine.listChannelLevels('u_mage', 'g1')).toEqual([]);
  });

  it('onStoredMessage under production default creates message-category rows for all members', async () => {
    const ctx = freshCtx();
    const created = await ctx.engine.onStoredMessage({ guildId: 'g1', channelId: 'c1', messageRow: plainMsg({ content: 'hi all' }) });
    expect(created).toHaveLength(2);
    const rows = ctx.mem.prepare('SELECT user_id, category, title FROM user_notifications').all();
    expect(rows.map((r) => r.user_id).sort()).toEqual(['u_mage', 'u_shadow']);
    expect(rows.every((r) => r.category === 'message' && r.title === 'New message in #general')).toBe(true);
    const data = JSON.parse(ctx.mem.prepare('SELECT data_json FROM user_notifications LIMIT 1').get().data_json);
    expect(data.subType).toBe('message');
    expect(data.delivery.alert).toBe(true);
  });

  it('pruneNotifications keeps only the newest N rows per user', async () => {
    const ctx = freshCtx();
    const ins = ctx.mem.prepare(
      'INSERT INTO user_notifications (id, user_id, category, title, message, data_json, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    );
    for (let i = 0; i < 5; i++) ins.run(`n_old_${i}`, 'u_mage', 'message', 't', 'm', '{}', Date.now() - 10000 + i);
    await ctx.engine.pruneNotifications(365 * 24 * 60 * 60 * 1000, 2);
    const left = ctx.mem.prepare('SELECT id FROM user_notifications ORDER BY created_at DESC').all();
    expect(left.map((r) => r.id)).toEqual(['n_old_4', 'n_old_3']);
  });
});

describe('evaluateDelivery (pure rules)', () => {
  const now = new Date('2026-01-05T23:30:00');

  it('alerts by default', () => {
    expect(evaluateDelivery(DEFAULT_NOTIFICATION_SETTINGS, { subType: 'mention', now }).alert).toBe(true);
  });

  it('master switch off blocks everything', () => {
    const s = { ...DEFAULT_NOTIFICATION_SETTINGS, masterEnabled: false };
    expect(evaluateDelivery(s, { subType: 'mention', now }).reason).toBe('master_disabled');
  });

  it('quiet hours suppress normal but not urgent', () => {
    const s = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      smartRules: { ...DEFAULT_NOTIFICATION_SETTINGS.smartRules, quietHours: { enabled: true, start: '22:00', end: '08:00' } }
    };
    expect(evaluateDelivery(s, { subType: 'mention', now }).reason).toBe('quiet_hours');
    expect(evaluateDelivery(s, { subType: 'vc_call', priority: 'urgent', now }).alert).toBe(true);
  });

  it('DND suppresses with its own reason', () => {
    const s = { ...DEFAULT_NOTIFICATION_SETTINGS, smartRules: { ...DEFAULT_NOTIFICATION_SETTINGS.smartRules, dnd: true } };
    expect(evaluateDelivery(s, { subType: 'reply', now }).reason).toBe('dnd_active');
  });

  it('per-category native/sound/inApp flags pass through', () => {
    const s = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      categories: {
        ...DEFAULT_NOTIFICATION_SETTINGS.categories,
        mention: { enabled: true, sound: false, native: false, inApp: true, level: 'all' }
      }
    };
    const d = evaluateDelivery(s, { subType: 'mention', now });
    expect(d.alert).toBe(true);
    expect(d.sound).toBe(false);
    expect(d.native).toBe(false);
  });

  it('reply subType maps to the reply category', () => {
    const s = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      categories: {
        ...DEFAULT_NOTIFICATION_SETTINGS.categories,
        reply: { enabled: false, sound: true, native: true, inApp: true, level: 'all' }
      }
    };
    expect(evaluateDelivery(s, { subType: 'reply', now }).reason).toBe('category_disabled');
  });
});

describe('notificationEngine FCM push delivery', () => {
  let guild;
  let pushSend;
  let ctx;

  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const waitPush = () => vi.waitFor(() => expect(pushSend).toHaveBeenCalledTimes(1));

  function addToken(userId, token = 'tok-1', platform = 'android') {
    ctx.mem.prepare(
      `INSERT INTO user_push_tokens (id, user_id, platform, token, device_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    ).run(`pt_${userId}_${token}`, userId, platform, token, Date.now(), Date.now());
  }

  beforeEach(async () => {
    guild = fakeGuild();
    guild._addChannel('c1', 'general');
    guild._addMember('u_elf', 'Elfy');
    guild._addMember('u_mage', 'Mage');
    guild._addMember('u_shadow', 'Shadow', { username: 'shadow_ace', presence: { status: 'online' } });
    pushSend = vi.fn(async () => ({ ok: true }));
    ctx = setup({ guild, pushSend });
    await ctx.engine.ensureSchema();
  });

  const row = (over = {}) => ({
    id: 'n_1', title: 'Mention in #general', message: 'Elfy: hi',
    delivery: { alert: true }, deepLink: { view: 'chat', guildId: 'g1', channelId: 'c1' },
    ...over
  });

  it('announce pushes to registered android tokens', async () => {
    addToken('u_mage');
    await ctx.engine.announce('u_mage', row());
    await waitPush();
    expect(pushSend).toHaveBeenCalledTimes(1);
    const arg = pushSend.mock.calls[0][0];
    expect(arg.token).toBe('tok-1');
    expect(arg.title).toBe('Mention in #general');
    expect(arg.data.payload).toContain('"id":"n_1"');
  });

  it('push data carries flat deep-link extras for the native tray intent', async () => {
    addToken('u_mage');
    await ctx.engine.announce('u_mage', row({ guildId: 'g1', channelId: 'c1', messageId: 'm42' }));
    await waitPush();
    const { data } = pushSend.mock.calls[0][0];
    expect(data.notificationId).toBe('n_1');
    expect(data.guildId).toBe('g1');
    expect(data.channelId).toBe('c1');
    expect(data.messageId).toBe('m42');
    expect(JSON.parse(data.deepLink)).toMatchObject({ guildId: 'g1', channelId: 'c1' });
    expect(data.payload).toContain('"id":"n_1"');
  });

  it('announce skips when delivery.alert === false (DND/quiet/category)', async () => {
    addToken('u_mage');
    await ctx.engine.announce('u_mage', row({ delivery: { alert: false, reason: 'dnd_active' } }));
    await flush();
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('announce skips when user has no tokens', async () => {
    await ctx.engine.announce('u_mage', row());
    await flush();
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('ignores non-android platforms', async () => {
    addToken('u_mage', 'web-tok', 'web');
    await ctx.engine.announce('u_mage', row());
    await flush();
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('unregisters token when FCM reports it dead', async () => {
    addToken('u_mage');
    pushSend.mockImplementationOnce(async () => ({ ok: false, reason: 'unregistered', invalid: true }));
    await ctx.engine.announce('u_mage', row());
    await vi.waitFor(() => expect(Number(ctx.mem.prepare('SELECT COUNT(*) AS c FROM user_push_tokens').get().c)).toBe(0));
    const left = ctx.mem.prepare('SELECT COUNT(*) AS c FROM user_push_tokens').get();
    expect(Number(left.c)).toBe(0);
  });

  it('onStoredMessage mention pushes to the mentioned user only', async () => {
    addToken('u_mage');
    addToken('u_shadow', 'tok-shadow');
    await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg({ content: '@Mage hi' })
    });
    await waitPush();
    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(pushSend.mock.calls[0][0].token).toBe('tok-1');
  });

  it('message delivery honours DND: row created, no push', async () => {
    addToken('u_mage');
    ctx.mem.prepare(
      'INSERT INTO user_notification_settings (user_id, settings_json, updated_at) VALUES (?, ?, ?)'
    ).run('u_mage', JSON.stringify({ smartRules: { dnd: true } }), Date.now());
    const created = await ctx.engine.onStoredMessage({
      guildId: 'g1', channelId: 'c1', messageRow: msg({ content: '@Mage hi' })
    });
    expect(created).toHaveLength(1);
    await flush();
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('push failures never break announce (swallowed)', async () => {
    addToken('u_mage');
    pushSend.mockImplementationOnce(async () => { throw new Error('boom'); });
    await expect(ctx.engine.announce('u_mage', row())).resolves.toBeUndefined();
    await waitPush();
  });
});

describe('notificationEngine push gates (Discord presence / native toggle / phone master)', () => {
  let pushSend;
  let ctx;
  let isUserActive;

  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const waitPush = () => vi.waitFor(() => expect(pushSend).toHaveBeenCalledTimes(1));

  function addToken(userId, token = 'tok-1', platform = 'android') {
    ctx.mem.prepare(
      `INSERT INTO user_push_tokens (id, user_id, platform, token, device_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    ).run(`pt_${userId}_${token}`, userId, platform, token, Date.now(), Date.now());
  }

  function saveSettings(userId, partial) {
    ctx.mem.prepare(
      'INSERT INTO user_notification_settings (user_id, settings_json, updated_at) VALUES (?, ?, ?)'
    ).run(userId, JSON.stringify(partial), Date.now());
  }

  beforeEach(async () => {
    const guild = fakeGuild();
    guild._addChannel('c1', 'general');
    guild._addMember('u_elf', 'Elfy');
    guild._addMember('u_mage', 'Mage');
    pushSend = vi.fn(async () => ({ ok: true }));
    isUserActive = vi.fn(async () => false);
    ctx = setup({ guild, pushSend, engineOpts: { isUserActive } });
    await ctx.engine.ensureSchema();
  });


  const row = (over = {}) => ({
    id: 'n_1', title: 'Mention in #general', message: 'Elfy: hi',
    guildId: 'g1', channelId: 'c1', priority: 'normal',
    delivery: { alert: true }, deepLink: { view: 'chat', guildId: 'g1', channelId: 'c1' },
    ...over
  });

  it('skips push while user is actively on Discord (default rule on)', async () => {
    addToken('u_mage');
    isUserActive.mockResolvedValueOnce(true);
    await ctx.engine.announce('u_mage', row());
    await flush();
    expect(isUserActive).toHaveBeenCalledWith('u_mage');
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('pushes when user is NOT on Discord (control)', async () => {
    addToken('u_mage');
    await ctx.engine.announce('u_mage', row());
    await waitPush();
    expect(pushSend).toHaveBeenCalledTimes(1);
  });

  it('honours smartRules.suppressWhenDiscordActive: false', async () => {
    addToken('u_mage');
    saveSettings('u_mage', { smartRules: { suppressWhenDiscordActive: false } });
    isUserActive.mockResolvedValueOnce(true);
    await ctx.engine.announce('u_mage', row());
    await waitPush();
    expect(pushSend).toHaveBeenCalledTimes(1);
  });

  it('urgent rows bypass Discord-active suppression', async () => {
    addToken('u_mage');
    isUserActive.mockResolvedValueOnce(true);
    await ctx.engine.announce('u_mage', row({ priority: 'urgent' }));
    await waitPush();
    expect(pushSend).toHaveBeenCalledTimes(1);
  });

  it('channel-less rows (test/system/DM) bypass Discord-active suppression', async () => {
    addToken('u_mage');
    isUserActive.mockResolvedValueOnce(true);
    await ctx.engine.announce('u_mage', row({ channelId: '', guildId: '' }));
    await waitPush();
    expect(pushSend).toHaveBeenCalledTimes(1);
  });

  it('skips when delivery.native === false (category native off)', async () => {
    addToken('u_mage');
    await ctx.engine.announce('u_mage', row({ delivery: { alert: true, native: false } }));
    await flush();
    expect(isUserActive).not.toHaveBeenCalled();
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('pushes when delivery.native is undefined (legacy rows fail open)', async () => {
    addToken('u_mage');
    await ctx.engine.announce('u_mage', row({ delivery: { alert: true } }));
    await waitPush();
    expect(pushSend).toHaveBeenCalledTimes(1);
  });

  it('skips when mobilePushEnabled === false (phone push master off)', async () => {
    addToken('u_mage');
    saveSettings('u_mage', { mobilePushEnabled: false });
    await ctx.engine.announce('u_mage', row());
    await flush();
    expect(pushSend).not.toHaveBeenCalled();
  });

  it('default isUserActive (not injected) fails open → push goes', async () => {
    const guild = fakeGuild();
    guild._addChannel('c1', 'general');
    guild._addMember('u_mage', 'Mage');
    const localPush = vi.fn(async () => ({ ok: true }));
    const localCtx = setup({ guild, pushSend: localPush });
    await localCtx.engine.ensureSchema();
    localCtx.mem.prepare(
      `INSERT INTO user_push_tokens (id, user_id, platform, token, device_id, created_at, updated_at)
       VALUES ('pt', 'u_mage', 'android', 'tok-x', NULL, ?, ?)`
    ).run(Date.now(), Date.now());
    await localCtx.engine.announce('u_mage', row());
    await vi.waitFor(() => expect(localPush).toHaveBeenCalledTimes(1));
    expect(localPush).toHaveBeenCalledTimes(1);
  });
});