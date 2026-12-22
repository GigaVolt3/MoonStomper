import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import _discordPkg from 'discord.js';
const { PermissionFlagsBits, MessageFlags } = _discordPkg;
import { applySchemaMigrations } from '../database/schema/index.js';
import { createExchangeCodeExecutor } from './exchangecode.js';
import { postNewCodesToGuilds, registerCodeDiscordListener } from '../services/codeDiscordPoster.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exchangecode-test-'));
  const db = new Database(path.join(dir, 'test.db'));
  applySchemaMigrations(db);
  return { dir, db };
}

function makePermissions(grantedFlags = []) {
  const set = new Set(grantedFlags);
  return {
    has(flag) {
      return set.has(flag);
    }
  };
}

function makeInteraction({
  subcommand,
  guildId = 'guild-1',
  channelId = 'chan-1',
  userId = 'user-admin',
  memberPerms = [PermissionFlagsBits.ManageGuild],
  botChannelPerms = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]
} = {}) {
  const replies = [];
  const channel = {
    id: channelId,
    isTextBased: () => true,
    permissionsFor: () => makePermissions(botChannelPerms)
  };
  return {
    guildId,
    channelId,
    channel,
    user: { id: userId },
    memberPermissions: makePermissions(memberPerms),
    guild: {
      id: guildId,
      members: {
        me: { id: 'bot-1' }
      }
    },
    options: {
      getSubcommand: () => subcommand
    },
    async reply(payload) {
      replies.push(payload);
      return payload;
    },
    async deferReply(payload) {
      this.deferred = true;
      this.deferredFlags = payload?.flags;
    },
    async editReply(payload) {
      replies.push({ ...payload, flags: payload.flags ?? this.deferredFlags });
      return payload;
    },
    replies
  };
}

describe('/exchangecode and codeDiscordPoster', () => {
  let tmpDir;
  let db;

  beforeEach(() => {
    const setup = makeTempDb();
    tmpDir = setup.dir;
    db = setup.db;
  });

  afterEach(() => {
    try { db.close(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  });

  it('rejects enable when bot lacks channel permissions and saves nothing', async () => {
    const exec = createExchangeCodeExecutor({ db, isEnabled: () => true, markDirty: null });
    const interaction = makeInteraction({
      subcommand: 'enable',
      botChannelPerms: [PermissionFlagsBits.ViewChannel]
    });

    await exec(interaction);
    expect(interaction.replies).toHaveLength(1);
    expect(interaction.replies[0].flags).toBe(MessageFlags.Ephemeral);
    expect(interaction.replies[0].content).toContain('Send Messages');
    expect(interaction.replies[0].content).toContain('Embed Links');

    const row = db.prepare('SELECT * FROM guild_code_channels WHERE guild_id = ?').get('guild-1');
    expect(row).toBeUndefined();
  });

  it('enables, moves binding on re-run, disables without deleting history, and reports status', async () => {
    let now = 1_700_000_000_000;
    const exec = createExchangeCodeExecutor({
      db,
      isEnabled: () => true,
      markDirty: null,
      nowFn: () => now
    });

    const enable1 = makeInteraction({ subcommand: 'enable', channelId: 'chan-a', userId: 'mod-1' });
    await exec(enable1);
    expect(enable1.replies[0].flags).toBe(MessageFlags.Ephemeral);
    expect(enable1.replies[0].content).toContain('<#chan-a>');

    let row = db.prepare('SELECT * FROM guild_code_channels WHERE guild_id = ?').get('guild-1');
    expect(row).toMatchObject({ channel_id: 'chan-a', enabled: 1, enabled_by: 'mod-1' });

    // Move binding to chan-b
    now += 1000;
    const enable2 = makeInteraction({ subcommand: 'enable', channelId: 'chan-b', userId: 'mod-2' });
    await exec(enable2);
    expect(enable2.replies[0].content).toContain('<#chan-b>');
    expect(enable2.replies[0].content).toContain('moved from <#chan-a>');
    row = db.prepare('SELECT * FROM guild_code_channels WHERE guild_id = ?').get('guild-1');
    expect(row).toMatchObject({ channel_id: 'chan-b', enabled: 1, enabled_by: 'mod-2' });

    // Status when fresh
    db.prepare('INSERT INTO code_sync_state (id, last_ok_at, last_attempt_at, stale) VALUES (1, ?, ?, 0)').run(now, now);
    const status1 = makeInteraction({ subcommand: 'status', channelId: 'other-chan' });
    await exec(status1);
    expect(status1.replies[0].content).toContain('<#chan-b>');
    expect(status1.replies[0].content).toContain('Enabled');
    expect(status1.replies[0].content).toContain('Fresh');

    // Disable from any channel keeps row
    const disable1 = makeInteraction({ subcommand: 'disable', channelId: 'other-chan' });
    await exec(disable1);
    expect(disable1.replies[0].flags).toBe(MessageFlags.Ephemeral);
    row = db.prepare('SELECT * FROM guild_code_channels WHERE guild_id = ?').get('guild-1');
    expect(row).toMatchObject({ channel_id: 'chan-b', enabled: 0, disabled_reason: 'manual' });
  });

  it('requires ManageGuild permission and blocks when the feature is switched off (injected)', async () => {
    const execDisabled = createExchangeCodeExecutor({ db, isEnabled: () => false, markDirty: null });
    const i1 = makeInteraction({ subcommand: 'enable' });
    await execDisabled(i1);
    expect(i1.replies[0].content).toContain('unavailable');

    const exec = createExchangeCodeExecutor({ db, isEnabled: () => true, markDirty: null });
    const i2 = makeInteraction({ subcommand: 'enable', memberPerms: [] });
    await exec(i2);
    expect(i2.replies[0].content).toContain('Manage Server');
  });

  it('batches up to 10 fields and max 3 follow-ups, dedupes via posted_codes, and throttles 1/sec/guild', async () => {
    db.prepare(`
      INSERT INTO guild_code_channels (guild_id, channel_id, enabled, enabled_by, enabled_at)
      VALUES ('g1', 'c1', 1, 'admin-1', 1000)
    `).run();
    db.prepare('INSERT INTO code_sync_state (id, last_ok_at, last_attempt_at, stale) VALUES (1, 1000, 1000, 0)').run();

    const sentMessages = [];
    const sleepCalls = [];
    let msgCounter = 0;
    const mockClient = {
      isDummy: false,
      channels: {
        fetch: async (cid) => ({
          id: cid,
          send: async (payload) => {
            sentMessages.push(payload);
            return { id: `msg-${++msgCounter}` };
          }
        })
      },
      users: { fetch: async () => null }
    };

    // 45 codes -> max 4 messages (10 fields each = 40 posted)
    const codes = Array.from({ length: 45 }, (_, i) => ({
      code: `CODE_${i + 1}`,
      addedAt: '2026-12-13T10:00:00Z',
      expiresAt: '2027-01-06T00:00:00Z'
    }));

    const res = await postNewCodesToGuilds({
      client: mockClient,
      codes,
      updatedAt: '2026-12-13T10:00:00Z',
      db,
      markDirty: null,
      nowFn: () => 5000,
      sleepFn: async (ms) => { sleepCalls.push(ms); },
      isEnabled: () => true,
      isActiveFn: () => true,
      throttleMs: 1000
    });

    expect(res.guildsPosted).toBe(1);
    expect(res.codesPosted).toBe(40);
    expect(sentMessages).toHaveLength(4);
    expect(sleepCalls).toEqual([1000, 1000, 1000]);
    expect(sentMessages[0].embeds[0].data.title).toBe('New redeem codes');
    expect(sentMessages[0].embeds[0].data.fields).toHaveLength(10);
    expect(sentMessages[0].components).toHaveLength(2);
    expect(sentMessages[0].components[0].toJSON().components[0].emoji.name).toBe('✅');

    // Replaying the first 40 codes posts nothing due to posted_codes dedupe
    const replay = await postNewCodesToGuilds({
      client: mockClient,
      codes: codes.slice(0, 40),
      updatedAt: '2026-12-13T10:00:00Z',
      db,
      markDirty: null,
      isEnabled: () => true,
      isActiveFn: () => true
    });
    expect(replay.codesPosted).toBe(0);
    expect(sentMessages).toHaveLength(4);
  });

  it('disables guild channel on 403/404 channel_gone and DMs enabled_by once', async () => {
    db.prepare(`
      INSERT INTO guild_code_channels (guild_id, channel_id, enabled, enabled_by, enabled_at)
      VALUES ('g-gone', 'c-gone', 1, 'owner-99', 1000)
    `).run();
    db.prepare('INSERT INTO code_sync_state (id, last_ok_at, last_attempt_at, stale) VALUES (1, 1000, 1000, 0)').run();

    const dms = [];
    const mockClient = {
      isDummy: false,
      channels: {
        fetch: async () => {
          const err = new Error('Unknown Channel');
          err.code = 10003;
          err.status = 404;
          throw err;
        }
      },
      users: {
        fetch: async (uid) => ({
          id: uid,
          send: async (msg) => { dms.push({ uid, msg }); }
        })
      }
    };

    const res = await postNewCodesToGuilds({
      client: mockClient,
      codes: [{ code: 'NEW1', addedAt: '2026-12-13T10:00:00Z', expiresAt: null }],
      updatedAt: '2026-12-13T10:00:00Z',
      db,
      markDirty: null,
      isEnabled: () => true,
      isActiveFn: () => true
    });

    expect(res.guildsDisabled).toBe(1);
    expect(dms).toHaveLength(1);
    expect(dms[0].uid).toBe('owner-99');

    const row = db.prepare('SELECT enabled, disabled_reason FROM guild_code_channels WHERE guild_id = ?').get('g-gone');
    expect(row).toMatchObject({ enabled: 0, disabled_reason: 'channel_gone' });
  });

  it('skips posting when source is stale or listener receives codes:new while disabled', async () => {
    db.prepare(`
      INSERT INTO guild_code_channels (guild_id, channel_id, enabled, enabled_by, enabled_at)
      VALUES ('g1', 'c1', 1, 'u1', 1000)
    `).run();
    db.prepare('INSERT INTO code_sync_state (id, last_ok_at, last_attempt_at, stale) VALUES (1, 1000, 2000, 1)').run();

    const sendSpy = vi.fn();
    const bus = new EventEmitter();
    const unbind = registerCodeDiscordListener(
      { isDummy: false, channels: { fetch: async () => ({ send: sendSpy }) } },
      { bus, db, markDirty: null, isEnabled: () => true, isActiveFn: () => true }
    );

    bus.emit('codes:new', { codes: [{ code: 'STALE1' }], updatedAt: '2026-12-13T10:00:00Z' });
    await new Promise((r) => setTimeout(r, 20));
    expect(sendSpy).not.toHaveBeenCalled();
    unbind();
  });
});
