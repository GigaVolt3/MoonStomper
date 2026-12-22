import { describe, it, expect, vi, beforeEach } from 'vitest';



const h = vi.hoisted(() => ({ state: { event: null, updated: [] } }));

vi.mock('../database/eventsDb.js', () => ({
  getEvent: vi.fn(() => h.state.event),
  updateEvent: vi.fn((id, patch) => { h.state.updated.push([id, patch]); }),
  getParticipants: vi.fn(() => []),
  getCustomFields: vi.fn(() => []),
  getTemplate: vi.fn(() => null),
  getEventRoles: vi.fn(() => []),
  getRecentParticipantsForEvent: vi.fn(() => []),
  getEvents: vi.fn(() => []),
  getPendingReminders: vi.fn(() => []),
  markReminderSent: vi.fn(),
  createEvent: vi.fn(),
  createTournamentMatch: vi.fn(),
  getTournamentMatches: vi.fn(() => []),
  updateMatchWinner: vi.fn(),
  cancelTournamentMatch: vi.fn(),
  clearTournamentMatches: vi.fn(),
  clearTournamentMatchesFromRound: vi.fn(),
  clearPlacementMatches: vi.fn(),
  resetMatchWinner: vi.fn(),
  updateParticipantPlacement: vi.fn(),
  updateParticipantStatus: vi.fn(),
}));

vi.mock('../database/eventRolesDb.js', () => ({
  getEventRoles: vi.fn(() => []),
  saveEventRolesBatch: vi.fn(),
}));
vi.mock('../database/db.js', () => ({ getProfile: vi.fn(() => ({})) }));
vi.mock('../utils/emojiManager.js', () => ({
  isImageEmoji: vi.fn(() => false),
  ensureGuildEmoji: vi.fn(async () => null),
}));
vi.mock('../utils/instanceRegistry.js', () => ({
  getCachedPrimaryUrl: vi.fn(() => 'https://example.test'),
}));
vi.mock('../utils/syncManager.js', () => ({ isBotActive: vi.fn(() => true) }));

function makeClient({ existingMessage = null } = {}) {
  const send = vi.fn(async () => ({ id: 'new-message' }));
  const edit = vi.fn(async () => ({}));
  const fetchMessage = vi.fn(async () => existingMessage);
  const channel = {
    guildId: 'g1',
    isTextBased: () => true,
    send,
    messages: { fetch: fetchMessage },
  };
  const client = {
    isDummy: false,
    channels: { fetch: vi.fn(async () => channel) },
    guilds: { cache: { get: () => null } },
    users: { fetch: vi.fn(async () => null) },
  };
  return { client, send, edit, fetchMessage };
}

function baseEvent(overrides = {}) {
  return {
    id: 'evt-1',
    title: 'GVG',
    guild_id: 'g1',
    channel_id: 'c1',
    status: 'published',
    start_time: Date.now() + 86400000,
    ping_everyone: 1,
    message_id: null,
    ...overrides,
  };
}

describe('sendRecurringEventNotifications idempotency', () => {
  let mod;

  beforeEach(async () => {
    h.state.event = null;
    h.state.updated.length = 0;
    mod = await import('./eventSyncService.js');
  });

  it('posts exactly one channel message for a new session', async () => {
    h.state.event = baseEvent();
    const { client, send, fetchMessage } = makeClient();

    await mod.sendRecurringEventNotifications(client, h.state.event);

    expect(send).toHaveBeenCalledTimes(1);
    expect(fetchMessage).not.toHaveBeenCalled();
    expect(h.state.updated).toContainEqual(['evt-1', { message_id: 'new-message' }]);


    expect(send.mock.calls[0][0].content.startsWith('@everyone ')).toBe(true);
    expect(send.mock.calls[0][0].allowedMentions).toEqual({ parse: ['everyone'] });
  });

  it('edits the existing announcement instead of posting a second copy', async () => {
    h.state.event = baseEvent({ message_id: 'old-message' });
    const edit = vi.fn(async () => ({}));
    const { client, send, fetchMessage } = makeClient({
      existingMessage: { id: 'old-message', edit },
    });

    await mod.sendRecurringEventNotifications(client, h.state.event);

    expect(fetchMessage).toHaveBeenCalledWith('old-message');
    expect(edit).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(h.state.updated).toEqual([]);
  });

  it('re-posts when the stored message no longer exists', async () => {
    h.state.event = baseEvent({ message_id: 'deleted-message' });
    const { client, send, fetchMessage } = makeClient({ existingMessage: null });

    await mod.sendRecurringEventNotifications(client, h.state.event);

    expect(fetchMessage).toHaveBeenCalledWith('deleted-message');
    expect(send).toHaveBeenCalledTimes(1);
    expect(h.state.updated).toContainEqual(['evt-1', { message_id: 'new-message' }]);
  });

  it('announceEventDiscord posts a fresh embed even when an old message exists', async () => {
    h.state.event = baseEvent({ message_id: 'old-message' });
    const { client, send, fetchMessage } = makeClient();
    const res = await mod.announceEventDiscord(client, 'evt-1');
    expect(res).toEqual({ ok: true, messageId: 'new-message' });
    expect(fetchMessage).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].content).toBe('@everyone');
    expect(send.mock.calls[0][0].allowedMentions).toEqual({ parse: ['everyone'] });
    expect(send.mock.calls[0][0].embeds.length).toBe(1);
    expect(h.state.updated).toContainEqual(['evt-1', { message_id: 'new-message' }]);
  });

  it('announceEventDiscord rejects events without an announcement channel', async () => {
    h.state.event = baseEvent({ channel_id: '' });
    const { client, send } = makeClient();
    const res = await mod.announceEventDiscord(client, 'evt-1');
    expect(res.ok).toBe(false);
    expect(String(res.error)).toContain('channel');
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps organizer buttons off the public tournament announcement', async () => {
    h.state.event = baseEvent({ event_type: 'tournament', tournament_format: '3v3' });
    const components = await mod.buildEventComponents('evt-1', null);
    const rows = components.map((row) => row.toJSON());
    expect(rows.length).toBe(1);
    const labels = rows.flatMap((row) => row.components.map((c) => c.label));
    expect(labels).toEqual(['Register Tournament', 'Leave Tournament', 'Match History / Bracket']);
    const customIds = rows.flatMap((row) => row.components.map((c) => c.custom_id || ''));
    expect(customIds.some((id) => id.includes('event_tournament_'))).toBe(false);
  });

  it('excludes pending-approval entries from a gated giveaway embed', async () => {
    const eventsDb = await import('../database/eventsDb.js');
    eventsDb.getParticipants.mockReturnValue([
      { user_id: '11111111111111111', status: 'accepted', approval_status: 'approved' },
      { user_id: '22222222222222222', status: 'accepted', approval_status: 'pending' },
    ]);
    try {
      h.state.event = baseEvent({ event_type: 'giveaway', require_approval: 1 });
      const embed = await mod.buildEventEmbed('evt-1', null);
      const field = embed.data.fields.find((f) => f.name.startsWith('Registered Entries'));
      expect(field.name).toBe('Registered Entries (1)');
      expect(field.value).not.toContain('22222222222222222');
    } finally {
      eventsDb.getParticipants.mockReturnValue([]);
    }
  });

  it('uses the durable DB marker when the caller has a stale null snapshot', async () => {
    h.state.event = baseEvent({ message_id: 'saved-message' });
    const edit = vi.fn(async () => ({}));
    const { client, send } = makeClient({ existingMessage: { id: 'saved-message', edit } });
    const staleSnapshot = baseEvent({ message_id: null });

    await mod.sendRecurringEventNotifications(client, staleSnapshot);

    expect(edit).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });
});
