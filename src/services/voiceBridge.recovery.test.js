import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { _test, unbindVoiceChannel, scheduleVoiceDisconnect } from './voiceBridge.js';









const GUILD = 'g1';
const CHANNEL = 'vc1';








function makeFakeConnection(status = 'signalling') {
  const handlers = {};
  const conn = {
    state: { status },
    joinConfig: { userId: 'bot1', channelId: CHANNEL },
    rejoinCalls: [],
    get rejoinCount() { return conn.rejoinCalls.length; },
    on(evt, fn) { (handlers[evt] ??= []).push(fn); return conn; },
    off(evt, fn) { handlers[evt] = (handlers[evt] ?? []).filter((h) => h !== fn); return conn; },
    emit(evt, ...args) {
      const fns = handlers[evt] ?? [];
      if (evt === 'error' && fns.length === 0) {
        throw args[0] instanceof Error ? args[0] : new Error('unhandled error');
      }
      for (const fn of [...fns]) fn(...args);
    },


    rejoin(cfg) { conn.rejoinCalls.push(cfg); return true; },
    destroy() {
      if (conn.state.status === 'destroyed') return;
      transition(conn, 'destroyed');
    },

    playOpusPacket() {},
    setSpeaking() {},
    subscribe() { return { unsubscribe() {} }; }
  };
  return conn;
}


function transition(conn, newStatus, extra = {}) {
  const old = conn.state;
  conn.state = { status: newStatus, ...extra };
  conn.emit('stateChange', old, conn.state);
}

function makeBinding(conn, extra = {}) {
  return {
    guildId: GUILD,
    channelId: CHANNEL,
    channelObj: { id: CHANNEL, guild: { id: GUILD } },
    connection: conn,
    leaveTimer: null,
    selfLeaving: false,
    media: null,
    humans: new Set(),
    stuckTimer: null,
    droppedTimer: null,
    recoveryAttempts: 0,
    rebuilding: false,
    ...extra
  };
}


function mount(conn, extra) {
  const binding = makeBinding(conn, extra);
  _test.bindings.set(GUILD, binding);
  _test.attachConnHandlers(binding, conn);
  return binding;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const guildId of [..._test.bindings.keys()]) unbindVoiceChannel(guildId);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('voiceBridge connection error handling', () => {
  it('attaches an error listener so a bare emit cannot throw', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);



    expect(() => conn.emit('error', new Error('udp socket exploded'))).not.toThrow();
    expect(() => conn.emit('error', 'not even an Error')).not.toThrow();
  });
});

describe('voiceBridge stuck-Signalling watchdog', () => {
  it('recovers via rejoin() after STUCK_MS with backoff', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    transition(conn, 'signalling');

    vi.advanceTimersByTime(15000);
    expect(conn.rejoinCount).toBe(0);

    vi.advanceTimersByTime(2000);
    expect(conn.rejoinCount).toBe(1);
    expect(conn.rejoinCalls[0]).toMatchObject({ channelId: CHANNEL, selfDeaf: false });
    expect(_test.bindings.get(GUILD).recoveryAttempts).toBe(1);
  });

  it('does nothing while the connection is healthy', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    vi.advanceTimersByTime(60000);

    expect(conn.rejoinCount).toBe(0);
    expect(_test.bindings.get(GUILD).recoveryAttempts).toBe(0);
  });

  it('backs off exponentially across repeated failures', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    transition(conn, 'signalling');

    vi.advanceTimersByTime(15000);
    vi.advanceTimersByTime(2000);
    expect(conn.rejoinCount).toBe(1);


    vi.advanceTimersByTime(15000);
    vi.advanceTimersByTime(4000);
    expect(conn.rejoinCount).toBe(2);
    expect(_test.bindings.get(GUILD).recoveryAttempts).toBe(2);
  });
});

describe('voiceBridge recovery escalation', () => {
  it('gives up and unbinds once attempts exceed the cap', () => {
    const conn = makeFakeConnection('ready');
    mount(conn, { recoveryAttempts: 8 });
    transition(conn, 'signalling');

    vi.advanceTimersByTime(15000);

    expect(_test.bindings.has(GUILD)).toBe(false);
  });

  it('stays bound and retries when still under the cap', () => {
    const conn = makeFakeConnection('ready');
    mount(conn, { recoveryAttempts: 1 });
    transition(conn, 'signalling');

    vi.advanceTimersByTime(15000);

    expect(_test.bindings.has(GUILD)).toBe(true);
    expect(_test.bindings.get(GUILD).recoveryAttempts).toBe(2);
  });

  it('resets the attempt counter on Ready so a healthy session never gives up', () => {
    const conn = makeFakeConnection('ready');
    const binding = mount(conn, { recoveryAttempts: 5 });
    transition(conn, 'signalling');
    expect(binding.recoveryAttempts).toBe(5);

    transition(conn, 'ready');
    expect(binding.recoveryAttempts).toBe(0);


    vi.advanceTimersByTime(120000);
    expect(conn.rejoinCount).toBe(0);
  });
});

describe('voiceBridge Disconnected handling', () => {
  it('waits a grace period for the library, then forces recovery', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    transition(conn, 'disconnected', { reason: 0, closeCode: 1006 });

    vi.advanceTimersByTime(5000);
    expect(conn.rejoinCount).toBe(0);
    vi.advanceTimersByTime(2000);
    expect(conn.rejoinCount).toBe(1);
  });

  it('does not force recovery if the library resumed on its own', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    transition(conn, 'disconnected', { reason: 0 });
    transition(conn, 'signalling');
    transition(conn, 'ready');

    vi.advanceTimersByTime(60000);
    expect(conn.rejoinCount).toBe(0);
    expect(_test.bindings.has(GUILD)).toBe(true);
  });

  it('unbinds immediately on close code 4014 (do-not-reconnect)', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    transition(conn, 'disconnected', { reason: 0, closeCode: 4014 });

    expect(_test.bindings.has(GUILD)).toBe(false);
    vi.advanceTimersByTime(120000);
    expect(conn.rejoinCount).toBe(0);
  });
});

describe('voiceBridge deferred app disconnect', () => {
  it('keeps the bot in the VC during a quick app reconnect', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    expect(scheduleVoiceDisconnect(GUILD, 10000)).toBe(true);

    vi.advanceTimersByTime(1000);
    expect(_test.cancelPendingDisconnect(GUILD)).toBe(true);

    vi.advanceTimersByTime(60000);
    expect(_test.bindings.has(GUILD)).toBe(true);
    expect(conn.rejoinCount).toBe(0);
  });

  it('tears the binding down once the grace period really expires', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    expect(scheduleVoiceDisconnect(GUILD, 10000)).toBe(true);

    vi.advanceTimersByTime(9999);
    expect(_test.bindings.has(GUILD)).toBe(true);

    vi.advanceTimersByTime(1);
    expect(_test.bindings.has(GUILD)).toBe(false);
  });

  it('is a no-op when the guild has no active binding', () => {
    expect(scheduleVoiceDisconnect(GUILD, 10000)).toBe(false);
    vi.advanceTimersByTime(60000);
    expect(_test.bindings.has(GUILD)).toBe(false);
  });
});

describe('voiceBridge Destroyed handling', () => {
  it('unbinds when the connection dies externally', () => {
    const conn = makeFakeConnection('ready');
    mount(conn);
    conn.destroy();

    expect(_test.bindings.has(GUILD)).toBe(false);
  });

  it('does NOT unbind mid-rebuild (destroy() emits synchronously)', () => {



    const conn = makeFakeConnection('ready');
    const binding = mount(conn);
    binding.rebuilding = true;

    conn.destroy();

    expect(_test.bindings.has(GUILD)).toBe(true);
    expect(binding.rebuilding).toBe(true);
  });

  it('does not unbind when leaving was deliberate', () => {
    const conn = makeFakeConnection('ready');
    const binding = mount(conn);
    binding.selfLeaving = true;

    conn.destroy();

    expect(_test.bindings.has(GUILD)).toBe(true);
  });
});
