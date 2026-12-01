import { describe, it, expect, vi, afterEach } from 'vitest';
import { countHumans, handleVoiceStateUpdate, _test, unbindVoiceChannel } from './voiceBridge.js';






function makeState(id, channelId, { bot = false, memberUnknown = false } = {}) {
  return {
    id,
    channelId,
    member: memberUnknown ? null : { user: { bot } }
  };
}

function makeGuild(states, users = []) {
  const guild = {
    id: 'g1',
    voiceStates: { cache: new Map(states.map((s) => [s.id, s])) },
    members: { cache: new Map() },
    client: { user: { id: 'bot1' }, users: { cache: new Map(users.map((u) => [u.id, u])) } }
  };
  return guild;
}

function makeBinding(channelId, states, users = []) {
  const guild = makeGuild(states, users);
  return {
    guildId: guild.id,
    channelId,
    channelObj: { id: channelId, guild },
    humans: new Set()
  };
}

describe('voiceBridge countHumans', () => {
  it('counts humans in the bound channel and skips bots', () => {
    const binding = makeBinding('vc1', [
      makeState('u1', 'vc1'),
      makeState('bot2', 'vc1', { bot: true }),
      makeState('u2', 'other-vc')
    ]);

    expect(countHumans(binding)).toBe(1);
  });

  it('counts a state whose user id is unknown to the member cache', () => {


    const binding = makeBinding('vc1', [
      makeState('u1', 'vc1', { memberUnknown: true }),
      makeState('u2', 'vc1', { memberUnknown: true })
    ]);

    expect(countHumans(binding)).toBe(2);
  });

  it('falls back to the user cache for bot detection when member is evicted', () => {
    const binding = makeBinding(
      'vc1',
      [
        makeState('bot2', 'vc1', { memberUnknown: true }),
        makeState('u1', 'vc1', { memberUnknown: true })
      ],
      [{ id: 'bot2', bot: true }]
    );

    expect(countHumans(binding)).toBe(1);
  });

  it('returns 0 for a genuinely empty channel', () => {
    const binding = makeBinding('vc1', [makeState('u1', 'other-vc')]);
    expect(countHumans(binding)).toBe(0);
  });

  it('never reports empty while the event-tracked set has members', () => {


    const binding = makeBinding('vc1', []);
    binding.humans.add('u1');

    expect(countHumans(binding)).toBe(1);
  });
});

describe('voiceBridge empty-channel leave with app-only listeners', () => {
  afterEach(() => {
    vi.useRealTimers();
    _test.setBridgeClients({});
    for (const guildId of [..._test.bindings.keys()]) unbindVoiceChannel(guildId);
  });

  it('stays in the VC while a bridge client is connected, then leaves', () => {
    vi.useFakeTimers();
    const guild = makeGuild([]);
    const binding = {
      guildId: guild.id,
      channelId: 'vc1',
      channelObj: { id: 'vc1', guild },
      humans: new Set(),
      connection: { state: { status: 'ready' } },
      media: null,
      leaveTimer: null,
      selfLeaving: false
    };
    _test.bindings.set(guild.id, binding);

    const anchor = { readyState: 1, send() {} };
    _test.setBridgeClients({ anchor });
    _test.armEmptyTimer(guild.id, binding);

    vi.advanceTimersByTime(3 * 60 * 1000);
    expect(_test.bindings.has(guild.id)).toBe(true);

    _test.setBridgeClients({});
    vi.advanceTimersByTime(3 * 60 * 1000);
    expect(_test.bindings.has(guild.id)).toBe(false);
  });
});

describe('handleVoiceStateUpdate without a binding', () => {
  it('is a harmless no-op for unbound guilds', () => {
    const guild = makeGuild([makeState('u1', 'vc1')]);
    const state = { ...makeState('u1', 'vc1'), guild };
    const oldState = { ...makeState('u1', null), guild };

    expect(() => handleVoiceStateUpdate(oldState, state)).not.toThrow();
  });
});
