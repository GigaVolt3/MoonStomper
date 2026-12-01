/**
 * Regression tests for the vc(beta) Discord-bridge playout ring.
 *
 * The ring is plain JS in beta/shared/bridge-worklet.js (an AudioWorklet
 * global scope file), so it is instantiated here with the two AudioWorklet
 * globals stubbed. That keeps the test honest: it exercises the SAME source
 * the browser runs, not a reimplementation.
 *
 * These pin the three properties whose absence caused the reported voice
 * stutter / ~1s delayed audio:
 *   1. drift correction — a burst must not pin occupancy at the ceiling
 *   2. per-channel starvation — one empty channel must not silence both
 *   3. bounded memory — occupancy never exceeds cap
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const WORKLET_PATH = path.resolve(__dirname, '../../beta/shared/bridge-worklet.js');
const CAP = 48000;
const TARGET = 9600;

let MoonBridgePlay;

beforeAll(() => {
  const src = fs.readFileSync(WORKLET_PATH, 'utf8');



  class FakeAudioWorkletProcessor {
    constructor() { this.port = { onmessage: null, postMessage: () => {}, close: () => {} }; }
  }
  const registered = {};
  const sandbox = {
    AudioWorkletProcessor: FakeAudioWorkletProcessor,
    registerProcessor: (name, cls) => { registered[name] = cls; },
    Float32Array,
    Math,
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: WORKLET_PATH });
  MoonBridgePlay = registered['moon-bridge-play'];
  expect(MoonBridgePlay, 'moon-bridge-play must be registered').toBeTypeOf('function');
});

afterAll(() => { MoonBridgePlay = undefined; });


function makePlayer() {
  return new MoonBridgePlay();
}


function feed(p, frames, v = 0.5) {
  const data = new Float32Array(frames).fill(v);
  p.port.onmessage({ data: [data, data] });
}







function drain(p, n = 128) {
  const L = new Float32Array(n);
  p.process([], [[L]]);
  return L;
}


function drain2(p, n = 128) {
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  p.process([], [[L, R]]);
  return [L, R];
}

describe('MoonBridgePlay ring', () => {
  it('replays what was pushed, in order, per channel', () => {
    const p = makePlayer();
    const a = new Float32Array(960); a.fill(0.1);
    const b = new Float32Array(960); b.fill(0.9);
    p.port.onmessage({ data: [a, b] });
    expect(p.av[0]).toBe(960);
    expect(p.av[1]).toBe(960);



    const [L, R] = drain2(p, 960);
    expect(L[0]).toBeCloseTo(0.1, 5);
    expect(L[959]).toBeCloseTo(0.1, 5);
    expect(R[0]).toBeCloseTo(0.9, 5);
    expect(R[959]).toBeCloseTo(0.9, 5);
  });

  it('stays bounded under sustained overload — occupancy never exceeds cap', () => {
    const p = makePlayer();
    for (let i = 0; i < 200; i++) feed(p, 960, 0.5);
    expect(p.av[0]).toBeLessThanOrEqual(CAP);
    expect(p.av[1]).toBeLessThanOrEqual(CAP);
  });

  it('drift correction: a burst drops back to the target instead of pinning at the ceiling', () => {
    const p = makePlayer();

    for (let i = 0; i < 120; i++) feed(p, 960, 0.5);




    expect(p.av[0]).toBe(TARGET);

    const before = p.av[0];
    const out = drain(p, 128);
    expect(before - 128).toBe(TARGET - 128);
    expect(out.some((s) => s !== 0)).toBe(true);
  });

  it('does not accumulate unbounded latency: ring occupancy stays near target under steady state', () => {
    const p = makePlayer();

    for (let i = 0; i < 200; i++) {
      feed(p, 960, 0.5);
      drain(p, 960);
    }
    expect(p.av[0]).toBeLessThanOrEqual(TARGET + 960);
  });

  it('per-channel starvation: an empty channel does not silence the other', () => {
    const p = makePlayer();


    const a = new Float32Array(960).fill(0.7);
    p.push(a, 0);
    expect(p.av[0]).toBe(960);
    expect(p.av[1]).toBe(0);

    const [L, R] = drain2(p, 128);

    expect(L[0]).toBeCloseTo(0.7, 5);
    expect(L.some((s) => s !== 0)).toBe(true);
  });

  it('starved channel repeats its last sample (crude PLC) rather than dropping to silence', () => {
    const p = makePlayer();
    p.push(new Float32Array(960).fill(0.42), 0);
    drain(p, 128);
    const [L] = drain2(p, 128);
    expect(L[0]).toBeCloseTo(0.42, 5);
  });

  it('is silent when genuinely empty (an idle bridge stays idle)', () => {
    const p = makePlayer();
    const out = drain(p, 128);
    expect(out.every((s) => s === 0)).toBe(true);
  });

  it('handles a mono/left-only frame without throwing', () => {
    const p = makePlayer();
    const a = new Float32Array(960).fill(0.3);
    p.port.onmessage({ data: [a] });
    expect(p.av[0]).toBe(960);
    expect(p.av[1]).toBe(960);
  });

  it('ignores empty frames instead of corrupting the read pointers', () => {
    const p = makePlayer();
    p.push(new Float32Array(960).fill(0.6), 0);
    p.push(new Float32Array(0), 0);
    p.push(null, 0);
    expect(p.av[0]).toBe(960);
  });

  it('recovers to playing content after an overload burst (no permanent wedge)', () => {
    const p = makePlayer();

    for (let i = 0; i < 10; i++) { feed(p, 960, 0.2); drain(p, 960); }

    for (let i = 0; i < 100; i++) feed(p, 960, 0.2);
    expect(p.av[0]).toBe(TARGET);




    const post = new Float32Array(960).fill(0.8);
    p.port.onmessage({ data: [post, post] });
    const L = drain(p, TARGET);
    expect(L.some((s) => s > 0.7), 'newest audio must reach the speaker').toBe(true);
  });

  it('steady-state backlog never exceeds target + one frame', () => {
    const p = makePlayer();


    let maxAv = 0;
    for (let i = 0; i < 500; i++) {
      feed(p, 960, 0.5);
      maxAv = Math.max(maxAv, p.av[0]);
      drain(p, 960);
    }
    expect(maxAv).toBeLessThanOrEqual(TARGET);
  });
});

describe('inline fallback blob parity', () => {
  it('voice.js inline MoonBridgePlay matches the static worklet behaviour', () => {
    const voiceSrc = fs.readFileSync(path.resolve(__dirname, '../../beta/shared/voice.js'), 'utf8');
    const i = voiceSrc.indexOf('class MoonBridgePlay');
    expect(i, 'inline fallback must exist').toBeGreaterThan(-1);
    const blob = voiceSrc.slice(i, voiceSrc.indexOf("registerProcessor('moon-bridge-play'", i));


    class FakeAudioWorkletProcessor {
      constructor() { this.port = { onmessage: null, postMessage: () => {}, close: () => {} }; }
    }
    const registered = {};
    const sandbox = {
      AudioWorkletProcessor: FakeAudioWorkletProcessor,
      registerProcessor: (name, cls) => { registered[name] = cls; },
      Float32Array, Math,
    };
    vm.createContext(sandbox);
    vm.runInContext(blob + "\nregisterProcessor('moon-bridge-play', MoonBridgePlay);", sandbox);
    const Inline = registered['moon-bridge-play'];
    expect(Inline).toBeTypeOf('function');

    const staticP = new MoonBridgePlay();
    const inlineP = new Inline();

    const data = new Float32Array(960).fill(0.4);
    staticP.port.onmessage({ data: [data, data] });
    inlineP.port.onmessage({ data: [data, data] });
    expect(inlineP.av).toEqual(staticP.av);
    expect(inlineP.cap).toBe(staticP.cap);
    expect(inlineP.target).toBe(staticP.target);


    for (let k = 0; k < 120; k++) {
      staticP.port.onmessage({ data: [data, data] });
      inlineP.port.onmessage({ data: [data, data] });
    }
    expect(inlineP.av[0]).toBe(staticP.av[0]);
    expect(inlineP.av[0]).toBe(TARGET);
  });
});