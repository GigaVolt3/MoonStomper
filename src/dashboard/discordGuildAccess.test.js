import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDiscordGuildAccessCache, getGuildMemberPermissions } from './discordGuildAccess.js';

const GUILD_ID = 'g1';
const USER_ID = 'u1';

function jsonResponse(body, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  };
}

function guildBody() {
  return {
    id: GUILD_ID,
    owner_id: 'owner-1',
    roles: [
      { id: GUILD_ID, permissions: '0' },
      { id: 'admin-role', permissions: '8' },
      { id: 'manage-role', permissions: '32' },
    ],
  };
}

beforeEach(() => {
  clearDiscordGuildAccessCache();
});

describe('getGuildMemberPermissions', () => {
  it('computes Administrator and ManageGuild from member roles', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.endsWith(`/guilds/${GUILD_ID}/members/${USER_ID}`)) {
        return jsonResponse({ roles: ['admin-role', 'manage-role'] });
      }
      return jsonResponse(guildBody());
    });

    const result = await getGuildMemberPermissions(GUILD_ID, USER_ID, { botToken: 'token', fetchImpl });
    expect(result).toEqual({ owner: false, admin: true, manageGuild: true });
  });

  it('treats the guild owner as owner', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/members/')) return jsonResponse({ roles: [] });
      return jsonResponse(guildBody());
    });

    const result = await getGuildMemberPermissions(GUILD_ID, 'owner-1', { botToken: 'token', fetchImpl });
    expect(result).toEqual({ owner: true, admin: false, manageGuild: false });
  });

  it('returns null for a non-member', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/members/')) return jsonResponse({ message: 'Unknown Member' }, 404);
      return jsonResponse(guildBody());
    });

    const result = await getGuildMemberPermissions(GUILD_ID, USER_ID, { botToken: 'token', fetchImpl });
    expect(result).toBeNull();
  });

  it('does not call Discord without a bot token', async () => {
    const fetchImpl = vi.fn();
    const result = await getGuildMemberPermissions(GUILD_ID, USER_ID, { botToken: '', fetchImpl });
    expect(result).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('caches guild metadata between calls', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/members/')) return jsonResponse({ roles: ['admin-role'] });
      return jsonResponse(guildBody());
    });

    await getGuildMemberPermissions(GUILD_ID, USER_ID, { botToken: 'token', fetchImpl });
    await getGuildMemberPermissions(GUILD_ID, USER_ID, { botToken: 'token', fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
