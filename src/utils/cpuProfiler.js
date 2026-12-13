// CPU diagnostics for small hosts (Render free plan: 0.15 CPU).
//
// captureCpuProfile() samples the main JS thread with the V8 profiler and
// returns the functions that used the most CPU. readProcessCpu() reads
// /proc so CPU burnt by child processes (git, restore children) shows up too.
// startCpuDiagnostics() logs a few short captures after boot so the result can
// be read from the host's logs without signing in. Only process names are
// logged, never command lines (git's argv can carry a token-bearing URL).

import fs from 'fs';
import path from 'path';

const CLK_TCK = 100; // Linux USER_HZ; /proc stat times are in these ticks.

function shortUrl(url) {
  if (!url) return '';
  const clean = String(url).replace(/^file:\/\//, '');
  const idx = clean.lastIndexOf('/src/');
  if (idx >= 0) return clean.slice(idx + 1);
  const nm = clean.lastIndexOf('/node_modules/');
  if (nm >= 0) return clean.slice(nm + 1);
  return path.basename(clean);
}

/**
 * Turn a V8 .cpuprofile object into the top functions by self time.
 * Exported for tests.
 */
export function summarizeCpuProfile(profile, top = 15) {
  const nodes = profile?.nodes || [];
  const samples = profile?.samples || [];
  const deltas = profile?.timeDeltas || [];
  const selfUs = new Map();
  for (let i = 0; i < samples.length; i++) {
    const d = Math.max(0, deltas[i] || 0);
    selfUs.set(samples[i], (selfUs.get(samples[i]) || 0) + d);
  }
  let totalUs = 0;
  const byFn = new Map();
  for (const node of nodes) {
    const us = selfUs.get(node.id) || 0;
    if (!us) continue;
    totalUs += us;
    const cf = node.callFrame || {};
    const name = cf.functionName || '(anonymous)';
    const where = cf.url ? `${shortUrl(cf.url)}:${(cf.lineNumber ?? -1) + 1}` : '';
    const key = where ? `${name} ${where}` : name;
    byFn.set(key, (byFn.get(key) || 0) + us);
  }
  const idleUs = (byFn.get('(idle)') || 0);
  const rows = [...byFn.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, top)
    .map(([fn, us]) => ({ fn, ms: Math.round(us / 1000), pct: totalUs ? Math.round((us / totalUs) * 1000) / 10 : 0 }));
  return {
    sampledMs: Math.round(totalUs / 1000),
    busyMs: Math.round((totalUs - idleUs) / 1000),
    top: rows,
  };
}

export async function captureCpuProfile({ durationMs = 20000, top = 15 } = {}) {
  const inspector = await import('node:inspector/promises');
  const session = new inspector.Session();
  session.connect();
  try {
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: 2000 });
    await session.post('Profiler.start');
    await new Promise((r) => setTimeout(r, durationMs).unref?.());
    const { profile } = await session.post('Profiler.stop');
    return summarizeCpuProfile(profile, top);
  } finally {
    try { await session.post('Profiler.disable'); } catch {}
    session.disconnect();
  }
}

function readStat(pid) {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const close = raw.lastIndexOf(')');
    const comm = raw.slice(raw.indexOf('(') + 1, close);
    if (close < 0) return null;
    const f = raw.slice(close + 2).split(' ');
    if (f.length < 13) return null;
    // f[0] = state (field 3); utime = field 14, stime = field 15
    return { pid, comm, ticks: Number(f[11]) + Number(f[12]) };
  } catch {
    return null;
  }
}

/** Snapshot of CPU ticks per process in this container (Linux only). */
export function readProcessCpu() {
  if (process.platform !== 'linux') return null;
  let pids = [];
  try { pids = fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)); } catch { return null; }
  const out = new Map();
  for (const pid of pids) {
    const s = readStat(pid);
    if (s) out.set(pid, s);
  }
  return out;
}

/** CPU seconds per process between two readProcessCpu() snapshots. */
export function diffProcessCpu(before, after, windowMs) {
  if (!before || !after) return null;
  const rows = [];
  for (const [pid, a] of after) {
    const b = before.get(pid);
    const ticks = a.ticks - (b ? b.ticks : 0);
    if (ticks > 0) rows.push({ pid: Number(pid), comm: a.comm, cpuSec: ticks / CLK_TCK, newProcess: !b });
  }
  // Processes that ran and exited inside the window are invisible here; the
  // container total from the host metrics covers those.
  rows.sort((x, y) => y.cpuSec - x.cpuSec);
  const totalSec = rows.reduce((s, r) => s + r.cpuSec, 0);
  return {
    windowSec: Math.round(windowMs / 100) / 10,
    totalCpuSec: Math.round(totalSec * 100) / 100,
    avgCpu: windowMs ? Math.round((totalSec / (windowMs / 1000)) * 1000) / 1000 : 0,
    top: rows.slice(0, 8),
  };
}

let _running = false;

/** One capture: JS profile of this process plus per-process CPU. */
export async function captureCpuDiagnostics({ durationMs = 20000, top = 15 } = {}) {
  if (_running) return { busy: true };
  _running = true;
  try {
    const startedAt = Date.now();
    const procBefore = readProcessCpu();
    const cpuBefore = process.cpuUsage();
    const js = await captureCpuProfile({ durationMs, top });
    const windowMs = Date.now() - startedAt;
    const cpu = process.cpuUsage(cpuBefore);
    const processes = diffProcessCpu(procBefore, readProcessCpu(), windowMs);
    return {
      at: new Date(startedAt).toISOString(),
      windowMs,
      nodeCpuSec: Math.round(((cpu.user + cpu.system) / 1e6) * 100) / 100,
      js,
      processes,
    };
  } finally {
    _running = false;
  }
}

function logDiagnostics(label, d) {
  if (!d || d.busy) return;
  console.log(
    `[CpuProfile] ${label}: window ${Math.round(d.windowMs / 1000)}s, node ${d.nodeCpuSec}s CPU, ` +
    `JS busy ${d.js.busyMs}ms of ${d.js.sampledMs}ms sampled` +
    (d.processes ? `, container ${d.processes.totalCpuSec}s CPU (avg ${d.processes.avgCpu} CPU)` : '')
  );
  for (const r of d.js.top) console.log(`[CpuProfile]   js ${String(r.ms).padStart(6)}ms ${String(r.pct).padStart(5)}%  ${r.fn}`);
  for (const p of d.processes?.top || []) {
    console.log(`[CpuProfile]   proc ${p.cpuSec.toFixed(2)}s pid=${p.pid} ${p.comm}${p.newProcess ? ' (started in window)' : ''}`);
  }
}

let _timer = null;

/**
 * Log a few captures after boot. On by default on Render (RENDER is set
 * there); CPU_PROFILE_LOG=0 turns it off, =1 turns it on elsewhere.
 */
export function startCpuDiagnostics({
  firstDelayMs = 4 * 60 * 1000,
  everyMs = 15 * 60 * 1000,
  maxCaptures = 6,
  durationMs = 20000,
} = {}) {
  const flag = process.env.CPU_PROFILE_LOG;
  if (flag === '0') return false;
  if (flag !== '1' && !process.env.RENDER) return false;
  if (_timer) return true;
  let count = 0;
  const run = async () => {
    _timer = null;
    count++;
    try {
      logDiagnostics(`capture ${count}/${maxCaptures}`, await captureCpuDiagnostics({ durationMs }));
    } catch (err) {
      console.warn('[CpuProfile] capture failed:', err?.message || err);
    }
    if (count < maxCaptures) {
      _timer = setTimeout(run, everyMs);
      _timer.unref?.();
    }
  };
  _timer = setTimeout(run, firstDelayMs);
  _timer.unref?.();
  console.log(`[CpuProfile] Logging ${maxCaptures} CPU captures (${Math.round(durationMs / 1000)}s each), first in ${Math.round(firstDelayMs / 60000)} min.`);
  return true;
}

export function stopCpuDiagnostics() {
  if (_timer) clearTimeout(_timer);
  _timer = null;
}
