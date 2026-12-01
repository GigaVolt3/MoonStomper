import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import net from 'net';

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
    upsertParticipant: vi.fn(),
    updateEvent: vi.fn(),
    saveCustomFieldsBatch: vi.fn(),
    deleteEvent: vi.fn(),
    getTournamentMatches: vi.fn(),
    getDiscordUsersMap: vi.fn(),
    getEvents: vi.fn(),
    getRoleAuditLogs: vi.fn(),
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
  getTournamentJudges: h.events.getTournamentJudges,
  addTournamentJudge: h.events.addTournamentJudge,
  removeTournamentJudge: h.events.removeTournamentJudge,
  updateParticipantApproval: h.events.updateParticipantApproval,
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
vi.mock('../database/mediaCache.js', () => ({}));

const JWT_SECRET = 'cross-tenant-test-secret-0123456789';
let baseUrl;
let serverModule;

// Real, non-dummy Discord client for the fresh-admin recheck. admin-a still
// has Administrator; demoted-a's 7-day token claim is stale and must fail.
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

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

beforeAll(async () => {
  const port = await getFreePort();
  process.env.JWT_SECRET = JWT_SECRET;
  process.env.DASHBOARD_PORT = String(port);
  process.env.DISCORD_TOKEN = 'test-discord-token';
  process.env.BOT_OWNER_ID = 'owner-1';
  delete process.env.PORT;
  delete process.env.SERVER_PORT;
  delete process.env.DEV_MODE;





  process.env.DISCORD_ADMIN_AUTH = 'allow-unverified';

  const module = await import('./server.js');
  serverModule = module;
  serverModule.startDashboardServer();
  serverModule.setDashboardClient(fakeClient);
  baseUrl = `http://127.0.0.1:${port}`;

  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${baseUrl}/api/dev/status`);
      if (r.ok) break;
    } catch {  }
    await new Promise(r => setTimeout(r, 100));
  }
});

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

// A server_admin whose JWT still lists guild-a, but the live Discord member is
// no longer an Administrator. Every mutating path must re-check Discord.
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

describe('demoted admin is refused on tournament management routes', () => {
  beforeEach(() => {
    h.events.getEvent.mockResolvedValue({ ...ownEvent, event_type: 'tournament' });
    h.events.getTournamentJudges.mockResolvedValue([]);
  });

  it('refuses generate-matches with a stale managedGuilds claim', async () => {
    const res = await fetch(`${baseUrl}/api/tournament/evt-own/generate-matches`, {
      method: 'POST',
      headers: bearer(demotedAdminOfGuildA())
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Unauthorized/i);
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
