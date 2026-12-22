import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../database/turso.js', () => ({
  memoryAll: vi.fn(async () => [{ guild_id: 'g-approved' }])
}));

import { getInviteUrl, resolveDiscordUser, sendOtpDM } from './discordOtp.js';

function fakeClient(overrides = {}) {
  const calls = { fetched: [], sent: [], dms: [] };
  const client = {
    isDummy: false,
    users: {
      cache: new Map(),
      async fetch(id) {
        calls.fetched.push(id);
        if (overrides.fetchError) throw overrides.fetchError;
        return overrides.user || {
          id,
          username: 'wanderer',
          globalName: 'The Wanderer',
          avatar: 'abc123',
          bot: false,
          createDM: async () => {
            calls.dms.push(id);
            return {
              send: async (content) => {
                calls.sent.push(content);
                if (overrides.sendError) throw overrides.sendError;
                return { id: 'message-1' };
              }
            };
          }
        };
      }
    },
    guilds: { cache: new Map() }
  };
  return { client, calls };
}

const OLD_ENV = { ...process.env };

beforeEach(() => {
  process.env = { ...OLD_ENV };
  delete process.env.DISCORD_TOKEN;
  delete process.env.DISCORD_INVITE_URL;
  delete process.env.DISCORD_COMMUNITY_INVITE;
});

afterEach(() => {
  process.env = { ...OLD_ENV };
});

describe('discordOtp invite URL', () => {
  it('prefers the configured invite URL and tolerates missing config', () => {
    expect(getInviteUrl()).toBe('');
    process.env.DISCORD_INVITE_URL = 'https://discord.gg/moon';
    expect(getInviteUrl()).toBe('https://discord.gg/moon');
    delete process.env.DISCORD_INVITE_URL;
    process.env.DISCORD_COMMUNITY_INVITE = 'https://discord.gg/community';
    expect(getInviteUrl()).toBe('https://discord.gg/community');
  });
});

describe('resolveDiscordUser', () => {
  it('rejects empty identifiers', async () => {
    const result = await resolveDiscordUser('   ', { client: null });
    expect(result).toMatchObject({ ok: false, code: 'INVALID_IDENTIFIER' });
  });

  it('normalizes snowflake lookups through a live client', async () => {
    const { client, calls } = fakeClient();
    const result = await resolveDiscordUser('<@100000000000000001>', { client });
    expect(result.ok).toBe(true);
    expect(result.user).toMatchObject({
      id: '100000000000000001',
      username: 'wanderer',
      globalName: 'The Wanderer'
    });
    expect(result.user.avatar).toContain('cdn.discordapp.com/avatars/100000000000000001/abc123.png');
    expect(calls.fetched).toEqual(['100000000000000001']);
  });

  it('reports unknown users when Discord says the account is gone', async () => {
    const error = Object.assign(new Error('Unknown User'), { code: 10013 });
    const { client } = fakeClient({ fetchError: error });
    const result = await resolveDiscordUser('100000000000000002', { client });
    expect(result).toMatchObject({ ok: false, code: 'UNKNOWN_USER' });
  });

  it('resolves cached usernames without a REST lookup', async () => {
    const { client } = fakeClient();
    const cachedUser = {
      id: '100000000000000003',
      username: 'MoonWalker',
      globalName: null,
      avatar: null,
      bot: false
    };
    client.users.cache = { find: (predicate) => (predicate(cachedUser) ? cachedUser : undefined) };
    const result = await resolveDiscordUser('moonwalker', { client });
    expect(result.ok).toBe(true);
    expect(result.user.username).toBe('MoonWalker');
  });

  it('reports the bot as offline when no client or token is available', async () => {
    const result = await resolveDiscordUser('100000000000000004', { client: null });
    expect(result).toMatchObject({ ok: false, code: 'BOT_OFFLINE' });
  });

  it('searches only approved guilds for usernames and caches misses', async () => {
    process.env.DISCORD_TOKEN = 'bot-token';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const link = String(url);
      if (link.includes('/guilds/g-approved/members/search')) {
        return { ok: true, json: async () => [] };
      }
      return { ok: true, json: async () => [] };
    });
    try {
      const first = await resolveDiscordUser('random_name_here', { client: null });
      expect(first).toMatchObject({ ok: false, code: 'UNKNOWN_USER' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const calledUrl = String(fetchSpy.mock.calls[0][0]);
      expect(calledUrl).toContain('/guilds/g-approved/members/search');
      expect(calledUrl).not.toContain('/users/@me/guilds');

      const second = await resolveDiscordUser('random_name_here', { client: null });
      expect(second).toMatchObject({ ok: false, code: 'UNKNOWN_USER' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('sendOtpDM', () => {
  it('sends a signup code through a live client', async () => {
    const { client, calls } = fakeClient();
    const result = await sendOtpDM({ discordUserId: '100000000000000005', code: '123456', client });
    expect(result).toEqual({ ok: true });
    expect(calls.dms).toEqual(['100000000000000005']);
    expect(calls.sent[0]).toContain('123456');
    expect(calls.sent[0]).toContain('MoonStomper');
  });

  it('uses reset wording for password reset DMs', async () => {
    const { client, calls } = fakeClient();
    const result = await sendOtpDM({
      discordUserId: '100000000000000006',
      code: '654321',
      purpose: 'password_reset',
      client
    });
    expect(result.ok).toBe(true);
    expect(calls.sent[0]).toContain('Password reset code');
    expect(calls.sent[0]).toContain('654321');
  });

  it('surfaces closed DMs with the configured invite URL', async () => {
    process.env.DISCORD_INVITE_URL = 'https://discord.gg/moon';
    const error = Object.assign(new Error('Cannot send messages'), { code: 50007 });
    const { client } = fakeClient({ sendError: error });
    const result = await sendOtpDM({ discordUserId: '100000000000000007', code: '111111', client });
    expect(result).toMatchObject({ ok: false, code: 'DM_CLOSED', inviteUrl: 'https://discord.gg/moon' });
  });

  it('reports bot offline without a client or token', async () => {
    const result = await sendOtpDM({ discordUserId: '100000000000000008', code: '222222', client: null });
    expect(result).toMatchObject({ ok: false, code: 'BOT_OFFLINE' });
  });
});
