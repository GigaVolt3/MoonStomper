import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resolveUserChatChannel, __clearUserChatChannelCache } from './userChatChannel.js';

const makeClient = (impl = {}) => ({
  users: {
    fetch: vi.fn().mockResolvedValue({ createDM: vi.fn().mockResolvedValue({ id: 'dm-123' }), ...impl.user }),
    ...impl.users
  }
});

describe('resolveUserChatChannel', () => {
  beforeEach(() => __clearUserChatChannelCache());

  it('falls back without a client or for guests', async () => {
    expect(await resolveUserChatChannel(null, 'u1')).toBe('web-chat-u1');
    expect(await resolveUserChatChannel(makeClient(), 'guest_abc')).toBe('web-chat-guest_abc');
  });

  it('caches the DM channel: one Discord round-trip for N messages', async () => {
    const client = makeClient();
    const first = await resolveUserChatChannel(client, 'u1');
    const second = await resolveUserChatChannel(client, 'u1');
    expect(first).toBe('dm-123');
    expect(second).toBe('dm-123');
    expect(client.users.fetch).toHaveBeenCalledTimes(1);
  });

  it('resolves independently per user', async () => {
    const client = makeClient();
    await resolveUserChatChannel(client, 'u1');
    await resolveUserChatChannel(client, 'u2');
    expect(client.users.fetch).toHaveBeenCalledTimes(2);
  });

  it('falls back when Discord lookup fails', async () => {
    const client = { users: { fetch: vi.fn().mockRejectedValue(new Error('nope')) } };
    expect(await resolveUserChatChannel(client, 'u1')).toBe('web-chat-u1');
  });
});
