import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MeshVoiceManager } from '../../beta/shared/meshVoice.js';

class FakeSocket {
  constructor(state = 1) { this.readyState = state; this.listeners = new Map(); this.sent = []; }
  addEventListener(ev, fn) { (this.listeners.get(ev) ?? this.listeners.set(ev, []).get(ev)).push(fn); }
  removeEventListener(ev, fn) { this.listeners.set(ev, (this.listeners.get(ev) || []).filter((f) => f !== fn)); }
  emit(ev, arg) { for (const fn of [...(this.listeners.get(ev) || [])]) fn(arg); }
  send(d) { this.sent.push(JSON.parse(d)); }
  close() { this.readyState = 3; this.emit('close'); }
}
class FakePC {
  constructor() {
    this.signalingState = 'stable';
    this.remoteDescription = null;
    this.localDescription = null;
    this.getSenders = () => [];
    this.getTransceivers = () => [];
    this.addTransceiver = () => ({ sender: { track: null }, stop() {} });
  }
  close() {}
}
class FakeGain { constructor() { this.gain = { value: 1 }; } connect() {} disconnect() {} }
class FakeCtx { createGain() { return new FakeGain(); } createMediaStreamSource() { return { connect() {}, disconnect() {} }; } }
class FakeAudio {
  constructor() { this.dataset = {}; this.muted = false; this.volume = 1; }
  appendChild() {} play() { return Promise.resolve(); } pause() {} remove() {}
}
class FakeStream { constructor(tracks) { this.tracks = tracks; } getAudioTracks() { return this.tracks; } }

function manager(extra = {}) {
  globalThis.RTCPeerConnection = FakePC;
  globalThis.RTCIceCandidate = class { constructor(x) { Object.assign(this, x); } };
  globalThis.MediaStream = FakeStream;
  const m = new MeshVoiceManager({
    localPeerId: 'a',
    roomId: 'vc-beta',
    audioContext: new FakeCtx(),
    socket: new FakeSocket(),
    createAudioElement: () => new FakeAudio(),
    onError: () => {},
    ...extra,
  });
  m._active = true;
  return m;
}

beforeEach(() => { vi.useRealTimers(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('adversarial crash cases', () => {
  it('caps pending ICE candidates, preserving the earliest and dropping floods', async () => {
    const m = manager();
    const ctx = m.addPeer('b');
    for (let i = 0; i < 500; i++) {
      await m.handleCandidate('b', { candidate: `candidate:${i}` });
    }
    expect(ctx.pendingCandidates).toHaveLength(64);
    expect(ctx.pendingCandidates[0].candidate).toBe('candidate:0');
    expect(ctx.pendingCandidates.some((c) => c.candidate === 'candidate:499')).toBe(false);
  });

  it('connect() rejects immediately on a closed (3) socket', async () => {
    const m = manager({ socket: new FakeSocket(3) });
    const result = await Promise.race([
      m.connect().then(() => 'resolved', (e) => `rejected:${e.message}`),
      new Promise((r) => setTimeout(() => r('timeout'), 150)),
    ]);
    expect(result).toMatch(/^rejected/);
  });

  it('connect() resolves immediately on an already-open (1) socket', async () => {
    const m = manager({ socket: new FakeSocket(1) });
    await expect(m.connect()).resolves.toBeUndefined();
  });

  it('connect() rejects on close-without-error while CONNECTING and cleans listeners', async () => {
    const ws = new FakeSocket(0);
    const m = manager({ socket: ws });
    const pending = m.connect();
    ws.emit('close');
    await expect(pending).rejects.toThrow(/closed before open/);
    expect(ws.listeners.get('open')).toHaveLength(1);
    expect(ws.listeners.get('error')).toHaveLength(1);
  });

  it('connect() enforces a timeout while CONNECTING', async () => {
    vi.useFakeTimers();
    try {
      const ws = new FakeSocket(0);
      const m = manager({ socket: ws, connectTimeoutMs: 500 });
      const pending = m.connect();
      let outcome = 'pending';
      pending.then(() => { outcome = 'resolved'; }, (e) => { outcome = `rejected:${e.message}`; });
      await vi.advanceTimersByTimeAsync(600);
      expect(outcome).toMatch(/^rejected:.*timeout/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('MeshVoiceManager(null) constructs and double leaveRoom() is safe', () => {
    const m = new MeshVoiceManager( (null));
    expect(m.peers.size).toBe(0);
    expect(() => { m.leaveRoom(); m.leaveRoom(); m.destroy(); m.destroy(); }).not.toThrow();
  });

  it('onTrack survives a throwing peer-element factory', () => {
    const m = manager({ createPeerElement: () => { throw new Error('bad selector'); } });
    const ctx = m.addPeer('b');
    const ev = { track: { id: 't', kind: 'audio' }, streams: [], receiver: {} };
    expect(() => m.onTrack(ctx, ev)).not.toThrow();
  });

  it('leaveRoom() during connect does not resurrect the room on open', async () => {

    const listeners = {};
    const ws = {
      readyState: 0,
      sent:  ([]),
      addEventListener(ev, fn) { (listeners[ev] ??= []).push(fn); },
      removeEventListener() {},
      send(d) { this.sent.push(JSON.parse(d)); },
      close() {},
    };
    const m = manager({ socket: ws });
    const pendingA = m.joinRoom({ peerId: 'a' });
    m.leaveRoom();
    const pendingB = m.joinRoom({ peerId: 'b' });
    ws.readyState = 1;
    for (const fn of listeners.open || []) fn();
    await Promise.all([pendingA, pendingB]);
    expect(ws.sent.some((x) => x.event === 'voice:join' && x.data.peerId === 'a')).toBe(false);
    expect(ws.sent.some((x) => x.event === 'voice:join' && x.data.peerId === 'b')).toBe(true);
  });

  it('reuses one tracked peer element across repeated onTrack calls', () => {
    const container = { querySelector: () => null, appendChild: vi.fn() };
    const doc = { createElement: () => { const li = new FakeAudio(); li.appendChild = () => {}; return li; } };
    vi.stubGlobal('document', doc);
    const m = manager({ audioContainer: container, createPeerElement: () => null });
    const ctx = m.addPeer('b');
    m.onTrack(ctx, { track: { id: 't1', kind: 'audio' }, streams: [], receiver: {} });
    m.onTrack(ctx, { track: { id: 't2', kind: 'audio' }, streams: [], receiver: {} });
    expect(m.peerElements.size).toBe(1);
    expect(container.appendChild).toHaveBeenCalledTimes(1);
    m.removePeer('b');
    expect(m.peerElements.size).toBe(0);
  });

  it('onTrack survives WebViews without the CSS global', () => {
    vi.stubGlobal('CSS', undefined);
    const container = {
      querySelector: () => null,
      appendChild() {},
    };
    const doc = { createElement: () => { const li = new FakeAudio(); li.appendChild = () => {}; return li; } };
    vi.stubGlobal('document', doc);
    const m = manager({ audioContainer: container, createPeerElement: () => null });
    const ctx = m.addPeer('b');
    const ev = { track: { id: 't', kind: 'audio' }, streams: [], receiver: {} };
    expect(() => m.onTrack(ctx, ev)).not.toThrow();
  });
});
