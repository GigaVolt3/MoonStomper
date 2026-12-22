import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import { registerBetaVoiceRoutes, __testOnly, authorizeVoiceBridge } from './betaVoice.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { resetAppDbForTests, appRun } from '../../database/appChatDb.js';
import { createDirectConversation } from '../../services/messaging.js';




const JWT_SECRET = 'beta-voice-test-secret-0123456789abcdef';
const sign = ({ userId = 'u1', username = 'Tester', role = 'user' } = {}) =>
  jwt.sign({ userId, username, role, sharedGuilds: [], managedGuilds: [] }, JWT_SECRET, { expiresIn: '1h' });

const auth = createAuthMiddleware({
  JWT_SECRET,
  memoryDb: { prepare: () => ({ get: () => null }) },
  discordAuthCache: new Map(),
  getClientInstance: () => null,
  OWNER_ID: 'owner-1',
  tursoHelpers: { memoryGet: async () => null },
});


const handlerToken = new WeakMap();




function mount({
  userId = 'u1',
  username = 'Tester',
  role = 'user',
  getClientInstance = null,
  resolveVoiceChannel = null,
} = {}) {
  const routes = { get: {}, post: {} };
  const middlewares = [];
  const app = {
    get: (p, ...h) => { routes.get[p] = h; },
    post: (p, ...h) => { routes.post[p] = h; },
    use: (p, ...h) => {
      if (typeof p === 'string') middlewares.push({ prefix: p, handlers: h });
      else middlewares.push({ prefix: '', handlers: [p, ...h] });
    },
  };
  registerBetaVoiceRoutes(app, {
    requireAuth: auth.requireAuth,
    optionalAuth: auth.optionalAuth,
    getClientInstance,
    resolveVoiceChannel,
  });
  const token = sign({ userId, username, role });


  for (const method of Object.values(routes)) {
    for (const chain of Object.values(method)) handlerToken.set(chain, token);
  }
  return { ...routes, routes, middlewares, token };
}

function mockRes() {
  const handlers = {};
  return {
    statusCode: 200,
    body: null,
    headers: {},
    frames: [],
    writableEnded: false,
    headersFlushed: false,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    clearCookie() {},

    flushHeaders() { this.headersFlushed = true; },
    write(f) { this.frames.push(f); return true; },
    end() { this.writableEnded = true; return this; },
    flush() {},
    on(ev, fn) { (handlers[ev] ??= []).push(fn); return this; },
    emit(ev) { for (const fn of [...(handlers[ev] ?? [])]) fn(); },
  };
}

async function runLast(handlers, req) {
  const res = mockRes();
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

const baseReq = (over = {}) => ({
  query: {}, body: {}, params: {}, headers: {},

  on() { return this; },
  ...over,
});

async function joinDistinctPeers(count, { room = 'vc-beta', body = {} } = {}) {
  const mounts = [];
  const ids = [];
  for (let i = 0; i < count; i++) {
    const r = mount({ userId: `distinct-${i + 1}`, username: `Peer${i + 1}` });
    const res = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room }, body: { ...body },
    }));
    expect(res.statusCode, `join ${i + 1}`).toBe(200);
    mounts.push(r);
    ids.push(res.body.peerId);
  }
  return { mounts, ids };
}

beforeEach(() => {
  __testOnly.rooms.clear();
  __testOnly.peerMetrics.clear();
  __testOnly.buckets?.clear?.();
  __testOnly.sseRooms?.clear?.();
});

describe('private dm/group P2P voice rooms (no bot)', () => {
  let prevAppDb;
  let tempDir;
  let convId;
  let roomName;

  beforeAll(async () => {
    prevAppDb = process.env.MOONSTOMPER_APP_DB;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-dm-vc-'));
    process.env.MOONSTOMPER_APP_DB = path.join(tempDir, 'test.db');
    resetAppDbForTests();
    const now = Date.now();
    for (const [id, name] of [['u1', 'alice'], ['u2', 'bob'], ['u3', 'outsider']]) {
      await appRun(
        `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, name, name, 'hash', now, now]
      );
    }
    const created = await createDirectConversation('u1', 'u2');
    convId = created.conversation?.id || created.id;
    roomName = 'vc-' + String(convId).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 29);
  });

  afterAll(() => {
    resetAppDbForTests();
    if (prevAppDb === undefined) delete process.env.MOONSTOMPER_APP_DB;
    else process.env.MOONSTOMPER_APP_DB = prevAppDb;
    try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  });

  it('allows conversation members to join a dm: P2P voice room without any bot client', async () => {
    const r = mount({ userId: 'u1', username: 'alice', getClientInstance: () => null });
    const req = baseReq({
      params: { room: roomName },
      body: { guildId: `dm:${convId}`, channelId: convId, displayName: 'Alice' },
    });
    const res = await runLast(r.post['/api/beta/voice/:room/join'], req);
    expect(res.statusCode).toBe(200);
    expect(res.body.room).toBe(roomName);
    expect(res.body.peerId).toBeTruthy();
  });

  it('rejects non-members from joining a dm: P2P voice room', async () => {
    const r = mount({ userId: 'u3', username: 'outsider', getClientInstance: () => null });
    const req = baseReq({
      params: { room: roomName },
      body: { guildId: `dm:${convId}`, channelId: convId, displayName: 'Outsider' },
    });
    const res = await runLast(r.post['/api/beta/voice/:room/join'], req);
    expect(res.statusCode).toBeGreaterThanOrEqual(403);
    expect(res.statusCode).toBeLessThan(500);
  });
});

describe('beta voice signaling (Phase 0)', () => {
  it('join returns peerId + roster', async () => {
    const r = mount();
    const res = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: { username: 'Tester' },
    }));
    expect(res.statusCode).toBe(200);
    expect(res.body.peerId).toBeTruthy();
    expect(res.body.peers.length).toBe(1);
  });

  it('rejects bad room names', async () => {
    const r = mount();
    const res = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'BAD ROOM!!' }, body: {},
    }));
    expect(res.statusCode).toBe(400);
  });

  it('offer -> inbox delivery between two peers', async () => {
    const r = mount();
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));

    const r2 = mount({ userId: 'u2', username: 'Peer2' });

    const b = await runLast(r2.post['/api/beta/voice/:room/join'] || r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const sig = await runLast(r.post['/api/beta/voice/:room/signal'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: a.body.peerId, to: b.body.peerId, type: 'offer', payload: { sdp: 'fake' } },
    }));
    expect(sig.statusCode).toBe(200);
    const inbox = await runLast(r2.get['/api/beta/voice/:room/inbox'], baseReq({
      params: { room: 'vc-beta' },
      query: { peerId: b.body.peerId, since: '0' },
    }));
    expect(inbox.statusCode).toBe(200);
    expect(inbox.body.signals.length).toBe(1);
    expect(inbox.body.signals[0].type).toBe('offer');
    expect(inbox.body.peers.length).toBe(2);
  });

  it('signals to gone peers are peer-level no-ops, not session loss', async () => {
    const r = mount();
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const res = await runLast(r.post['/api/beta/voice/:room/signal'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: a.body.peerId, to: 'nope', type: 'offer', payload: {} },
    }));
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: false, reason: 'target-gone' });
  });

  it('leave emits bye to roster', async () => {
    const r = mount();
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const b = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    await runLast(r.post['/api/beta/voice/:room/leave'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: a.body.peerId },
    }));
    const inbox = await runLast(r.get['/api/beta/voice/:room/inbox'], baseReq({
      params: { room: 'vc-beta' },
      query: { peerId: b.body.peerId, since: '0' },
    }));
    expect(inbox.body.signals.some((s) => s.type === 'bye')).toBe(true);
  });

  it('caps room at MAX_PEERS', async () => {
    await joinDistinctPeers(__testOnly.MAX_PEERS);
    const extra = mount({ userId: 'extra-peer', username: 'Extra' });
    const full = await runLast(extra.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    expect(full.statusCode).toBe(429);
  });

  it('holds invariants at 32 peers: fanout, depth, single-parent, acyclic', async () => {
    const { mounts, ids } = await joinDistinctPeers(32);
    const extra = mount({ userId: 'extra-peer', username: 'Extra' });
    const over = await runLast(extra.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    expect(over.statusCode).toBe(429);
    const tree = await runLast(mounts[0].get['/api/beta/voice/:room/tree'], baseReq({
      params: { room: 'vc-beta' },
      query: { peerId: ids[0] },
    }));
    const t = tree.body.tree;
    expect(t.root).toBe(ids[0]);
    expect(t.maxDepth).toBeLessThanOrEqual(4);
    for (const kids of Object.values(t.children)) {
      expect(kids.length).toBeLessThanOrEqual(__testOnly.MAX_CHILDREN);
    }

    for (const id of ids) {
      let cur = id;
      let hops = 0;
      while (t.parent[cur] && hops <= 40) { cur = t.parent[cur]; hops++; }
      expect(cur).toBe(t.root);
    }
  });

  it('computeTree honours a migration to a peer that joined later', () => {
    const room = {
      name: 'vc-beta',
      peers: new Map([
        ['older', { peerId: 'older', joinedAt: 1 }],
        ['newer', { peerId: 'newer', joinedAt: 2 }],
      ]),
    };
    const tree = __testOnly.computeTree(room, new Map([['older', 'newer']]));
    expect(tree.root).toBe('newer');
    expect(tree.parent.older).toBe('newer');
    expect(tree.depth.older).toBe(1);
  });

  it('computeTree uses prototype-free maps for parent/children/depth', () => {
    const room = {
      name: 'vc-beta',
      peers: new Map([
        ['constructor', { peerId: 'constructor', joinedAt: 1 }],
        ['__proto__', { peerId: '__proto__', joinedAt: 2 }],
        ['toString', { peerId: 'toString', joinedAt: 3 }],
      ]),
    };
    const tree = __testOnly.computeTree(room);
    expect(Object.getPrototypeOf(tree.parent)).toBe(null);
    expect(Object.getPrototypeOf(tree.children)).toBe(null);
    expect(Object.getPrototypeOf(tree.depth)).toBe(null);
    expect(tree.parent['__proto__']).toBe('constructor');
    expect(tree.parent['toString']).toBe('constructor');
  });

  it('ice endpoint returns STUN list, P2P-only flag', async () => {
    const r = mount();
    const res = await runLast(r.get['/api/beta/voice/ice'], baseReq());
    expect(res.statusCode).toBe(200);
    expect(res.body.iceServers.length).toBeGreaterThan(0);
    expect(res.body.p2pOnly).toBe(true);
  });

  it('ice endpoint defaults to exactly 3 STUN servers and p2pOnly: true', async () => {
    const keys = ['VOICE_TURN_URLS', 'VOICE_TURN_USERNAME', 'VOICE_TURN_CREDENTIAL'];
    const original = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    try {
      for (const k of keys) delete process.env[k];
      const r = mount();
      const res = await runLast(r.get['/api/beta/voice/ice'], baseReq());
      expect(res.statusCode).toBe(200);
      expect(res.body.iceServers).toEqual([
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ]);
      expect(res.body.p2pOnly).toBe(true);
      expect(res.body.maxPeers).toBe(__testOnly.MAX_PEERS);
    } finally {
      for (const k of keys) {
        if (original[k] === undefined) delete process.env[k];
        else process.env[k] = original[k];
      }
    }
  });

  it('ice endpoint appends an env-configured TURN entry and clears p2pOnly', async () => {
    const keys = ['VOICE_TURN_URLS', 'VOICE_TURN_USERNAME', 'VOICE_TURN_CREDENTIAL', 'VOICE_TURN_SECRET'];
    const original = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    try {
      process.env.VOICE_TURN_URLS = 'turn:turn.example.com:3478, turns:turn.example.com:5349,';
      process.env.VOICE_TURN_USERNAME = 'test-user';
      process.env.VOICE_TURN_CREDENTIAL = 'test-cred';
      delete process.env.VOICE_TURN_SECRET;
      // Static credentials are only for users who share a server with the bot.
      const memberClient = {
        isDummy: false,
        guilds: { cache: new Map([['g1', { members: { cache: new Map([['u1', {}]]) } }]]) },
      };
      const r = mount({ getClientInstance: () => memberClient });
      const res = await runLast(r.get['/api/beta/voice/ice'], baseReq());
      expect(res.statusCode).toBe(200);
      expect(res.body.iceServers).toHaveLength(4);
      expect(res.body.iceServers.slice(0, 3).map((s) => s.urls)).toEqual([
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
      ]);
      const turn = res.body.iceServers[3];
      expect(Array.isArray(turn.urls)).toBe(true);
      expect(turn.urls).toEqual(['turn:turn.example.com:3478', 'turns:turn.example.com:5349']);
      expect(turn.username).toBe('test-user');
      expect(turn.credential).toBe('test-cred');
      expect(res.body.p2pOnly).toBe(false);
      expect(res.body.maxPeers).toBe(__testOnly.MAX_PEERS);
    } finally {
      for (const k of keys) {
        if (original[k] === undefined) delete process.env[k];
        else process.env[k] = original[k];
      }
    }
  });

  it('ice endpoint withholds static TURN credentials from users sharing no room/server', async () => {
    const keys = ['VOICE_TURN_URLS', 'VOICE_TURN_USERNAME', 'VOICE_TURN_CREDENTIAL', 'VOICE_TURN_SECRET'];
    const original = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    try {
      process.env.VOICE_TURN_URLS = 'turn:turn.example.com:3478';
      process.env.VOICE_TURN_USERNAME = 'test-user';
      process.env.VOICE_TURN_CREDENTIAL = 'test-cred';
      delete process.env.VOICE_TURN_SECRET;
      const r = mount();
      const res = await runLast(r.get['/api/beta/voice/ice'], baseReq());
      expect(res.body.iceServers).toHaveLength(3);
      expect(res.body.p2pOnly).toBe(true);
    } finally {
      for (const k of keys) {
        if (original[k] === undefined) delete process.env[k];
        else process.env[k] = original[k];
      }
    }
  });

  it('ice endpoint issues short-lived HMAC TURN credentials when VOICE_TURN_SECRET is set', async () => {
    const keys = ['VOICE_TURN_URLS', 'VOICE_TURN_USERNAME', 'VOICE_TURN_CREDENTIAL', 'VOICE_TURN_SECRET'];
    const original = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    try {
      process.env.VOICE_TURN_URLS = 'turn:turn.example.com:3478';
      process.env.VOICE_TURN_USERNAME = 'static-user';
      process.env.VOICE_TURN_CREDENTIAL = 'static-cred';
      process.env.VOICE_TURN_SECRET = 'turn-secret-for-test';
      const r = mount();
      const res = await runLast(r.get['/api/beta/voice/ice'], baseReq());
      const turn = res.body.iceServers[3];
      expect(turn.username).toMatch(/^\d{10}:u1$/);
      expect(turn.credential).not.toBe('static-cred');
      expect(turn.credential.length).toBeGreaterThan(10);
      expect(res.body.p2pOnly).toBe(false);
    } finally {
      for (const k of keys) {
        if (original[k] === undefined) delete process.env[k];
        else process.env[k] = original[k];
      }
    }
  });

  it('join returns a tree snapshot with self as root when alone', async () => {
    const r = mount();
    const res = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    expect(res.body.tree.root).toBe(res.body.peerId);
    expect(res.body.tree.parent[res.body.peerId]).toBe(null);
  });

  it('builds a balanced k-ary tree: one parent per peer, bounded fanout/depth', async () => {
    const { mounts, ids } = await joinDistinctPeers(7);
    const tree = await runLast(mounts[0].get['/api/beta/voice/:room/tree'], baseReq({
      params: { room: 'vc-beta' },
      query: { peerId: ids[0] },
    }));
    const t = tree.body.tree;

    expect(t.root).toBe(ids[0]);
    for (let i = 1; i < ids.length; i++) expect(t.parent[ids[i]]).toBeTruthy();

    for (const kids of Object.values(t.children)) {
      expect(kids.length).toBeLessThanOrEqual(__testOnly.MAX_CHILDREN);
    }

    expect(t.maxDepth).toBeLessThanOrEqual(2);

    for (const [child, par] of Object.entries(t.parent)) {
      if (par) expect(t.children[par]).toContain(child);
    }
  });

  it('metrics post stores a report; tree exposes scores', async () => {
    const r = mount();
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const m = await runLast(r.post['/api/beta/voice/:room/metrics'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: a.body.peerId, stats: { rttMs: 60, loss: 0, jitterMs: 5, children: 1, fwdStreams: 2, rejoins: 0 } },
    }));
    expect(m.statusCode).toBe(200);
    const tree = await runLast(r.get['/api/beta/voice/:room/tree'], baseReq({
      params: { room: 'vc-beta' },
      query: { peerId: a.body.peerId },
    }));
    expect(tree.body.health[a.body.peerId].scored).toBe(true);
    expect(tree.body.health[a.body.peerId].overloaded).toBe(false);
  });

  it('flags overloaded relays and proposes without moving anyone', async () => {
    const { mounts, ids } = await joinDistinctPeers(5);

    await runLast(mounts[0].post['/api/beta/voice/:room/metrics'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: ids[0], stats: { rttMs: 500, loss: 8, jitterMs: 60, children: 3, fwdStreams: 9, rejoins: 3 } },
    }));

    await runLast(mounts[1].post['/api/beta/voice/:room/metrics'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: ids[1], stats: { rttMs: 30, loss: 0, jitterMs: 4, children: 1, fwdStreams: 1, rejoins: 0 } },
    }));
    const tree = await runLast(mounts[0].get['/api/beta/voice/:room/tree'], baseReq({
      params: { room: 'vc-beta' },
      query: { peerId: ids[0] },
    }));
    expect(tree.body.health[ids[0]].unstable).toBe(true);

    const t = tree.body.tree;
    expect(t.parent[ids[1]]).toBe(ids[0]);
    expect(tree.body.proposals[ids[1]].reason).toBe('parent-unstable');
  });

  it('parent override rehangs the node in the next snapshot', async () => {
    const { mounts, ids } = await joinDistinctPeers(4);

    const move = await runLast(mounts[3].post['/api/beta/voice/:room/parent'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: ids[3], requestedParent: ids[1] },
    }));
    expect(move.statusCode).toBe(200);
    expect(move.body.tree.parent[ids[3]]).toBe(ids[1]);
    expect(move.body.tree.children[ids[1]]).toContain(ids[3]);
  });

  it('parent override rejects self, descendants, and full targets', async () => {
    const { mounts, ids } = await joinDistinctPeers(5);
    const self = await runLast(mounts[1].post['/api/beta/voice/:room/parent'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: ids[1], requestedParent: ids[1] },
    }));
    expect(self.statusCode).toBe(400);



    for (const i of [2, 3, 4]) {
      const ok = await runLast(mounts[i].post['/api/beta/voice/:room/parent'], baseReq({
        params: { room: 'vc-beta' }, body: { peerId: ids[i], requestedParent: ids[1] },
      }));
      expect(ok.statusCode).toBe(200);
    }
    const loop = await runLast(mounts[1].post['/api/beta/voice/:room/parent'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: ids[1], requestedParent: ids[4] },
    }));
    expect(loop.statusCode).toBe(400);

    const rootMove = await runLast(mounts[0].post['/api/beta/voice/:room/parent'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: ids[0], requestedParent: ids[1] },
    }));
    expect(rootMove.statusCode).toBe(400);

    const freshUser = mount({ userId: 'fresh-user', username: 'Fresh' });
    const fresh = await runLast(freshUser.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const full = await runLast(freshUser.post['/api/beta/voice/:room/parent'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: fresh.body.peerId, requestedParent: ids[1] },
    }));
    expect(full.statusCode).toBe(429);
  });

  it('clearing the override restores BFS placement', async () => {
    const r = mount();
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const res = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
        params: { room: 'vc-beta' }, body: {},
      }));
      ids.push(res.body.peerId);
    }
    await runLast(r.post['/api/beta/voice/:room/parent'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: ids[2], requestedParent: ids[1] },
    }));
    const clear = await runLast(r.post['/api/beta/voice/:room/parent'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: ids[2], requestedParent: null },
    }));
    expect(clear.statusCode).toBe(200);
    expect(clear.body.tree.parent[ids[2]]).toBe(ids[0]);
  });

  it('rejects metrics from peers not in the room', async () => {
    const r = mount();
    const res = await runLast(r.post['/api/beta/voice/:room/metrics'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: 'ghost', stats: {} },
    }));
    expect(res.statusCode).toBe(404);
  });

  it('refuses to act as another user\'s peer on every peer-scoped route', async () => {
    const owner = mount({ userId: 'u1', username: 'Owner' });
    const attacker = mount({ userId: 'u2', username: 'Attacker' });
    const a = await runLast(owner.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const b = await runLast(attacker.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const stolen = a.body.peerId;



    const cases = [
      ['post', '/api/beta/voice/:room/signal', { peerId: stolen, to: b.body.peerId, type: 'offer', payload: {} }],
      ['get', '/api/beta/voice/:room/inbox', null],
      ['get', '/api/beta/voice/:room/events', null],
      ['post', '/api/beta/voice/:room/parent', { peerId: stolen, requestedParent: b.body.peerId }],
      ['post', '/api/beta/voice/:room/metrics', { peerId: stolen, stats: { rttMs: 1 } }],
    ];
    for (const [verb, path, body] of cases) {
      const req = baseReq({
        params: { room: 'vc-beta' },
        query: path.endsWith('/inbox') || path.endsWith('/events') ? { peerId: stolen } : {},
        body: body || {},
      });
      const res = await runLast(attacker[verb][path], req);
      expect(res.statusCode, `${verb} ${path}`).toBe(403);
    }


    const leave = await runLast(attacker.post['/api/beta/voice/:room/leave'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: stolen },
    }));
    expect(leave.statusCode).toBe(403);
    expect(__testOnly.rooms.get('vc-beta').peers.has(stolen)).toBe(true);


    const rejoin = await runLast(attacker.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: { prevPeerId: stolen },
    }));
    expect(rejoin.statusCode).toBe(200);
    expect(__testOnly.rooms.get('vc-beta').peers.has(stolen)).toBe(true);
  });

  it('inbox carries tree updates; leave rebalances', async () => {
    const r = mount();
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const b = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: {},
    }));
    const inbox = await runLast(r.get['/api/beta/voice/:room/inbox'], baseReq({
      params: { room: 'vc-beta' },
      query: { peerId: a.body.peerId, since: '0' },
    }));
    expect(inbox.body.tree.children[a.body.peerId]).toContain(b.body.peerId);
    await runLast(r.post['/api/beta/voice/:room/leave'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: b.body.peerId },
    }));
    const tree = await runLast(r.get['/api/beta/voice/:room/tree'], baseReq({
      params: { room: 'vc-beta' },
      query: { peerId: a.body.peerId },
    }));
    expect(tree.body.tree.root).toBe(a.body.peerId);
    expect(tree.body.tree.maxDepth).toBe(0);
  });

  it('ice endpoint returns redundant STUN servers (Google and Cloudflare)', async () => {
    const r = mount();
    const res = await runLast(r.get['/api/beta/voice/ice'], baseReq());
    expect(res.statusCode).toBe(200);
    const urls = res.body.iceServers.map(s => s.urls);
    expect(urls).toContain('stun:stun.l.google.com:19302');
    expect(urls).toContain('stun:stun.cloudflare.com:3478');
  });

  it('rate limits signals per peerId, allowing multiple devices on same account', async () => {
    const r = mount({ userId: 'sameUser' });
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({ params: { room: 'vc-beta' } }));
    const b = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({ params: { room: 'vc-beta' } }));


    for (let i = 0; i < 150; i++) {
      const sig = await runLast(r.post['/api/beta/voice/:room/signal'], baseReq({
        params: { room: 'vc-beta' },
        body: { peerId: a.body.peerId, to: b.body.peerId, type: 'candidate', payload: { candidate: 'c' } },
      }));
      expect(sig.statusCode).toBe(200);
    }


    const sigB = await runLast(r.post['/api/beta/voice/:room/signal'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: b.body.peerId, to: a.body.peerId, type: 'candidate', payload: { candidate: 'c' } },
    }));
    expect(sigB.statusCode).toBe(200);
  });

  it('join with prevPeerId purges the old peer and emits bye', async () => {
    const r = mount({ userId: 'uRejoin' });
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({ params: { room: 'vc-beta' } }));
    const oldId = a.body.peerId;

    const b = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' },
      body: { prevPeerId: oldId, username: 'Rejoined' }
    }));
    const newId = b.body.peerId;
    expect(newId).not.toBe(oldId);

    const room = __testOnly.rooms.get('vc-beta');
    expect(room.peers.has(oldId)).toBe(false);
    expect(room.peers.has(newId)).toBe(true);
    expect(room.signals.some((s) => s.type === 'bye' && s.from === oldId)).toBe(true);
  });

  it('sweep emits bye to room signals when a peer expires', async () => {
    const r = mount();
    const a = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({ params: { room: 'vc-beta' } }));
    const room = __testOnly.rooms.get('vc-beta');
    const peer = room.peers.get(a.body.peerId);

    peer.lastSeen = Date.now() - 35000;
    __testOnly.sweep('vc-beta');

    expect(room.peers.has(a.body.peerId)).toBe(false);
    expect(room.signals.some((s) => s.type === 'bye' && s.from === a.body.peerId)).toBe(true);
  });

  it('smart tree placement avoids unstable relay parents when capacity is available', async () => {
    const { mounts, ids } = await joinDistinctPeers(4);

    await runLast(mounts[1].post['/api/beta/voice/:room/metrics'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: ids[1], stats: { loss: 12, rttMs: 450, rejoins: 3 } }
    }));


    await runLast(mounts[2].post['/api/beta/voice/:room/metrics'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: ids[2], stats: { loss: 0, rttMs: 15, rejoins: 0 } }
    }));



    const freshUser = mount({ userId: 'smart-user', username: 'SmartPlaced' });
    const fresh = await runLast(freshUser.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: { username: 'SmartPlaced' }
    }));

    expect(fresh.body.tree.parent[fresh.body.peerId]).toBe(ids[2]);
  });

  it('scoreRelay penalizes mobile relays to favor desktop peers', () => {
    const desktopStats = { rttMs: 50, loss: 0, jitterMs: 5, children: 1, fwdStreams: 1, rejoins: 0, isMobile: false };
    const mobileStats = { ...desktopStats, isMobile: true };

    const scoreDesktop = __testOnly.scoreRelay(desktopStats, 1);
    const scoreMobile = __testOnly.scoreRelay(mobileStats, 1);

    expect(scoreMobile).toBeGreaterThan(scoreDesktop);
    expect(scoreMobile - scoreDesktop).toBeCloseTo(1.0, 1);
  });

  describe('Discord voice bridge direct app controls', () => {
    function mockVoiceGuild() {
      const vChan = {
        id: 'vc1',
        name: 'General Voice',
        type: 2,
        isVoiceBased: () => true,
        members: new Map([['u1', {}]]),
        permissionsFor: () => ({ has: () => true }),
      };
      const member = {
        id: 'u1',
        permissions: { has: () => true },
      };
      const bot = {
        id: 'bot1',
        permissionsIn: () => ({ has: () => true }),
        permissionsFor: () => ({ has: () => true }),
      };
      return {
        id: 'g1',
        channels: {
          cache: new Map([[vChan.id, vChan]]),
          fetch: async (id) => (id ? vChan : new Map([[vChan.id, vChan]])),
        },
        members: {
          cache: new Map([['u1', member], ['bot1', bot]]),
          me: bot,
          fetch: async (id) => {
            if (id === 'u1') return member;
            if (id === 'bot1') return bot;
            return null;
          },
        },
        voiceAdapterCreator: () => ({}),
      };
    }

    it('lists voice channels for a guild', async () => {
      const guild = mockVoiceGuild();
      const client = {
        user: { id: 'bot1' },
        guilds: {
          cache: new Map([['g1', guild]]),
          fetch: async () => guild,
        },
      };
      const r = mount({ getClientInstance: () => client });
      const res = await runLast(r.get['/api/beta/voice/discord/channels'], baseReq({
        query: { guildId: 'g1' },
      }));
      expect(res.statusCode).toBe(200);
      expect(res.body.channels.length).toBe(1);
      expect(res.body.channels[0].name).toBe('General Voice');
    });

    it('reports status and handles disconnect', async () => {
      const guild = mockVoiceGuild();
      const client = {
        user: { id: 'bot1' },
        guilds: {
          cache: new Map([['g1', guild]]),
          fetch: async () => guild,
        },
      };
      const r = mount({ getClientInstance: () => client });
      const statusRes = await runLast(r.get['/api/beta/voice/discord/status'], baseReq({
        query: { guildId: 'g1' },
      }));
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.body.connected).toBe(false);

      const disRes = await runLast(r.post['/api/beta/voice/discord/disconnect'], baseReq({
        body: { guildId: 'g1' },
      }));
      expect(disRes.statusCode).toBe(200);
      expect(disRes.body.success).toBe(true);
    });

    it('rejects connect/disconnect/status for non-members', async () => {
      const guild = mockVoiceGuild();
      const client = {
        user: { id: 'bot1' },
        guilds: {
          cache: new Map([['g1', guild]]),
          fetch: async () => guild,
        },
      };



      const outsider = mount({ userId: 'u2', getClientInstance: () => client });

      const dis = await runLast(outsider.post['/api/beta/voice/discord/disconnect'], baseReq({
        body: { guildId: 'g1' },
      }));
      expect(dis.statusCode).toBe(403);
      const status = await runLast(outsider.get['/api/beta/voice/discord/status'], baseReq({
        query: { guildId: 'g1' },
      }));
      expect(status.statusCode).toBe(403);
    });
  });
});




describe('beta voice SSE signal stream (Phase 2)', () => {
  async function joinAs(routes, username) {
    const res = await runLast(routes.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' }, body: { username },
    }));
    expect(res.statusCode).toBe(200);
    return res.body;
  }

  function openStream(routes, peerId) {
    return runLast(routes.get['/api/beta/voice/:room/events'], baseReq({
      params: { room: 'vc-beta' }, query: { peerId },
    }));
  }

  it('streams anti-buffering headers + an immediate snapshot on connect', async () => {
    const r = mount();
    const a = await joinAs(r, 'A');
    const res = await openStream(r, a.peerId);

    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toBe('text/event-stream');
    expect(res.headers['Cache-Control']).toBe('no-cache, no-transform');
    expect(res.headers['X-Accel-Buffering']).toBe('no');
    expect(res.headersFlushed).toBe(true);
    expect(res.frames[0]).toContain('"type":"snapshot"');
    res.emit('close');
  });

  it('404s when the peer is not in the room', async () => {
    const r = mount();
    const res = await openStream(r, 'not-a-peer');
    expect(res.statusCode).toBe(404);
  });

  it('pushes a signal the instant it is posted, without an inbox poll', async () => {
    const r = mount();
    const a = await joinAs(r, 'A');
    const r2 = mount({ userId: 'u2', username: 'B' });
    const b = await joinAs(r2, 'B');
    const stream = await openStream(r2, b.peerId);
    const before = stream.frames.length;

    const posted = await runLast(r.post['/api/beta/voice/:room/signal'], baseReq({
      params: { room: 'vc-beta' },
      body: { peerId: a.peerId, to: b.peerId, type: 'offer', payload: { sdp: 'x' } },
    }));
    expect(posted.statusCode).toBe(200);

    expect(stream.frames.length).toBe(before + 1);
    const pushed = JSON.parse(stream.frames[stream.frames.length - 1].replace(/^data: /, ''));
    expect(pushed.type).toBe('signal');
    expect(pushed.signal.type).toBe('offer');
    expect(pushed.signal.from).toBe(a.peerId);

    stream.emit('close');
  });

  it('broadcasts bye to every subscriber except the sender', async () => {
    const r = mount();
    const a = await joinAs(r, 'A');
    const r2 = mount({ userId: 'u2', username: 'B' });
    const b = await joinAs(r2, 'B');
    const sA = await openStream(r, a.peerId);
    const sB = await openStream(r2, b.peerId);

    await runLast(r2.post['/api/beta/voice/:room/leave'], baseReq({
      params: { room: 'vc-beta' }, body: { peerId: b.peerId },
    }));

    expect(sA.frames.some((f) => f.includes('"type":"bye"'))).toBe(true);
    expect(sB.frames.some((f) => f.includes('"type":"bye"'))).toBe(false);
    sA.emit('close');
    sB.emit('close');
  });

  it('tells existing subscribers when the roster changes', async () => {
    const r = mount();
    const a = await joinAs(r, 'A');
    const sA = await openStream(r, a.peerId);
    const before = sA.frames.length;

    const r2 = mount({ userId: 'u2', username: 'B' });
    await joinAs(r2, 'B');

    expect(sA.frames.length).toBeGreaterThan(before);
    expect(sA.frames[sA.frames.length - 1]).toContain('"type":"roster"');
    sA.emit('close');
  });

  it('drops the subscriber on close so later pushes do not leak', async () => {
    const r = mount();
    await joinAs(r, 'A');
    const r2 = mount({ userId: 'u2', username: 'B' });
    const b = await joinAs(r2, 'B');
    const stream = await openStream(r2, b.peerId);

    expect(__testOnly.sseRooms.get('vc-beta')?.get(b.peerId)?.size).toBe(1);
    stream.emit('close');

    expect(__testOnly.sseRooms.get('vc-beta')?.get(b.peerId) ?? null).toBeNull();
  });

  it('marks a peer stale as soon as its last SSE stream closes', async () => {
    const r = mount();
    const a = await joinAs(r, 'A');
    const stream = await openStream(r, a.peerId);
    const room = __testOnly.rooms.get('vc-beta');
    const before = room.peers.get(a.peerId).lastSeen;

    stream.emit('close');

    const after = room.peers.get(a.peerId).lastSeen;

    expect(before - after).toBeGreaterThanOrEqual(21000);
  });
});

describe('duplicate membership hardening', () => {
  it('join with an owned deviceId purges that device\'s previous peer', async () => {
    const r = mount();
    const first = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' },
      body: { username: 'Phone', deviceId: 'fl-phone-1' },
    }));
    const room = __testOnly.rooms.get('vc-beta');
    expect(room.peers.size).toBe(1);

    const second = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' },
      body: {
        username: 'Phone',
        deviceId: 'fl-phone-1',
        prevPeerId: first.body.peerId,
      },
    }));

    expect(second.statusCode).toBe(200);
    expect(second.body.peerId).not.toBe(first.body.peerId);
    expect(room.peers.size).toBe(1);
    expect(room.peers.has(first.body.peerId)).toBe(false);
    expect(second.body.peers).toHaveLength(1);
  });

  it('does not evict a same-user peer from another device after SSE drops', async () => {
    const r = mount({ userId: 'u1' });
    const phone = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' },
      body: { username: 'Phone', deviceId: 'fl-phone' },
    }));
    const room = __testOnly.rooms.get('vc-beta');


    room.peers.get(phone.body.peerId).lastSeen = Date.now() - 22000;

    const pc = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' },
      body: { username: 'PC', deviceId: 'fl-pc' },
    }));

    expect(pc.statusCode).toBe(200);
    expect(room.peers.has(phone.body.peerId)).toBe(true);
    expect(room.peers.size).toBe(2);
  });

  it('does not purge another user\'s peer that shares a deviceId value', async () => {
    const r = mount({ userId: 'u1' });
    await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' },
      body: { username: 'One', deviceId: 'shared-id' },
    }));
    const r2 = mount({ userId: 'u2' });
    await runLast(r2.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-beta' },
      body: { username: 'Two', deviceId: 'shared-id' },
    }));
    expect(__testOnly.rooms.get('vc-beta').peers.size).toBe(2);
  });
});

describe('channel isolation', () => {
  const resolver = async ({ guildId, channelId }) => {
    if (guildId !== 'g1') return false;
    if (!['ch-a', 'ch-b'].includes(channelId)) return false;
    return { channelName: channelId };
  };

  const join = async (r, room, extra = {}) => runLast(
    r.post['/api/beta/voice/:room/join'],
    baseReq({ params: { room }, body: { guildId: 'g1', ...extra } }),
  );

  it('refuses a channel room without guildId', async () => {
    const r = mount({ resolveVoiceChannel: resolver });
    const res = await runLast(r.post['/api/beta/voice/:room/join'], baseReq({
      params: { room: 'vc-ch-a' }, body: { username: 'A' },
    }));
    expect(res.statusCode).toBe(400);
    expect(__testOnly.rooms.get('vc-ch-a')).toBeUndefined();
  });

  it('refuses a channel the membership resolver denies', async () => {
    const r = mount({ resolveVoiceChannel: resolver });
    const res = await join(r, 'vc-ch-z');
    expect(res.statusCode).toBe(403);
  });

  it('does not leak peers, tree or speaking state across channels', async () => {
    const r = mount({ userId: 'u1', username: 'A', resolveVoiceChannel: resolver });
    const a = await join(r, 'vc-ch-a', { channelId: 'ch-a' });
    expect(a.statusCode).toBe(200);
    const r2 = mount({ userId: 'u2', username: 'B', resolveVoiceChannel: resolver });
    const b = await join(r2, 'vc-ch-b', { channelId: 'ch-b' });
    expect(b.statusCode).toBe(200);

    const inboxA = await runLast(r.get['/api/beta/voice/:room/inbox'], baseReq({
      params: { room: 'vc-ch-a' },
      query: { peerId: a.body.peerId, since: '0' },
    }));
    expect(inboxA.body.peers.map((p) => p.username)).toEqual(['A']);

    const inboxB = await runLast(r2.get['/api/beta/voice/:room/inbox'], baseReq({
      params: { room: 'vc-ch-b' },
      query: { peerId: b.body.peerId, since: '0' },
    }));
    expect(inboxB.body.peers.map((p) => p.username)).toEqual(['B']);

    const treeB = await runLast(r2.get['/api/beta/voice/:room/tree'], baseReq({
      params: { room: 'vc-ch-b' },
      query: { peerId: b.body.peerId },
    }));
    expect(treeB.body.peers.map((p) => p.username)).toEqual(['B']);
    expect(treeB.body.tree.parent[a.body.peerId]).toBeUndefined();
  });

  it('denies roster reads without a peer in that room', async () => {
    const r = mount({ userId: 'u1', resolveVoiceChannel: resolver });
    const a = await join(r, 'vc-ch-a', { channelId: 'ch-a' });
    const other = mount({ userId: 'u2', resolveVoiceChannel: resolver });
    const res = await runLast(other.get['/api/beta/voice/:room/tree'], baseReq({
      params: { room: 'vc-ch-a' },
      query: { peerId: a.body.peerId },
    }));
    expect(res.statusCode).toBe(403);
  });

  it('evicts the same user from the previous channel on switch', async () => {
    const r = mount({ userId: 'u1', username: 'Mover', resolveVoiceChannel: resolver });
    const first = await join(r, 'vc-ch-a', { channelId: 'ch-a' });
    expect(first.statusCode).toBe(200);
    const second = await join(r, 'vc-ch-b', { channelId: 'ch-b' });
    expect(second.statusCode).toBe(200);

    const roomA = __testOnly.rooms.get('vc-ch-a');
    expect(roomA.peers.size).toBe(0);
    const roomB = __testOnly.rooms.get('vc-ch-b');
    expect(roomB.peers.size).toBe(1);

    const oldInbox = await runLast(r.get['/api/beta/voice/:room/inbox'], baseReq({
      params: { room: 'vc-ch-a' },
      query: { peerId: first.body.peerId, since: '0' },
    }));
    expect(oldInbox.statusCode).toBe(404);
  });

  it('never delivers signals across rooms', async () => {
    const r = mount({ userId: 'u1', resolveVoiceChannel: resolver });
    const a = await join(r, 'vc-ch-a', { channelId: 'ch-a' });
    const r3 = mount({ userId: 'u3', resolveVoiceChannel: resolver });
    const c = await join(r3, 'vc-ch-a', { channelId: 'ch-a' });
    const r2 = mount({ userId: 'u2', resolveVoiceChannel: resolver });
    const b = await join(r2, 'vc-ch-b', { channelId: 'ch-b' });

    const subC = mockRes();
    const reqC = baseReq({ params: { room: 'vc-ch-a' }, query: { peerId: c.body.peerId }, headers: { authorization: `Bearer ${r3.token}` } });
    for (const h of r3.get['/api/beta/voice/:room/events']) await h(reqC, subC, () => {});
    subC.frames.length = 0;

    const subB = mockRes();
    const reqB = baseReq({ params: { room: 'vc-ch-b' }, query: { peerId: b.body.peerId }, headers: { authorization: `Bearer ${r2.token}` } });
    for (const h of r2.get['/api/beta/voice/:room/events']) await h(reqB, subB, () => {});
    subB.frames.length = 0;


    await runLast(r.post['/api/beta/voice/:room/signal'], baseReq({
      params: { room: 'vc-ch-a' },
      body: { peerId: a.body.peerId, to: '*', type: 'ping', payload: null },
    }));
    expect(subC.frames.some((f) => f.includes('"type":"signal"'))).toBe(true);
    expect(subB.frames.some((f) => f.includes('"type":"signal"'))).toBe(false);
  });

  it('leaving drops presence and the SSE subscription immediately', async () => {
    const r = mount({ userId: 'u1', resolveVoiceChannel: resolver });
    const a = await join(r, 'vc-ch-a', { channelId: 'ch-a' });
    const sub = mockRes();
    const req = baseReq({ params: { room: 'vc-ch-a' }, query: { peerId: a.body.peerId }, headers: { authorization: `Bearer ${r.token}` } });
    for (const h of r.get['/api/beta/voice/:room/events']) await h(req, sub, () => {});

    await runLast(r.post['/api/beta/voice/:room/leave'], baseReq({
      params: { room: 'vc-ch-a' }, body: { peerId: a.body.peerId },
    }));
    expect(__testOnly.rooms.get('vc-ch-a').peers.size).toBe(0);
    expect(__testOnly.sseRooms.get('vc-ch-a')).toBeUndefined();
  });
});





describe('beta voice real middleware wiring', () => {
  it('rejects unauthenticated callers with 401', async () => {
    const r = mount();
    for (const [method, path] of [
      ['get', '/api/beta/voice/ice'],
      ['get', '/api/beta/voice/discord/channels'],
      ['post', '/api/beta/voice/:room/join'],
    ]) {
      const res = await runLast(r[method][path], baseReq({ auth: false, params: { room: 'vc-beta' } }));
      expect(res.statusCode, `${method.toUpperCase()} ${path}`).toBe(401);
      expect(res.body.error).toBe('Sign in required.');
    }
  });

  it('rejects a forged token with 401', async () => {
    const r = mount();
    const res = await runLast(r.get['/api/beta/voice/ice'], baseReq({
      headers: { authorization: 'Bearer forged.token.value' },
    }));
    expect(res.statusCode).toBe(401);
    expect(res.body.error).toBe('Your session has expired. Sign in again.');
  });

  it('runs the real CORS middleware: configured exact origin + 204 preflight', async () => {
    const prev = process.env.BETA_ALLOWED_ORIGINS;
    process.env.BETA_ALLOWED_ORIGINS = 'https://moonstomper.onrender.com';
    try {
      const { middlewares } = mount();
      const cors = middlewares.find((m) => m.prefix === '/api/beta/voice');
      expect(cors).toBeTruthy();

      const res = mockRes();
      let nextCalled = false;
      await cors.handlers[0](
        baseReq({ method: 'OPTIONS', headers: { origin: 'https://moonstomper.onrender.com' } }),
        res,
        () => { nextCalled = true; }
      );
      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(204);
      expect(res.headers['Access-Control-Allow-Origin']).toBe('https://moonstomper.onrender.com');
      expect(res.headers['Access-Control-Allow-Credentials']).toBe('true');
      expect(res.headers['Access-Control-Allow-Headers']).toContain('Authorization');
    } finally {
      if (prev === undefined) delete process.env.BETA_ALLOWED_ORIGINS;
      else process.env.BETA_ALLOWED_ORIGINS = prev;
    }
  });

  it('refuses to reflect an untrusted origin', async () => {
    const { middlewares } = mount();
    const cors = middlewares.find((m) => m.prefix === '/api/beta/voice');

    const res = mockRes();
    let nextCalled = false;
    await cors.handlers[0](
      baseReq({ method: 'GET', headers: { origin: 'https://evil.example' } }),
      res,
      () => { nextCalled = true; }
    );
    expect(nextCalled).toBe(true);
    expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('never reflects a look-alike onrender suffix: only the configured service is trusted', async () => {
    const prev = process.env.BETA_ALLOWED_ORIGINS;
    const prevRender = process.env.RENDER_EXTERNAL_URL;
    process.env.BETA_ALLOWED_ORIGINS = 'https://moonstomper.onrender.com';
    delete process.env.RENDER_EXTERNAL_URL;
    try {
      const { middlewares } = mount();
      const cors = middlewares.find((m) => m.prefix === '/api/beta/voice');
      for (const origin of [
        'https://evil.onrender.com',
        'https://moonstomper.onrender.com.evil.test',
        'https://evil-test.onrender.com',
      ]) {
        const res = mockRes();
        let nextCalled = false;
        await cors.handlers[0](
          baseReq({ method: 'GET', headers: { origin } }),
          res,
          () => { nextCalled = true; }
        );
        expect(nextCalled, `${origin} must fall through`).toBe(true);
        expect(res.headers['Access-Control-Allow-Origin'], `${origin} must get no ACAO`).toBeUndefined();
      }

      const good = mockRes();
      await cors.handlers[0](
        baseReq({ method: 'GET', headers: { origin: 'https://moonstomper.onrender.com' } }),
        good,
        () => {}
      );
      expect(good.headers['Access-Control-Allow-Origin']).toBe('https://moonstomper.onrender.com');
    } finally {
      if (prev === undefined) delete process.env.BETA_ALLOWED_ORIGINS;
      else process.env.BETA_ALLOWED_ORIGINS = prev;
      if (prevRender === undefined) delete process.env.RENDER_EXTERNAL_URL;
      else process.env.RENDER_EXTERNAL_URL = prevRender;
    }
  });

  it('omits Allow-Credentials on a Bearer-authenticated request', async () => {
    const res = mockRes();
    const { middlewares } = mount();
    const cors = middlewares.find((m) => m.prefix === '/api/beta/voice');
    await cors.handlers[0](
      baseReq({
        method: 'GET',
        headers: { origin: 'capacitor://localhost', authorization: 'Bearer device-token' },
      }),
      res,
      () => {}
    );
    expect(res.headers['Access-Control-Allow-Origin']).toBe('capacitor://localhost');
    expect(res.headers['Access-Control-Allow-Credentials']).toBeUndefined();
  });
});

describe('voice bridge authorization (fail closed)', () => {
  const user = { userId: 'u1', role: 'user' };

  function bridgeClient({ member = true, uncached = false, canConnect = true } = {}) {
    const memberObj = { id: 'u1' };
    const perms = {
      has: (needed) => {
        if (!canConnect) return false;
        const list = Array.isArray(needed) ? needed : [needed];
        return list.every(Boolean);
      },
    };
    const channel = { id: 'vc1', permissionsFor: () => perms };
    const cache = new Map();
    if (member && !uncached) cache.set('u1', memberObj);
    const guild = {
      id: 'g1',
      ownerId: 'someone-else',
      members: {
        me: { id: 'bot1', voice: { channelId: 'vc1' } },
        cache,
        fetch: async (id) => {
          if (member && id === 'u1') return memberObj;
          throw new Error('Unknown Member');
        },
      },
      channels: {
        cache: new Map([['vc1', channel]]),
        fetch: async () => channel,
      },
    };
    return {
      isDummy: false,
      user: { id: 'bot1' },
      guilds: {
        cache: new Map([['g1', guild]]),
        fetch: async (id) => {
          if (id === 'g1') return guild;
          throw new Error('Unknown Guild');
        },
      },
    };
  }

  it('returns 503 when the client is missing or dummy (cold start)', async () => {
    expect((await authorizeVoiceBridge(null, 'g1', user, { ownerId: 'owner-1' })).status).toBe(503);
    expect((await authorizeVoiceBridge({ isDummy: true }, 'g1', user, { ownerId: 'owner-1' })).status).toBe(503);
  });

  it('returns 404 when the bot is not in the guild', async () => {
    const res = await authorizeVoiceBridge(bridgeClient(), 'g2', user);
    expect(res.status).toBe(404);
  });

  it('denies a non-member with 403', async () => {
    const res = await authorizeVoiceBridge(bridgeClient({ member: false }), 'g1', user);
    expect(res.status).toBe(403);
  });

  it('allows an uncached but real member via members.fetch', async () => {
    const res = await authorizeVoiceBridge(bridgeClient({ uncached: true }), 'g1', user, { ownerId: 'owner-1' });
    expect(res.ok).toBe(true);
    expect(res.member.id).toBe('u1');
  });

  it('denies a member without channel Connect permission', async () => {
    const res = await authorizeVoiceBridge(bridgeClient({ canConnect: false }), 'g1', user);
    expect(res.status).toBe(403);
    expect(res.error).toMatch(/voice channel/i);
  });
});
