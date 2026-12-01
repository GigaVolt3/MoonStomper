import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import {
  isBotOwner,
  authorizeGuildAccess,
  authorizeChannelAccess,
  getConfiguredOwnerId
} from './betaAuth.js';

describe('betaAuth - Centralized Authorization Policy', () => {
  const OWNER_ID = getConfiguredOwnerId();

  function createMockChannel({
    id = 'chan_1',
    name = 'general',
    type = ChannelType.GuildText,
    isThread = false,
    botPerms = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages],
    memberPerms = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages]
  } = {}) {
    return {
      id,
      name,
      type,
      isThread: () => isThread,
      permissionsFor: vi.fn((target) => {
        const perms = target.isBot ? botPerms : memberPerms;
        return {
          has: vi.fn((needed) => {
            const arr = Array.isArray(needed) ? needed : [needed];
            return arr.every((p) => perms.includes(p));
          })
        };
      })
    };
  }

  function createMockGuild({
    id = 'guild_1',
    name = 'Test Guild',
    ownerId = 'guild_owner_123',
    members = new Map(),
    channels = new Map(),
    botId = 'bot_999'
  } = {}) {
    const botUser = { id: botId, isBot: true };
    const botMember = { id: botId, user: botUser, isBot: true };
    if (!members.has(botId)) members.set(botId, botMember);

    const guild = {
      id,
      name,
      ownerId,
      members: {
        cache: members,
        me: botMember,
        fetch: vi.fn(async (uid) => members.get(uid) || null)
      },
      channels: {
        cache: channels,
        fetch: vi.fn(async (cid) => channels.get(cid) || null)
      }
    };
    return { guild, botMember };
  }

  it('correctly identifies the configured bot owner', () => {
    expect(isBotOwner(OWNER_ID, 'user')).toBe(true);
    expect(isBotOwner('random_user', 'owner')).toBe(true);
    expect(isBotOwner('random_user', 'user')).toBe(false);
  });

  describe('authorizeGuildAccess', () => {
    it('rejects missing guild ID', async () => {
      const auth = await authorizeGuildAccess({}, '', { userId: 'u1' });
      expect(auth.ok).toBe(false);
      expect(auth.status).toBe(400);
    });

    it('rejects when bot is not in guild (guild not found)', async () => {
      const client = { guilds: { cache: new Map(), fetch: vi.fn().mockResolvedValue(null) } };
      const auth = await authorizeGuildAccess(client, 'unknown_guild', { userId: 'u1' });
      expect(auth.ok).toBe(false);
      expect(auth.status).toBe(404);
      expect(auth.error).toMatch(/not found/i);
    });

    it('allows bot owner without personal guild membership', async () => {
      const { guild } = createMockGuild({ id: 'g1' });
      const client = { guilds: { cache: new Map([['g1', guild]]) } };

      const auth = await authorizeGuildAccess(client, 'g1', { userId: OWNER_ID, role: 'owner' });
      expect(auth.ok).toBe(true);
      expect(auth.isOwner).toBe(true);
      expect(auth.isAdmin).toBe(true);
      expect(auth.hasPersonalMembership).toBe(false);
      expect(auth.member).toBe(guild.members.me);
    });

    it('identifies Discord guild owner', async () => {
      const members = new Map();
      members.set('guild_owner_123', {
        id: 'guild_owner_123',
        permissions: { has: () => false },
        isBot: false
      });
      const { guild } = createMockGuild({ id: 'g1', ownerId: 'guild_owner_123', members });
      const client = { guilds: { cache: new Map([['g1', guild]]) } };

      const auth = await authorizeGuildAccess(client, 'g1', { userId: 'guild_owner_123', role: 'user' });
      expect(auth.ok).toBe(true);
      expect(auth.isOwner).toBe(false);
      expect(auth.isGuildOwner).toBe(true);
      expect(auth.isAdmin).toBe(true);
    });

    it('identifies Discord administrator', async () => {
      const members = new Map();
      members.set('admin_user', {
        id: 'admin_user',
        permissions: { has: (p) => p === PermissionFlagsBits.Administrator },
        isBot: false
      });
      const { guild } = createMockGuild({ id: 'g1', ownerId: 'other_owner', members });
      const client = { guilds: { cache: new Map([['g1', guild]]) } };

      const auth = await authorizeGuildAccess(client, 'g1', { userId: 'admin_user', role: 'user' });
      expect(auth.ok).toBe(true);
      expect(auth.isOwner).toBe(false);
      expect(auth.isGuildOwner).toBe(false);
      expect(auth.isAdmin).toBe(true);
    });

    it('identifies ordinary guild member', async () => {
      const members = new Map();
      members.set('member_user', {
        id: 'member_user',
        permissions: { has: () => false },
        isBot: false
      });
      const { guild } = createMockGuild({ id: 'g1', ownerId: 'other_owner', members });
      const client = { guilds: { cache: new Map([['g1', guild]]) } };

      const auth = await authorizeGuildAccess(client, 'g1', { userId: 'member_user', role: 'user' });
      expect(auth.ok).toBe(true);
      expect(auth.isOwner).toBe(false);
      expect(auth.isGuildOwner).toBe(false);
      expect(auth.isAdmin).toBe(false);
      expect(auth.hasPersonalMembership).toBe(true);
    });

    it('rejects non-members who are not bot owners', async () => {
      const { guild } = createMockGuild({ id: 'g1', ownerId: 'other_owner' });
      const client = { guilds: { cache: new Map([['g1', guild]]) } };

      const auth = await authorizeGuildAccess(client, 'g1', { userId: 'outsider', role: 'user' });
      expect(auth.ok).toBe(false);
      expect(auth.status).toBe(403);
      expect(auth.error).toMatch(/not a member/i);
    });
  });

  describe('authorizeChannelAccess', () => {
    it('rejects invalid or non-text channels', async () => {
      const voiceChan = createMockChannel({ id: 'v1', type: ChannelType.GuildVoice });
      const channels = new Map([['v1', voiceChan]]);
      const { guild } = createMockGuild({ channels });
      const guildAuth = { ok: true, guild, member: guild.members.me, bot: guild.members.me, isOwner: true };

      const auth = await authorizeChannelAccess(guildAuth, 'v1');
      expect(auth.ok).toBe(false);
      expect(auth.status).toBe(400);
      expect(auth.error).toMatch(/not an eligible text channel/i);
    });

    it('rejects when bot lacks channel read permissions', async () => {
      const chan = createMockChannel({ id: 'c1', botPerms: [] });
      const channels = new Map([['c1', chan]]);
      const { guild } = createMockGuild({ channels });
      const guildAuth = { ok: true, guild, member: guild.members.me, bot: guild.members.me, isOwner: true };

      const auth = await authorizeChannelAccess(guildAuth, 'c1');
      expect(auth.ok).toBe(false);
      expect(auth.status).toBe(403);
      expect(auth.error).toMatch(/Bot lacks read permissions/i);
    });

    it('allows bot owner to read any channel visible to the bot', async () => {
      const chan = createMockChannel({
        id: 'secret_chan',
        botPerms: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages],
        memberPerms: []
      });
      const channels = new Map([['secret_chan', chan]]);
      const { guild } = createMockGuild({ channels });
      const guildAuth = { ok: true, guild, member: guild.members.me, bot: guild.members.me, isOwner: true, isAdmin: true };

      const auth = await authorizeChannelAccess(guildAuth, 'secret_chan');
      expect(auth.ok).toBe(true);
      expect(auth.canSend).toBe(true);
    });

    it('restricts ordinary members when lacking channel permissions', async () => {
      const chan = createMockChannel({
        id: 'mod_only',
        botPerms: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages],
        memberPerms: []
      });
      const channels = new Map([['mod_only', chan]]);
      const { guild } = createMockGuild({ channels });
      const member = { id: 'ordinary_member', isBot: false };
      const guildAuth = { ok: true, guild, member, bot: guild.members.me, isOwner: false, isGuildOwner: false, isAdmin: false };

      const auth = await authorizeChannelAccess(guildAuth, 'mod_only');
      expect(auth.ok).toBe(false);
      expect(auth.status).toBe(403);
      expect(auth.error).toMatch(/permission to view this channel/i);
    });

    it('handles send permissions check properly', async () => {
      const chan = createMockChannel({
        id: 'announcements',
        botPerms: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
        memberPerms: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]
      });
      const channels = new Map([['announcements', chan]]);
      const { guild } = createMockGuild({ channels });
      const member = { id: 'ordinary_member', isBot: false };
      const guildAuth = { ok: true, guild, member, bot: guild.members.me, isOwner: false, isGuildOwner: false, isAdmin: false };


      const readAuth = await authorizeChannelAccess(guildAuth, 'announcements', { checkSend: false });
      expect(readAuth.ok).toBe(true);
      expect(readAuth.canSend).toBe(false);


      const sendAuth = await authorizeChannelAccess(guildAuth, 'announcements', { checkSend: true });
      expect(sendAuth.ok).toBe(false);
      expect(sendAuth.status).toBe(403);
    });
  });
});
