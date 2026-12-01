import { describe, it, expect, beforeEach } from 'vitest';
import { registerBetaVoiceRoutes, __testOnly } from './betaVoice.js';




function mount({ userId = 'u1', username = 'Tester', resolveVoiceChannel = null } = {}) {
  const routes = { get: {}, post: {} };
  const app = {
    get: (p, ...h) => { routes.get[p] = h; },
    post: (p, ...h) => { routes.post[p] = h; },
    use: () => {},
  };
  const user = { userId, username, role: 'user' };
  registerBetaVoiceRoutes(app, {
    requireAuth: (req, res, next) => { req.user = { ...user }; next(); },
    getClientInstance: null,
    resolveVoiceChannel,
  });
  return routes;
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
    flushHeaders() { this.headersFlushed = true; },
    write(f) { this.frames.push(f); return true; },
    flush() {},
    on(ev, fn) { (handlers[ev] ??= []).push(fn); return this; },
    emit(ev) { for (const fn of [...(handlers[ev] ?? [])]) fn(); },
  };
}

async function runLast(handlers, req) {
  const res = mockRes();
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

const JOIN = '/api/beta/voice/:room/join';
const LEAVE = '/api/beta/voice/:room/leave';
const SIGNAL = '/api/beta/voice/:room/signal';
const INBOX = '/api/beta/voice/:room/inbox';
const CH_ONE = 'vc-ch-one';
const CH_TWO = 'vc-ch-two';
const GUILD = 'g1';



const resolver = async ({ guildId, channelId }) => {
  if (guildId !== GUILD) return false;
  if (channelId !== 'ch-one' && channelId !== 'ch-two') return false;
  return { channelName: channelId };
};

const inbox = (routes, room, peerId, since = 0) => runLast(routes.get[INBOX], baseReq({
  params: { room }, query: { peerId, since: String(since) },
}));

const signal = (routes, room, peerId, to, type, payload) => runLast(routes.post[SIGNAL], baseReq({
  params: { room }, body: { peerId, to, type, payload },
}));

async function joinAs(routes, room, username, extra = {}) {
  const res = await runLast(routes.post[JOIN], baseReq({
    params: { room },
    body: { guildId: GUILD, channelId: room.slice(3), username, ...extra },
  }));
  expect(res.statusCode, `join ${room}`).toBe(200);
  return res.body;
}


async function setupThreeClients() {
  const ra = mount({ userId: 'uA', username: 'A', resolveVoiceChannel: resolver });
  const rb = mount({ userId: 'uB', username: 'B', resolveVoiceChannel: resolver });
  const rc = mount({ userId: 'uC', username: 'C', resolveVoiceChannel: resolver });
  const a = await joinAs(ra, CH_ONE, 'A');
  const b = await joinAs(rb, CH_ONE, 'B');
  const c = await joinAs(rc, CH_TWO, 'C');
  return { ra, rb, rc, a, b, c };
}

beforeEach(() => {
  __testOnly.rooms.clear();
  __testOnly.peerMetrics.clear();
  __testOnly.buckets?.clear?.();
  __testOnly.sseRooms?.clear?.();
});

describe('beta voice multi-client integration (three simulated clients)', () => {
  it('three clients join; ch-one roster holds A+B, ch-two roster holds only C', async () => {
    const { ra, rc, a, b, c } = await setupThreeClients();
    expect(new Set([a.peerId, b.peerId, c.peerId]).size).toBe(3);

    const rosterA = (await inbox(ra, CH_ONE, a.peerId)).body.peers.map((p) => p.peerId);
    expect(rosterA).toContain(b.peerId);
    expect(rosterA).not.toContain(c.peerId);
    expect(rosterA).toHaveLength(2);

    const rosterC = (await inbox(rc, CH_TWO, c.peerId)).body.peers.map((p) => p.peerId);
    expect(rosterC).toContain(c.peerId);
    expect(rosterC).not.toContain(a.peerId);
    expect(rosterC).not.toContain(b.peerId);
    expect(rosterC).toHaveLength(1);
  });

  it('A offer -> B, B answer -> A, with correct from/to/payload; C sees neither', async () => {
    const { ra, rb, rc, a, b, c } = await setupThreeClients();
    const offerPayload = { sdp: 'offer-sdp', sdpType: 'offer' };
    const posted = await signal(ra, CH_ONE, a.peerId, b.peerId, 'offer', offerPayload);
    expect(posted.statusCode).toBe(200);

    const gotOffer = (await inbox(rb, CH_ONE, b.peerId)).body.signals.find((s) => s.type === 'offer');
    expect(gotOffer).toBeTruthy();
    expect(gotOffer).toMatchObject({ from: a.peerId, to: b.peerId, payload: offerPayload });

    const answerPayload = { sdp: 'answer-sdp' };
    const answered = await signal(rb, CH_ONE, b.peerId, a.peerId, 'answer', answerPayload);
    expect(answered.statusCode).toBe(200);

    const gotAnswer = (await inbox(ra, CH_ONE, a.peerId)).body.signals.find((s) => s.type === 'answer');
    expect(gotAnswer).toBeTruthy();
    expect(gotAnswer).toMatchObject({ from: b.peerId, to: a.peerId, payload: answerPayload });


    expect((await inbox(ra, CH_ONE, a.peerId)).body.signals.some((s) => s.type === 'offer')).toBe(false);
    expect((await inbox(rb, CH_ONE, b.peerId)).body.signals.some((s) => s.type === 'answer')).toBe(false);

    const cInbox = (await inbox(rc, CH_TWO, c.peerId)).body.signals;
    expect(cInbox).toHaveLength(0);
    expect(cInbox.some((s) => s.from === a.peerId || s.from === b.peerId)).toBe(false);
  });

  it('three ICE candidates arrive with strictly increasing ids; since dedups', async () => {
    const { ra, rb, a, b } = await setupThreeClients();
    const ids = [];
    for (let i = 1; i <= 3; i++) {
      const res = await signal(ra, CH_ONE, a.peerId, b.peerId, 'candidate', { candidate: `cand-${i}` });
      expect(res.statusCode).toBe(200);
      ids.push(res.body.id);
    }
    expect(ids[0]).toBeLessThan(ids[1]);
    expect(ids[1]).toBeLessThan(ids[2]);

    const all = (await inbox(rb, CH_ONE, b.peerId)).body.signals.filter((s) => s.type === 'candidate');
    expect(all.map((s) => s.id)).toEqual(ids);
    expect(all.map((s) => s.payload.candidate)).toEqual(['cand-1', 'cand-2', 'cand-3']);
    expect(all.every((s) => s.from === a.peerId && s.to === b.peerId)).toBe(true);

    const afterSecond = (await inbox(rb, CH_ONE, b.peerId, ids[1])).body.signals
      .filter((s) => s.type === 'candidate');
    expect(afterSecond.map((s) => s.id)).toEqual([ids[2]]);
  });

  it('leave publishes bye and drops presence; rejoin leaves one A membership', async () => {
    const { ra, rb, rc, a, b, c } = await setupThreeClients();
    const left = await runLast(ra.post[LEAVE], baseReq({
      params: { room: CH_ONE }, body: { peerId: a.peerId },
    }));
    expect(left.statusCode).toBe(200);

    const inboxB = await inbox(rb, CH_ONE, b.peerId);
    const bye = inboxB.body.signals.find((s) => s.type === 'bye' && s.from === a.peerId);
    expect(bye).toBeTruthy();
    expect(bye.to).toBe('*');
    expect(inboxB.body.peers.some((p) => p.peerId === a.peerId)).toBe(false);
    expect((await inbox(rc, CH_TWO, c.peerId)).body.signals.some((s) => s.from === a.peerId)).toBe(false);

    const rejoined = await joinAs(ra, CH_ONE, 'A', { prevPeerId: a.peerId });
    expect(rejoined.peerId).not.toBe(a.peerId);
    const room = __testOnly.rooms.get(CH_ONE);
    expect(room.peers.has(a.peerId)).toBe(false);
    expect([...room.peers.values()].filter((p) => p.userId === 'uA')).toHaveLength(1);
    expect(rejoined.peers.map((p) => p.peerId)).toContain(rejoined.peerId);
    expect((await inbox(rb, CH_ONE, b.peerId)).body.peers.map((p) => p.peerId)).toContain(rejoined.peerId);
  });

  it('rejoin with prevPeerId purges a still-live old peer (no duplicate user)', async () => {
    const ra = mount({ userId: 'uA', username: 'A', resolveVoiceChannel: resolver });
    const old = await joinAs(ra, CH_ONE, 'A');
    const room = __testOnly.rooms.get(CH_ONE);
    expect(room.peers.size).toBe(1);

    const fresh = await joinAs(ra, CH_ONE, 'A', { prevPeerId: old.peerId });
    expect(fresh.peerId).not.toBe(old.peerId);
    expect(room.peers.has(old.peerId)).toBe(false);
    expect([...room.peers.values()].filter((p) => p.userId === 'uA')).toHaveLength(1);
    expect(room.signals.some((s) => s.type === 'bye' && s.from === old.peerId)).toBe(true);
  });

  it('channel switch evicts A from ch-one, adds to ch-two, blocks old-room inbox', async () => {
    const { ra, rb, rc, a, b, c } = await setupThreeClients();
    const moved = await joinAs(ra, CH_TWO, 'A');

    const roomOne = __testOnly.rooms.get(CH_ONE);
    const roomTwo = __testOnly.rooms.get(CH_TWO);
    expect(roomOne.peers.has(a.peerId)).toBe(false);
    expect([...roomOne.peers.values()].some((p) => p.userId === 'uA')).toBe(false);
    expect([...roomOne.peers.keys()]).toEqual([b.peerId]);
    expect(roomTwo.peers.has(moved.peerId)).toBe(true);
    expect([...roomTwo.peers.values()].filter((p) => p.userId === 'uA')).toHaveLength(1);

    const inboxB = await inbox(rb, CH_ONE, b.peerId);
    expect(inboxB.body.peers.map((p) => p.peerId)).not.toContain(a.peerId);
    expect(inboxB.body.signals.some((s) => s.type === 'bye' && s.from === a.peerId)).toBe(true);
    expect((await inbox(rc, CH_TWO, c.peerId)).body.peers.map((p) => p.peerId)).toContain(moved.peerId);

    const oldRoomInbox = await inbox(ra, CH_ONE, moved.peerId);
    expect(oldRoomInbox.statusCode).toBe(404);
  });

  it('B cannot leave A: 403 and A stays in the room', async () => {
    const { ra, rb, a } = await setupThreeClients();
    const res = await runLast(rb.post[LEAVE], baseReq({
      params: { room: CH_ONE }, body: { peerId: a.peerId },
    }));
    expect(res.statusCode).toBe(403);
    expect(__testOnly.rooms.get(CH_ONE).peers.has(a.peerId)).toBe(true);
    expect((await inbox(ra, CH_ONE, a.peerId)).body.peers.some((p) => p.peerId === a.peerId)).toBe(true);
  });
});
