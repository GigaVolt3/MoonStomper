import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MeshVoiceManager, tuneOpusSdp } from '../../beta/shared/meshVoice.js';

const SDP = `v=0\r
o=- 0 0 IN IP4 127.0.0.1\r
s=-\r
t=0 0\r
m=audio 9 UDP/TLS/RTP/SAVPF 111 0 8\r
a=rtpmap:111 opus/48000/2\r
a=rtpmap:0 PCMU/8000\r
a=rtpmap:8 PCMA/8000\r
a=sendrecv\r
`;

class FakeGain {
  constructor() { this.gain = { value: 1 }; }
  connect() {}
  disconnect() {}
}
class FakeAudioContext {
  constructor() { this.state = 'running'; this.destination = {}; }
  createGain() { return new FakeGain(); }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
}
class FakeAudioEl {
  constructor() { this.dataset = {}; this.muted = false; this.volume = 1; this.removed = false; this.played = false; }
  appendChild() {}
  play() { this.played = true; return Promise.resolve(); }
  pause() {}
  remove() { this.removed = true; }
}
class FakeSocket {
  constructor() { this.readyState = 1; this.listeners = new Map(); this.sent = []; }
  addEventListener(ev, fn) { (this.listeners.get(ev) ?? this.listeners.set(ev, []).get(ev)).push(fn); }
  removeEventListener(ev, fn) { this.listeners.set(ev, (this.listeners.get(ev) || []).filter((f) => f !== fn)); }
  emit(ev, arg) { for (const fn of [...(this.listeners.get(ev) || [])]) fn(arg); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
}
class FakePC {
  constructor() {
    this.signalingState = 'stable';
    this.connectionState = 'new';
    this.iceConnectionState = 'new';
    this.localDescription = null;
    this.remoteDescription = null;
    this.senders = [];
    this.transceivers = [];
    this.addedCandidates = [];
    this.restarts = 0;
    this.closed = false;
    this.failAddIce = false;
    this.onnegotiationneeded = null;
    this.onicecandidate = null;
    this.ontrack = null;
    this.oniceconnectionstatechange = null;
    this.onconnectionstatechange = null;
    this.onsignalingstatechange = null;
  }
  addTransceiver(kind) { const t = { kind, stop: vi.fn(), sender: { track: null } }; this.transceivers.push(t); return t; }
  addTrack(track) { const t = { sender: { track }, stop: vi.fn() }; this.transceivers.push(t); return t; }
  getSenders() { return this.senders; }
  getTransceivers() { return this.transceivers; }
  async createOffer() { return { type: 'offer', sdp: SDP }; }
  async createAnswer() { return { type: 'answer', sdp: SDP }; }
  async setLocalDescription(desc) {
    if (desc?.type === 'rollback') { this.signalingState = 'stable'; return; }
    this.localDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable';
    this.onsignalingstatechange?.();
  }
  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
    this.onsignalingstatechange?.();
  }
  async addIceCandidate(c) { if (this.failAddIce) throw new Error('bad candidate'); this.addedCandidates.push(c); }
  restartIce() { this.restarts++; }
  close() { this.closed = true; this.signalingState = 'closed'; }
  async getStats() {
    this._statCalls = (this._statCalls || 0) + 1;
    return new Map([
      ['pair', { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.042, localCandidateId: 'l', remoteCandidateId: 'r' }],
      ['l', { type: 'local-candidate', id: 'l', candidateType: 'srflx' }],
      ['r', { type: 'remote-candidate', id: 'r', candidateType: 'relay' }],
      ['in', { type: 'inbound-rtp', kind: 'audio', packetsLost: 3, packetsReceived: 97 + this._statCalls * 10, jitter: 0.012 }],
    ]);
  }
}

const pcs = [];
function makeManager(localPeerId, overrides = {}) {
  const socket = new FakeSocket();
  globalThis.RTCPeerConnection = class extends FakePC {
    constructor(...args) { super(...args); pcs.push(this); }
  };
  globalThis.RTCIceCandidate = class { constructor(init) { Object.assign(this, init); } };
  const audioEl = new FakeAudioEl();
  const manager = new MeshVoiceManager({
    localPeerId,
    roomId: 'vc-beta',
    audioContext: new FakeAudioContext(),
    socket,
    createAudioElement: () => audioEl,
    createPeerElement: () => ({ querySelector: () => null, appendChild() {} }),
    ...overrides,
  });
  return { manager, socket, audioEl };
}

beforeEach(() => { pcs.length = 0; vi.useRealTimers(); });

describe('Opus SDP tuning', () => {
  it('adds every required fmtp knob and ptime without changing payload ids', () => {
    const out = tuneOpusSdp(SDP);
    const fmtp = out.match(/a=fmtp:111\s+([^\r\n]+)/)[1];
    for (const kv of ['useinbandfec=1', 'usedtx=1', 'stereo=0', 'maxaveragebitrate=32000', 'minptime=10']) {
      expect(fmtp).toContain(kv);
    }
    expect(out).toContain('a=ptime:20');
    expect(out).toContain('a=rtpmap:0 PCMU/8000');
    expect(out).toContain('a=rtpmap:8 PCMA/8000');
    expect(out).toMatch(/^m=audio 9 UDP\/TLS\/RTP\/SAVPF 111 0 8/m);
  });

  it('is idempotent', () => {
    expect(tuneOpusSdp(tuneOpusSdp(SDP))).toBe(tuneOpusSdp(SDP));
  });
});

describe('MeshVoiceManager', () => {
  it('buffers ICE candidates until the remote description lands, then flushes', async () => {
    const { manager } = makeManager('a');
    manager._active = true;
    const ctx = manager.addPeer('b');
    await manager.handleSignal({ from: 'b', candidate: { candidate: 'candidate:1' } });
    expect(ctx.pendingCandidates).toHaveLength(1);
    expect(ctx.pc.addedCandidates).toHaveLength(0);
    await manager.handleSignal({ from: 'b', description: { type: 'offer', sdp: SDP } });
    expect(ctx.pc.addedCandidates).toHaveLength(1);
    expect(ctx.pendingCandidates).toHaveLength(0);
    expect(ctx.pc.signalingState).toBe('stable');
  });

  it('impolite peer ignores glare; polite peer rolls back and answers', async () => {
    const { manager: a } = makeManager('a');
    const { manager: b } = makeManager('b');
    a._active = b._active = true;
    const ac = a.addPeer('b');
    const bc = b.addPeer('a');
    const offerA = await ac.pc.createOffer();
    const offerB = await bc.pc.createOffer();
    await ac.pc.setLocalDescription(offerA);
    await bc.pc.setLocalDescription(offerB);
    await Promise.all([
      a.handleSignal({ from: 'b', description: offerB }),
      b.handleSignal({ from: 'a', description: offerA }),
    ]);
    expect(bc.ignoreOffer).toBe(true);
    expect(bc.pc.remoteDescription).toBe(null);
    expect(ac.pc.remoteDescription.type).toBe('offer');
    expect(ac.pc.remoteDescription.sdp).toContain('a=fmtp:111 useinbandfec=1');
    expect(ac.pc.signalingState).toBe('stable');
    expect(ac.pc.localDescription.type).toBe('answer');
    expect(a.signal).toBeDefined();
  });

  it('keeps a queued candidate on addIceCandidate failure without unhandled rejection', async () => {
    const { manager } = makeManager('a');
    manager._active = true;
    const ctx = manager.addPeer('b');
    ctx.pc.remoteDescription = { type: 'offer', sdp: SDP };
    ctx.pc.failAddIce = true;
    await expect(manager.handleCandidate('b', { candidate: 'x' })).resolves.toBeUndefined();
    expect(ctx.pendingCandidates).toHaveLength(0);
  });

  it('teardown is idempotent: stops transceivers, closes PC, removes audio', () => {
    const { manager, audioEl } = makeManager('a');
    manager._active = true;
    const ctx = manager.addPeer('b');
    ctx.audioEl = audioEl;
    const src = { disconnect: vi.fn() };
    const gain = { disconnect: vi.fn() };
    ctx.src = src;
    ctx.gain = gain;
    manager.removePeer('b');
    manager.removePeer('b');
    expect(ctx.pc.closed).toBe(true);
    expect(ctx.pc.transceivers.every((t) => t.stop.mock.calls.length === 1)).toBe(true);
    expect(audioEl.removed).toBe(true);
    expect(manager.peers.size).toBe(0);
    expect(src.disconnect).toHaveBeenCalledTimes(1);
    expect(gain.disconnect).toHaveBeenCalledTimes(1);
  });

  it('leaveRoom sends leave once and tolerates a second call', () => {
    const { manager, socket } = makeManager('a');
    manager._active = true;
    manager.addPeer('b');
    manager.leaveRoom();
    manager.leaveRoom();
    expect(socket.sent.filter((m) => m.event === 'voice:leave')).toHaveLength(1);
    expect(manager.peers.size).toBe(0);
  });

  it('getVoiceStats reports candidate type, RTT, jitter and interval loss', async () => {
    const { manager } = makeManager('a');
    manager._active = true;
    manager.addPeer('b');
    const first = await manager.getVoiceStats();
    expect(first.b.candidateType).toBe('relay');
    expect(first.b.rttMs).toBe(42);
    expect(first.b.jitterMs).toBe(12);
    expect(first.b.packetLossPct).toBe(null);
    const second = await manager.getVoiceStats();
    expect(second.b.packetLossPct).toBe(0);
  });

  it('restarts ICE on failed and after >4s disconnected, then rebuilds if stuck', async () => {
    vi.useFakeTimers();
    const { manager } = makeManager('a');
    manager._active = true;
    const ctx = manager.addPeer('b');
    manager.desiredPeers.add('b');
    ctx.pc.iceConnectionState = 'disconnected';
    ctx.pc.oniceconnectionstatechange();
    await vi.advanceTimersByTimeAsync(4100);
    expect(ctx.pc.restarts).toBe(1);
    ctx.pc.iceConnectionState = 'failed';
    ctx.pc.oniceconnectionstatechange();
    expect(ctx.pc.restarts).toBe(1);
    await vi.advanceTimersByTimeAsync(5100);
    expect(ctx.pc.restarts).toBe(2);
    await vi.advanceTimersByTimeAsync(6000);
    expect(manager.peers.size).toBe(1);
    expect([...manager.peers.values()][0]).not.toBe(ctx);
  });
});
