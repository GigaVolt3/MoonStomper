import v8 from 'v8';

const MB = 1048576;
const _samples = [];
const _ops = new Map();
let _peak = null;
let _startupMax = null;
let _timer = null;
let _startedAt = Date.now();

function snapshot() {
  const m = process.memoryUsage();
  let heapStats = {};
  try { heapStats = v8.getHeapStatistics() || {}; } catch {}
  let handles = 0, requests = 0;
  try { handles = process._getActiveHandles?.().length ?? 0; } catch {}
  try { requests = process._getActiveRequests?.().length ?? 0; } catch {}



  let maxRss = 0;
  try {
    const ru = process.resourceUsage?.();
    if (ru && typeof ru.maxRSS === 'number') maxRss = Math.round(ru.maxRSS * 1024);
  } catch {}
  const det = detachedContextCount();
  return {
    ts: Date.now(),
    rss: m.rss, heapTotal: m.heapTotal, heapUsed: m.heapUsed,
    external: m.external, arrayBuffers: m.arrayBuffers ?? 0,
    heapSizeLimit: heapStats.heap_size_limit ?? 0,
    totalAvailableSize: heapStats.total_available_size ?? 0,
    mallocedMemory: heapStats.malloced_memory ?? 0,
    externalMemory: heapStats.external_memory ?? 0,
    maxRss,
    detachedContexts: det,
    activeHandles: handles, activeRequests: requests,
  };
}





function detachedContextCount() {
  try {
    const stats = v8.getHeapStatistics();
    const n = stats.number_of_detached_contexts;
    return typeof n === 'number' ? n : 0;
  } catch { return 0; }
}


function track(s) {
  _samples.push(s);

  if (_samples.length > 1440) _samples.shift();
  const bump = (slot) => {
    if (!slot || s.rss > (slot.rss ?? 0)) return { ...s };
    return slot;
  };
  _peak = bump(_peak);
  _startupMax = bump(_startupMax);

  if (s.maxRss && (!_kernelMaxRss || s.maxRss > _kernelMaxRss.rss)) _kernelMaxRss = { ...s, kernelMax: true };
}
let _kernelMaxRss = null;


export function getKernelPeakRss() {
  return _kernelMaxRss ? _kernelMaxRss.rss : null;
}

export function startMemoryTelemetry(intervalMs = 5000) {
  if (_timer) return _timer;
  const s = snapshot();
  track(s);
  _timer = setInterval(() => { try { track(snapshot()); } catch {} }, intervalMs);
  _timer.unref?.();
  return _timer;
}

export function stopMemoryTelemetry() {
  if (_timer) { clearInterval(_timer); _timer = null; }
}

export function getMemorySnapshot() {
  const s = snapshot();
  return {
    ...s,
    uptimeSec: Math.round(process.uptime()),
    peak: _peak, startupMax: _startupMax,
  };
}


export function getWindowMax(windowMs = 5 * 60 * 1000) {
  const cutoff = Date.now() - windowMs;
  let max = null;
  for (const s of _samples) {
    if (s.ts < cutoff) continue;
    if (!max || s.rss > max.rss) max = s;
  }
  return max;
}

export function recordOperationPeak(operation, snap) {
  const prev = _ops.get(operation);
  if (!prev || (snap.rss ?? 0) > (prev.rss ?? 0)) _ops.set(operation, { ...snap, operation });
}

export function getOperationMax(operation) {
  return _ops.get(operation) ?? null;
}

export function getAllOperationMax() {
  return Object.fromEntries(_ops.entries());
}

export function formatMb(bytes) {
  return Math.round((bytes ?? 0) / MB);
}

export function summarizeSnapshot(s) {
  if (!s) return null;
  return {
    rssMb: formatMb(s.rss), heapUsedMb: formatMb(s.heapUsed),
    heapTotalMb: formatMb(s.heapTotal), externalMb: formatMb(s.external),
    arrayBuffersMb: formatMb(s.arrayBuffers),
    maxRssMb: formatMb(s.maxRss),
    heapLimitMb: formatMb(s.heapSizeLimit), availMb: formatMb(s.totalAvailableSize),
    handles: s.activeHandles, requests: s.activeRequests,
    detachedContexts: s.detachedContexts,
  };
}
