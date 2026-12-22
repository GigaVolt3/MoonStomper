import resourceManager, { MEMORY_LIMIT_MB } from './resourceManager.js';
import { getMemorySnapshot, formatMb } from './memoryTelemetry.js';

export function parseFraction(value, fallback) {
  const n = parseFloat(value);
  return Number.isFinite(n) && n > 0 && n < 1 ? n : fallback;
}

function buildFractions(env = process.env) {
  const out = {
    green: parseFraction(env.MEM_GREEN ?? '0.60', 0.60),
    yellow: parseFraction(env.MEM_YELLOW ?? '0.72', 0.72),
    orange: parseFraction(env.MEM_ORANGE ?? '0.85', 0.85),
    red: parseFraction(env.MEM_RED ?? '0.94', 0.94),
  };
  // Keep thresholds strictly increasing; a bad/out-of-order value falls back.
  const defaults = { green: 0.60, yellow: 0.72, orange: 0.85, red: 0.94 };
  let prev = 0;
  for (const key of ['green', 'yellow', 'orange', 'red']) {
    if (!(out[key] > prev)) out[key] = defaults[key];
    if (!(out[key] > prev)) out[key] = Math.min(0.99, prev + 0.01);
    prev = out[key];
  }
  return out;
}

const FRACTIONS = buildFractions();

const ORDER = ['GREEN', 'YELLOW', 'ORANGE', 'RED', 'CRITICAL'];
let _state = 'GREEN';
const _listeners = new Set();
let _exclusiveRunning = null;
let _heavyCount = 0;

export function currentLimitMb() {
  return MEMORY_LIMIT_MB || parseInt(process.env.RENDER_MEMORY_MB || '512', 10);
}

export function thresholdsMb() {
  const lim = currentLimitMb();
  return {
    GREEN: 0, YELLOW: Math.round(lim * FRACTIONS.green),
    ORANGE: Math.round(lim * FRACTIONS.yellow),
    RED: Math.round(lim * FRACTIONS.orange),
    CRITICAL: Math.round(lim * FRACTIONS.red),
    CEILING: lim,
  };
}

export function stateForRss(rssMb, limMb = currentLimitMb()) {
  const f = rssMb / limMb;
  if (f >= FRACTIONS.red) return 'CRITICAL';
  if (f >= FRACTIONS.orange) return 'RED';
  if (f >= FRACTIONS.yellow) return 'ORANGE';
  if (f >= FRACTIONS.green) return 'YELLOW';
  return 'GREEN';
}

export function getMemoryState() {
  try {
    const rssMb = formatMb(process.memoryUsage().rss);
    _state = stateForRss(rssMb);
  } catch {}
  return _state;
}

export function onPressureChange(fn) {
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}

function emit(prev, next, rssMb) {
  for (const fn of _listeners) {
    try { fn(next, prev, rssMb); } catch {}
  }
}


let _poll = null;
export function startPressureController(intervalMs = 5000) {
  if (_poll) return _poll;
  _poll = setInterval(() => {
    try {
      const rssMb = formatMb(process.memoryUsage().rss);
      const next = stateForRss(rssMb);
      if (next !== _state) {
        const prev = _state;
        _state = next;
        console.log(`[MemoryPressure] ${prev} -> ${next} (RSS ${rssMb}MB / ${currentLimitMb()}MB)`);
        emit(prev, next, rssMb);
        applyPressurePolicy(next);
      }
    } catch {}
  }, intervalMs);
  _poll.unref?.();
  return _poll;
}

export function stopPressureController() {
  if (_poll) { clearInterval(_poll); _poll = null; }
}


function applyPressurePolicy(state) {
  const idx = ORDER.indexOf(state);
  if (idx >= ORDER.indexOf('ORANGE')) {

    try { resourceManager._state && (resourceManager._state.queueDelayMs = Math.max(resourceManager._state.queueDelayMs, 40)); } catch {}
  }
  if (idx >= ORDER.indexOf('RED')) {
    try { invalidateOptionalCaches(); } catch {}
  }
}

let _cacheTrimmers = [];
export function registerCacheTrimmer(fn) {
  _cacheTrimmers.push(fn);
  return () => { _cacheTrimmers = _cacheTrimmers.filter((f) => f !== fn); };
}

export function invalidateOptionalCaches() {
  for (const fn of _cacheTrimmers) {
    try { fn(); } catch {}
  }
}


export const MEMORY_CLASS = {
  tiny: { estMb: 5, exclusive: false },
  small: { estMb: 25, exclusive: false },
  medium: { estMb: 75, exclusive: false },
  large: { estMb: 150, exclusive: true },
  exclusive: { estMb: 250, exclusive: true },
};





export function canAfford(memoryClass = 'small', opts = {}) {
  const cls = MEMORY_CLASS[memoryClass] ?? MEMORY_CLASS.small;
  const rssMb = formatMb(process.memoryUsage().rss);
  const lim = currentLimitMb();
  const state = stateForRss(rssMb, lim);
  const reserveMb = opts.reserveMb ?? 40;
  const avail = lim - rssMb - reserveMb;
  if (cls.exclusive && _exclusiveRunning && _exclusiveRunning !== opts.name) {
    return { ok: false, reason: `exclusive:${_exclusiveRunning}`, state, rssMb, availMb: avail };
  }
  if (state === 'CRITICAL') return { ok: false, reason: 'critical', state, rssMb, availMb: avail };
  if (state === 'RED' && memoryClass !== 'tiny') return { ok: false, reason: 'red', state, rssMb, availMb: avail };
  if (state === 'ORANGE' && (memoryClass === 'large' || memoryClass === 'exclusive')) {
    return { ok: false, reason: 'orange-large-blocked', state, rssMb, availMb: avail };
  }
  if (avail < cls.estMb) return { ok: false, reason: 'budget', state, rssMb, availMb: avail, needMb: cls.estMb };
  return { ok: true, state, rssMb, availMb: avail };
}

export function beginExclusive(name) {
  if (_exclusiveRunning && _exclusiveRunning !== name) return false;
  if (_exclusiveRunning === name) return true;
  _exclusiveRunning = name;
  _heavyCount++;
  return true;
}
export function endExclusive(name) {
  if (_exclusiveRunning !== name) return false;
  _exclusiveRunning = null;
  _heavyCount = Math.max(0, _heavyCount - 1);
  return true;
}
export function activeHeavyJobs() {
  return { exclusive: _exclusiveRunning, heavyCount: _heavyCount, state: getMemoryState() };
}


export async function withOperationMemory(operation, fn, meta = {}) {
  const before = getMemorySnapshot();
  let peak = { ...before };
  const sampler = setInterval(() => {
    try {
      const s = getMemorySnapshot();
      if (s.rss > peak.rss) peak = s;
    } catch {}
  }, 500);
  sampler.unref?.();
  const start = Date.now();
  try {
    const result = await fn();
    return result;
  } finally {
    clearInterval(sampler);
    const after = getMemorySnapshot();
    try {
      const { recordOperationPeak } = await import('./memoryTelemetry.js');
      recordOperationPeak(operation, peak);
    } catch {}
    console.log(`[MEMORY_OPERATION] operation=${operation} input_bytes=${meta.inputBytes ?? '?'} ` +
      `rss_before=${formatMb(before.rss)}MB rss_peak=${formatMb(peak.rss)}MB rss_after=${formatMb(after.rss)}MB ` +
      `heap_before=${formatMb(before.heapUsed)}MB heap_peak=${formatMb(peak.heapUsed)}MB ` +
      `ext_before=${formatMb(before.external)}MB ext_peak=${formatMb(peak.external)}MB ` +
      `dur_ms=${Date.now() - start} items=${meta.items ?? '?'}`);
  }
}
