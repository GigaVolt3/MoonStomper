import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Database from 'libsql';
import jwt from 'jsonwebtoken';
import http from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import {
  registerBetaRoutes,
  storeDiscordMessage,
  evictChannelWebhook,
  resetBetaRateLimits,
  resetBetaIdempotency,
  resetBetaBackfill,
  closeBetaStreams,
} from './beta.js';
import {
  registerBetaVoiceRoutes,
  authorizeVoiceBridge,
  handleVoiceSignalUpgrade,
  closeVoiceSignaling,
  shutdownVoice,
  __testOnly as voiceTest,
} from './betaVoice.js';
import { _test as bridgeTest } from '../../services/voiceBridge.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { ensureBetaSchema } from '../../database/betaChatDb.js';
import { resetRateLimiter } from '../../utils/rateLimiter.js';
import { resetMemberCache } from './betaAuth.js';
import { PermissionFlagsBits, ChannelType } from '../../utils/discordConstants.js';
import {
  resetAppDbForTests,
  appRun,
  clearSessionCutoffCache,
} from '../../database/appChatDb.js';

const JWT_SECRET = 'beta-safety-audit-secret-0123456789abcdef';

const auth = createAuthMiddleware({
  JWT_SECRET,
  memoryDb: { prepare: () => ({ get: () => null }) },
  discordAuthCache: new Map(),
  getClientInstance: () => null,
  OWNER_ID: 'owner-1',
  tursoHelpers: { memoryGet: async () => null },
});

function sign({
  userId = 'u1',
  username = 'Tester',
  role = 'user',
  sharedGuilds = ['g1'],
  managedGuilds = [],
  iat,
} = {}) {
  const payload = { userId, username, avatar: null, role, sharedGuilds, managedGuilds };
  if (iat) payload.iat = iat;
  return jwt.sign(payload, JWT_SECRET, iat ? {} : { expiresIn: '1h' });
}

function makePerms(allowed) {
  const set = new Set(allowed);
  return {
    has(needed) {
      const list = Array.isArray(needed) ? needed : [needed];
      return list.every((p) => set.has(p));
    },
  };
}

const ALL_TEXT_PERMS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.MentionEveryone,
];
const VOICE_BASE_PERMS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect,
];

let sentSeq = 0;

function makeBetaChannel(memberPermissions, over = {}) {
  const memberPerms = makePerms(memberPermissions);
  const botPerms = makePerms(ALL_TEXT_PERMS);
  const id = over.id || 'c1';
  return {
    id,
    name: id,
    type: ChannelType.GuildText,
    topic: '',
    nsfw: false,
    lastMessageId: null,
    isThread: () => false,
    permissionsFor: (target) => (String(target?.id) === 'bot1' ? botPerms : memberPerms),
    messages: { fetch: async () => new Map() },
    send: async (opts) => ({
      id: `m-sent-${++sentSeq}`,
      content: opts.content,
      createdTimestamp: Date.now(),
      reference: null,
      member: null,
    }),
    fetchWebhooks: async () => [],
    createWebhook: async () => ({
      send: async (opts) => ({
        id: `m-hook-${++sentSeq}`,
        content: opts.content,
        createdTimestamp: Date.now(),
        reference: null,
        member: null,
      }),
    }),
    ...over,
  };
}

function mountBeta({
  userId = 'u1',
  username = 'Tester',
  role = 'user',
  sharedGuilds = ['g1'],
  managedGuilds = [],
  memberPermissions = ALL_TEXT_PERMS,
  channels = null,
  clientPresent = true,
} = {}) {
  const routes = { get: {}, post: {}, patch: {}, delete: {} };
  const mem = new Database(':memory:');
  ensureBetaSchema(mem);
  const member = {
    id: userId,
    displayName: username,
    displayHexColor: '#ff0000',
    displayAvatarURL: () => 'https://cdn/avatar.png',
    roles: { cache: new Map([['r1', { id: 'r1', name: 'Mod' }]]) },
    permissions: makePerms(memberPermissions),
  };
  const bot = { id: 'bot1', user: { id: 'bot1', bot: true } };
  const chList = channels || [makeBetaChannel(memberPermissions)];
  const chMap = new Map(chList.map((c) => [c.id, c]));
  const guild = {
    id: 'g1',
    name: 'Test Server',
    ownerId: 'guild-owner',
    memberCount: 2,
    iconURL: () => null,
    members: {
      me: bot,
      cache: new Map([[userId, member], ['bot1', bot]]),
      fetch: async (id) => guild.members.cache.get(id) || null,
    },
    channels: {
      cache: chMap,
      fetch: async (id) => (id ? chMap.get(id) || null : new Map(chMap)),
    },
    roles: {
      cache: new Map([
        ['r1', { id: 'r1', name: 'Mod', hexColor: '#ff0000', position: 2 }],
      ]),
      fetch: async () => new Map(),
    },
  };
  const eventListeners = new Map();
  const client = {
    isDummy: false,
    user: { id: 'bot1' },
    guilds: { cache: new Map([['g1', guild]]), fetch: async () => guild },
    channels: { cache: new Map(), fetch: async (id) => guild.channels.cache.get(id) || null },
    on: (evt, fn) => {
      const list = eventListeners.get(evt) || [];
      list.push(fn);
      eventListeners.set(evt, list);
    },
    off: (evt, fn) => {
      const list = eventListeners.get(evt) || [];
      eventListeners.set(evt, list.filter((f) => f !== fn));
    },
    emit: async (evt, ...args) => {
      const list = eventListeners.get(evt) || [];
      for (const fn of list) await fn(...args);
    },
  };
  const app = {
    get: (p, ...h) => { routes.get[p] = h; },
    post: (p, ...h) => { routes.post[p] = h; },
    patch: (p, ...h) => { routes.patch[p] = h; },
    delete: (p, ...h) => { routes.delete[p] = h; },
    use: () => {},
  };
  const ctx = {
    requireAuth: auth.requireAuth,
    optionalAuth: auth.optionalAuth,
    memoryGet: async (sql, args = []) => mem.prepare(sql).get(...args) ?? null,
    memoryAll: async (sql, args = []) => mem.prepare(sql).all(...args),
    memoryRun: async (sql, args = []) => mem.prepare(sql).run(...args),
    betaGet: async (sql, args = []) => mem.prepare(sql).get(...args) ?? null,
    betaAll: async (sql, args = []) => mem.prepare(sql).all(...args),
    betaRun: async (sql, args = []) => mem.prepare(sql).run(...args),
    getClientInstance: () => (clientPresent ? client : null),
  };
  registerBetaRoutes(app, ctx);
  const token = sign({ userId, username, role, sharedGuilds, managedGuilds });
  const handlerToken = new WeakMap();
  for (const method of Object.values(routes)) {
    for (const chain of Object.values(method)) handlerToken.set(chain, token);
  }
  return { routes, guild, client, mem, ctx, token, handlerToken };
}

function mockRes() {
  const listeners = new Map();
  const res = {
    statusCode: 200,
    body: null,
    headers: {},
    chunks: [],
    frames: [],
    writableEnded: false,
    headersFlushed: false,
    endCalls: 0,
    destroyCalls: 0,
    setHeader(k, v) { this.headers[k] = v; this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    clearCookie() {},
    flushHeaders() { this.headersFlushed = true; },
    write(f) { this.chunks.push(f); this.frames.push(f); return true; },
    flush() {},
    end() {
      this.endCalls += 1;
      if (!this.writableEnded) {
        this.writableEnded = true;
        this.emit('close');
      }
      return this;
    },
    destroy() {
      this.destroyCalls += 1;
      this.writableEnded = true;
      this.emit('close');
    },
    on(ev, fn) { (listeners.get(ev) || listeners.set(ev, []).get(ev)).push(fn); return this; },
    emit(ev, ...args) { for (const fn of [...(listeners.get(ev) || [])]) fn(...args); },
  };
  return res;
}

function baseReq(over = {}) {
  return {
    query: {},
    body: {},
    params: {},
    headers: {},
    method: 'GET',
    on() { return this; },
    ...over,
  };
}

async function runLast(handlers, req, resInstance = null, token = null) {
  const res = resInstance || mockRes();
  if (req.auth !== false && !req.headers.authorization && token) {
    req.headers.authorization = `Bearer ${token}`;
  }
  for (const h of handlers) {
    let nextCalled = false;
    await h(req, res, () => { nextCalled = true; });
    if (!nextCalled) break;
  }
  return res;
}

function makeVoiceGuild({
  memberPerms = [...VOICE_BASE_PERMS, PermissionFlagsBits.Speak],
  admin = false,
  leader = false,
  memberVoiceChannel = null,
  voiceChannelOverrides = {},
} = {}) {
  const member = {
    id: 'u1',
    user: { username: 'Tester', bot: false },
    permissions: {
      has: (p) => (p === PermissionFlagsBits.Administrator ? admin : false),
    },
    roles: {
      cache: new Map(leader ? [['rl', { id: 'rl', name: 'Leader' }]] : []),
    },
    voice: memberVoiceChannel ? { channelId: memberVoiceChannel } : null,
  };
  const bot = { id: 'bot1', user: { id: 'bot1', bot: true }, permissions: { has: () => true } };
  const allVoice = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.Connect,
    PermissionFlagsBits.Speak,
  ];
  const voiceChannel = {
    id: 'vc1',
    name: 'Voice',
    type: ChannelType.GuildVoice,
    isVoiceBased: () => true,
    members: new Map(),
    permissionsFor: (target) => makePerms(String(target?.id) === 'bot1' ? allVoice : memberPerms),
    ...voiceChannelOverrides,
  };
  const textChannel = {
    id: 'c1',
    name: 'text',
    type: ChannelType.GuildText,
    isVoiceBased: () => false,
    permissionsFor: () => makePerms(ALL_TEXT_PERMS),
  };
  const guild = {
    id: 'g1',
    name: 'Guild',
    ownerId: 'guild-owner',
    channels: {
      cache: new Map([[voiceChannel.id, voiceChannel], [textChannel.id, textChannel]]),
      fetch: async (id) => guild.channels.cache.get(id) || null,
    },
    members: {
      me: bot,
      cache: new Map([['u1', member], ['bot1', bot]]),
      fetch: async (id) => guild.members.cache.get(id) || null,
    },
    voiceStates: { cache: new Map() },
    voiceAdapterCreator: () => ({}),
  };
  return { guild, member, bot, voiceChannel, textChannel };
}

function mountVoice({
  userId = 'u1',
  username = 'Tester',
  role = 'user',
  getClientInstance = null,
  resolveVoiceChannel = null,
  verifyToken = null,
} = {}) {
  const routes = { get: {}, post: {} };
  const app = {
    get: (p, ...h) => { routes.get[p] = h; },
    post: (p, ...h) => { routes.post[p] = h; },
    use: () => {},
  };
  registerBetaVoiceRoutes(app, {
    requireAuth: auth.requireAuth,
    optionalAuth: auth.optionalAuth,
    getClientInstance,
    resolveVoiceChannel,
    verifyToken,
  });
  const token = sign({ userId, username, role, sharedGuilds: [], managedGuilds: [] });
  const handlerToken = new WeakMap();
  for (const method of Object.values(routes)) {
    for (const chain of Object.values(method)) handlerToken.set(chain, token);
  }
  return { ...routes, routes, token, handlerToken };
}

beforeEach(() => {
  resetBetaRateLimits();
  resetBetaIdempotency();
  resetBetaBackfill();
  resetRateLimiter();
  resetMemberCache();
  evictChannelWebhook('c1');
  evictChannelWebhook('c2');
  voiceTest.rooms.clear();
  voiceTest.peerMetrics.clear();
  voiceTest.buckets.clear();
  voiceTest.sseRooms.clear();
  voiceTest.parentOverrides.clear();
  for (const guildId of [...bridgeTest.bindings.keys()]) {
    try { bridgeTest.cancelPendingDisconnect(guildId); } catch {}
    bridgeTest.bindings.delete(guildId);
  }
});

afterEach(() => {
  try { closeBetaStreams(); } catch {}
  for (const guildId of [...bridgeTest.bindings.keys()]) {
    try { bridgeTest.cancelPendingDisconnect(guildId); } catch {}
    bridgeTest.bindings.delete(guildId);
  }
  vi.useRealTimers();
});

describe('voice permission enforcement', () => {
  function bridgeClient({ canConnect = true, canSpeak = true } = {}) {
    const member = { id: 'u1' };
    const channel = {
      id: 'vc1',
      permissionsFor: () => ({
        has: (needed) => {
          const list = Array.isArray(needed) ? needed : [needed];
          if (!canConnect && list.some((p) => p === PermissionFlagsBits.ViewChannel || p === PermissionFlagsBits.Connect)) return false;
          if (!canSpeak && list.includes(PermissionFlagsBits.Speak)) return false;
          return true;
        },
      }),
    };
    const guild = {
      id: 'g1',
      ownerId: 'someone-else',
      members: {
        me: { id: 'bot1', voice: { channelId: 'vc1' } },
        cache: new Map([['u1', member]]),
        fetch: async () => member,
      },
      channels: { cache: new Map([['vc1', channel]]), fetch: async () => channel },
    };
    return {
      isDummy: false,
      user: { id: 'bot1' },
      guilds: { cache: new Map([['g1', guild]]), fetch: async () => guild },
    };
  }

  it('lets a member without Speak listen through the bridge but marks audio uplink disallowed', async () => {
    const noSpeak = await authorizeVoiceBridge(bridgeClient({ canSpeak: false }), 'g1', { userId: 'u1', role: 'user' });
    expect(noSpeak.ok).toBe(true);
    expect(noSpeak.canSpeak).toBe(false);
    const withSpeak = await authorizeVoiceBridge(bridgeClient({ canSpeak: true }), 'g1', { userId: 'u1', role: 'user' });
    expect(withSpeak.ok).toBe(true);
    expect(withSpeak.canSpeak).toBe(true);
    const owner = await authorizeVoiceBridge(bridgeClient({ canConnect: false, canSpeak: false }), 'g1', { userId: 'owner-1', role: 'owner' }, { ownerId: 'owner-1' });
    expect(owner.ok).toBe(true);
    expect(owner.canSpeak).toBe(true);
  });

  it('drops bridge audio from a member without Speak in the bound channel', () => {
    const member = { id: 'u1' };
    const noSpeak = {
      channelObj: {
        guild: { ownerId: 'guild-owner', members: { cache: new Map([['u1', member]]) } },
        permissionsFor: () => makePerms(VOICE_BASE_PERMS),
      },
    };
    const withSpeak = {
      channelObj: {
        guild: { ownerId: 'guild-owner', members: { cache: new Map([['u1', member]]) } },
        permissionsFor: () => makePerms([...VOICE_BASE_PERMS, PermissionFlagsBits.Speak]),
      },
    };
    expect(bridgeTest.canMemberSpeak(noSpeak, 'u1')).toBe(false);
    expect(bridgeTest.canMemberSpeak(withSpeak, 'u1')).toBe(true);
    // Permissions are looked up again after a few seconds, not per packet.
    let looked = 0;
    const counted = { ...withSpeak, channelId: 'c1', channelObj: { ...withSpeak.channelObj, permissionsFor: (m) => { looked++; return withSpeak.channelObj.permissionsFor(m); } } };
    const sock = { userId: 'u1' };
    for (let i = 0; i < 100; i++) bridgeTest.socketMaySpeak(sock, counted, 1000 + i);
    expect(looked).toBe(1);
    bridgeTest.socketMaySpeak(sock, counted, 7000);
    expect(looked).toBe(2);
    expect(bridgeTest.canMemberSpeak({ channelObj: { guild: { ownerId: 'owner-x', members: { cache: new Map() } }, permissionsFor: () => makePerms([]) } }, 'owner-x')).toBe(true);
  });

  it('keeps owners, guild owners, admins and Leaders unmuted and fetches uncached members once', async () => {
    const prevOwner = process.env.BOT_OWNER_ID;
    process.env.BOT_OWNER_ID = 'owner-bot';
    try {
      const emptyGuild = { ownerId: 'guild-owner', members: { cache: new Map() } };
      const empty = { channelObj: { guild: emptyGuild, permissionsFor: () => makePerms([]) } };
      expect(bridgeTest.canMemberSpeak(empty, 'owner-bot')).toBe(true);

      const guildOwnerMember = { id: 'guild-owner' };
      const guildOwner = {
        channelObj: {
          guild: { ownerId: 'guild-owner', members: { cache: new Map([['guild-owner', guildOwnerMember]]) } },
          permissionsFor: () => makePerms([]),
        },
      };
      expect(bridgeTest.canMemberSpeak(guildOwner, 'guild-owner')).toBe(true);

      const adminMember = { id: 'admin', permissions: { has: (p) => p === PermissionFlagsBits.Administrator } };
      const admin = {
        channelObj: {
          guild: { ownerId: 'other', members: { cache: new Map([['admin', adminMember]]) } },
          permissionsFor: () => makePerms([]),
        },
      };
      expect(bridgeTest.canMemberSpeak(admin, 'admin')).toBe(true);

      const leaderMember = { id: 'leader', roles: { cache: new Map([['rl', { name: 'Leader' }]]) } };
      const leader = {
        channelObj: {
          guild: { ownerId: 'other', members: { cache: new Map([['leader', leaderMember]]) } },
          permissionsFor: () => makePerms([]),
        },
      };
      expect(bridgeTest.canMemberSpeak(leader, 'leader')).toBe(true);

      let fetchCalls = 0;
      const fetched = { id: 'u7' };
      const uncached = {
        channelId: 'c1',
        channelObj: {
          guild: {
            ownerId: 'owner-x',
            members: {
              cache: new Map(),
              fetch: async () => { fetchCalls += 1; return fetched; },
            },
          },
          permissionsFor: (m) => (m === fetched ? makePerms([...VOICE_BASE_PERMS, PermissionFlagsBits.Speak]) : makePerms([])),
        },
      };
      // The answer from connecting counts until the member has been fetched.
      expect(bridgeTest.canMemberSpeak(uncached, 'u7', true)).toBe(true);
      expect(bridgeTest.canMemberSpeak(uncached, 'u7', false)).toBe(false);
      await vi.waitFor(() => expect(fetchCalls).toBe(1));
      await vi.waitFor(() => expect(bridgeTest.canMemberSpeak(uncached, 'u7')).toBe(true));
      expect(fetchCalls).toBe(1);
    } finally {
      if (prevOwner === undefined) delete process.env.BOT_OWNER_ID;
      else process.env.BOT_OWNER_ID = prevOwner;
    }
  });

  it('refuses joining a guild P2P voice room without Speak with a clear 403', async () => {
    const { guild } = makeVoiceGuild({ memberPerms: VOICE_BASE_PERMS });
    const client = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', guild]]), fetch: async () => guild } };
    const r = mountVoice({ getClientInstance: () => client });
    const res = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-vc1' },
      body: { guildId: 'g1', channelId: 'vc1' },
    }), null, r.token);
    expect(res.statusCode).toBe(403);
    expect(res.body.error).toMatch(/Speak/);
    expect(voiceTest.rooms.get('vc-vc1')?.peers.size || 0).toBe(0);
  });

  it('allows members with Speak and guild administrators into the P2P voice room', async () => {
    const withSpeak = makeVoiceGuild({ memberPerms: [...VOICE_BASE_PERMS, PermissionFlagsBits.Speak] });
    const client = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', withSpeak.guild]]), fetch: async () => withSpeak.guild } };
    const r = mountVoice({ getClientInstance: () => client });
    const ok = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-vc1' },
      body: { guildId: 'g1', channelId: 'vc1' },
    }), null, r.token);
    expect(ok.statusCode).toBe(200);
    voiceTest.rooms.clear();
    const admin = makeVoiceGuild({ memberPerms: VOICE_BASE_PERMS, admin: true });
    const adminClient = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', admin.guild]]), fetch: async () => admin.guild } };
    const ra = mountVoice({ getClientInstance: () => adminClient });
    const adminRes = await runLast(ra.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-vc1' },
      body: { guildId: 'g1', channelId: 'vc1' },
    }), null, ra.token);
    expect(adminRes.statusCode).toBe(200);
  });
});

describe('voice events access revalidation', () => {
  it('removes the peer and closes the stream when access disappears', async () => {
    vi.useFakeTimers();
    const state = { deny: false };
    const resolver = async () => (state.deny ? { status: 403, error: 'No access' } : { channelName: 'Voice' });
    const r = mountVoice({ resolveVoiceChannel: resolver });
    const joined = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-ch1' },
      body: { guildId: 'g1', channelId: 'ch1' },
    }), null, r.token);
    expect(joined.statusCode).toBe(200);
    const peerId = joined.body.peerId;
    const stream = mockRes();
    const req = baseReq({ params: { room: 'vc-ch1' }, query: { peerId }, headers: { authorization: `Bearer ${r.token}` } });
    const handler = r.get['/api/beta/voice/:room/events'];
    const pending = (async () => { for (const h of handler) await h(req, stream, () => {}); })();
    await pending;
    state.deny = true;
    await vi.advanceTimersByTimeAsync(60000);
    expect(voiceTest.rooms.get('vc-ch1')?.peers.has(peerId)).toBe(false);
    expect(stream.writableEnded).toBe(true);
  });

  it('keeps the peer when access revalidation hits a temporary error', async () => {
    vi.useFakeTimers();
    const state = { fail: false };
    const resolver = async () => (state.fail ? { status: 503, error: 'Discord is temporarily unavailable.' } : { channelName: 'Voice' });
    const r = mountVoice({ resolveVoiceChannel: resolver });
    const joined = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-ch1' },
      body: { guildId: 'g1', channelId: 'ch1' },
    }), null, r.token);
    const peerId = joined.body.peerId;
    const stream = mockRes();
    const req = baseReq({ params: { room: 'vc-ch1' }, query: { peerId }, headers: { authorization: `Bearer ${r.token}` } });
    for (const h of r.get['/api/beta/voice/:room/events']) await h(req, stream, () => {});
    state.fail = true;
    await vi.advanceTimersByTimeAsync(60000);
    expect(voiceTest.rooms.get('vc-ch1')?.peers.has(peerId)).toBe(true);
    expect(stream.writableEnded).toBe(false);
    state.fail = false;
    await vi.advanceTimersByTimeAsync(60000);
    expect(voiceTest.rooms.get('vc-ch1')?.peers.has(peerId)).toBe(true);
    stream.emit('close');
  });

  it('keeps the peer on a 429 access check and on transient channel fetch failures', async () => {
    vi.useFakeTimers();
    const state = { fail: false };
    const resolver = async () => (state.fail ? { status: 429, error: 'Rate limited' } : { channelName: 'Voice' });
    const r = mountVoice({ resolveVoiceChannel: resolver });
    const joined = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-ch1' },
      body: { guildId: 'g1', channelId: 'ch1' },
    }), null, r.token);
    const peerId = joined.body.peerId;
    const stream = mockRes();
    const req = baseReq({ params: { room: 'vc-ch1' }, query: { peerId }, headers: { authorization: `Bearer ${r.token}` } });
    for (const h of r.get['/api/beta/voice/:room/events']) await h(req, stream, () => {});
    state.fail = true;
    await vi.advanceTimersByTimeAsync(60000);
    expect(voiceTest.rooms.get('vc-ch1')?.peers.has(peerId)).toBe(true);
    expect(stream.writableEnded).toBe(false);
    stream.emit('close');

    const { guild, voiceChannel } = makeVoiceGuild();
    guild.channels.cache.delete('vc1');
    let channelFetch = 0;
    guild.channels.fetch = async (id) => {
      if (id !== 'vc1') return guild.channels.cache.get(id) || null;
      channelFetch += 1;
      if (channelFetch === 1) return voiceChannel;
      const err = new Error('Rate limited');
      err.status = 429;
      throw err;
    };
    const client = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', guild]]), fetch: async () => guild } };
    const r2 = mountVoice({ getClientInstance: () => client });
    const joined2 = await runLast(r2.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-vc1' },
      body: { guildId: 'g1', channelId: 'vc1' },
    }), null, r2.token);
    expect(joined2.statusCode).toBe(200);
    const peerId2 = joined2.body.peerId;
    const stream2 = mockRes();
    const req2 = baseReq({ params: { room: 'vc-vc1' }, query: { peerId: peerId2 }, headers: { authorization: `Bearer ${r2.token}` } });
    for (const h of r2.get['/api/beta/voice/:room/events']) await h(req2, stream2, () => {});
    await vi.advanceTimersByTimeAsync(60000);
    expect(voiceTest.rooms.get('vc-vc1')?.peers.has(peerId2)).toBe(true);
    expect(stream2.writableEnded).toBe(false);
    stream2.emit('close');
  });
});

describe('message idempotency scoping and coalescing', () => {
  it('does not leak a cached message to another user and scopes keys per channel', async () => {
    const ch1 = makeBetaChannel(ALL_TEXT_PERMS, { id: 'c1' });
    const ch2 = makeBetaChannel(ALL_TEXT_PERMS, { id: 'c2' });
    const m = mountBeta({ channels: [ch1, ch2] });
    const post = m.routes.post['/api/beta/servers/:guildId/:channelId/messages'];
    const first = await runLast(post, baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: 'secret', idempotency_key: 'same-key' },
    }), null, m.token);
    expect(first.statusCode).toBe(200);

    const outsiderToken = sign({ userId: 'u2', username: 'Outsider', sharedGuilds: [], managedGuilds: [] });
    const second = await runLast(post, baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      headers: { authorization: `Bearer ${outsiderToken}` },
      body: { content: 'secret', idempotency_key: 'same-key' },
    }), null, m.token);
    expect(second.statusCode).toBe(403);
    expect(second.body.content).toBeUndefined();

    const otherChannel = await runLast(post, baseReq({
      params: { guildId: 'g1', channelId: 'c2' },
      body: { content: 'other channel', idempotency_key: 'same-key' },
    }), null, m.token);
    expect(otherChannel.statusCode).toBe(200);
    expect(otherChannel.body.message_id).not.toBe(first.body.message_id);
  });

  it('coalesces two parallel sends with the same key into one Discord send', async () => {
    const ch = makeBetaChannel(ALL_TEXT_PERMS, { id: 'c1' });
    let sendCalls = 0;
    let release = null;
    const gate = new Promise((resolve) => { release = resolve; });
    ch.fetchWebhooks = async () => [{
      name: 'MoonStomper Chat',
      token: 'tok',
      send: async (opts) => {
        sendCalls += 1;
        await gate;
        return {
          id: 'm-once',
          content: opts.content,
          createdTimestamp: Date.now(),
          reference: null,
          member: null,
        };
      },
    }];
    const m = mountBeta({ channels: [ch] });
    const post = m.routes.post['/api/beta/servers/:guildId/:channelId/messages'];
    const makeReq = () => baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: 'parallel', idempotency_key: 'parallel-key' },
    });
    const p1 = runLast(post, makeReq(), null, m.token);
    await vi.waitFor(() => expect(sendCalls).toBe(1));
    const p2 = runLast(post, makeReq(), null, m.token);
    await new Promise((r) => setTimeout(r, 10));
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(sendCalls).toBe(1);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r2.body.message_id).toBe(r1.body.message_id);
  });
});

describe('discord bot connect and disconnect permissions', () => {
  it('requires View and Connect for moving the bot and rejects non-voice channels', async () => {
    const { guild, member } = makeVoiceGuild({ memberPerms: [] });
    const client = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', guild]]), fetch: async () => guild } };
    const r = mountVoice({ getClientInstance: () => client });
    const denied = await runLast(r.post['/api/beta/voice/discord/connect'], baseReq({
      body: { guildId: 'g1', channelId: 'vc1' },
    }), null, r.token);
    expect(denied.statusCode).toBe(403);

    guild.channels.cache.get('vc1').permissionsFor = () => makePerms(VOICE_BASE_PERMS);
    const text = await runLast(r.post['/api/beta/voice/discord/connect'], baseReq({
      body: { guildId: 'g1', channelId: 'c1' },
    }), null, r.token);
    expect(text.statusCode).toBe(400);
    expect(member.id).toBe('u1');
  });

  it('allows disconnect only for a member in the bridge, an admin, a Leader, or the owner', async () => {
    const setup = makeVoiceGuild({ memberPerms: [] });
    const client = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', setup.guild]]), fetch: async () => setup.guild } };
    const binding = {
      guildId: 'g1',
      channelId: 'vc1',
      channelObj: { id: 'vc1', guild: setup.guild, members: new Map() },
      connection: { state: { status: 'ready' }, destroy() {} },
      leaveTimer: null,
      selfLeaving: false,
      media: null,
      humans: new Set(),
    };
    bridgeTest.bindings.set('g1', binding);
    const r = mountVoice({ getClientInstance: () => client });
    const denied = await runLast(r.post['/api/beta/voice/discord/disconnect'], baseReq({ body: { guildId: 'g1' } }), null, r.token);
    expect(denied.statusCode).toBe(403);

    binding.channelObj.members.set('u1', {});
    const inBridge = await runLast(r.post['/api/beta/voice/discord/disconnect'], baseReq({ body: { guildId: 'g1' } }), null, r.token);
    expect(inBridge.statusCode).toBe(200);
    bridgeTest.cancelPendingDisconnect('g1');

    binding.channelObj.members.clear();
    const adminSetup = makeVoiceGuild({ memberPerms: [], admin: true });
    const adminClient = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', adminSetup.guild]]), fetch: async () => adminSetup.guild } };
    const ra = mountVoice({ getClientInstance: () => adminClient });
    const admin = await runLast(ra.post['/api/beta/voice/discord/disconnect'], baseReq({ body: { guildId: 'g1' } }), null, ra.token);
    expect(admin.statusCode).toBe(200);
    bridgeTest.cancelPendingDisconnect('g1');

    const leaderSetup = makeVoiceGuild({ memberPerms: [], leader: true });
    const leaderClient = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', leaderSetup.guild]]), fetch: async () => leaderSetup.guild } };
    const rl = mountVoice({ getClientInstance: () => leaderClient });
    const leader = await runLast(rl.post['/api/beta/voice/discord/disconnect'], baseReq({ body: { guildId: 'g1' } }), null, rl.token);
    expect(leader.statusCode).toBe(200);
    bridgeTest.cancelPendingDisconnect('g1');

    const ownerSetup = makeVoiceGuild({ memberPerms: [] });
    ownerSetup.guild.members.cache.delete('u1');
    const ownerClient = { isDummy: false, user: { id: 'bot1' }, guilds: { cache: new Map([['g1', ownerSetup.guild]]), fetch: async () => ownerSetup.guild } };
    const ro = mountVoice({ userId: 'owner-1', role: 'owner', getClientInstance: () => ownerClient });
    const owner = await runLast(ro.post['/api/beta/voice/discord/disconnect'], baseReq({ body: { guildId: 'g1' } }), null, ro.token);
    expect(owner.statusCode).toBe(200);
    bridgeTest.cancelPendingDisconnect('g1');
  });
});

describe('webhook author attribution and mention handling', () => {
  it('resolves a mirrored webhook message to the guild member instead of the webhook id', async () => {
    const m = mountBeta();
    const ch = m.guild.channels.cache.get('c1');
    ch.fetchWebhooks = async () => [{
      id: 'app-hook-1',
      name: 'MoonStomper Chat',
      token: 'tok',
      send: async (opts) => ({
        id: 'm-app-seed',
        content: opts.content,
        createdTimestamp: Date.now(),
        reference: null,
        member: null,
      }),
    }];
    const sent = await runLast(m.routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: 'seed' },
    }), null, m.token);
    expect(sent.statusCode).toBe(200);
    await m.client.emit('messageCreate', {
      id: 'm-hook-mirror',
      guildId: 'g1',
      channelId: 'c1',
      content: 'app send',
      createdTimestamp: Date.now(),
      webhookId: 'app-hook-1',
      author: { id: 'app-hook-1', username: 'Tester', bot: true },
      channel: ch,
    });
    const row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-hook-mirror');
    expect(row.author_id).toBe('u1');
  });

  it('does not name-resolve an external webhook message', async () => {
    const m = mountBeta();
    const ch = m.guild.channels.cache.get('c1');
    await m.client.emit('messageCreate', {
      id: 'm-external-hook',
      guildId: 'g1',
      channelId: 'c1',
      content: 'external webhook',
      createdTimestamp: Date.now(),
      webhookId: 'external-hook-1',
      author: { id: 'external-hook-1', username: 'Tester', bot: true },
      channel: ch,
    });
    const row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-external-hook');
    expect(row.author_id).toBe('external-hook-1');
  });

  it('never re-attributes a stored real author when another member resolves by display name', async () => {
    const m = mountBeta();
    const ch = m.guild.channels.cache.get('c1');
    await storeDiscordMessage(m.ctx, 'g1', 'c1', {
      id: 'm-old-a',
      content: 'old message',
      createdTimestamp: Date.now(),
    }, { id: 'u1', username: 'Alice' });
    let row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-old-a');
    expect(row.author_id).toBe('u1');

    m.guild.members.cache.set('uBob', {
      id: 'uBob',
      displayName: 'Alice',
      user: { username: 'bob', bot: false },
      displayAvatarURL: () => 'https://cdn/bob.png',
    });
    await m.client.emit('messageCreate', {
      id: 'm-old-a',
      guildId: 'g1',
      channelId: 'c1',
      content: '**Alice:** old message',
      createdTimestamp: Date.now(),
      author: { id: 'bot1', username: 'MoonStomper', bot: true },
      channel: ch,
    });
    row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-old-a');
    expect(row.author_id).toBe('u1');
  });

  it('can replace a stored bot/webhook author id with a name-resolved member', async () => {
    const m = mountBeta();
    const ch = m.guild.channels.cache.get('c1');
    await m.client.emit('messageCreate', {
      id: 'm-bot-resolved',
      guildId: 'g1',
      channelId: 'c1',
      content: '**NewName:** hello',
      createdTimestamp: Date.now(),
      author: { id: 'bot1', username: 'MoonStomper', bot: true },
      channel: ch,
    });
    let row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-bot-resolved');
    expect(row.author_id).toBe('bot1');
    m.guild.members.cache.set('uNew', {
      id: 'uNew',
      displayName: 'NewName',
      user: { username: 'newname', bot: false },
      displayAvatarURL: () => 'https://cdn/new.png',
    });
    await m.client.emit('messageCreate', {
      id: 'm-bot-resolved',
      guildId: 'g1',
      channelId: 'c1',
      content: '**NewName:** hello',
      createdTimestamp: Date.now(),
      author: { id: 'bot1', username: 'MoonStomper', bot: true },
      channel: ch,
    });
    row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-bot-resolved');
    expect(row.author_id).toBe('uNew');
  });

  it('updates a webhook author id when the REST route stores after the mirror, but never downgrades a real author', async () => {
    const m = mountBeta();
    const ch = m.guild.channels.cache.get('c1');
    await m.client.emit('messageCreate', {
      id: 'm-race-1',
      guildId: 'g1',
      channelId: 'c1',
      content: 'race one',
      createdTimestamp: Date.now(),
      webhookId: 'w1',
      author: { id: 'hook1', username: 'GhostName', bot: true },
      channel: ch,
    });
    let row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-race-1');
    expect(row.author_id).toBe('hook1');
    await storeDiscordMessage(m.ctx, 'g1', 'c1', {
      id: 'm-race-1',
      content: 'race one',
      createdTimestamp: Date.now(),
    }, { id: 'u1', username: 'Tester' });
    row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-race-1');
    expect(row.author_id).toBe('u1');

    await storeDiscordMessage(m.ctx, 'g1', 'c1', {
      id: 'm-race-2',
      content: 'race two',
      createdTimestamp: Date.now(),
    }, { id: 'u1', username: 'Tester' });
    await m.client.emit('messageCreate', {
      id: 'm-race-2',
      guildId: 'g1',
      channelId: 'c1',
      content: 'race two',
      createdTimestamp: Date.now(),
      webhookId: 'w1',
      author: { id: 'hook1', username: 'GhostName', bot: true },
      channel: ch,
    });
    row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-race-2');
    expect(row.author_id).toBe('u1');
  });

  it('keeps the real author for ordinary user messages that imitate the app format', async () => {
    const m = mountBeta();
    const ch = m.guild.channels.cache.get('c1');
    m.guild.members.cache.set('uAlice', {
      id: 'uAlice',
      displayName: 'Alice',
      user: { username: 'alice', bot: false },
      displayAvatarURL: () => 'https://cdn/alice.png',
    });
    await m.client.emit('messageCreate', {
      id: 'm-spoof-1',
      guildId: 'g1',
      channelId: 'c1',
      content: '**Alice:** hello there',
      createdTimestamp: Date.now(),
      author: { id: 'uAttacker', username: 'Attacker', bot: false },
      channel: ch,
    });
    const row = m.mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-spoof-1');
    expect(row.author_id).toBe('uAttacker');
    expect(row.username).toBe('Attacker');
  });

  it('drops role mentions and role parse for senders without MentionEveryone', async () => {
    const permsNoMention = ALL_TEXT_PERMS.filter((p) => p !== PermissionFlagsBits.MentionEveryone);
    const ch = makeBetaChannel(permsNoMention, { id: 'c1' });
    let captured = null;
    ch.fetchWebhooks = async () => [{
      name: 'MoonStomper Chat',
      token: 'tok',
      send: async (opts) => {
        captured = opts;
        return { id: 'm-mention', content: opts.content, createdTimestamp: Date.now(), reference: null, member: null };
      },
    }];
    const m = mountBeta({ memberPermissions: permsNoMention, channels: [ch] });
    const res = await runLast(m.routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: 'hey @Mod and <@&r1>', idempotency_key: 'mention-key' },
    }), null, m.token);
    expect(res.statusCode).toBe(200);
    expect(captured.allowedMentions.parse).not.toContain('roles');
    expect(captured.content).not.toContain('<@&r1>');
  });

  it('keeps role mentions for senders with MentionEveryone', async () => {
    const ch = makeBetaChannel(ALL_TEXT_PERMS, { id: 'c1' });
    let captured = null;
    ch.fetchWebhooks = async () => [{
      name: 'MoonStomper Chat',
      token: 'tok',
      send: async (opts) => {
        captured = opts;
        return { id: 'm-mention-ok', content: opts.content, createdTimestamp: Date.now(), reference: null, member: null };
      },
    }];
    const m = mountBeta({ channels: [ch] });
    const res = await runLast(m.routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: 'hey @Mod', idempotency_key: 'mention-ok-key' },
    }), null, m.token);
    expect(res.statusCode).toBe(200);
    expect(captured.allowedMentions.parse).toContain('roles');
    expect(captured.content).toContain('<@&r1>');
  });
});

describe('message history bounds and reply isolation', () => {
  function seedRows(mem, rows) {
    const now = Date.now();
    rows.forEach((r, i) => {
      mem.prepare(`INSERT INTO beta_discord_messages
        (guild_id, channel_id, message_id, author_id, username, avatar, color, content, reply_to, created_at)
        VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`)
        .run(r.guild || 'g1', r.channel || 'c1', r.id, r.author || 'u1', r.username || 'Tester', r.content, r.reply_to || null, now - (rows.length - i) * 1000);
    });
  }

  it('clamps negative limits and ignores negative cursors', async () => {
    const m = mountBeta();
    seedRows(m.mem, [
      { id: 'm1', content: 'one' },
      { id: 'm2', content: 'two' },
      { id: 'm3', content: 'three' },
    ]);
    const res = await runLast(m.routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      query: { limit: '-1', before: '-5', after: '-9' },
    }), null, m.token);
    expect(res.statusCode).toBe(200);
    expect(res.body.length).toBe(1);
  });

  it('throttles the initial history sync fetch instead of hitting Discord on every request', async () => {
    const m = mountBeta();
    const ch = m.guild.channels.cache.get('c1');
    const fetch = vi.fn(async () => new Map());
    ch.messages.fetch = fetch;
    const route = m.routes.get['/api/beta/servers/:guildId/:channelId/messages'];
    const first = await runLast(route, baseReq({ params: { guildId: 'g1', channelId: 'c1' } }), null, m.token);
    expect(first.statusCode).toBe(200);
    const second = await runLast(route, baseReq({ params: { guildId: 'g1', channelId: 'c1' } }), null, m.token);
    expect(second.statusCode).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('resolves reply references only within the same guild and channel', async () => {
    const m = mountBeta();
    seedRows(m.mem, [
      { id: 'dup-ref', channel: 'c2', username: 'OtherChannel', content: 'secret elsewhere' },
      { id: 'm-reply', channel: 'c1', username: 'Tester', content: 'my reply', reply_to: 'dup-ref' },
    ]);
    const res = await runLast(m.routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }), null, m.token);
    expect(res.statusCode).toBe(200);
    const reply = res.body.find((x) => x.message_id === 'm-reply');
    expect(reply).toBeTruthy();
    expect(reply.reply_author).toBeNull();
    expect(reply.reply_content).toBeNull();
  });
});

describe('voice stream caps, cleanup and shutdown', () => {
  it('caps SSE streams per peer and closes them when the peer leaves', async () => {
    const r = mountVoice();
    const joined = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }), null, r.token);
    const peerId = joined.body.peerId;
    const streams = [];
    for (let i = 0; i < voiceTest.MAX_STREAMS_PER_PEER; i++) {
      const stream = mockRes();
      const req = baseReq({
        params: { room: 'vc-beta' },
        query: { peerId },
        headers: { authorization: `Bearer ${r.token}` },
      });
      for (const h of r.get['/api/beta/voice/:room/events']) {
        await h(req, stream, () => {});
      }
      streams.push(stream);
    }
    const over = await runLast(r.get['/api/beta/voice/:room/events'], baseReq({
      params: { room: 'vc-beta' }, query: { peerId },
    }), null, r.token);
    expect(over.statusCode).toBe(429);

    await runLast(r.post['/api/beta/voice/:room/leave'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId },
    }), null, r.token);
    for (const stream of streams) expect(stream.writableEnded).toBe(true);
    expect(voiceTest.sseRooms.size).toBe(0);
  });

  it('removes the oldest peer when a user exceeds three peers in one room', async () => {
    const r = mountVoice();
    const ids = [];
    for (let i = 0; i < 4; i++) {
      const res = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
        params: { room: 'vc-beta' }, body: { username: 'Same' },
      }), null, r.token);
      expect(res.statusCode).toBe(200);
      ids.push(res.body.peerId);
    }
    const room = voiceTest.rooms.get('vc-beta');
    expect(room.peers.size).toBe(3);
    expect(room.peers.has(ids[0])).toBe(false);
    expect(room.peers.has(ids[1])).toBe(true);
    expect(room.peers.has(ids[3])).toBe(true);
  });

  it('clears all voice maps and closes streams on shutdown', async () => {
    const r = mountVoice();
    const joined = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }), null, r.token);
    const peerId = joined.body.peerId;
    const stream = mockRes();
    const req = baseReq({
      params: { room: 'vc-beta' },
      query: { peerId },
      headers: { authorization: `Bearer ${r.token}` },
    });
    for (const h of r.get['/api/beta/voice/:room/events']) {
      await h(req, stream, () => {});
    }
    await runLast(r.post['/api/beta/voice/:room/metrics'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId, stats: { rttMs: 20 } },
    }), null, r.token);
    voiceTest.parentOverrides.set('vc-beta', new Map([['x', 'y']]));
    bridgeTest.bindings.set('g1', {
      guildId: 'g1', channelId: 'vc1', channelObj: { id: 'vc1', guild: { id: 'g1' } },
      connection: { state: { status: 'ready' }, destroy() {} }, media: null, humans: new Set(),
    });
    await shutdownVoice();
    expect(stream.writableEnded).toBe(true);
    expect(voiceTest.rooms.size).toBe(0);
    expect(voiceTest.sseRooms.size).toBe(0);
    expect(voiceTest.parentOverrides.size).toBe(0);
    expect(voiceTest.peerMetrics.size).toBe(0);
    expect(bridgeTest.bindings.size).toBe(0);
  });
});

describe('beta stream caps and shutdown', () => {
  it('caps chat SSE streams per user and closes them on shutdown', async () => {
    const m = mountBeta();
    const route = m.routes.get['/api/beta/stream'];
    const streams = [];
    for (let i = 0; i < 5; i++) {
      const stream = mockRes();
      await runLast(route, baseReq({ query: { guild: 'g1', channel: 'c1' } }), stream, m.token);
      streams.push(stream);
    }
    const over = await runLast(route, baseReq({ query: { guild: 'g1', channel: 'c1' } }), null, m.token);
    expect(over.statusCode).toBe(429);
    closeBetaStreams();
    for (const stream of streams) expect(stream.writableEnded).toBe(true);
  });
});

describe('signal rate limiting', () => {
  it('rate limits by user and room after validating the peer', async () => {
    const r = mountVoice();
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({ params: { room: 'vc-beta' } }), null, r.token);
    const b = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({ params: { room: 'vc-beta' } }), null, r.token);
    const signalRoute = r.post['/api/beta/voice/:room/signal'];
    for (let i = 0; i < 301; i++) {
      await runLast(signalRoute, baseReq({
        params: { room: 'vc-beta' },
        body: { peerId: a.body.peerId, to: b.body.peerId, type: 'candidate', payload: { c: i } },
      }), null, r.token);
    }
    const otherPeer = await runLast(signalRoute, baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: b.body.peerId, to: a.body.peerId, type: 'candidate', payload: {} },
    }), null, r.token);
    expect(otherPeer.statusCode).toBe(429);

    for (let i = 0; i < 305; i++) {
      const invalid = await runLast(signalRoute, baseReq({
        params: { room: 'vc-beta' },
        body: { peerId: `ghost-${i}`, to: a.body.peerId, type: 'candidate', payload: {} },
      }), null, r.token);
      expect(invalid.statusCode).toBe(404);
    }
  });
});

describe('voice signaling websocket limits and revocation', () => {
  it('bounds voice:join frames on a websocket session', async () => {
    const routes = { get: {}, post: {} };
    const app = {
      get: (p, ...h) => { routes.get[p] = h; },
      post: (p, ...h) => { routes.post[p] = h; },
      use: () => {},
    };
    registerBetaVoiceRoutes(app, {
      requireAuth: () => {},
      getClientInstance: () => null,
      verifyToken: (token) => (token === 'ws-token' ? { userId: 'ws-u1', username: 'WS', role: 'user' } : null),
    });
    const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
    server.on('upgrade', (request, socket, head) => {
      if ((request.url || '').split('?')[0] === '/beta/voice/signal') {
        handleVoiceSignalUpgrade(request, socket, head);
      } else socket.destroy();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/beta/voice/signal`, {
      headers: { Cookie: 'jwt_token=ws-token' },
    });
    const messages = [];
    ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
    await once(ws, 'open');
    try {
      for (let i = 0; i < 65; i++) {
        ws.send(JSON.stringify({ event: 'voice:join', data: { roomId: 'vc-beta', username: 'WS' } }));
      }
      const limited = await vi.waitFor(() => {
        const found = messages.find((m) => m.event === 'error' && /Slow down/.test(m.data?.error || ''));
        if (!found) throw new Error('waiting for ws rate limit');
        return found;
      }, { timeout: 5000 });
      expect(limited.data.error).toMatch(/Slow down/);
    } finally {
      ws.terminate();
      closeVoiceSignaling();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('rechecks WebSocket peer access once a minute and keeps lastSeen alive', async () => {
    const state = { deny: false };
    const resolver = async () => (state.deny ? { status: 403, error: 'No access' } : { channelName: 'Voice' });
    const routes = { get: {}, post: {} };
    const app = {
      get: (p, ...h) => { routes.get[p] = h; },
      post: (p, ...h) => { routes.post[p] = h; },
      use: () => {},
    };
    registerBetaVoiceRoutes(app, {
      requireAuth: () => {},
      getClientInstance: () => null,
      resolveVoiceChannel: resolver,
      verifyToken: (token) => (token === 'ws-token' ? { userId: 'ws-u1', username: 'WS', role: 'user' } : null),
    });
    const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
    server.on('upgrade', (request, socket, head) => {
      if ((request.url || '').split('?')[0] === '/beta/voice/signal') {
        handleVoiceSignalUpgrade(request, socket, head);
      } else socket.destroy();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/beta/voice/signal`, {
      headers: { Cookie: 'jwt_token=ws-token' },
    });
    const messages = [];
    ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
    await once(ws, 'open');
    try {
      ws.send(JSON.stringify({
        event: 'voice:join',
        data: { roomId: 'vc-ch1', guildId: 'g1', channelId: 'ch1', username: 'WS' },
      }));
      const joined = await vi.waitFor(() => {
        const found = messages.find((m) => m.event === 'voice:peers');
        if (!found) throw new Error('waiting for voice:peers');
        return found;
      }, { timeout: 5000 });
      const peerId = joined.data.selfId;
      const room = voiceTest.rooms.get('vc-ch1');
      const session = [...voiceTest.wsSessions.values()].find((s) => s.userId === 'ws-u1');
      expect(session).toBeTruthy();
      room.peers.get(peerId).lastSeen = 1;
      session.lastAccessCheck = Date.now();
      voiceTest.heartbeatVoiceSockets();
      expect(room.peers.get(peerId).lastSeen).toBeGreaterThan(1);

      session.lastAccessCheck = 0;
      state.deny = true;
      voiceTest.heartbeatVoiceSockets();
      await vi.waitFor(() => {
        expect(voiceTest.rooms.get('vc-ch1')?.peers.has(peerId) || false).toBe(false);
      }, { timeout: 2000 });
    } finally {
      ws.terminate();
      closeVoiceSignaling();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('rejects a revoked session on websocket upgrade and bridge authorization', async () => {
    const prev = process.env.MOONSTOMPER_APP_DB;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-voice-revoked-'));
    process.env.MOONSTOMPER_APP_DB = path.join(dir, 'test.db');
    resetAppDbForTests();
    clearSessionCutoffCache();
    try {
      const now = Date.now();
      await appRun(
        `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        ['u-revoked', 'revoked', 'revoked', 'hash', now, now]
      );
      const cutoff = Math.floor(now / 1000) + 3600;
      await appRun('UPDATE app_users SET sessions_valid_after = ? WHERE discord_user_id = ?', [cutoff, 'u-revoked']);
      clearSessionCutoffCache();
      const token = sign({ userId: 'u-revoked', username: 'Revoked', iat: Math.floor(now / 1000) - 100 });

      const routes = { get: {}, post: {} };
      const app = {
        get: (p, ...h) => { routes.get[p] = h; },
        post: (p, ...h) => { routes.post[p] = h; },
        use: () => {},
      };
      registerBetaVoiceRoutes(app, {
        requireAuth: () => {},
        getClientInstance: () => null,
        verifyToken: (t) => {
          if (t !== token) return null;
          return jwt.verify(token, JWT_SECRET);
        },
      });
      const socket = {
        writable: true,
        destroyed: false,
        written: '',
        once() {},
        write(chunk) { this.written += String(chunk); },
        destroy() { this.destroyed = true; },
      };
      handleVoiceSignalUpgrade({ headers: { cookie: `jwt_token=${token}` } }, socket, null);
      expect(socket.written).toContain('401');
      expect(socket.destroyed).toBe(true);

      const bridge = await authorizeVoiceBridge(null, 'g1', jwt.verify(token, JWT_SECRET), { ownerId: 'owner-1' });
      expect(bridge.ok).toBe(false);
      expect(bridge.status).toBe(401);
    } finally {
      resetAppDbForTests();
      clearSessionCutoffCache();
      if (prev === undefined) delete process.env.MOONSTOMPER_APP_DB;
      else process.env.MOONSTOMPER_APP_DB = prev;
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
    }
  });
});
