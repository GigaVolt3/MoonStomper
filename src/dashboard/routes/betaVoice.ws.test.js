import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { registerBetaVoiceRoutes, handleVoiceSignalUpgrade, closeVoiceSignaling, __testOnly } from './betaVoice.js';
import { rejectUpgrade } from './voiceUpgrade.js';


const app = (req, res) => { res.writeHead(404); res.end(); };
const routes = { get: {}, post: {} };
app.get = (p, ...h) => { routes.get[p] = h; };
app.post = (p, ...h) => { routes.post[p] = h; };
app.use = () => {};
registerBetaVoiceRoutes(app, {
  requireAuth: () => {},
  getClientInstance: () => null,
  verifyToken: (token) => {
    if (token === 'a') return { userId: 'u1', username: 'Alice', role: 'user' };
    if (token === 'b') return { userId: 'u2', username: 'Bob', role: 'user' };
    if (token === 'c') return { userId: 'u3', username: 'Carol', role: 'user' };
    return null;
  },
});

let server;

let port;

const openSockets = [];

beforeAll(async () => {
  server = http.createServer(app);
  server.on('upgrade', (request, socket, head) => {
    if ((request.url || '').split('?')[0] === '/beta/voice/signal') {
      handleVoiceSignalUpgrade(request, socket, head);
    } else socket.destroy();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port =  (server.address()).port;
});
afterAll(async () => {
  for (const ws of openSockets) { try { ws.terminate(); } catch {  } }
  closeVoiceSignaling();
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  __testOnly.rooms.clear();
  __testOnly.sseRooms.clear();
  __testOnly.buckets.clear();
});

async function connect(token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/beta/voice/signal`, {
    headers: { Cookie: `jwt_token=${token}` },
  });

  const messages = [];
  ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
  await once(ws, 'open');
  openSockets.push(ws);
  return { ws, messages };
}
function send(ws, event, data) { ws.send(JSON.stringify({ event, data })); }
async function waitFor(messages, event, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = messages.find((m) => m.event === event);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timeout waiting for ${event}; saw ${JSON.stringify(messages.map((m) => m.event))}`);
}

describe('voice:* WebSocket signaling protocol', () => {
  it('joins, sends existing peers to the joiner, broadcasts peer-joined, and relays targeted signals', async () => {
    const a = await connect('a');
    send(a.ws, 'voice:join', { roomId: 'vc-beta', username: 'Alice' });
    const aPeers = await waitFor(a.messages, 'voice:peers');
    const aId = aPeers.data.selfId;
    expect(aPeers.data.peers).toHaveLength(1);

    const b = await connect('b');
    send(b.ws, 'voice:join', { roomId: 'vc-beta', username: 'Bob' });
    const bPeers = await waitFor(b.messages, 'voice:peers');
    const bId = bPeers.data.selfId;
    expect(bPeers.data.peers.map((p) => p.peerId)).toContain(aId);
    expect((await waitFor(a.messages, 'voice:peer-joined')).data.peer.peerId).toBe(bId);

    send(b.ws, 'voice:signal', { from: bId, to: aId, description: { type: 'offer', sdp: 'fake-sdp' } });
    const sig = await waitFor(a.messages, 'voice:signal');
    expect(sig.data).toMatchObject({ from: bId, to: aId, description: { type: 'offer', sdp: 'fake-sdp' } });

    b.ws.close();
    a.ws.close();
  });

  it('voice:leave and raw socket close both broadcast voice:peer-left and clean room state', async () => {
    const a = await connect('a');
    send(a.ws, 'voice:join', { roomId: 'vc-beta', username: 'Alice' });
    const aId = (await waitFor(a.messages, 'voice:peers')).data.selfId;

    const b = await connect('b');
    send(b.ws, 'voice:join', { roomId: 'vc-beta', username: 'Bob' });
    await waitFor(b.messages, 'voice:peers');

    send(a.ws, 'voice:leave', { peerId: aId });
    expect((await waitFor(b.messages, 'voice:peer-left')).data.peerId).toBe(aId);
    expect(__testOnly.rooms.get('vc-beta').peers.has(aId)).toBe(false);


    const before = b.messages.length;
    b.ws.terminate();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && __testOnly.rooms.get('vc-beta')?.peers.size) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(before).toBeGreaterThan(0);
    expect(__testOnly.rooms.get('vc-beta')?.peers.size || 0).toBe(0);
    a.ws.close();
  });

  it('drops backpressured SSE subscribers instead of buffering forever', () => {

    const subs = new Set();
    const write = vi.fn(() => false);
    subs.add(write);
    __testOnly.sseRooms.set('vc-beta', new Map([['slow-peer', subs]]));
    __testOnly.sseSignal('vc-beta', {
      id: 1, from: 'other', to: 'slow-peer', type: 'offer', payload: { sdp: 'x' }, ts: Date.now(),
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(subs.size).toBe(0);
  });

  it('terminates ghost WS sessions whose pings go unanswered', async () => {
    const a = await connect('a');
    send(a.ws, 'voice:join', { roomId: 'vc-beta', username: 'Alice' });
    await waitFor(a.messages, 'voice:peers');
    const session = [...__testOnly.wsSessions.values()].find((s) => s.userId === 'u1');
    expect(session).toBeTruthy();
    session.alive = false;
    session.misses = 1;
    __testOnly.heartbeatVoiceSockets();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && [...__testOnly.wsSessions.values()].some((s) => s.userId === 'u1')) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect([...__testOnly.wsSessions.values()].some((s) => s.userId === 'u1')).toBe(false);
    expect(__testOnly.rooms.get('vc-beta')?.peers.size || 0).toBe(0);
  });

  it('rejectUpgrade survives a destroyed/RST raw socket without uncaught errors', () => {
    const socket = {
      writable: false,
      destroyed: true,
      listeners: {},
      once(ev, fn) { (this.listeners[ev] ??= []).push(fn); },
      write() { throw new Error('EPIPE'); },
      destroy() { for (const fn of this.listeners.error || []) fn(new Error('RST')); },
    };
    expect(() => rejectUpgrade(socket, '401 Unauthorized')).not.toThrow();
    expect(socket.listeners.error).toHaveLength(1);
  });

  it('destroys a backpressured SSE response (no leaked fd)', async () => {
    const a = await connect('a');
    send(a.ws, 'voice:join', { roomId: 'vc-beta', username: 'Alice' });
    const peerId = (await waitFor(a.messages, 'voice:peers')).data.selfId;

    const handlers = {};
    const res = {
      headers: {}, writableEnded: false,
      setHeader() {}, flushHeaders() {}, flush() {},
      write: vi.fn(() => false),
      destroy: vi.fn(),
      on(ev, fn) { (handlers[ev] ??= []).push(fn); return this; },
    };
    const req = { params: { room: 'vc-beta' }, query: { peerId }, user: { userId: 'u1' }, headers: {}, on() { return this; } };
    for (const h of routes.get['/api/beta/voice/:room/events']) {
      await h(req, res, () => {});
    }
    expect(res.write).toHaveBeenCalled();
    expect(res.destroy).toHaveBeenCalledTimes(1);
  });

  it('closeVoiceSignaling clears heartbeat timers and memberships', async () => {
    const c = await connect('c');
    send(c.ws, 'voice:join', { roomId: 'vc-beta', username: 'Carol' });
    await waitFor(c.messages, 'voice:peers');
    const session = [...__testOnly.wsSessions.values()].find((s) => s.userId === 'u3');
    expect(session?.heartbeat).toBeTruthy();
    closeVoiceSignaling();
    expect(__testOnly.wsSessions.size).toBe(0);
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline && (__testOnly.rooms.get('vc-beta')?.peers.size || 0) > 0) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(__testOnly.rooms.get('vc-beta')?.peers.size || 0).toBe(0);
  });

  it('rejects unauthenticated upgrades and forged peer ids', async () => {
    const bad = new WebSocket(`ws://127.0.0.1:${port}/beta/voice/signal`, {
      headers: { Cookie: 'jwt_token=nope' },
    });
    const status = await new Promise((resolve) => {
      bad.on('unexpected-response', (_req, res) => resolve(res.statusCode));
      bad.on('error', (e) => resolve( (e).statusCode || 401));
      bad.on('open', () => resolve(200));
    });
    expect(status).toBe(401);

    const a = await connect('a');
    send(a.ws, 'voice:join', { roomId: 'vc-beta', username: 'Alice', peerId: 'forged' });
    const joined = await waitFor(a.messages, 'voice:peers');
    expect(joined.data.selfId).not.toBe('forged');
    a.ws.close();
  });
});
