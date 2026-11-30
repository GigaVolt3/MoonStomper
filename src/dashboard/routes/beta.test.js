import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Database from 'libsql';
import jwt from 'jsonwebtoken';
import { registerBetaRoutes, bus, evictChannelWebhook, extractMediaUrls, storeDiscordMessage, resetBetaRateLimits } from './beta.js';
import { resetMemberCache } from './betaAuth.js';
import { isUserActive, resetPresenceForTests } from '../../services/discordPresence.js';
import { ensureBetaSchema } from '../../database/betaChatDb.js';
import { resetRateLimiter } from '../../utils/rateLimiter.js';
import { createAuthMiddleware } from '../middleware/auth.js';




const JWT_SECRET = 'beta-mirror-test-secret-0123456789abcdef';
const sign = ({ userId = 'u1', username = 'Tester', role = 'user', sharedGuilds = ['g1'], managedGuilds = [] } = {}) =>
  jwt.sign({ userId, username, avatar: null, role, sharedGuilds, managedGuilds }, JWT_SECRET, { expiresIn: '1h' });

const auth = createAuthMiddleware({
  JWT_SECRET,
  memoryDb: { prepare: () => ({ get: () => null }) },
  discordAuthCache: new Map(),
  getClientInstance: () => null,
  OWNER_ID: 'owner-1',
  tursoHelpers: { memoryGet: async () => null },
});

const handlerToken = new WeakMap();

beforeEach(() => {
  resetBetaRateLimits();
  resetRateLimiter();
  resetMemberCache();
});





function mockChannel(over = {}) {
  return {
    id: 'c1',
    name: 'general',
    type: 0,
    topic: 'hangout',
    nsfw: false,
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    messages: { fetch: async () => new Map() },
    send: async (opts) => ({
      id: 'm-sent', content: opts.content, createdTimestamp: Date.now(),
      reference: null, member: null,
    }),
    fetchWebhooks: async () => [],
    createWebhook: async () => ({
      send: async (opts) => ({
        id: 'm-hook', content: opts.content, createdTimestamp: Date.now(),
        reference: null, member: null,
      }),
    }),
    ...over,
  };
}

function mockGuild(memberOk = true) {
  const member = memberOk ? {
    displayName: 'Tester',
    displayHexColor: '#ff0000',
    displayAvatarURL: () => 'https://cdn/avatar.png',
    roles: { cache: new Map([['r1', { id: 'r1' }]]) },
  } : null;
  const ch = mockChannel();
  const guild = {
    id: 'g1',
    name: 'Test Server',
    memberCount: 42,
    iconURL: () => null,
    members: {
      me: { id: 'bot1' },
      cache: new Map(member ? [['u1', member]] : []),
      fetch: async (id) => { if (id === 'u1' && member) return member; throw new Error('no member'); },
    },
    channels: {
      cache: new Map([[ch.id, ch]]),
      fetch: async (id) => {
        if (id && id !== ch.id) throw new Error('no channel');
        return id ? ch : new Map([[ch.id, ch]]);
      },
    },
    roles: {
      cache: new Map([['r1', { id: 'r1', name: 'Mod', hexColor: '#ff0000', position: 2 }]]),
      fetch: async () => new Map(),
    },
  };
  return guild;
}

function mount({ memberOk = true, role = 'user', shared = ['g1'], managed = [], engine = null, clientPresent = true } = {}) {
  const routes = { get: {}, post: {}, patch: {}, delete: {} };
  const middlewares = [];
  const mem = new Database(':memory:');
  ensureBetaSchema(mem);
  const guild = mockGuild(memberOk);
  const eventListeners = new Map();
  const client = {
    isDummy: false,
    user: { id: 'bot1' },
    guilds: { cache: new Map([['g1', guild]]) },
    channels: {
      cache: new Map(),
      fetch: async (id) => guild.channels.cache.get(id) || null,
    },
    on: (evt, fn) => {
      const list = eventListeners.get(evt) || [];
      list.push(fn);
      eventListeners.set(evt, list);
    },
    off: (evt, fn) => {
      const list = eventListeners.get(evt) || [];
      eventListeners.set(evt, list.filter(f => f !== fn));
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
    use: (p, ...h) => {
      if (typeof p === 'string') middlewares.push({ prefix: p, handlers: h });
      else middlewares.push({ prefix: '', handlers: [p, ...h] });
    },
  };
  const user = { userId: 'u1', username: 'Tester', avatar: null, role, sharedGuilds: shared, managedGuilds: managed };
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
    engine,
  };
  registerBetaRoutes(app, ctx);
  const token = sign({ userId: user.userId, username: user.username, role, sharedGuilds: shared, managedGuilds: managed });
  for (const method of Object.values(routes)) {
    for (const chain of Object.values(method)) handlerToken.set(chain, token);
  }
  return { routes, guild, client, mem, ctx, middlewares, token };
}

function mockRes() {
  const chunks = [];
  const listeners = new Map();
  return {
    statusCode: 200,
    body: null,
    headers: {},
    chunks,
    writableEnded: false,
    setHeader(k, v) { this.headers[k] = v; this.headers[k.toLowerCase()] = v; },
    clearCookie() {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    write(c) { chunks.push(c); },
    flushHeaders() {},
    flush() {},
    end() { this.writableEnded = true; this.emit('close'); return this; },
    on(evt, fn) {
      const list = listeners.get(evt) || [];
      list.push(fn);
      listeners.set(evt, list);
    },
    emit(evt, ...args) {
      const list = listeners.get(evt) || [];
      for (const fn of list) fn(...args);
    },
  };
}

async function runLast(handlers, req, resInstance = null) {
  const res = resInstance || mockRes();
  if (req.auth !== false && !req.headers.authorization) {
    const token = handlerToken.get(handlers);
    if (token) req.headers.authorization = `Bearer ${token}`;
  }
  for (const h of handlers) {
    let nextCalled = false;
    await h(req, res, () => { nextCalled = true; });
    if (!nextCalled) break;
  }
  return res;
}

const baseReq = (over = {}) => {
  const listeners = new Map();
  return {
    query: {},
    body: {},
    params: {},
    headers: {},
    on(evt, fn) {
      const list = listeners.get(evt) || [];
      list.push(fn);
      listeners.set(evt, list);
    },
    emit(evt, ...args) {
      const list = listeners.get(evt) || [];
      for (const fn of list) fn(...args);
    },
    ...over,
  };
};

describe('beta discord mirror', () => {
  beforeEach(() => {
    resetBetaRateLimits();
    resetMemberCache();
  });
  it('lists shared servers', async () => {
    const { routes } = mount();
    const res = await runLast(routes.get['/api/beta/servers'], baseReq());
    expect(res.statusCode).toBe(200);
    expect(res.body.map(g => g.id)).toContain('g1');
  });

  it('lists text channels + roles with member color', async () => {
    const { routes } = mount();
    const res = await runLast(routes.get['/api/beta/servers/:guildId/channels'], baseReq({
      params: { guildId: 'g1' },
    }));
    expect(res.statusCode).toBe(200);
    expect(res.body.channels.map(c => c.id)).toContain('c1');
    expect(res.body.channels[0].canSend).toBe(true);
    expect(res.body.roles.map(r => r.id)).toContain('r1');
    expect(res.body.myColor).toBe('#ff0000');
  });

  it('denies channels when member is missing', async () => {
    const { routes } = mount({ memberOk: false });
    const res = await runLast(routes.get['/api/beta/servers/:guildId/channels'], baseReq({
      params: { guildId: 'g1' },
    }));
    expect(res.statusCode).toBe(403);
  });

  it('send -> history roundtrip via webhook', async () => {
    const { routes } = mount();
    const posted = await runLast(routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: 'hello discord' },
    }));
    expect(posted.statusCode).toBe(200);
    expect(posted.body.content).toBe('hello discord');
    expect(posted.body.via).toBe('webhook');
    expect(posted.body.username).toBe('Tester');
    const hist = await runLast(routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }));
    expect(hist.body.length).toBe(1);
    expect(hist.body[0].content).toBe('hello discord');
  });

  it('rejects empty messages', async () => {
    const { routes } = mount();
    const res = await runLast(routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: '   ' },
    }));
    expect(res.statusCode).toBe(400);
  });

  it('hides role-restricted channels the member cannot see', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    ch.permissionsFor = () => ({ has: () => false });
    const res = await runLast(routes.get['/api/beta/servers/:guildId/channels'], baseReq({
      params: { guildId: 'g1' },
    }));
    expect(res.statusCode).toBe(200);
    expect(res.body.channels).toEqual([]);
  });

  it('unfurl rejects bad and unsupported URLs without network', async () => {
    const { routes } = mount();
    const bad = await runLast(routes.get['/api/beta/unfurl'], baseReq({ query: { url: 'not a url' } }));
    expect(bad.statusCode).toBe(400);
    const nope = await runLast(routes.get['/api/beta/unfurl'], baseReq({ query: { url: 'https://evil.example/x.gif' } }));
    expect(nope.statusCode).toBe(400);
  });

  it('resolves mention syntax to display names', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    guild.members.cache.set('9001', { displayName: 'Niner', user: { username: 'niner' } });
    ch.messages.fetch = async () => new Map([
      ['m-men', { id: 'm-men', content: 'hi <@9001> and <@&r1> see <#c1>', createdTimestamp: Date.now() - 1000, reference: null, member: null, author: { id: 'u2', username: 'Other' } }],
    ]);
    const hist = await runLast(routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }));
    expect(hist.body[0].content).toBe('hi @Niner and @Mod see #general');
  });

  it('orders by Discord time, not insert order', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    const now = Date.now();
    ch.messages.fetch = async () => new Map([

      ['m-new', { id: 'm-new', content: 'new', createdTimestamp: now - 1000, reference: null, member: null, author: { id: 'u2', username: 'Other' } }],
    ]);
    await runLast(routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }));
    ch.messages.fetch = async () => new Map([
      ['m-old', { id: 'm-old', content: 'old', createdTimestamp: now - 60000, reference: null, member: null, author: { id: 'u2', username: 'Other' } }],
    ]);
    const hist = await runLast(routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }));
    expect(hist.body.map(m => m.content)).toEqual(['old', 'new']);
  });

  it('drops spam floods (>15/min/author) from the mirror', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    const flood = new Map();
    for (let i = 0; i < 20; i++) {
      flood.set('s' + i, { id: 's' + i, content: 'spam ' + i, createdTimestamp: 1000 + i, reference: null, member: null, author: { id: 'spammer', username: 'Spammer' } });
    }
    ch.messages.fetch = async () => flood;
    const hist = await runLast(routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }));
    expect(hist.body.length).toBe(15);
  });

  it('backfills webhook + fallback posts with member attribution', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    ch.messages.fetch = async () => new Map([
      ['m-hook', { id: 'm-hook', content: 'app send', createdTimestamp: 1000, reference: null, member: null, webhookId: 'w1', author: { id: 'hook1', username: 'Tester', bot: true } }],
      ['m-fb', { id: 'm-fb', content: '**Tester:** fallback send', createdTimestamp: 2000, reference: null, member: null, author: { id: 'bot1', username: 'Bot', bot: true } }],
    ]);
    const hist = await runLast(routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }));
    expect(hist.body.map(m => [m.username, m.content])).toEqual([
      ['Tester', 'app send'],
      ['Tester', 'fallback send'],
    ]);

    expect(hist.body[1].author_id).toBe('u1');
    expect(hist.body[1].avatar).toBe('https://cdn/avatar.png');
  });

  it('skips media-only messages on backfill', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    ch.messages.fetch = async () => new Map([
      ['m1', { id: 'm1', content: 'real text', createdTimestamp: 1000, reference: null, member: null, author: { id: 'u2', username: 'Other' } }],
      ['m2', { id: 'm2', content: '   ', createdTimestamp: 2000, reference: null, member: null, author: { id: 'u2', username: 'Other' } }],
    ]);
    const hist = await runLast(routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }));
    expect(hist.body.map(m => m.content)).toEqual(['real text']);
  });

  it('lists members and roles for mention autocomplete', async () => {
    const { routes, guild } = mount();
    guild.members.cache.set('u2', {
      id: 'u2',
      displayName: 'Alice',
      user: { username: 'alice', bot: false },
      displayAvatarURL: () => 'https://cdn/alice.png',
      displayHexColor: '#00ff00',
    });
    const res = await runLast(routes.get['/api/beta/servers/:guildId/members'], baseReq({
      params: { guildId: 'g1' },
    }));
    expect(res.statusCode).toBe(200);
    expect(res.body.members.some(m => m.displayName === 'Alice')).toBe(true);
    expect(res.body.roles.some(r => r.name === 'Mod')).toBe(true);
  });

  it('sends replies with discord reply payload and converts mentions to discord tags', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    let capturedSend = null;
    ch.send = async (opts) => {
      capturedSend = opts;
      return {
        id: 'm-reply-123',
        content: opts.content,
        createdTimestamp: Date.now(),
        reference: { messageId: opts.reply?.messageReference },
        member: null,
      };
    };
    const res = await runLast(routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: 'hello @Tester and @Mod', reply_to: 'm-orig-999' },
    }));
    expect(res.statusCode).toBe(200);
    expect(capturedSend).toBeTruthy();
    expect(capturedSend.reply.messageReference).toBe('m-orig-999');
    expect(capturedSend.allowedMentions.parse).toContain('users');
    expect(capturedSend.content).toContain('<@u1>');
    expect(capturedSend.content).toContain('<@&r1>');
    expect(res.body.reply_to).toBe('m-orig-999');
  });

  it('resolves reply_author and reply_content when querying messages', async () => {
    resetRateLimiter();
    if (typeof resetBetaRateLimits === 'function') resetBetaRateLimits();
    evictChannelWebhook('c1');
    const { routes, guild, ctx } = mount();
    await storeDiscordMessage(ctx, 'g1', 'c1', {
      id: 'm-orig-999',
      content: 'Original message text',
      createdTimestamp: Date.now() - 5000,
      author: { id: 'u-orig', username: 'Voltz_Master' },
    });

    const ch = guild.channels.cache.get('c1');
    ch.send = async (opts) => ({
      id: 'm-reply-123',
      content: opts.content,
      createdTimestamp: Date.now(),
      reference: { messageId: 'm-orig-999' },
      member: null,
      author: { id: 'u1', username: 'Tester' },
    });

    const replyPost = await runLast(routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
      body: { content: 'Reply text', reply_to: 'm-orig-999' },
    }));
    expect(replyPost.statusCode).toBe(200);

    const hist = await runLast(routes.get['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' },
    }));

    expect(hist.statusCode).toBe(200);
    const replyMsg = hist.body.find(m => m.message_id === 'm-reply-123');
    expect(replyMsg).toBeTruthy();
    expect(replyMsg.reply_to).toBe('m-orig-999');
    expect(replyMsg.reply_author).toBe('Voltz_Master');
    expect(replyMsg.reply_content).toBe('Original message text');
  });

  it('mirrors incoming Discord messageCreate events into sqlite and emits to bus and engine', async () => {
    const onStored = vi.fn().mockResolvedValue();
    const { client, mem, guild } = mount({ engine: { onStoredMessage: onStored } });
    const ch = guild.channels.cache.get('c1');

    const msg = {
      id: 'm-live-101',
      guildId: 'g1',
      channelId: 'c1',
      content: 'Realtime incoming Discord chat',
      createdTimestamp: Date.now(),
      author: { id: 'u99', username: 'DiscordFriend', displayAvatarURL: () => 'https://cdn/friend.png' },
      channel: ch,
    };

    await client.emit('messageCreate', msg);

    const row = mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-live-101');
    expect(row).toBeTruthy();
    expect(row.content).toBe('Realtime incoming Discord chat');
    expect(row.username).toBe('DiscordFriend');
    expect(row.author_id).toBe('u99');
    expect(onStored).toHaveBeenCalled();
  });

  it('records author activity for push suppression on incoming messages', async () => {
    resetPresenceForTests();
    const { client, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    await client.emit('messageCreate', {
      id: 'm-pres-1', guildId: 'g1', channelId: 'c1', content: 'hello all',
      createdTimestamp: Date.now(),
      author: { id: 'uPresence', username: 'ActiveChatter' }, channel: ch,
    });

    await expect(isUserActive('uPresence')).resolves.toBe(true);
    resetPresenceForTests();
  });

  it('resolves uncached channels via fetch fallback in messageCreate', async () => {
    const { client, mem, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    const fetchSpy = vi.fn().mockResolvedValue(ch);
    client.channels.fetch = fetchSpy;

    const msg = {
      id: 'm-live-uncached',
      guildId: 'g1',
      channelId: 'c1',
      content: 'Message in uncached channel',
      createdTimestamp: Date.now(),
      author: { id: 'u50', username: 'UncachedUser' },
      channel: null,
    };

    await client.emit('messageCreate', msg);

    const row = mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-live-uncached');
    expect(row).toBeTruthy();
    expect(row.content).toBe('Message in uncached channel');
  });

  it('ignores messageCreate events from non-text channels and threads', async () => {
    const { client, mem } = mount();

    const voiceMsg = {
      id: 'm-voice-1',
      guildId: 'g1',
      channelId: 'c-voice',
      content: 'Voice chat text',
      createdTimestamp: Date.now(),
      author: { id: 'u10', username: 'VoiceUser' },
      channel: { id: 'c-voice', type: 2 },
    };
    await client.emit('messageCreate', voiceMsg);

    const threadMsg = {
      id: 'm-thread-1',
      guildId: 'g1',
      channelId: 'c-thread',
      content: 'Thread chat text',
      createdTimestamp: Date.now(),
      author: { id: 'u10', username: 'ThreadUser' },
      channel: { id: 'c-thread', type: 0, isThread: () => true },
    };
    await client.emit('messageCreate', threadMsg);

    const rowVoice = mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-voice-1');
    const rowThread = mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-thread-1');
    expect(rowVoice).toBeUndefined();
    expect(rowThread).toBeUndefined();
  });

  it('ignores bot announcements but mirrors app sends', async () => {
    const { client, mem, guild } = mount();
    const ch = guild.channels.cache.get('c1');


    const botAnnounce = {
      id: 'm-bot-ann',
      guildId: 'g1',
      channelId: 'c1',
      content: 'Server maintenance scheduled',
      createdTimestamp: Date.now(),
      author: { id: 'bot1', username: 'MoonStomper', bot: true },
      channel: ch,
    };
    await client.emit('messageCreate', botAnnounce);


    const botFallback = {
      id: 'm-bot-fb',
      guildId: 'g1',
      channelId: 'c1',
      content: '**Alice:** App message through bot fallback',
      createdTimestamp: Date.now(),
      author: { id: 'bot1', username: 'MoonStomper', bot: true },
      channel: ch,
    };
    await client.emit('messageCreate', botFallback);

    const annRow = mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-bot-ann');
    const fbRow = mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get('m-bot-fb');
    expect(annRow).toBeUndefined();
    expect(fbRow).toBeTruthy();
    expect(fbRow.username).toBe('Alice');
    expect(fbRow.content).toBe('App message through bot fallback');
  });

  it('streams real-time messages over /api/beta/stream SSE', async () => {
    const { routes, client, guild } = mount();
    const ch = guild.channels.cache.get('c1');

    const req = baseReq({ query: { guild: 'g1', channel: 'c1' } });
    const streamRes = mockRes();


    await runLast(routes.get['/api/beta/stream'], req, streamRes);

    expect(streamRes.headers['content-type']).toBe('text/event-stream');
    expect(streamRes.headers['cache-control']).toBe('no-cache, no-transform');
    expect(streamRes.headers['connection']).toBe('keep-alive');


    const liveMsg = {
      id: 'm-stream-test-1',
      guildId: 'g1',
      channelId: 'c1',
      content: 'Realtime SSE live broadcast',
      createdTimestamp: Date.now(),
      author: { id: 'u77', username: 'LiveBroadcaster' },
      channel: ch,
    };
    await client.emit('messageCreate', liveMsg);


    expect(streamRes.chunks.length).toBeGreaterThan(0);
    const sseChunk = streamRes.chunks.find(c => c.includes('Realtime SSE live broadcast'));
    expect(sseChunk).toBeTruthy();
    expect(sseChunk.startsWith('data: ')).toBe(true);

    const parsed = JSON.parse(sseChunk.replace(/^data: /, '').trim());
    expect(parsed.message_id).toBe('m-stream-test-1');
    expect(parsed.content).toBe('Realtime SSE live broadcast');
    expect(parsed.username).toBe('LiveBroadcaster');


    req.emit('close');


    const beforeCount = streamRes.chunks.length;
    await client.emit('messageCreate', {
      id: 'm-stream-test-2',
      guildId: 'g1',
      channelId: 'c1',
      content: 'After disconnect',
      createdTimestamp: Date.now(),
      author: { id: 'u77', username: 'LiveBroadcaster' },
      channel: ch,
    });
    expect(streamRes.chunks.length).toBe(beforeCount);
  });

  it('allows capacitor and preview origins with credentials in CORS middleware', async () => {
    const { middlewares } = mount();
    const betaCors = middlewares.find(m => m.prefix === '/api/beta');
    expect(betaCors).toBeTruthy();

    const handler = betaCors.handlers[0];


    const reqCap = baseReq({
      method: 'OPTIONS',
      headers: { origin: 'capacitor://localhost' },
    });
    const resCap = mockRes();
    let nextCalled = false;
    await handler(reqCap, resCap, () => { nextCalled = true; });

    expect(resCap.headers['access-control-allow-origin']).toBe('capacitor://localhost');
    expect(resCap.headers['access-control-allow-credentials']).toBe('true');
    expect(resCap.headers['access-control-allow-methods']).toContain('GET');
    expect(resCap.headers['access-control-allow-methods']).toContain('POST');
    expect(resCap.headers['access-control-allow-methods']).toContain('OPTIONS');
    expect(resCap.statusCode).toBe(204);
  });

  it('trusts only the exact configured onrender service, never the suffix', async () => {
    const prev = process.env.BETA_ALLOWED_ORIGINS;
    const prevRender = process.env.RENDER_EXTERNAL_URL;
    process.env.BETA_ALLOWED_ORIGINS = 'https://moonstomper.onrender.com';
    delete process.env.RENDER_EXTERNAL_URL;
    try {
      const { middlewares } = mount();
      const handler = middlewares.find(m => m.prefix === '/api/beta').handlers[0];

      for (const origin of [
        'https://evil.onrender.com',
        'https://moonstomper.onrender.com.evil.test',
        'https://evil-test.onrender.com',
      ]) {
        const res = mockRes();
        let nextCalled = false;
        await handler(baseReq({ headers: { origin } }), res, () => { nextCalled = true; });
        expect(nextCalled, `${origin} must not be trusted`).toBe(true);
        expect(res.headers['access-control-allow-origin'], `${origin} must get no ACAO`).toBeUndefined();
      }

      const good = mockRes();
      await handler(baseReq({ headers: { origin: 'https://moonstomper.onrender.com' } }), good, () => {});
      expect(good.headers['access-control-allow-origin']).toBe('https://moonstomper.onrender.com');
    } finally {
      if (prev === undefined) delete process.env.BETA_ALLOWED_ORIGINS;
      else process.env.BETA_ALLOWED_ORIGINS = prev;
      if (prevRender === undefined) delete process.env.RENDER_EXTERNAL_URL;
      else process.env.RENDER_EXTERNAL_URL = prevRender;
    }
  });

  it('stream fails closed with 503 when the bot client is unavailable', async () => {
    const { routes } = mount({ clientPresent: false });
    const res = await runLast(routes.get['/api/beta/stream'], baseReq({
      query: { guild: 'g1', channel: 'c1' },
    }));
    expect(res.statusCode).toBe(503);
    expect(res.headers['Content-Type']).toBeUndefined();
  });
});

describe('beta translate proxy', () => {
  beforeEach(() => resetRateLimiter());
  afterEach(() => vi.unstubAllGlobals());

  it('translates through the service and returns text + detected language', async () => {
    const { routes } = mount();
    const fetchSpy = vi.fn(async () => ({
      status: 200, ok: true,
      json: async () => [[['hola mundo', 'xx', null, null, 10]], null, 'en'],
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const res = await runLast(routes.post['/api/beta/translate'], baseReq({ body: { q: 'hello world', to: 'es' } }));

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ text: 'hola mundo', detected: 'en', same: false });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const params = new URLSearchParams(String(fetchSpy.mock.calls[0][1].body));
    expect(params.get('tl')).toBe('es');
    expect(params.get('sl')).toBe('auto');
  });

  it('answers 400 for an unknown target language without calling Google', async () => {
    const { routes } = mount();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const res = await runLast(routes.post['/api/beta/translate'], baseReq({ body: { q: 'hello', to: 'not-a-lang' } }));

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Unknown target language/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers 400 when no target language is given', async () => {
    const { routes } = mount();
    const res = await runLast(routes.post['/api/beta/translate'], baseReq({ body: { q: 'hello' } }));
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(/Unknown target language/);
  });

  it('rate limits a single user past 10 requests per second', async () => {
    const { routes } = mount();
    vi.stubGlobal('fetch', vi.fn(async () => ({
      status: 200, ok: true,
      json: async () => [[['ok']], null, 'en'],
    })));

    let last = null;
    for (let i = 0; i < 11; i++) {
      last = await runLast(routes.post['/api/beta/translate'], baseReq({ body: { q: 'rate probe', to: 'fr' } }));
    }
    expect(last.statusCode).toBe(429);
    expect(last.body.error).toMatch(/Too many translation/);
  });

  it('serves the language list for settings pickers', async () => {
    const { routes } = mount();
    const res = await runLast(routes.get['/api/beta/translate/langs'], baseReq());
    expect(res.statusCode).toBe(200);
    expect(res.body.langs.en).toBe('English');
    expect(res.body.langs['zh-CN']).toBe('Chinese (Simplified)');
  });
});

describe('beta message edit/delete + snowflake cursors', () => {

  const MID = ['1000000000000000101', '1000000000000000102', '1000000000000000103'];
  function seed(mem, author = 'u1') {
    const now = Date.now();
    MID.forEach((mid, i) => {
      mem.prepare(`INSERT INTO beta_discord_messages
        (guild_id, channel_id, message_id, author_id, username, avatar, color, content, reply_to, created_at)
        VALUES ('g1', 'c1', ?, ?, 'Tester', NULL, NULL, ?, NULL, ?)`)
        .run(mid, author, 'msg' + (i + 1), now - (3 - i) * 1000);
    });
  }
  function singleMsgMocks(ch) {


    ch.messages.fetch = async (arg) => {
      if (typeof arg === 'string') {
        return { id: arg, edit: async () => {}, delete: async () => {} };
      }
      return new Map();
    };
  }

  it('pages with snowflake before/after cursors', async () => {
    const { routes, mem } = mount();
    seed(mem);
    const hist = '/api/beta/servers/:guildId/:channelId/messages';
    const newest = await runLast(routes.get[hist], baseReq({
      params: { guildId: 'g1', channelId: 'c1' }, query: { after: MID[0] },
    }));
    expect(newest.statusCode).toBe(200);
    expect(newest.body.map(m => m.message_id)).toEqual([MID[1], MID[2]]);
    const older = await runLast(routes.get[hist], baseReq({
      params: { guildId: 'g1', channelId: 'c1' }, query: { before: MID[2] },
    }));
    expect(older.statusCode).toBe(200);
    expect(older.body.map(m => m.message_id)).toEqual([MID[0], MID[1]]);
  });

  it('falls back to Discord fetch when the snowflake cursor was pruned', async () => {
    const { routes, mem, guild } = mount();
    seed(mem);

    mem.prepare('DELETE FROM beta_discord_messages WHERE message_id = ?').run(MID[0]);
    const ch = guild.channels.cache.get('c1');
    ch.messages.fetch = async () => new Map([
      ['1000000000000000099', { id: '1000000000000000099', content: 'older from discord', createdTimestamp: Date.now() - 99999, reference: null, member: null, author: { id: 'u2', username: 'Other' } }],
    ]);
    const hist = '/api/beta/servers/:guildId/:channelId/messages';
    const res = await runLast(routes.get[hist], baseReq({
      params: { guildId: 'g1', channelId: 'c1' }, query: { before: MID[0] },
    }));
    expect(res.statusCode).toBe(200);
    expect(res.body.map(m => m.message_id)).toContain('1000000000000000099');
  });

  it('lets the author edit their message and broadcasts type=edit', async () => {
    const { routes, guild } = mount();
    singleMsgMocks(guild.channels.cache.get('c1'));
    const sent = await runLast(routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' }, body: { content: 'original' },
    }));
    expect(sent.statusCode).toBe(200);
    const mid = sent.body.message_id;
    bus.removeAllListeners('g1:c1');
    const seen = [];
    bus.on('g1:c1', (m) => seen.push(m));
    const patched = await runLast(routes.patch['/api/beta/servers/:guildId/:channelId/messages/:messageId'], baseReq({
      params: { guildId: 'g1', channelId: 'c1', messageId: mid }, body: { content: 'edited text' },
    }));
    expect(patched.statusCode).toBe(200);
    expect(patched.body.content).toBe('edited text');
    expect(patched.body.type).toBe('edit');
    expect(seen.map(m => m.type)).toContain('edit');
    bus.removeAllListeners('g1:c1');
  });

  it('rejects edits of other members messages and empty edits', async () => {
    const { routes, mem, guild } = mount();
    singleMsgMocks(guild.channels.cache.get('c1'));
    seed(mem, 'u2');
    const patch = routes.patch['/api/beta/servers/:guildId/:channelId/messages/:messageId'];
    const forbidden = await runLast(patch, baseReq({
      params: { guildId: 'g1', channelId: 'c1', messageId: MID[0] }, body: { content: 'hijack' },
    }));
    expect(forbidden.statusCode).toBe(403);
    const empty = await runLast(patch, baseReq({
      params: { guildId: 'g1', channelId: 'c1', messageId: MID[0] }, body: { content: '   ' },
    }));
    expect(empty.statusCode).toBe(400);
    const missing = await runLast(patch, baseReq({
      params: { guildId: 'g1', channelId: 'c1', messageId: '1000000000000099999' }, body: { content: 'x' },
    }));
    expect(missing.statusCode).toBe(404);
  });

  it('lets the author delete their message and broadcasts type=delete', async () => {
    const { routes, mem, guild } = mount();
    singleMsgMocks(guild.channels.cache.get('c1'));
    const sent = await runLast(routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
      params: { guildId: 'g1', channelId: 'c1' }, body: { content: 'bye' },
    }));
    const mid = sent.body.message_id;
    bus.removeAllListeners('g1:c1');
    const seen = [];
    bus.on('g1:c1', (m) => seen.push(m));
    const del = await runLast(routes.delete['/api/beta/servers/:guildId/:channelId/messages/:messageId'], baseReq({
      params: { guildId: 'g1', channelId: 'c1', messageId: mid },
    }));
    expect(del.statusCode).toBe(200);
    expect(seen.map(m => m.type)).toContain('delete');
    const row = mem.prepare('SELECT * FROM beta_discord_messages WHERE message_id = ?').get(mid);
    expect(row).toBeUndefined();
    bus.removeAllListeners('g1:c1');
  });

  it('rejects deletes of other members messages', async () => {
    const { routes, mem, guild } = mount();
    singleMsgMocks(guild.channels.cache.get('c1'));
    seed(mem, 'u2');
    const res = await runLast(routes.delete['/api/beta/servers/:guildId/:channelId/messages/:messageId'], baseReq({
      params: { guildId: 'g1', channelId: 'c1', messageId: MID[1] },
    }));
    expect(res.statusCode).toBe(403);
  });

  it('refuses a demoted admin whose token still lists managedGuilds', async () => {
    // authorizeGuildAccess sees the live member without Administrator, so
    // isAdmin is false; the stale managedGuilds claim must not grant moderation.
    const { routes, mem, guild } = mount({ role: 'server_admin', shared: ['g1'], managed: ['g1'] });
    singleMsgMocks(guild.channels.cache.get('c1'));
    seed(mem, 'u2');
    const res = await runLast(routes.delete['/api/beta/servers/:guildId/:channelId/messages/:messageId'], baseReq({
      params: { guildId: 'g1', channelId: 'c1', messageId: MID[1] },
    }));
    expect(res.statusCode).toBe(403);
  });

  it('exposes lastMessageId on channels for unread tracking', async () => {
    const { routes, guild } = mount();
    guild.channels.cache.get('c1').lastMessageId = '1000000000000000103';
    const res = await runLast(routes.get['/api/beta/servers/:guildId/channels'], baseReq({
      params: { guildId: 'g1' },
    }));
    expect(res.statusCode).toBe(200);
    expect(res.body.channels[0].lastMessageId).toBe('1000000000000000103');
  });
});

describe('beta send fast path', () => {
  beforeEach(() => {
    resetMemberCache();
    evictChannelWebhook('c1');
    resetRateLimiter();
    if (typeof resetBetaRateLimits === 'function') resetBetaRateLimits();
  });

  const sendPost = (routes, content) => runLast(routes.post['/api/beta/servers/:guildId/:channelId/messages'], baseReq({
    params: { guildId: 'g1', channelId: 'c1' }, body: { content },
  }));

  it('resolves the sender via REST once, then serves repeat sends from cache', async () => {
    const { routes, guild } = mount();

    guild.members.cache.delete('u1');
    let restFetches = 0;
    const origFetch = guild.members.fetch;
    guild.members.fetch = async (id) => { restFetches++; return origFetch(id); };

    const r1 = await sendPost(routes, 'fast one');
    expect(r1.statusCode).toBe(200);
    const r2 = await sendPost(routes, 'fast two');
    expect(r2.statusCode).toBe(200);
    expect(restFetches).toBe(1);
  });

  it('validates a cached webhook zero times on repeat sends', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    let listCalls = 0;
    let hookValidations = 0;
    ch.fetchWebhooks = async () => {
      listCalls++;
      return [{
        name: 'MoonStomper Chat', token: 'tok',
        fetch: async () => { hookValidations++; return null; },
        send: async (opts) => ({ id: 'm-hook-' + listCalls + '-' + hookValidations, content: opts.content, createdTimestamp: Date.now(), reference: null, member: null }),
      }];
    };

    const r1 = await sendPost(routes, 'hook one');
    expect(r1.statusCode).toBe(200);
    expect(listCalls).toBe(1);
    const r2 = await sendPost(routes, 'hook two');
    expect(r2.statusCode).toBe(200);

    expect(listCalls).toBe(1);
    expect(hookValidations).toBe(0);
  });

  it('re-resolves once and retries when the cached hook is dead (10015)', async () => {
    const { routes, guild } = mount();
    const ch = guild.channels.cache.get('c1');
    let listCalls = 0;
    let sendCalls = 0;
    const deadHook = {
      name: 'MoonStomper Chat', token: 'tok',
      send: async () => { sendCalls++; const e = new Error('Unknown Webhook'); e.code = 10015; throw e; },
    };
    ch.fetchWebhooks = async () => {
      listCalls++;

      if (listCalls === 1) return [deadHook];
      return [{
        name: 'MoonStomper Chat', token: 'tok2',
        send: async (opts) => { sendCalls++; return { id: 'm-hook-live', content: opts.content, createdTimestamp: Date.now(), reference: null, member: null }; },
      }];
    };

    const r = await sendPost(routes, 'self heal me');
    expect(r.statusCode).toBe(200);
    expect(r.body.content).toBe('self heal me');
    expect(r.body.via).toBe('webhook');

    expect(listCalls).toBe(2);
    expect(sendCalls).toBe(2);
  });

  it('extracts media URLs from attachments, stickers, and embeds without storing binary data', async () => {
    const msg = {
      content: '',
      attachments: new Map([
        ['att1', { url: 'https://cdn.discordapp.com/attachments/1/2/photo.png' }],
      ]),
      stickers: [
        { id: '123456789', url: 'https://cdn.discordapp.com/stickers/123456789.png' },
      ],
      embeds: [
        { image: { url: 'https://media.tenor.com/view/sample.gif' } },
      ],
    };
    const urls = extractMediaUrls(msg);
    expect(urls).toHaveLength(3);
    expect(urls).toContain('https://cdn.discordapp.com/attachments/1/2/photo.png');
    expect(urls).toContain('https://cdn.discordapp.com/stickers/123456789.png');
    expect(urls).toContain('https://media.tenor.com/view/sample.gif');

    const { mem } = mount();
    const deps = {
      memoryRun: async (sql, params) => mem.prepare(sql).run(...params),
      memoryGet: async (sql, params) => mem.prepare(sql).get(...params),
      memoryAll: async (sql, params) => mem.prepare(sql).all(...params),
      getClientInstance: () => null,
    };
    const stored = await storeDiscordMessage(deps, 'g1', 'c1', {
      id: 'm-media-1',
      ...msg,
      author: { id: 'u1', username: 'Tester' },
    });
    expect(stored).not.toBeNull();
    expect(stored.content).toContain('https://cdn.discordapp.com/attachments/1/2/photo.png');
    expect(stored.content).toContain('https://cdn.discordapp.com/stickers/123456789.png');
    expect(stored.content).toContain('https://media.tenor.com/view/sample.gif');
  });
});




describe('beta mirror real middleware wiring', () => {
  it('rejects unauthenticated reads with 401', async () => {
    const { routes } = mount();
    for (const path of ['/api/beta/servers', '/api/beta/servers/:guildId/channels']) {
      const res = await runLast(routes.get[path], baseReq({
        auth: false,
        params: { guildId: 'g1' },
      }));
      expect(res.statusCode, path).toBe(401);
      expect(res.body.error).toBe('Unauthorized.');
    }
  });

  it('rejects a forged token with 401', async () => {
    const { routes } = mount();
    const res = await runLast(routes.get['/api/beta/servers'], baseReq({
      headers: { authorization: 'Bearer forged.token.value' },
    }));
    expect(res.statusCode).toBe(401);
    expect(res.body.error).toBe('Invalid or expired session.');
  });

  it('reaches the real message validator only with a valid session', async () => {
    const { routes } = mount();
    const path = '/api/beta/servers/:guildId/:channelId/messages';
    const body = { content: '   ' };
    const params = { guildId: 'g1', channelId: 'c1' };

    const anon = await runLast(routes.post[path], baseReq({ auth: false, params, body }));
    expect(anon.statusCode).toBe(401);

    const authed = await runLast(routes.post[path], baseReq({ params, body }));
    expect(authed.statusCode).toBe(400);
    expect(authed.body.error).toBe('Message must be 1–2000 characters.');
  });

  it('still refuses channels the authenticated member cannot see', async () => {

    const { routes } = mount({ memberOk: false });
    const res = await runLast(routes.get['/api/beta/servers/:guildId/channels'], baseReq({
      params: { guildId: 'g1' },
    }));
    expect(res.statusCode).toBe(403);
  });
});
