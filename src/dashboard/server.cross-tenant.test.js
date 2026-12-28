import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { startTestDashboard } from '../test/helpers/dashboardServer.js';

const h = vi.hoisted(() => ({
  events: {
    getEvent: vi.fn(),
    getEventsForGuild: vi.fn(),
    getParticipants: vi.fn(),
    getCustomFields: vi.fn(),
    getFormResponses: vi.fn(),
    getTeams: vi.fn(),
    getTournamentJudges: vi.fn(),
    addTournamentJudge: vi.fn(),
    removeTournamentJudge: vi.fn(),
    updateParticipantApproval: vi.fn(),
    approvalBlockedReason: vi.fn(() => null),
    fillFromWaitlist: vi.fn(() => []),
    upsertParticipant: vi.fn(),
    updateEvent: vi.fn(),
    saveCustomFieldsBatch: vi.fn(),
    deleteEvent: vi.fn(),
    getTournamentMatches: vi.fn(),
    getDiscordUsersMap: vi.fn(),
    getEvents: vi.fn(),
    getRoleAuditLogs: vi.fn(),
    getEventAuditLogs: vi.fn(),
    logEventAction: vi.fn(),
  },
  eventRoles: {
    getEventRoles: vi.fn(),
    saveEventRolesBatch: vi.fn(),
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
  ActivityType: {}, ChannelType: {}, Routes: {},
  REST: class MockREST { setToken() { return this; } get() { return []; } post() { return {}; } delete() { return {}; } }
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
  getSyncStatus: vi.fn(() => ({})), getFullTursoUpdateStatus: vi.fn(), getGameClient: vi.fn()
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
  getProfile: vi.fn((userId) => ({ user_id: userId, game_username: 'TesterIGN' }))
}));

vi.mock('../database/eventsDb.js', () => ({
  getEvent: h.events.getEvent,
  getEventsForGuild: h.events.getEventsForGuild,
  getParticipants: h.events.getParticipants,
  getCustomFields: h.events.getCustomFields,
  getFormResponses: h.events.getFormResponses,
  getTeams: h.events.getTeams,
  getTournamentMatches: h.events.getTournamentMatches,
  getDiscordUsersMap: h.events.getDiscordUsersMap,
  getEvents: h.events.getEvents,
  getRoleAuditLogs: h.events.getRoleAuditLogs,
  getEventAuditLogs: h.events.getEventAuditLogs,
  logEventAction: h.events.logEventAction,
  getTournamentJudges: h.events.getTournamentJudges,
  addTournamentJudge: h.events.addTournamentJudge,
  removeTournamentJudge: h.events.removeTournamentJudge,
  updateParticipantApproval: h.events.updateParticipantApproval,
  approvalBlockedReason: h.events.approvalBlockedReason,
  fillFromWaitlist: h.events.fillFromWaitlist,
  upsertParticipant: h.events.upsertParticipant,
  updateEvent: h.events.updateEvent,
  saveCustomFieldsBatch: h.events.saveCustomFieldsBatch,
  deleteEvent: h.events.deleteEvent,
}));

vi.mock('../database/eventRolesDb.js', () => ({
  getEventRoles: h.eventRoles.getEventRoles,
  saveEventRolesBatch: h.eventRoles.saveEventRolesBatch,
}));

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
vi.mock('../services/eventSyncService.js', () => ({
  syncEventDiscordEmbed: vi.fn(() => Promise.resolve({ success: true })),
  endTournament: vi.fn(async () => ({ success: true, podium: [] })),
  drawGiveawayWinners: vi.fn(async () => ({ success: true, winners: [{ user_id: 'entry-1', username: 'Entry One' }] })),
  generateInitialTournamentMatches: vi.fn(async () => ({ success: true })),
  handleAutoRoleAssignment: vi.fn()
}));
vi.mock('../utils/groqChat.js', () => ({
  generateChatResponse: vi.fn(), generateChatStreamResponse: vi.fn()
}));
vi.mock('../utils/uploadUtils.js', () => ({
  ALLOWED_MEDIA_EXTS: ['png'], ALLOWED_STICKER_EXTS: ['png'],
  allowedExtension: (name, list) => {
    const ext = String(name || '').toLowerCase().split('.').pop();
    return list.includes(ext) ? ext : null;
  },
  randomFilename: (ext) => 'test-' + Date.now() + ext,
  sanitizeName: (n, fb, max) => String(n || fb || '').trim().slice(0, max || 60) || fb || 'x',
  resolveUploadedFile: vi.fn(),
  UploadValidationError: class UploadValidationError extends Error {
    constructor(message, status = 400) { super(message); this.status = status; }
  }
}));

const JWT_SECRET = 'cross-tenant-test-secret-0123456789';
let baseUrl;
let serverModule;

const fakeClient = {
  isDummy: false,
  user: { id: 'bot-1' },
  guilds: {
    cache: new Map([
      ['guild-a', {
        id: 'guild-a',
        members: {
          fetch: async (userId) => ({
            id: userId,
            permissions: { has: () => String(userId) !== 'demoted-a' }
          })
        }
      }]
    ])
  }
};

beforeAll(async () => {
  ({ baseUrl } = await startTestDashboard({
    jwtSecret: JWT_SECRET,
    env: { DISCORD_ADMIN_AUTH: 'allow-unverified' },
    client: fakeClient
  }));
}, 30000);


beforeEach(() => {
  h.turso.memoryGet.mockReset().mockResolvedValue(undefined);
  h.turso.memoryAll.mockReset().mockResolvedValue([]);
  h.turso.memoryRun.mockReset().mockResolvedValue(undefined);
  h.turso.memoryBatch.mockReset().mockResolvedValue({ success: true });
  h.turso.triggerAsyncTursoSync.mockReset();

  h.events.getEvent.mockReset().mockResolvedValue(null);
  h.events.getEventsForGuild.mockReset().mockResolvedValue([]);
  h.events.getParticipants.mockReset().mockResolvedValue([]);
  h.events.getCustomFields.mockReset().mockResolvedValue([]);
  h.events.getFormResponses.mockReset().mockResolvedValue([]);
  h.events.getTeams.mockReset().mockResolvedValue([]);
  h.events.getTournamentMatches.mockReset().mockResolvedValue([]);
  h.events.getDiscordUsersMap.mockReset().mockResolvedValue(new Map());
  h.events.getEvents.mockReset().mockResolvedValue([]);
  h.events.getRoleAuditLogs.mockReset().mockResolvedValue([]);
  h.events.getEventAuditLogs.mockReset().mockReturnValue([]);
  h.events.logEventAction.mockReset();
  h.events.getTournamentJudges.mockReset().mockResolvedValue([]);
  h.events.addTournamentJudge.mockReset().mockResolvedValue(undefined);
  h.events.removeTournamentJudge.mockReset().mockResolvedValue(undefined);
  h.events.updateParticipantApproval.mockReset().mockResolvedValue(undefined);
  h.events.upsertParticipant.mockReset().mockResolvedValue(undefined);
  h.events.updateEvent.mockReset().mockResolvedValue(undefined);
  h.events.deleteEvent.mockReset().mockResolvedValue(undefined);
  h.eventRoles.getEventRoles.mockReset().mockResolvedValue([]);
  h.eventRoles.saveEventRolesBatch.mockReset().mockResolvedValue(undefined);
});

const bearer = (token) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
const signUser = (payload) => jwt.sign(payload, JWT_SECRET);

const adminOfGuildA = () => signUser({
  userId: 'admin-a', username: 'AdminA', role: 'server_admin',
  managedGuilds: ['guild-a'], sharedGuilds: []
});

const ownerToken = () => signUser({
  userId: 'owner-1', username: 'Owner', role: 'owner',
  managedGuilds: [], sharedGuilds: []
});

const demotedAdminOfGuildA = () => signUser({
  userId: 'demoted-a', username: 'Demoted', role: 'server_admin',
  managedGuilds: ['guild-a'], sharedGuilds: []
});


const foreignEvent = {
  id: 'evt-foreign', guild_id: 'guild-b', channel_id: 'chan-b',
  title: 'Guild B Secret Event', status: 'published',
  timestamp: Date.now() + 86400000, start_time: Date.now() + 86400000,
  leader_id: 'owner-b', message_id: 'msg-b'
};

const ownEvent = { ...foreignEvent, id: 'evt-own', guild_id: 'guild-a' };

describe('cross-tenant event authorization', () => {
  it('hides another guild\'s event from a guild admin (404, no data leak)', async () => {
    h.events.getEvent.mockResolvedValue(foreignEvent);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-foreign`, {
      headers: bearer(adminOfGuildA())
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain('Guild B Secret Event');

    expect(h.events.getParticipants).not.toHaveBeenCalled();
    expect(h.events.getFormResponses).not.toHaveBeenCalled();
  });

  it('serves the event to an admin of the guild that actually owns it', async () => {
    h.events.getEvent.mockResolvedValue(ownEvent);
    h.events.getParticipants.mockResolvedValue([{ user_id: 'u1', status: 'accepted' }]);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-own`, {
      headers: bearer(adminOfGuildA())
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.event.id).toBe('evt-own');
  });

  it('refuses to write another guild\'s event roles', async () => {
    h.events.getEvent.mockResolvedValue(foreignEvent);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-foreign/roles`, {
      method: 'PUT',
      headers: bearer(adminOfGuildA()),
      body: JSON.stringify({ roles: [{ name: 'Healer', emoji: '🩹' }] })
    });
    expect(res.status).toBe(404);
    expect(h.eventRoles.saveEventRolesBatch).not.toHaveBeenCalled();
  });

  it('refuses to delete another guild\'s event', async () => {
    h.events.getEvent.mockResolvedValue(foreignEvent);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-foreign`, {
      method: 'DELETE',
      headers: bearer(adminOfGuildA())
    });
    expect(res.status).toBe(404);
    expect(h.events.deleteEvent).not.toHaveBeenCalled();
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });

  it('refuses to approve participants of another guild\'s event', async () => {
    h.events.getEvent.mockResolvedValue(foreignEvent);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-foreign/participants/u9`, {
      method: 'PUT',
      headers: bearer(adminOfGuildA()),
      body: JSON.stringify({ approval_status: 'approved' })
    });
    expect(res.status).toBe(404);
    expect(h.events.updateParticipantApproval).not.toHaveBeenCalled();
    expect(h.events.upsertParticipant).not.toHaveBeenCalled();
  });

  it('refuses to appoint judges of another guild\'s event', async () => {
    h.events.getEvent.mockResolvedValue(foreignEvent);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-foreign/judges`, {
      method: 'POST',
      headers: bearer(adminOfGuildA()),
      body: JSON.stringify({ userId: '123456789012345678' })
    });
    expect(res.status).toBe(404);
    expect(h.events.addTournamentJudge).not.toHaveBeenCalled();
  });

  it('refuses to export another guild\'s roster', async () => {
    h.events.getEvent.mockResolvedValue(foreignEvent);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-foreign/export`, {
      headers: bearer(adminOfGuildA())
    });
    expect(res.status).toBe(404);
    expect(h.events.getParticipants).not.toHaveBeenCalled();
  });

  it('still lets the bot owner manage any event (owner is not tenant-scoped)', async () => {
    h.events.getEvent.mockResolvedValue(foreignEvent);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-foreign/roles`, {
      method: 'PUT',
      headers: bearer(ownerToken()),
      body: JSON.stringify({ roles: [] })
    });
    expect(res.status).toBe(200);
    expect(h.eventRoles.saveEventRolesBatch).toHaveBeenCalledTimes(1);
  });
});





describe('viewer fields on public pages', () => {
  const adminOfGuildB = () => signUser({
    userId: 'admin-b', username: 'AdminB', role: 'server_admin', managedGuilds: ['guild-b'], sharedGuilds: []
  });
  const member = (userId = 'member-1') => signUser({
    userId, username: 'Member', role: 'user', managedGuilds: ['guild-a'], sharedGuilds: ['guild-a']
  });
  const get = async (path, token) => {
    const res = await fetch(`${baseUrl}${path}`, token ? { headers: bearer(token) } : {});
    return { res, body: await res.json() };
  };

  it('offers the Manage link on a roster only to admins of that server', async () => {
    h.events.getEvent.mockResolvedValue(ownEvent);
    const path = '/api/events/evt-own/roster';
    expect((await get(path)).body.canManage).toBe(false);
    expect((await get(path, member())).body.canManage).toBe(false);
    expect((await get(path, adminOfGuildB())).body.canManage).toBe(false);
    expect((await get(path, 'not-a-token')).body.canManage).toBe(false);
    expect((await get(path, adminOfGuildA())).body.canManage).toBe(true);
    const owner = await get(path, ownerToken());
    expect(owner.body.canManage).toBe(true);
    expect(owner.res.headers.get('cache-control')).toContain('no-store');
  });

  it('marks the viewer own sign-up in the tournament list', async () => {
    h.events.getEvents.mockResolvedValue([{ ...ownEvent, event_type: 'tournament' }]);
    h.events.getParticipants.mockResolvedValue([
      { user_id: 'member-1', username: 'Member', status: 'accepted', note: 'private note' }
    ]);
    const mine = await get('/api/tournaments', member());
    expect(mine.body[0].my_registration).toEqual({ status: 'accepted', approval_status: 'approved' });
    const other = await get('/api/tournaments', member('member-2'));
    expect(other.body[0].my_registration).toBeNull();
    expect(JSON.stringify(other.body)).not.toContain('private note');
  });

  it('tells a tournament viewer about their own sign-up and the closing time only', async () => {
    const regClose = Date.now() + 3600000;
    h.events.getEvent.mockResolvedValue({ ...ownEvent, event_type: 'tournament', reg_close_time: regClose });
    h.events.getParticipants.mockResolvedValue([
      { user_id: 'member-1', username: 'Member', status: 'accepted', note: 'private note' }
    ]);
    const path = '/api/tournament/evt-own';
    const mine = await get(path, member());
    expect(mine.body.my_registration).toEqual({ status: 'accepted', approval_status: 'approved' });
    expect(mine.body.event.reg_close_time).toBe(regClose);
    const other = await get(path, member('member-2'));
    expect(other.body.my_registration).toBeNull();
    const guest = await get(path);
    expect(guest.body.my_registration).toBeNull();
    expect(JSON.stringify(guest.body)).not.toContain('private note');
    expect(new Set([mine, other, guest].map((r) => r.res.headers.get('etag'))).size).toBe(3);
  });
});

describe('owner role claim validation', () => {
  it('rejects an owner role claimed by a user who is not the bot owner', async () => {
    const forged = signUser({
      userId: 'not-the-owner', username: 'Impostor', role: 'owner',
      managedGuilds: [], sharedGuilds: []
    });
    const res = await fetch(`${baseUrl}/api/owner/keys`, { headers: bearer(forged) });
    expect(res.status).toBe(401);
  });

  it('accepts the real bot owner', async () => {
    const res = await fetch(`${baseUrl}/api/owner/keys`, { headers: bearer(ownerToken()) });
    expect(res.status).not.toBe(401);
  });
});

describe('demoted admin is refused on fresh Discord check', () => {
  it('refuses PUT /api/guild/:guildId/events/:eventId with a stale managedGuilds claim', async () => {
    h.events.getEvent.mockResolvedValue(ownEvent);
    const res = await fetch(`${baseUrl}/api/guild/guild-a/events/evt-own`, {
      method: 'PUT',
      headers: bearer(demotedAdminOfGuildA()),
      body: JSON.stringify({ title: 'Hijacked by a stale claim' })
    });
    expect(res.status).toBe(403);
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });
});

describe('demoted admin is refused on tournament management routes', () => {  beforeEach(() => {
    h.events.getEvent.mockResolvedValue({ ...ownEvent, event_type: 'tournament' });
    h.events.getTournamentJudges.mockResolvedValue([]);
  });

  it('refuses generate-matches with a stale managedGuilds claim', async () => {
    const res = await fetch(`${baseUrl}/api/tournament/evt-own/generate-matches`, {
      method: 'POST',
      headers: bearer(demotedAdminOfGuildA())
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/do not have permission/i);
  });

  it('refuses end with a stale managedGuilds claim', async () => {
    const res = await fetch(`${baseUrl}/api/tournament/evt-own/end`, {
      method: 'POST',
      headers: bearer(demotedAdminOfGuildA())
    });
    expect(res.status).toBe(403);
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });

  it('refuses to appoint judges with a stale managedGuilds claim', async () => {
    const res = await fetch(`${baseUrl}/api/tournament/evt-own/judges`, {
      method: 'POST',
      headers: { ...bearer(demotedAdminOfGuildA()), 'content-type': 'application/json' },
      body: JSON.stringify({ targetUserId: '999888777666555444' })
    });
    expect(res.status).toBe(403);
    expect(h.events.addTournamentJudge).not.toHaveBeenCalled();
  });

  it('refuses to remove judges with a stale managedGuilds claim', async () => {
    const res = await fetch(`${baseUrl}/api/tournament/evt-own/judges/judge-1`, {
      method: 'DELETE',
      headers: bearer(demotedAdminOfGuildA())
    });
    expect(res.status).toBe(403);
    expect(h.events.removeTournamentJudge).not.toHaveBeenCalled();
  });

  it('marks canManage=false on GET /api/tournament/:eventId for a demoted admin', async () => {
    h.events.getTournamentMatches.mockResolvedValue([]);
    const res = await fetch(`${baseUrl}/api/tournament/evt-own`, {
      headers: bearer(demotedAdminOfGuildA())
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.canManage).toBe(false);
    expect(body.audit_logs).toEqual([]);
    expect(body.action_logs).toEqual([]);
  });

  it('still lets a live guild admin appoint judges (fresh check passes)', async () => {
    const res = await fetch(`${baseUrl}/api/tournament/evt-own/judges`, {
      method: 'POST',
      headers: { ...bearer(adminOfGuildA()), 'content-type': 'application/json' },
      body: JSON.stringify({ targetUserId: '999888777666555444' })
    });
    expect(res.status).toBe(200);
    expect(h.events.addTournamentJudge).toHaveBeenCalledWith('evt-own', '999888777666555444', 'admin-a');
  });
});

describe('giveaway draw endpoint authorization (ORG-1)', () => {
  const giveaway = {
    ...ownEvent,
    id: 'evt-giveaway',
    event_type: 'giveaway',
    leader_id: 'creator-1',
    winner_count: 2
  };
  const creatorToken = () => signUser({
    userId: 'creator-1', username: 'Creator', role: 'user',
    managedGuilds: [], sharedGuilds: []
  });
  const memberToken = () => signUser({
    userId: 'member-1', username: 'Member', role: 'user',
    managedGuilds: [], sharedGuilds: []
  });
  const draw = (headers) => fetch(`${baseUrl}/api/events/evt-giveaway/giveaway/draw`, {
    method: 'POST',
    headers
  });

  it('lets the giveaway creator draw winners', async () => {
    h.events.getEvent.mockResolvedValue(giveaway);
    const res = await draw(bearer(creatorToken()));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.winners[0].username).toBe('Entry One');
    expect(h.events.logEventAction).toHaveBeenCalledWith(
      'evt-giveaway',
      expect.objectContaining({ id: 'creator-1' }),
      'giveaway_draw',
      expect.stringContaining('1 winner')
    );
  });

  it('lets a live admin of the owning guild draw winners', async () => {
    h.events.getEvent.mockResolvedValue(giveaway);
    const res = await draw(bearer(adminOfGuildA()));
    expect(res.status).toBe(200);
  });

  it('refuses a signed-in member who does not own the giveaway', async () => {
    h.events.getEvent.mockResolvedValue(giveaway);
    const res = await draw(bearer(memberToken()));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toMatch(/creator or server admins/i);
  });

  it('requires a signed-in user', async () => {
    h.events.getEvent.mockResolvedValue(giveaway);
    const res = await draw({});
    expect(res.status).toBe(401);
  });

  it('rejects non-giveaway events without drawing', async () => {
    h.events.getEvent.mockResolvedValue({ ...giveaway, event_type: 'standard' });
    const res = await draw(bearer(creatorToken()));
    expect(res.status).toBe(400);
  });

  it('surfaces an empty draw as a 400', async () => {
    const svc = await import('../services/eventSyncService.js');
    svc.drawGiveawayWinners.mockResolvedValueOnce({ success: false, error: 'No entries to draw from.' });
    h.events.getEvent.mockResolvedValue(giveaway);
    const res = await draw(bearer(creatorToken()));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/no entries/i);
  });
});
