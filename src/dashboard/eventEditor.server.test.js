import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { startTestDashboard } from '../test/helpers/dashboardServer.js';
import * as eventSyncService from '../services/eventSyncService.js';

const h = vi.hoisted(() => ({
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
    logEventAction: vi.fn(),
    updateParticipantApproval: vi.fn(),
    approvalBlockedReason: vi.fn(() => null),
    fillFromWaitlist: vi.fn(() => []),
    upsertParticipant: vi.fn(),
    updateEvent: vi.fn(),
    saveCustomFieldsBatch: vi.fn(),
    saveFormResponse: vi.fn(),
    createEvent: vi.fn(),
    deleteEvent: vi.fn(),
    removeParticipant: vi.fn(),
    registerParticipantTx: vi.fn(),
    cancelParticipantTx: vi.fn(),
    promoteFromWaitlist: vi.fn(),
    getEventReminders: vi.fn(),
    replacePendingEventReminders: vi.fn(),
    getTemplates: vi.fn(),
    getTemplate: vi.fn(),
    saveTemplate: vi.fn(),
    getPublishedEvents: vi.fn(),
    getPendingReminders: vi.fn(),
    markReminderSent: vi.fn(),
  },
  eventRoles: {
    getEventRoles: vi.fn(),
    saveEventRolesBatch: vi.fn(),
    getGuildRoles: vi.fn(),
    saveGuildRole: vi.fn(),
    deleteGuildRole: vi.fn(),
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
  getEvents: h.events.getEvents,
  getParticipants: h.events.getParticipants,
  getCustomFields: h.events.getCustomFields,
  getFormResponses: h.events.getFormResponses,
  getFormResponsesForUser: h.events.getFormResponsesForUser,
  getTeams: h.events.getTeams,
  getTournamentMatches: h.events.getTournamentMatches,
  getTournamentJudges: h.events.getTournamentJudges,
  addTournamentJudge: h.events.addTournamentJudge,
  removeTournamentJudge: h.events.removeTournamentJudge,
  getDiscordUsersMap: h.events.getDiscordUsersMap,
  getRoleAuditLogs: h.events.getRoleAuditLogs,
  getEventAuditLogs: h.events.getEventAuditLogs,
  logEventAction: h.events.logEventAction,
  updateParticipantApproval: h.events.updateParticipantApproval,
  approvalBlockedReason: h.events.approvalBlockedReason,
  fillFromWaitlist: h.events.fillFromWaitlist,
  upsertParticipant: h.events.upsertParticipant,
  updateEvent: h.events.updateEvent,
  saveCustomFieldsBatch: h.events.saveCustomFieldsBatch,
  saveFormResponse: h.events.saveFormResponse,
  createEvent: h.events.createEvent,
  deleteEvent: h.events.deleteEvent,
  removeParticipant: h.events.removeParticipant,
  registerParticipantTx: h.events.registerParticipantTx,
  cancelParticipantTx: h.events.cancelParticipantTx,
  promoteFromWaitlist: h.events.promoteFromWaitlist,
  getEventReminders: h.events.getEventReminders,
  replacePendingEventReminders: h.events.replacePendingEventReminders,
  getTemplates: h.events.getTemplates,
  getTemplate: h.events.getTemplate,
  saveTemplate: h.events.saveTemplate,
  getPublishedEvents: h.events.getPublishedEvents,
  getPendingReminders: h.events.getPendingReminders,
  markReminderSent: h.events.markReminderSent,
}));

vi.mock('../database/eventRolesDb.js', () => ({
  getEventRoles: h.eventRoles.getEventRoles,
  saveEventRolesBatch: h.eventRoles.saveEventRolesBatch,
  getGuildRoles: h.eventRoles.getGuildRoles,
  saveGuildRole: h.eventRoles.saveGuildRole,
  deleteGuildRole: h.eventRoles.deleteGuildRole,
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
  handleAutoChannelCreation: vi.fn(() => Promise.resolve({ success: true })),
  handleAutoRoleAssignment: vi.fn(),
  endTournament: vi.fn(async () => ({ success: true, podium: [] })),
  drawGiveawayWinners: vi.fn(async () => ({ success: true, winners: [{ user_id: 'entry-1', username: 'Entry One' }] })),
  generateInitialTournamentMatches: vi.fn(async () => ({ success: true })),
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

const JWT_SECRET = 'event-editor-server-test-secret-0123456789';
let baseUrl;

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
        },
        channels: {
          cache: new Map([
            ['chan-1', { id: 'chan-1', name: 'general', isTextBased: true, isThread: false }]
          ])
        },
        roles: {
          cache: new Map([
            ['everyone', { id: 'everyone', name: '@everyone', hexColor: '#000000' }],
            ['role-1', { id: 'role-1', name: 'Role A', hexColor: '#ff0000' }]
          ])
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
  const ev = h.events;
  ev.getEvent.mockReset().mockResolvedValue(null);
  ev.getEventsForGuild.mockReset().mockResolvedValue([]);
  ev.getEvents.mockReset().mockResolvedValue([]);
  ev.getParticipants.mockReset().mockResolvedValue([]);
  ev.getCustomFields.mockReset().mockResolvedValue([]);
  ev.getFormResponses.mockReset().mockResolvedValue([]);
  ev.getFormResponsesForUser.mockReset().mockResolvedValue([]);
  ev.getTeams.mockReset().mockResolvedValue([]);
  ev.getTournamentMatches.mockReset().mockResolvedValue([]);
  ev.getTournamentJudges.mockReset().mockResolvedValue([]);
  ev.addTournamentJudge.mockReset().mockResolvedValue(undefined);
  ev.removeTournamentJudge.mockReset().mockResolvedValue(undefined);
  ev.getDiscordUsersMap.mockReset().mockResolvedValue(new Map());
  ev.getRoleAuditLogs.mockReset().mockResolvedValue([]);
  ev.getEventAuditLogs.mockReset().mockReturnValue([]);
  ev.logEventAction.mockReset();
  ev.updateParticipantApproval.mockReset().mockResolvedValue(undefined);
  ev.upsertParticipant.mockReset().mockResolvedValue(undefined);
  ev.updateEvent.mockReset().mockResolvedValue(undefined);
  ev.saveCustomFieldsBatch.mockReset().mockResolvedValue(undefined);
  ev.saveFormResponse.mockReset().mockResolvedValue(undefined);
  ev.createEvent.mockReset().mockResolvedValue(undefined);
  ev.deleteEvent.mockReset().mockResolvedValue(undefined);
  ev.removeParticipant.mockReset().mockResolvedValue(undefined);
  ev.registerParticipantTx.mockReset().mockReturnValue({ ok: true, status: 'accepted', approval_status: 'approved', promoted: null });
  ev.cancelParticipantTx.mockReset().mockReturnValue({ ok: true, removed: null, promoted: null });
  ev.promoteFromWaitlist.mockReset().mockResolvedValue(null);
  ev.getEventReminders.mockReset().mockResolvedValue([]);
  ev.replacePendingEventReminders.mockReset().mockResolvedValue(undefined);
  ev.getTemplates.mockReset().mockResolvedValue([]);
  ev.getTemplate.mockReset().mockResolvedValue(null);
  ev.saveTemplate.mockReset().mockResolvedValue(undefined);
  ev.getPublishedEvents.mockReset().mockResolvedValue([]);
  ev.getPendingReminders.mockReset().mockReturnValue([]);
  ev.markReminderSent.mockReset();

  const er = h.eventRoles;
  er.getEventRoles.mockReset().mockResolvedValue([]);
  er.saveEventRolesBatch.mockReset().mockResolvedValue(undefined);
  er.getGuildRoles.mockReset().mockResolvedValue([]);
  er.saveGuildRole.mockReset().mockResolvedValue(undefined);
  er.deleteGuildRole.mockReset().mockResolvedValue(undefined);

  h.turso.memoryGet.mockReset().mockResolvedValue(undefined);
  h.turso.memoryAll.mockReset().mockResolvedValue([]);
  h.turso.memoryRun.mockReset().mockResolvedValue(undefined);
  h.turso.memoryBatch.mockReset().mockResolvedValue({ success: true });
  h.turso.triggerAsyncTursoSync.mockReset();

  for (const fn of Object.values(eventSyncService)) {
    if (fn && typeof fn.mockReset === 'function') fn.mockReset();
  }
  eventSyncService.syncEventDiscordEmbed.mockImplementation(() => Promise.resolve({ success: true }));
  eventSyncService.handleAutoChannelCreation.mockImplementation(() => Promise.resolve({ success: true }));
  eventSyncService.handleAutoRoleAssignment.mockImplementation(() => undefined);
  eventSyncService.drawGiveawayWinners.mockImplementation(async () => ({ success: true, winners: [{ user_id: 'entry-1', username: 'Entry One' }] }));
  eventSyncService.endTournament.mockImplementation(async () => ({ success: true, podium: [] }));
  eventSyncService.generateInitialTournamentMatches.mockImplementation(async () => ({ success: true }));
});

const bearer = (token) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
const signUser = (payload) => jwt.sign(payload, JWT_SECRET);
const adminToken = () => signUser({ userId: 'admin-a', username: 'AdminA', role: 'server_admin', managedGuilds: ['guild-a'], sharedGuilds: [] });
const ownerToken = () => signUser({ userId: 'owner-1', username: 'Owner', role: 'owner', managedGuilds: [], sharedGuilds: [] });
const creatorToken = () => signUser({ userId: 'creator-1', username: 'Creator', role: 'user', managedGuilds: [], sharedGuilds: [] });
const judgeToken = () => signUser({ userId: 'judge-1', username: 'Judge', role: 'user', managedGuilds: [], sharedGuilds: [] });
const memberToken = () => signUser({ userId: 'member-1', username: 'Member', role: 'user', managedGuilds: [], sharedGuilds: [] });

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, body: data };
}

const future = () => Date.now() + 86400000;
const baseEvent = (overrides = {}) => ({
  id: 'evt-1',
  guild_id: 'guild-a',
  channel_id: 'chan-1',
  message_id: null,
  title: 'Game Night',
  description: 'Bring snacks',
  event_type: 'standard',
  status: 'published',
  leader_id: 'creator-1',
  timestamp: future(),
  start_time: future(),
  end_time: null,
  reg_open_time: null,
  reg_close_time: null,
  max_participants: 0,
  allow_waitlist: 1,
  require_approval: 0,
  auto_role_id: null,
  auto_channel_type: 'none',
  template_id: null,
  banner_url: null,
  embed_color: '#5865F2',
  custom_messages_json: null,
  ping_everyone: 0,
  channel_config: null,
  recurrence_type: 'none',
  recurrence_days: [],
  recurrence_weeks: 0,
  series_id: 'evt-1',
  reward: null,
  winner_count: 1,
  tournament_format: '1v1',
  team_mode: 'random',
  max_lives: 1,
  placement_mode: 'podium_only',
  winners: [],
  podium: {},
  ...overrides
});

describe('POST /api/guild/:guildId/events (G1/G2/G3/G5)', () => {
  it('accepts embed_color, placement_mode, custom_messages_json and publishes immediately with Discord sync', async () => {
    const sync = (await import('../services/eventSyncService.js')).syncEventDiscordEmbed;
    const autoChannel = (await import('../services/eventSyncService.js')).handleAutoChannelCreation;
    sync.mockClear();
    autoChannel.mockClear();
    const res = await api('/api/guild/guild-a/events', {
      method: 'POST', token: adminToken(),
      body: {
        title: 'Live Event', channel_id: 'chan-1', status: 'published',
        embed_color: '#112233', placement_mode: 'none',
        custom_messages_json: { hello: 'world' },
        start_time: Date.now() + 3600000, end_time: Date.now() + 7200000
      }
    });
    expect(res.status).toBe(200);
    expect(h.events.createEvent).toHaveBeenCalledTimes(1);
    const data = h.events.createEvent.mock.calls[0][0];
    expect(data.status).toBe('published');
    expect(data.embed_color).toBe('#112233');
    expect(data.placement_mode).toBe('none');
    expect(data.custom_messages_json).toBe(JSON.stringify({ hello: 'world' }));
    expect(sync).toHaveBeenCalledTimes(1);
    expect(autoChannel).toHaveBeenCalledTimes(1);
  });

  it('defaults to published and syncs when channel is set', async () => {
    const sync = (await import('../services/eventSyncService.js')).syncEventDiscordEmbed;
    const autoChannel = (await import('../services/eventSyncService.js')).handleAutoChannelCreation;
    sync.mockClear();
    autoChannel.mockClear();
    const res = await api('/api/guild/guild-a/events', {
      method: 'POST', token: adminToken(),
      body: { title: 'Live Event', channel_id: 'chan-1', start_time: Date.now() + 3600000 }
    });
    expect(res.status).toBe(200);
    const data = h.events.createEvent.mock.calls[0][0];
    expect(data.status).toBe('published');
    expect(data.embed_color).toBe('#5865F2');
    expect(data.placement_mode).toBe('podium_only');
    expect(data.custom_messages_json).toBeNull();
    expect(sync).toHaveBeenCalledTimes(1);
    expect(autoChannel).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid and draft status plus invalid custom_messages_json', async () => {
    const badStatus = await api('/api/guild/guild-a/events', {
      method: 'POST', token: adminToken(), body: { title: 'X', status: 'active' }
    });
    expect(badStatus.status).toBe(400);
    const draftStatus = await api('/api/guild/guild-a/events', {
      method: 'POST', token: adminToken(), body: { title: 'X', status: 'draft' }
    });
    expect(draftStatus.status).toBe(400);
    const badJson = await api('/api/guild/guild-a/events', {
      method: 'POST', token: adminToken(), body: { title: 'X', custom_messages_json: '{not json' }
    });
    expect(badJson.status).toBe(400);
    expect(h.events.createEvent).not.toHaveBeenCalled();
  });
});

describe('PUT /api/guild/:guildId/events/:eventId (G2/G3/G4/G5/G6/G11)', () => {
  it('editing a published event triggers Discord sync and draft status is rejected', async () => {
    const sync = (await import('../services/eventSyncService.js')).syncEventDiscordEmbed;
    sync.mockClear();
    h.events.getEvent.mockResolvedValue(baseEvent());
    const res = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { title: 'Renamed Event' }
    });
    expect(res.status).toBe(200);
    expect(sync).toHaveBeenCalledTimes(1);

    sync.mockClear();
    h.events.updateEvent.mockClear();
    const bad = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { status: 'draft' }
    });
    expect(bad.status).toBe(400);
    expect(h.events.updateEvent).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it('accepts reg_open_time/reg_close_time, explicit null clears, and end_time:null', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    const open = Date.now() + 100000;
    const close = Date.now() + 200000;
    const res = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(),
      body: { reg_open_time: open, reg_close_time: close, end_time: null }
    });
    expect(res.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({
      end_time: null
    }));
    const updates = h.events.updateEvent.mock.calls[0][1];
    expect(typeof updates.reg_open_time).toBe('number');
    expect(typeof updates.reg_close_time).toBe('number');

    h.events.updateEvent.mockClear();
    h.events.getEvent.mockResolvedValue(baseEvent({ reg_open_time: open, reg_close_time: close }));
    const res2 = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(),
      body: { reg_open_time: null, reg_close_time: null }
    });
    expect(res2.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({
      reg_open_time: null, reg_close_time: null
    }));
  });

  it('rejects invalid registration dates', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    const bad = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { reg_open_time: 'not-a-date' }
    });
    expect(bad.status).toBe(400);
    const reversed = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(),
      body: { reg_open_time: Date.now() + 500000, reg_close_time: Date.now() + 100000 }
    });
    expect(reversed.status).toBe(400);
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });

  it('accepts custom_messages_json object and rejects invalid JSON string', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    const ok = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { custom_messages_json: { note: 'hi' } }
    });
    expect(ok.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({
      custom_messages_json: JSON.stringify({ note: 'hi' })
    }));
    h.events.updateEvent.mockClear();
    const bad = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { custom_messages_json: '{oops' }
    });
    expect(bad.status).toBe(400);
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });

  it('validates podium_json as tournament-only with 1st/2nd/3rd string keys', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'standard' }));
    const nonTournament = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { podium_json: { '1st': 'Alice' } }
    });
    expect(nonTournament.status).toBe(400);

    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament' }));
    const badKey = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { podium_json: { '4th': 'Alice' } }
    });
    expect(badKey.status).toBe(400);
    const badType = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { podium_json: { '1st': 123 } }
    });
    expect(badType.status).toBe(400);

    const ok = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { podium_json: { '1st': 'Alice', '2nd': '' } }
    });
    expect(ok.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({
      podium_json: { '1st': 'Alice' }
    }));
  });

  it('enforces status transitions (published<->paused) and rejects draft or invalid statuses', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ status: 'published' }));
    let res = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminToken(), body: { status: 'paused' } });
    expect(res.status).toBe(200);
    h.events.getEvent.mockResolvedValue(baseEvent({ status: 'paused' }));
    res = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminToken(), body: { status: 'published' } });
    expect(res.status).toBe(200);

    h.events.getEvent.mockResolvedValue(baseEvent({ status: 'published' }));
    res = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminToken(), body: { status: 'draft' } });
    expect(res.status).toBe(400);
    res = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminToken(), body: { status: 'bogus' } });
    expect(res.status).toBe(400);

    // A legacy stored 'draft' row is treated like 'published' so it can be paused or edited.
    h.events.updateEvent.mockClear();
    h.events.getEvent.mockResolvedValue(baseEvent({ status: 'draft' }));
    res = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminToken(), body: { status: 'paused' } });
    expect(res.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ status: 'paused' }));
    h.events.updateEvent.mockClear();
    res = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminToken(), body: { title: 'Edited legacy draft' } });
    expect(res.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ title: 'Edited legacy draft' }));
  });

  it('rejects completed/cancelled edits except podium override on completed tournament', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ status: 'completed', event_type: 'tournament' }));
    let res = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { podium_json: { '1st': 'Alice' } }
    });
    expect(res.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ podium_json: { '1st': 'Alice' } }));

    h.events.updateEvent.mockClear();
    res = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminToken(), body: { title: 'Nope' } });
    expect(res.status).toBe(409);
    expect(h.events.updateEvent).not.toHaveBeenCalled();

    h.events.getEvent.mockResolvedValue(baseEvent({ status: 'cancelled', event_type: 'tournament' }));
    res = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { podium_json: { '1st': 'Alice' } }
    });
    expect(res.status).toBe(409);
  });

  it('locks tournament_format once accepted registrations exist', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament', tournament_format: '1v1' }));
    h.events.getParticipants.mockResolvedValue([{ user_id: 'u1', status: 'accepted' }]);
    const res = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { tournament_format: '3v3' }
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/locked after signups open/i);
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });

  it('locks bracket/registration settings after a started bracket', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament', channel_id: 'chan-1' }));
    h.events.getTournamentMatches.mockResolvedValue([{ player_ids: ['u1', 'u2'] }]);
    const bodies = [
      { max_lives: 2 },
      { placement_mode: 'none' },
      { team_mode: 'fixed' },
      { max_participants: 16 },
      { reg_open_time: Date.now() + 100000, reg_close_time: null },
    ];
    for (const body of bodies) {
      const res = await api('/api/guild/guild-a/events/evt-1', { method: 'PUT', token: adminToken(), body });
      expect(res.status, JSON.stringify(body)).toBe(409);
      expect(res.body.error).toMatch(/locked after the bracket starts/i);
    }
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });

  it('BYE-only matches do not count as a started bracket', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament' }));
    h.events.getTournamentMatches.mockResolvedValue([{ player_ids: ['BYE-1', 'BYE-2'] }]);
    const res = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { max_lives: 2 }
    });
    expect(res.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ max_lives: 2 }));
  });

  it('locks custom field type/key/options changes once responses exist', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    const existingField = {
      id: 'f1', field_key: 'ign', label: 'IGN', field_type: 'text',
      options: [], validation_rules: {}, required: 0
    };
    h.events.getCustomFields.mockResolvedValue([existingField]);
    h.events.getFormResponses.mockResolvedValue([{ field_id: 'f1', response_value: 'Player' }]);
    for (const changed of [
      { ...existingField, field_type: 'number' },
      { ...existingField, field_key: 'player_ign' },
      { ...existingField, options: ['A'] },
    ]) {
      const res = await api('/api/guild/guild-a/events/evt-1', {
        method: 'PUT', token: adminToken(), body: { custom_fields: [changed] }
      });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/locked after signups open/i);
    }
    // label is still editable
    const labelRes = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { custom_fields: [{ ...existingField, label: 'Player IGN' }] }
    });
    expect(labelRes.status).toBe(200);
  });

  it('rejects series structural apply when a sibling has active registrations', async () => {
    const existing = baseEvent({ recurrence_type: 'weekly', series_id: 'series-1' });
    const sibling = baseEvent({ id: 'evt-2', recurrence_type: 'weekly', series_id: 'series-1' });
    h.events.getEvent.mockResolvedValue(existing);
    h.events.getEventsForGuild.mockResolvedValue([existing, sibling]);
    h.events.getParticipants.mockImplementation(async (id) => (id === 'evt-2' ? [{ status: 'accepted' }] : []));
    const res = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(), body: { max_participants: 20, apply_to: 'series' }
    });
    expect(res.status).toBe(409);
    expect(h.events.updateEvent).not.toHaveBeenCalled();
  });

  it('unchanged locked values still save', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament', title: 'Same' }));
    h.events.getParticipants.mockResolvedValue([{ status: 'accepted' }]);
    h.events.getTournamentMatches.mockResolvedValue([{ player_ids: ['u1', 'u2'] }]);
    const res = await api('/api/guild/guild-a/events/evt-1', {
      method: 'PUT', token: adminToken(),
      body: { title: 'Same', tournament_format: '1v1', max_lives: 1, placement_mode: 'podium_only', team_mode: 'random' }
    });
    expect(res.status).toBe(200);
    expect(h.events.updateEvent).toHaveBeenCalled();
  });
});

describe('event visibility without draft status', () => {
  const legacyDraftEvent = () => ({
    ...baseEvent({ id: 'evt-draft', status: 'draft', event_type: 'tournament' })
  });
  const publishedEvent = () => ({
    ...baseEvent({ id: 'evt-pub', status: 'published', event_type: 'tournament' })
  });

  it('GET /api/user-events does not filter draft status', async () => {
    h.turso.memoryAll.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM events')) return [legacyDraftEvent(), publishedEvent()];
      return [];
    });
    const res = await api('/api/user-events', { token: memberToken() });
    expect(res.status).toBe(200);
    expect(res.body.map(e => e.id).sort()).toEqual(['evt-draft', 'evt-pub']);
  });

  it('public roster and registration do not block draft status', async () => {
    h.events.getEvent.mockResolvedValue(legacyDraftEvent());
    const roster = await api('/api/events/evt-draft/roster');
    expect(roster.status).toBe(200);
    const reg = await api('/api/user-events/evt-draft/register', {
      method: 'POST', token: memberToken(), body: { status: 'accepted' }
    });
    expect(reg.status).toBe(200);
    expect(h.events.registerParticipantTx).toHaveBeenCalledTimes(1);
  });

  it('guild list and detail return events regardless of legacy status', async () => {
    h.events.getEventsForGuild.mockResolvedValue([legacyDraftEvent()]);
    const list = await api('/api/guild/guild-a/events', { token: adminToken() });
    expect(list.status).toBe(200);
    expect(list.body.map(e => e.id)).toContain('evt-draft');

    h.events.getEvent.mockResolvedValue(legacyDraftEvent());
    const detail = await api('/api/guild/guild-a/events/evt-draft', { token: adminToken() });
    expect(detail.status).toBe(200);
    expect(detail.body.event.id).toBe('evt-draft');
  });

  it('GET /api/tournaments includes all tournament statuses', async () => {
    h.events.getEvents.mockResolvedValue([legacyDraftEvent(), publishedEvent()]);
    const res = await api('/api/tournaments');
    expect(res.status).toBe(200);
    expect(res.body.map(t => t.id).sort()).toEqual(['evt-draft', 'evt-pub']);
  });
});

describe('G11 roles and reminders locks', () => {
  it('roles PUT rejects renaming/removing a role selected by a registrant', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    h.eventRoles.getEventRoles.mockResolvedValue([
      { id: 'evt-1_role_0', name: 'Tank', emoji: null, max_slots: 0, guild_role_id: null }
    ]);
    h.events.getParticipants.mockResolvedValue([{ user_id: 'u1', status: 'accepted', role_selected: 'Tank' }]);
    const res = await api('/api/guild/guild-a/events/evt-1/roles', {
      method: 'PUT', token: adminToken(), body: { roles: [{ name: 'Healer', emoji: '🩹' }] }
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/locked after signups open/i);
    expect(h.eventRoles.saveEventRolesBatch).not.toHaveBeenCalled();
  });

  it('roles PUT is allowed for an event creator (manager access)', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ leader_id: 'creator-1' }));
    const res = await api('/api/guild/guild-a/events/evt-1/roles', {
      method: 'PUT', token: creatorToken(), body: { roles: [{ name: 'Tank' }], apply_to: 'this' }
    });
    expect(res.status).toBe(200);
    expect(h.eventRoles.saveEventRolesBatch).toHaveBeenCalledTimes(1);
  });

  it('reminders GET/PUT allow creator and judge, reject unrelated members', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    h.events.getTournamentJudges.mockResolvedValue(['judge-1']);
    h.events.getEventReminders.mockResolvedValue([
      { id: 'sent-1', event_id: 'evt-1', remind_at: 50, target_role_id: null, status: 'sent', created_at: 1 },
      { id: 'pend-1', event_id: 'evt-1', remind_at: 100, target_role_id: null, status: 'pending', created_at: 2 }
    ]);
    expect((await api('/api/events/evt-1/reminders', { token: creatorToken() })).status).toBe(200);
    expect((await api('/api/events/evt-1/reminders', { token: judgeToken() })).status).toBe(200);
    expect((await api('/api/events/evt-1/reminders', { token: memberToken() })).status).toBe(403);

    const put = await api('/api/events/evt-1/reminders', {
      method: 'PUT', token: judgeToken(),
      body: { reminders: [{ id: 'pend-1', remind_at: 9999999999999, target_role_id: '123456789012345678' }] }
    });
    expect(put.status).toBe(200);
    expect(h.events.replacePendingEventReminders).toHaveBeenCalledWith('evt-1', [
      { id: 'pend-1', remind_at: 9999999999999, target_role_id: '123456789012345678' }
    ]);
    const ids = put.body.map(r => r.id);
    expect(ids).toContain('sent-1');
    expect(put.body.find(r => r.id === 'sent-1').status).toBe('sent');
    expect(put.body.find(r => r.id === 'pend-1').status).toBe('pending');
    for (const row of put.body) {
      expect(row).toMatchObject({ id: expect.any(String), event_id: expect.any(String), remind_at: expect.any(Number), status: expect.any(String), created_at: expect.any(Number) });
    }
  });

  it('reminders PUT validates timestamp/target role and rejects after bracket started or terminal', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    let res = await api('/api/events/evt-1/reminders', {
      method: 'PUT', token: creatorToken(), body: { reminders: [{ remind_at: 'nope' }] }
    });
    expect(res.status).toBe(400);
    res = await api('/api/events/evt-1/reminders', {
      method: 'PUT', token: creatorToken(), body: { reminders: [{ remind_at: 9999999999999, target_role_id: 'not-digits' }] }
    });
    expect(res.status).toBe(400);
    expect(h.events.replacePendingEventReminders).not.toHaveBeenCalled();

    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament' }));
    h.events.getTournamentMatches.mockResolvedValue([{ player_ids: ['u1', 'u2'] }]);
    res = await api('/api/events/evt-1/reminders', {
      method: 'PUT', token: creatorToken(), body: { reminders: [{ remind_at: 9999999999999 }] }
    });
    expect(res.status).toBe(409);

    h.events.getEvent.mockResolvedValue(baseEvent({ status: 'completed' }));
    h.events.getTournamentMatches.mockResolvedValue([]);
    res = await api('/api/events/evt-1/reminders', {
      method: 'PUT', token: creatorToken(), body: { reminders: [] }
    });
    expect(res.status).toBe(409);
  });
});

describe('G8 role library PUT and DELETE', () => {
  it('PUT updates name/emoji/color for admins/owners and rejects empty name', async () => {
    h.eventRoles.getGuildRoles.mockResolvedValue([
      { id: 'role-1', guild_id: 'guild-a', name: 'Old', emoji: null, color: null }
    ]);
    const res = await api('/api/guild/guild-a/event-guild-roles/role-1', {
      method: 'PUT', token: adminToken(), body: { name: 'Support', emoji: '🛡️', color: '#112233' }
    });
    expect(res.status).toBe(200);
    expect(h.eventRoles.saveGuildRole).toHaveBeenCalledWith({
      id: 'role-1', guild_id: 'guild-a', name: 'Support', emoji: '🛡️', color: '#112233'
    });
    h.eventRoles.saveGuildRole.mockClear();
    const empty = await api('/api/guild/guild-a/event-guild-roles/role-1', {
      method: 'PUT', token: adminToken(), body: { name: '   ' }
    });
    expect(empty.status).toBe(400);
    expect(h.eventRoles.saveGuildRole).not.toHaveBeenCalled();
    const forbidden = await api('/api/guild/guild-a/event-guild-roles/role-1', {
      method: 'PUT', token: creatorToken(), body: { name: 'Support' }
    });
    expect(forbidden.status).toBe(403);
  });

  it('DELETE removes only the library entry and never cascades event roles', async () => {
    h.eventRoles.getEventRoles.mockResolvedValue([
      { id: 'evt-1_role_0', event_id: 'evt-1', guild_role_id: 'role-1', name: 'Tank', emoji: '🛡️', max_slots: 2, sort_order: 0 }
    ]);
    const res = await api('/api/guild/guild-a/event-guild-roles/role-1', {
      method: 'DELETE', token: adminToken()
    });
    expect(res.status).toBe(200);
    expect(h.eventRoles.deleteGuildRole).toHaveBeenCalledWith('role-1', 'guild-a');
    expect(h.eventRoles.saveEventRolesBatch).not.toHaveBeenCalled();
  });
});

describe('G9 event manager access and bootstrap extras', () => {
  it('creator gets bootstrap extras with canManageGuild:false', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ leader_id: 'creator-1' }));
    h.events.getTournamentJudges.mockResolvedValue(['judge-1']);
    h.events.getEventReminders.mockResolvedValue([
      { id: 'r1', event_id: 'evt-1', remind_at: 123, target_role_id: null, status: 'pending', created_at: 1 }
    ]);
    h.eventRoles.getGuildRoles.mockResolvedValue([{ id: 'role-1', guild_id: 'guild-a', name: 'Tank', emoji: null, color: null }]);
    h.events.getTemplates.mockResolvedValue([{ id: 'tpl-1', guild_id: 'guild-a', name: 'Tpl', roles: [], layout_config: {} }]);
    const res = await api('/api/guild/guild-a/events/evt-1', { token: creatorToken() });
    expect(res.status).toBe(200);
    expect(res.body.event.id).toBe('evt-1');
    expect(res.body.judges).toEqual(['judge-1']);
    expect(res.body.reminders).toHaveLength(1);
    expect(res.body.roleLibrary).toHaveLength(1);
    expect(res.body.templates).toHaveLength(1);
    expect(res.body.channelsAndRoles).toEqual({
      channels: [{ id: 'chan-1', name: 'general' }],
      voiceChannels: [],
      roles: [{ id: 'role-1', name: 'Role A', color: '#ff0000' }]
    });
    expect(res.body.canManageGuild).toBe(false);
  });

  it('judge gets 200, unrelated user gets 403, admin gets canManageGuild:true', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ leader_id: 'someone-else' }));
    h.events.getTournamentJudges.mockResolvedValue(['judge-1']);
    expect((await api('/api/guild/guild-a/events/evt-1', { token: judgeToken() })).status).toBe(200);
    expect((await api('/api/guild/guild-a/events/evt-1', { token: memberToken() })).status).toBe(403);
    const admin = await api('/api/guild/guild-a/events/evt-1', { token: adminToken() });
    expect(admin.status).toBe(200);
    expect(admin.body.canManageGuild).toBe(true);
  });

  it('non-admin event manager cannot Save-as-template (template POST forbidden)', async () => {
    const res = await api('/api/guild/guild-a/event-templates', {
      method: 'POST', token: creatorToken(), body: { name: 'Creator tpl' }
    });
    expect(res.status).toBe(403);
  });
});

describe('G9 judge diff routes and template payloads', () => {
  it('creator can add/remove judges via tournament routes; unrelated user is rejected', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament', leader_id: 'creator-1' }));
    let res = await api('/api/tournament/evt-1/judges', {
      method: 'POST', token: creatorToken(), body: { targetUserId: '123456789012345678' }
    });
    expect(res.status).toBe(200);
    expect(h.events.addTournamentJudge).toHaveBeenCalledWith('evt-1', '123456789012345678', 'creator-1');

    h.events.getTournamentJudges.mockResolvedValue(['judge-1']);
    h.events.removeTournamentJudge.mockResolvedValue(true);
    res = await api('/api/tournament/evt-1/judges/judge-1', { method: 'DELETE', token: creatorToken() });
    expect(res.status).toBe(200);
    expect(h.events.removeTournamentJudge).toHaveBeenCalledWith('evt-1', 'judge-1');

    h.events.addTournamentJudge.mockClear();
    res = await api('/api/tournament/evt-1/judges', {
      method: 'POST', token: memberToken(), body: { targetUserId: '123456789012345678' }
    });
    expect(res.status).toBe(403);
    expect(h.events.addTournamentJudge).not.toHaveBeenCalled();
  });

  it('template POST/PUT preserve layout_config.preset and roles[].required/max', async () => {
    const roles = [{ name: 'Tank', emoji: '🛡️', max: 3, required: true }];
    const layout_config = { version: 1, preset: { event_type: 'tournament', team_mode: 'fixed' } };
    let res = await api('/api/guild/guild-a/event-templates', {
      method: 'POST', token: adminToken(), body: { name: 'Raid tpl', roles, layout_config }
    });
    expect(res.status).toBe(200);
    const savedPost = h.events.saveTemplate.mock.calls[0][0];
    expect(savedPost.roles).toEqual(roles);
    expect(savedPost.layout_config).toEqual(layout_config);

    h.events.saveTemplate.mockClear();
    h.events.getTemplate.mockResolvedValue({
      id: 'tpl-1', guild_id: 'guild-a', name: 'Old', roles: [], layout_config: {}, created_by: 'admin-a'
    });
    res = await api('/api/guild/guild-a/event-templates/tpl-1', {
      method: 'PUT', token: adminToken(), body: { name: 'Raid tpl', roles, layout_config }
    });
    expect(res.status).toBe(200);
    const savedPut = h.events.saveTemplate.mock.calls[0][0];
    expect(savedPut.roles).toEqual(roles);
    expect(savedPut.layout_config).toEqual(layout_config);
  });
});

describe('G10 tournament GET guild_id and register bracket guard', () => {
  it('GET /api/tournament/:eventId returns event.guild_id', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament', version: 1 }));
    const res = await api('/api/tournament/evt-1', { token: creatorToken() });
    expect(res.status).toBe(200);
    expect(res.body.event.guild_id).toBe('guild-a');
  });

  it('register rejects a started bracket but allows BYE-only matches', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent({ event_type: 'tournament' }));
    // The bracket rule itself lives in registerParticipantTx (tournamentRules.audit.test.js).
    h.events.registerParticipantTx.mockReturnValueOnce({ ok: false, statusCode: 400, error: 'Tournament has already started' });
    let res = await api('/api/user-events/evt-1/register', {
      method: 'POST', token: memberToken(), body: { status: 'accepted' }
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/already started/);

    res = await api('/api/user-events/evt-1/register', {
      method: 'POST', token: memberToken(), body: { status: 'accepted' }
    });
    expect(res.status).toBe(200);
    expect(h.events.registerParticipantTx).toHaveBeenCalledTimes(2);
  });
});

describe('G14 check-in null clear contract', () => {
  it('explicit null clears and omitted check_in_time preserves', async () => {
    h.events.getEvent.mockResolvedValue(baseEvent());
    h.events.getParticipants.mockResolvedValue([
      { user_id: 'u1', username: 'U1', status: 'accepted', approval_status: 'approved', check_in_time: 12345 }
    ]);
    let res = await api('/api/guild/guild-a/events/evt-1/participants/u1', {
      method: 'PUT', token: adminToken(), body: { approval_status: 'approved', check_in_time: null }
    });
    expect(res.status).toBe(200);
    expect(h.events.updateParticipantApproval).toHaveBeenCalledWith('evt-1', 'u1', 'approved', null);

    h.events.updateParticipantApproval.mockClear();
    res = await api('/api/guild/guild-a/events/evt-1/participants/u1', {
      method: 'PUT', token: adminToken(), body: { approval_status: 'approved' }
    });
    expect(res.status).toBe(200);
    expect(h.events.updateParticipantApproval).toHaveBeenCalledWith('evt-1', 'u1', 'approved', undefined);

    h.events.upsertParticipant.mockClear();
    res = await api('/api/guild/guild-a/events/evt-1/participants/u1', {
      method: 'PUT', token: adminToken(), body: { status: 'accepted', check_in_time: null }
    });
    expect(res.status).toBe(200);
    expect(h.events.upsertParticipant).toHaveBeenCalledWith(expect.objectContaining({
      check_in_time: null, clear_check_in_time: true
    }));
  });
});
