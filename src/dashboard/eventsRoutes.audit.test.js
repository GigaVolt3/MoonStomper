import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestDashboard } from '../test/helpers/dashboardServer.js';

const h = vi.hoisted(() => ({
  rest: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  events: {
    getEvent: vi.fn(),
    getEventsForGuild: vi.fn(),
    getEvents: vi.fn(),
    getParticipants: vi.fn(),
    getCustomFields: vi.fn(),
    getFormResponses: vi.fn(),
    getFormResponsesForUser: vi.fn(),
    getTeams: vi.fn(),
    getTournamentMatches: vi.fn(),
    getTournamentJudges: vi.fn(),
    addTournamentJudge: vi.fn(),
    removeTournamentJudge: vi.fn(),
    getDiscordUsersMap: vi.fn(),
    getRoleAuditLogs: vi.fn(),
    getEventAuditLogs: vi.fn(),
    logRoleChange: vi.fn(),
    logEventAction: vi.fn(),
    updateParticipantApproval: vi.fn(),
    approvalBlockedReason: vi.fn(() => null),
    fillFromWaitlist: vi.fn(() => []),
    updateParticipantStatus: vi.fn(),
    upsertParticipant: vi.fn(),
    registerParticipantTx: vi.fn(),
    cancelParticipantTx: vi.fn(),
    updateEvent: vi.fn(),
    saveCustomFieldsBatch: vi.fn(),
    saveFormResponse: vi.fn(),
    createEvent: vi.fn(),
    deleteEvent: vi.fn(),
    removeParticipant: vi.fn(),
    promoteFromWaitlist: vi.fn(),
    getEventReminders: vi.fn(),
    replacePendingEventReminders: vi.fn(),
    getTemplates: vi.fn(),
    getTemplate: vi.fn(),
    saveTemplate: vi.fn(),
    updateMatchCooldown: vi.fn(),
    clearTournamentMatches: vi.fn(),
    createTournamentMatch: vi.fn(),
  },
  eventRoles: {
    getEventRoles: vi.fn(),
    saveEventRolesBatch: vi.fn(),
    getGuildRoles: vi.fn(),
    saveGuildRole: vi.fn(),
    deleteGuildRole: vi.fn(),
  },
  sync: {
    syncEventDiscordEmbed: vi.fn(() => Promise.resolve({ success: true })),
    handleAutoChannelCreation: vi.fn(() => Promise.resolve({ success: true })),
    handleAutoRoleAssignment: vi.fn(),
    generateBalanced3v3Teams: vi.fn(),
    groupFixed3v3Teams: vi.fn(),
    setAndAdvanceMatchWinner: vi.fn(async () => ({ success: true })),
    reopenOrChangeMatchWinner: vi.fn(async () => ({ success: true })),
  },
  upload: {
    resolveUploadedFile: vi.fn(),
  },
  turso: {
    memoryGet: vi.fn(),
    memoryAll: vi.fn(),
    memoryRun: vi.fn(),
    memoryBatch: vi.fn(),
    triggerAsyncTursoSync: vi.fn(),
  },
}));

vi.mock('discord.js', () => ({
  default: { ActivityType: {}, ChannelType: {} },
  ActivityType: {}, ChannelType: {},
  Routes: {
    guildEmojis: (g) => `/guilds/${g}/emojis`,
    guildEmoji: (g, e) => `/guilds/${g}/emojis/${e}`,
    guildSticker: (g, s) => `/guilds/${g}/stickers/${s}`,
  },
  REST: class MockREST {
    setToken() { return this; }
    get(...a) { return h.rest.get(...a); }
    post(...a) { return h.rest.post(...a); }
    delete(...a) { return h.rest.delete(...a); }
  }
}));

vi.mock('multer', () => {
  class MulterError extends Error {}
  const single = () => (req, res, done) => done();
  const factory = () => ({ single, diskStorage: () => ({}) });
  factory.diskStorage = () => ({});
  factory.MulterError = MulterError;
  return { default: factory, MulterError, diskStorage: () => ({}) };
});

vi.mock('../database/turso.js', () => ({
  getDbMode: () => 'sqlite', setDbMode: vi.fn(), syncDatabases: vi.fn(),
  isStandaloneTursoMode: () => false, getMemoryClient: vi.fn(() => null),
  invalidateTursoCache: vi.fn(),
  memoryGet: h.turso.memoryGet, memoryAll: h.turso.memoryAll,
  memoryRun: h.turso.memoryRun, memoryBatch: h.turso.memoryBatch,
  getSyncStatus: vi.fn(() => ({})), getFullTursoUpdateStatus: vi.fn(), getGameClient: vi.fn(),
  getMonthlyWriteCount: vi.fn(() => 0),
}));

vi.mock('../database/memoryDb.js', () => ({
  db: {
    prepare: () => ({ get: () => null, all: () => [], run: () => ({ changes: 0 }) }),
    exec: () => {}, pragma: () => {}, transaction: (fn) => (...args) => fn(...args)
  },
  triggerAsyncTursoSync: h.turso.triggerAsyncTursoSync
}));

vi.mock('../database/db.js', () => ({
  clearDbCaches: vi.fn(),
  getProfile: vi.fn((userId) => ({ user_id: userId, game_username: 'PlayerIGN' }))
}));

vi.mock('../database/eventsDb.js', () => h.events);
vi.mock('../database/eventRolesDb.js', () => h.eventRoles);
vi.mock('../services/eventSyncService.js', () => h.sync);

vi.mock('../services/botBridge.js', () => ({
  botBridge: {
    clearCaches: vi.fn(), reloadCommands: vi.fn(), reloadConfig: vi.fn(),
    sendAnnouncement: vi.fn(), syncMemberProfile: vi.fn(), updatePresence: vi.fn()
  }
}));
vi.mock('../utils/syncManager.js', () => ({
  isBotActive: vi.fn(() => false), getBotState: vi.fn(() => 'ACTIVE'),
  getBotRole: vi.fn(() => 'PRIMARY'), getLastHeartbeatTime: vi.fn(() => 0)
}));
vi.mock('../utils/instanceRegistry.js', () => ({
  getCachedPrimaryUrl: vi.fn(() => ''), getCachedStatus: vi.fn(() => 'ok'),
  getSelf: vi.fn(() => null), getClusterStatus: vi.fn(() => ({})),
  getClusterConfig: vi.fn(() => ({ instances: [] })), startClusterMonitor: vi.fn(),
  isSelfPrimary: vi.fn(() => false)
}));
vi.mock('../utils/groqChat.js', () => ({
  generateChatResponse: vi.fn(), generateChatStreamResponse: vi.fn()
}));
vi.mock('../utils/uploadUtils.js', () => ({
  ALLOWED_MEDIA_EXTS: ['png'], ALLOWED_STICKER_EXTS: ['png', 'gif'],
  allowedExtension: (name, list) => {
    const ext = String(name || '').toLowerCase().split('.').pop();
    return list.includes(ext) ? ext : null;
  },
  randomFilename: (ext) => 'test-' + Date.now() + ext,
  sanitizeName: (n, fb, max) => String(n || fb || '').trim().slice(0, max || 60) || fb || 'x',
  resolveUploadedFile: h.upload.resolveUploadedFile,
  UploadValidationError: class UploadValidationError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
  }
}));

const JWT_SECRET = 'events-routes-audit-secret-0123456789';
let baseUrl;

const fakeClient = {
  isDummy: false,
  user: { id: 'bot-1' },
  channels: {
    cache: new Map([
      ['chan-a', { id: 'chan-a', guildId: 'guild-a', isTextBased: true }],
      ['chan-b', { id: 'chan-b', guildId: 'guild-b', isTextBased: true }]
    ]),
    fetch: async (id) => {
      if (id === 'chan-a') return { id: 'chan-a', guildId: 'guild-a', isTextBased: true };
      if (id === 'chan-b') return { id: 'chan-b', guildId: 'guild-b', isTextBased: true };
      return null;
    }
  },
  guilds: {
    cache: new Map([
      ['111111111111111111', {
        id: '111111111111111111',
        members: {
          fetch: async (userId) => ({
            id: userId,
            permissions: { has: () => userId === 'admin-a' }
          })
        },
        channels: { cache: new Map() },
        roles: { cache: new Map() }
      }],
      ['guild-a', {
        id: 'guild-a',
        members: {
          fetch: async (userId) => ({
            id: userId,
            permissions: { has: () => userId === 'admin-a' }
          })
        },
        channels: { cache: new Map([['chan-a', { id: 'chan-a', name: 'gen', isTextBased: true }]]) },
        roles: { cache: new Map() }
      }],
      ['guild-b', {
        id: 'guild-b',
        members: {
          fetch: async (userId) => ({
            id: userId,
            permissions: { has: () => userId === 'admin-b' }
          })
        },
        channels: { cache: new Map([['chan-b', { id: 'chan-b', name: 'b-gen', isTextBased: true }]]) },
        roles: { cache: new Map() }
      }]
    ])
  }
};

beforeAll(async () => {
  ({ baseUrl } = await startTestDashboard({
    jwtSecret: JWT_SECRET,
    env: { DISCORD_ADMIN_AUTH: 'allow-unverified', DISCORD_TOKEN: 'test-token' },
    client: fakeClient
  }));
}, 30000);

beforeEach(() => {
  for (const fn of Object.values(h.events)) fn.mockReset();
  for (const fn of Object.values(h.eventRoles)) fn.mockReset();
  for (const fn of Object.values(h.sync)) fn.mockReset();
  h.sync.syncEventDiscordEmbed.mockResolvedValue({ success: true });
  h.sync.handleAutoChannelCreation.mockResolvedValue({ success: true });
  h.sync.setAndAdvanceMatchWinner.mockResolvedValue({ success: true });
  h.sync.reopenOrChangeMatchWinner.mockResolvedValue({ success: true });
  h.rest.get.mockReset().mockResolvedValue([]);
  h.rest.post.mockReset().mockResolvedValue({ id: 'new-emoji', name: 'ms_test', animated: false });
  h.rest.delete.mockReset().mockResolvedValue({});
  h.upload.resolveUploadedFile.mockReset();
  h.turso.memoryGet.mockReset().mockResolvedValue(null);
  h.turso.memoryAll.mockReset().mockResolvedValue([]);
  h.turso.memoryRun.mockReset().mockResolvedValue({ changes: 1 });
  h.turso.memoryBatch.mockReset().mockResolvedValue([]);
  h.events.getParticipants.mockResolvedValue([]);
  h.events.getCustomFields.mockResolvedValue([]);
  h.events.getFormResponses.mockResolvedValue([]);
  h.events.getTournamentMatches.mockResolvedValue([]);
  h.events.getTournamentJudges.mockResolvedValue([]);
  h.events.getEventsForGuild.mockResolvedValue([]);
  h.events.getRoleAuditLogs.mockResolvedValue([]);
  h.events.getEventAuditLogs.mockReturnValue([]);
  h.events.getEventReminders.mockResolvedValue([]);
  h.events.registerParticipantTx.mockReturnValue({ ok: true, status: 'accepted', approval_status: 'approved', promoted: null });
  h.events.cancelParticipantTx.mockReturnValue({ ok: true, removed: null, promoted: null });
  h.eventRoles.deleteGuildRole.mockReturnValue(1);
});

const tok = (payload) => jwt.sign(payload, JWT_SECRET);
const adminAToken = () => tok({ userId: 'admin-a', username: 'AdminA', role: 'server_admin', managedGuilds: ['guild-a', '111111111111111111'] });
const memberToken = (overrides = {}) => tok({ userId: 'member-1', username: 'Member1', role: 'user', guilds: ['guild-a'], ...overrides });

async function api(urlPath, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, body: json };
}

const baseEvent = (o = {}) => ({
  id: 'evt-1', guild_id: 'guild-a', channel_id: 'chan-a', title: 'Event',
  event_type: 'standard', status: 'published', leader_id: 'admin-a',
  start_time: Date.now() + 86400000, timestamp: Date.now() + 86400000,
  ...o
});

describe('event and tournament authorization & validation routes', () => {
  it('rejects cross-guild channel ids on event create and update', async () => {
    const createRes = await api('/api/guild/guild-a/events', {
      method: 'POST', token: adminAToken(), body: { title: 'Cross', channel_id: 'chan-b' }
    });
    expect(createRes.status).toBe(400);

    const cfgRes = await api('/api/guild/guild-a/events', {
      method: 'POST', token: adminAToken(), body: { title: 'CrossCfg', channel_config: { text: { channelId: 'chan-b' } } }
    });
    expect(cfgRes.status).toBe(400);

    h.events.getEvent.mockResolvedValue(baseEvent());
    const updRes = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminAToken(), body: { channel_id: 'chan-b' }
    });
    expect(updRes.status).toBe(400);
  });

  it('blocks cross-guild template update, guild-role delete, and cross-event skip-cooldown', async () => {
    h.events.getTemplate.mockResolvedValue({ id: 'tpl-b', guild_id: 'guild-b', name: 'Other', roles: [], layout_config: {} });
    const tplRes = await api('/api/guild/guild-a/event-templates/tpl-b', {
      method: 'PUT', token: adminAToken(), body: { name: 'Stolen' }
    });
    expect(tplRes.status).toBe(404);
    expect(h.events.saveTemplate).not.toHaveBeenCalled();

    h.eventRoles.deleteGuildRole.mockReturnValue(0);
    const delRoleRes = await api('/api/guild/guild-a/event-guild-roles/role-b', {
      method: 'DELETE', token: adminAToken()
    });
    expect(delRoleRes.status).toBe(404);
    expect(h.eventRoles.deleteGuildRole).toHaveBeenCalledWith('role-b', 'guild-a');

    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament' }));
    h.events.getTournamentMatches.mockResolvedValue([{ id: 'match-a', event_id: 'evt-1', player_ids: ['u1', 'u2'] }]);
    const coolRes = await api('/api/tournament/evt-1/skip-cooldown', {
      method: 'POST', token: adminAToken(), body: { matchId: 'match-from-other-event' }
    });
    expect(coolRes.status).toBe(404);
    expect(h.events.updateMatchCooldown).not.toHaveBeenCalled();
  });

  it('restricts emoji list to guild admins and validates emoji upload inputs', async () => {
    const listForbidden = await api('/api/emoji/list?guild_id=111111111111111111', { token: memberToken() });
    expect(listForbidden.status).toBe(403);
    expect(h.rest.get).not.toHaveBeenCalled();

    const listOk = await api('/api/emoji/list?guild_id=111111111111111111', { token: adminAToken() });
    expect(listOk.status).toBe(200);

    const badGuild = await api('/api/emoji/upload', {
      method: 'POST', token: adminAToken(), body: { guild_id: 'not-a-snowflake' }
    });
    expect(badGuild.status).toBe(400);
  });

  it('emoji upload does not delete existing Discord emoji on failure, uses gif URL for animated emoji, and cleans temp file', async () => {
    const tmpFile = path.join(os.tmpdir(), `emoji-audit-${Date.now()}.gif`);
    fs.writeFileSync(tmpFile, Buffer.from('fake-gif-data'));

    h.upload.resolveUploadedFile.mockResolvedValue({
      buffer: Buffer.from('fake-gif-data'),
      diskPath: tmpFile,
      meta: { format: 'gif' },
      originalName: 'wave.gif'
    });
    h.rest.get.mockResolvedValue([{ id: '999', name: 'ms_wave', animated: true }]);

    const res = await api('/api/emoji/upload', {
      method: 'POST', token: adminAToken(), body: { guild_id: '111111111111111111', name: 'wave' }
    });
    expect(res.status).toBe(200);
    expect(res.body.reused).toBe(true);
    expect(res.body.emoji.image_url).toBe('https://cdn.discordapp.com/emojis/999.gif');
    expect(h.rest.delete).not.toHaveBeenCalled();
    expect(fs.existsSync(tmpFile)).toBe(false);
  });

  it('registers with separate discord_username and ign and handles cancel errors via transaction helper', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    const reg = await api('/api/user-events/evt-1/register', {
      method: 'POST', token: memberToken(), body: { status: 'accepted' }
    });
    expect(reg.status).toBe(200);
    expect(h.events.registerParticipantTx).toHaveBeenCalledWith('evt-1', 'member-1', expect.objectContaining({
      username: 'PlayerIGN',
      discord_username: 'Member1',
      ign: 'PlayerIGN'
    }));

    h.events.cancelParticipantTx.mockReturnValue({ ok: false, statusCode: 400, error: 'Event is completed.' });
    const cancelRes = await api('/api/user-events/evt-1/cancel', { method: 'POST', token: memberToken() });
    expect(cancelRes.status).toBe(400);
  });

  it('saves only the answers to questions of this event, cut to a sane length', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    h.events.getCustomFields.mockResolvedValue([{ id: 'f1' }, { id: 'f2' }]);
    const reg = await api('/api/user-events/evt-1/register', {
      method: 'POST', token: memberToken(),
      body: { status: 'accepted', form_responses: { f1: 'x'.repeat(5000), other: 'not a question here' } }
    });
    expect(reg.status).toBe(200);
    expect(h.events.saveFormResponse).toHaveBeenCalledTimes(1);
    const saved = JSON.stringify(h.events.saveFormResponse.mock.calls[0]);
    expect(saved).toContain('f1');
    expect(saved).not.toContain('not a question here');
    expect(saved.length).toBeLessThan(2300);
  });

  it('refuses events that end before they start or have an unreadable start', async () => {
    const start = Date.now() + 3600000;
    const create = (body) => api('/api/guild/guild-a/events', { method: 'POST', token: adminAToken(), body: { title: 'Times', ...body } });
    const backwards = await create({ start_time: start, end_time: start - 60000 });
    expect(backwards.status).toBe(400);
    expect(backwards.body.error).toBe('The event must end after it starts.');
    expect((await create({ start_time: 'soon-ish' })).body.error).toBe('Invalid start time.');
    expect(h.events.createEvent).not.toHaveBeenCalled();

    h.events.getEvent.mockResolvedValue(baseEvent({ start_time: start, end_time: start + 7200000 }));
    const moved = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminAToken(), body: { end_time: start - 60000 } });
    expect(moved.status).toBe(400);
    expect(moved.body.error).toBe('The event must end after it starts.');
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });

  it('validates participant auto_role_id comes from event and not request body', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ auto_role_id: 'event-role-1' }));
    h.events.getParticipants.mockResolvedValue([{ user_id: 'u1', username: 'One', status: 'accepted' }]);
    const res = await api('/api/guild/guild-a/events/evt-1/participants/u1', {
      method: 'PUT', token: adminAToken(), body: { approval_status: 'approved', auto_role_id: 'admin-role-evil' }
    });
    expect(res.status).toBe(200);
    expect(h.sync.handleAutoRoleAssignment).toHaveBeenCalledWith('guild-a', 'u1', 'event-role-1', true);
  });

  it('exports CSV with ISO UTC timestamps and formula neutralization', async () => {
    const ts = Date.UTC(2026, 7, 1, 18, 0, 0);
    h.events.getEvent.mockResolvedValue(baseEvent());
    h.events.getParticipants.mockResolvedValue([{
      user_id: 'u1', username: '=cmd|calc', status: 'accepted', role_selected: '+admin', timestamp: ts
    }]);
    h.events.getCustomFields.mockResolvedValue([{ id: 'cf1', label: 'Note' }]);
    h.events.getFormResponses.mockResolvedValue([{ user_id: 'u1', field_id: 'cf1', response_value: '@SUM(A1)' }]);

    const res = await api('/api/guild/guild-a/events/evt-1/export?format=csv', { token: adminAToken() });
    expect(res.status).toBe(200);
    expect(res.text).toContain('2026-08-01T18:00:00.000Z');
    expect(res.text).toContain('"\'=cmd|calc"');
    expect(res.text).toContain('"\'+admin"');
    expect(res.text).toContain('"\'@SUM(A1)"');
  });

  it('updates tournament ETag when roster or judges change', async () => {
    h.events.getDiscordUsersMap.mockResolvedValue(new Map());
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament', updated_at: 100 }));
    h.events.getParticipants.mockResolvedValue([{ user_id: 'u1', username: 'One', status: 'accepted', checked_in: 0 }]);
    h.events.getTournamentJudges.mockResolvedValue([]);
    const r1 = await api('/api/tournament/evt-1');
    expect(r1.status).toBe(200);
    const etag1 = r1.headers.get('etag');

    h.events.getParticipants.mockResolvedValue([{ user_id: 'u1', username: 'One', status: 'accepted', checked_in: 1 }]);
    const r2 = await api('/api/tournament/evt-1', { method: 'GET' });
    expect(r2.headers.get('etag')).not.toBe(etag1);

    h.events.getTournamentJudges.mockResolvedValue(['judge-1']);
    const r3 = await api('/api/tournament/evt-1');
    expect(r3.headers.get('etag')).not.toBe(r2.headers.get('etag'));
  });

  it('rejects isAdmin non-owners on system owner endpoints', async () => {
    const fakeAdmin = memberToken({ isAdmin: true });
    expect((await api('/api/system/sync-status', { token: fakeAdmin })).status).toBe(403);
    expect((await api('/api/system/bump-cache-version', { method: 'POST', token: fakeAdmin })).status).toBe(403);
  });

  it('validates event PUT embed_color, start_time, bounds, reminder limits, and skips terminal series siblings', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ recurrence_type: 'weekly', series_id: 's1' }));
    expect((await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminAToken(), body: { embed_color: 'not-hex' }
    })).status).toBe(400);
    expect((await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminAToken(), body: { start_time: 'not-a-date' }
    })).status).toBe(400);
    expect((await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminAToken(), body: { max_lives: -1 }
    })).status).toBe(400);

    h.events.getEventsForGuild.mockResolvedValue([
      baseEvent({ id: 'evt-1', series_id: 's1', recurrence_type: 'weekly', status: 'published' }),
      baseEvent({ id: 'evt-done', series_id: 's1', recurrence_type: 'weekly', status: 'completed' }),
      baseEvent({ id: 'evt-live', series_id: 's1', recurrence_type: 'weekly', status: 'published' }),
    ]);
    const okUpd = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminAToken(), body: { title: 'New Title', apply_to: 'all' }
    });
    expect(okUpd.status).toBe(200);
    const updatedIds = h.events.updateEvent.mock.calls.map(c => c[0]);
    expect(updatedIds).toContain('evt-live');
    expect(updatedIds).not.toContain('evt-done');

    const tooMany = Array.from({ length: 21 }, (_, i) => ({ remind_at: Date.now() + 60000 + i }));
    expect((await api('/api/events/evt-1/reminders', {
      method: 'PUT', token: adminAToken(), body: { reminders: tooMany }
    })).status).toBe(400);
    expect((await api('/api/events/evt-1/reminders', {
      method: 'PUT', token: adminAToken(), body: { reminders: [{ remind_at: Date.now() - 5000 }] }
    })).status).toBe(400);
  });

  it('guards 3v3 generate-teams, confirm-roles, declare-winner, and sticker routes', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament', tournament_format: '3v3', status: 'completed' }));
    expect((await api('/api/tournament/evt-1/3v3/generate-teams', { method: 'POST', token: adminAToken() })).status).toBe(409);

    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament', tournament_format: '3v3', status: 'published' }));
    h.events.getTournamentMatches.mockResolvedValue([{ id: 'm1', player_ids: ['a', 'b'], status: 'completed', winner_id: 'a' }]);
    expect((await api('/api/tournament/evt-1/3v3/generate-teams', { method: 'POST', token: adminAToken() })).status).toBe(400);

    h.events.getParticipants.mockResolvedValue([{ user_id: '123', username: 'HealerBob', status: 'accepted', role_selected: 'Healer', is_healer: 0, role_confirmed: 0, checked_in: 0 }]);
    const confirm = await api('/api/tournament/evt-1/3v3/confirm-roles', {
      method: 'POST', token: adminAToken(), body: { participants: [{ user_id: '123', is_healer: false }] }
    });
    expect(confirm.status).toBe(200);
    expect(h.events.logRoleChange).toHaveBeenCalledWith('evt-1', '123', 'Healer', 'Non-Healer', 'AdminA');
    expect(h.events.upsertParticipant).toHaveBeenCalledWith(expect.objectContaining({ checked_in: 0 }));

    h.events.getTournamentMatches.mockResolvedValue([{ id: 'm-canc', player_ids: ['a', 'b'], status: 'cancelled' }]);
    expect((await api('/api/tournament/evt-1/declare-winner', {
      method: 'POST', token: adminAToken(), body: { matchId: 'm-canc', winnerId: 'a' }
    })).status).toBe(400);

    // Sticker scoping, auth, and URL/path guards
    h.turso.memoryAll.mockResolvedValue([]);
    const stickerList = await api('/api/stickers', { token: memberToken() });
    expect(stickerList.status).toBe(200);
    expect(String(h.turso.memoryAll.mock.calls[0][0])).toContain('WHERE guild_id IN');

    h.turso.memoryGet.mockResolvedValue({ id: 'st-1', guild_id: 'guild-a', uploaded_by: 'member-1', storage: 'disk', image_url: 'https://evil.example/x.png' });
    expect((await api('/api/stickers/st-1/file')).status).toBe(400);
    h.turso.memoryGet.mockResolvedValue({ id: 'st-2', guild_id: 'guild-a', uploaded_by: 'member-1', storage: 'disk', image_url: '../../secret.txt' });
    expect((await api('/api/stickers/st-2/file')).status).toBe(400);
    expect((await api('/api/stickers/st-2', { method: 'DELETE', token: memberToken() })).status).toBe(403);
    // A current guild admin may delete another admin's upload in their guild;
    // the uploader may too, but only while still an admin.
    expect((await api('/api/stickers/st-2', { method: 'DELETE', token: adminAToken() })).status).toBe(200);
    h.turso.memoryGet.mockResolvedValue({ id: 'st-2', guild_id: 'guild-a', uploaded_by: jwt.decode(adminAToken()).userId, storage: 'disk', image_url: '/uploads/none.png' });
    expect((await api('/api/stickers/st-2', { method: 'DELETE', token: adminAToken() })).status).toBe(200);
  });
});
