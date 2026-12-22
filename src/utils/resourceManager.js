import os from 'os';
import fs from 'fs';
import { EventEmitter } from 'events';















function detectMemoryLimitBytes() {
  const budgetMb = parseInt(process.env.MEMORY_LIMIT_MB || '', 10);
  if (budgetMb > 0) return budgetMb * 1024 * 1024;
  const renderMb = parseInt(process.env.RENDER_MEMORY_MB || '', 10);
  if (renderMb > 0) return renderMb * 1024 * 1024;
  const host = os.totalmem();
  try {
    const raw = fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
    if (raw !== 'max') {
      const v = Number(raw);
      if (Number.isFinite(v) && v > 0 && v < host) return v;
    }
  } catch {}
  try {
    const raw = fs.readFileSync('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8').trim();
    const v = Number(raw);

    if (Number.isFinite(v) && v > 0 && v < host) return v;
  } catch {}
  return host;
}
export const MEMORY_LIMIT_BYTES = detectMemoryLimitBytes();
export const MEMORY_LIMIT_MB = Math.round(MEMORY_LIMIT_BYTES / 1048576);

// CPU quota in cores: env override, then cgroup v2 cpu.max, then cgroup v1.
// Returns null when unlimited/unavailable (caller falls back to host cores).
export function detectCpuQuotaCores(env = process.env, readFile = (p) => fs.readFileSync(p, 'utf8')) {
  const override = parseFloat(env.RM_CPU_CORES || '');
  if (Number.isFinite(override) && override > 0) return override;
  try {
    const raw = String(readFile('/sys/fs/cgroup/cpu.max')).trim();
    const [quota, period] = raw.split(/\s+/);
    if (quota && quota !== 'max') {
      const q = Number(quota); const p = Number(period);
      if (Number.isFinite(q) && q > 0 && Number.isFinite(p) && p > 0) return q / p;
    }
    if (quota === 'max') return null;
  } catch {}
  try {
    const q = Number(String(readFile('/sys/fs/cgroup/cpu/cpu.cfs_quota_us')).trim());
    const p = Number(String(readFile('/sys/fs/cgroup/cpu/cpu.cfs_period_us')).trim());
    if (Number.isFinite(q) && q > 0 && Number.isFinite(p) && p > 0) return q / p;
  } catch {}
  return null;
}

export const CPU_QUOTA_CORES = detectCpuQuotaCores();

export function cpuPercentFor(totalMicros, elapsedMs, cores) {
  const c = Number.isFinite(cores) && cores > 0 ? cores : 1;
  if (!(elapsedMs > 0)) return 0;
  return Math.min(100, (totalMicros / 1000) / elapsedMs / c * 100);
}






const IS_PRIMARY = parseInt(process.env.INSTANCE_PRIORITY || '', 10) === 1;

export function isPrimaryHost() {
  return IS_PRIMARY;
}
const CFG = {
  cpu: {
    busyThreshold:   parseFloat(process.env.RM_CPU_BUSY   ?? (IS_PRIMARY ? '85' : '70')),
    highThreshold:   parseFloat(process.env.RM_CPU_HIGH   ?? (IS_PRIMARY ? '92' : '80')),
    criticalThreshold: parseFloat(process.env.RM_CPU_CRITICAL ?? (IS_PRIMARY ? '98' : '90')),
    sampleIntervalMs: parseInt(process.env.RM_CPU_SAMPLE_MS ?? '1000', 10),
  },
  ram: {
    busyThreshold:   parseFloat(process.env.RM_RAM_BUSY   ?? (IS_PRIMARY ? '80' : '70')),
    highThreshold:   parseFloat(process.env.RM_RAM_HIGH   ?? (IS_PRIMARY ? '88' : '80')),
    criticalThreshold: parseFloat(process.env.RM_RAM_CRITICAL ?? (IS_PRIMARY ? '95' : '90')),
    emergencyThreshold: parseFloat(process.env.RM_RAM_EMERGENCY ?? '95'),
    sampleIntervalMs: parseInt(process.env.RM_RAM_SAMPLE_MS ?? '2000', 10),
  },
  zoneHysteresis: {
    debounceMs: parseInt(process.env.RM_ZONE_DEBOUNCE ?? '3000', 10),
  },
  queue: {
    maxSize:        parseInt(process.env.RM_QUEUE_MAX     ?? '1000', 10),
    baseDelayMs:    parseInt(process.env.RM_QUEUE_DELAY   ?? '10', 10),
    batchProcess:   parseInt(process.env.RM_QUEUE_BATCH   ?? '5', 10),
  },
  workers: {
    maxWorkers:     parseInt(process.env.RM_WORKERS_MAX   ?? '4', 10),
    minWorkers:     parseInt(process.env.RM_WORKERS_MIN   ?? '1', 10),
    startupWorkers: parseInt(process.env.RM_STARTUP_WORKERS ?? '2', 10),
  },
  guildSync: {
    batchSize:      parseInt(process.env.RM_GUILD_BATCH   ?? '3', 10),
    pauseMs:        parseInt(process.env.RM_GUILD_PAUSE   ?? '1000', 10),
  },
  startup: {
    phaseDelayMs:   parseInt(process.env.RM_STARTUP_DELAY ?? '2000', 10),
  },
  lru: {
    shrinkFactor:   parseFloat(process.env.RM_LRU_SHRINK  ?? '0.5'),
  },
  emergency: {
    checkIntervalMs: parseInt(process.env.RM_EMERGENCY_CHECK_MS ?? '5000', 10),





    oomGuardMarginMb: parseInt(process.env.RM_OOM_MARGIN_MB ?? '50', 10),
  },
};






export function memCheckpoint(label) {
  const m = process.memoryUsage();
  const mb = (v) => Math.round(v / 1048576);
  console.log(`[MemCheckpoint] ${label} — RSS ${mb(m.rss)}MB / heap ${mb(m.heapUsed)}MB (total ${mb(m.heapTotal)}MB) / ext ${mb(m.external)}MB / buffers ${mb(m.arrayBuffers)}MB`);
}


class ResourceManager extends EventEmitter {
  constructor() {
    super();
    this._state = {
      cpuPercent: 0,
      heapPercent: 0,
      rssPercent: 0,
      eventLoopLag: 0,
      zone: 'normal',
      lastZone: 'normal',
      emergency: false,
      workerCount: CFG.workers.minWorkers,
      queueDelayMs: CFG.queue.baseDelayMs,
      startupPhase: 0,
      startupComplete: false,
      _cpus: os.cpus().length,
    };

    this._zoneChangedAt = Date.now();
    this._oomGuardFired = false;
    this._startupProfiler = { phases: [] };
    this._cpuSampler = null;
    this._ramSampler = null;
    this._emergencyWatcher = null;
    this._lastCpuUsage = process.cpuUsage();
    this._lastCpuTime = process.hrtime.bigint();
    this._elLoopResolve = null;
    this._started = false;
  }



  start() {
    if (this._started) return;
    this._started = true;
    this._cpuSampler     = setInterval(() => this._sampleCpu(), CFG.cpu.sampleIntervalMs);
    this._ramSampler     = setInterval(() => this._sampleRam(), CFG.ram.sampleIntervalMs);
    this._emergencyWatcher = setInterval(() => this._checkEmergency(), CFG.emergency.checkIntervalMs);

    this._lastCpuUsage = process.cpuUsage();
    this._lastCpuTime = process.hrtime.bigint();
    setImmediate(() => this._sampleCpu());
    this._sampleRam();
  }

  stop() {
    if (!this._started) return;
    clearInterval(this._cpuSampler);
    clearInterval(this._ramSampler);
    clearInterval(this._emergencyWatcher);
    this._started = false;
  }



  _sampleCpu() {
    const now = process.hrtime.bigint();
    const elapsed = Number(now - this._lastCpuTime) / 1e6;
    if (elapsed < 50) return;
    const usage = process.cpuUsage(this._lastCpuUsage);
    this._lastCpuUsage = process.cpuUsage();
    this._lastCpuTime = now;

    const totalMicros = usage.user + usage.system;
    const cores = CPU_QUOTA_CORES ?? this._state._cpus;

    const pct = cpuPercentFor(totalMicros, elapsed, cores);
    this._state.cpuPercent = Math.round(pct * 10) / 10;
    this._recalcZone();
  }

  _sampleRam() {
    const mem = process.memoryUsage();

    const heap = mem.heapUsed / MEMORY_LIMIT_BYTES;


    const rss = mem.rss / MEMORY_LIMIT_BYTES;
    this._state.rssMb = Math.round(mem.rss / 1048576);
    this._state.heapPercent = Math.round(heap * 1000) / 10;
    this._state.rssPercent  = Math.round(rss * 1000) / 10;
    this._recalcZone();
  }

  measureEventLoopLag() {
    return new Promise(resolve => {
      const start = Date.now();
      setImmediate(() => {
        this._state.eventLoopLag = Date.now() - start;
        resolve(this._state.eventLoopLag);
      });
    });
  }



  _recalcZone() {
    const cpu = this._state.cpuPercent;
    const rss = this._state.rssPercent;
    const heap = this._state.heapPercent;

    const oldZone = this._state.zone;
    const oldEmergency = this._state.emergency;


    let newZone;
    if (cpu >= CFG.cpu.criticalThreshold || rss >= CFG.ram.emergencyThreshold || heap >= CFG.ram.emergencyThreshold) {
      newZone = 'emergency';
    } else if (cpu >= CFG.cpu.highThreshold || rss >= CFG.ram.highThreshold || heap >= CFG.ram.highThreshold) {
      newZone = 'high';
    } else if (cpu >= CFG.cpu.busyThreshold || rss >= CFG.ram.busyThreshold || heap >= CFG.ram.busyThreshold) {
      newZone = 'busy';
    } else {
      newZone = 'normal';
    }

    this._state.emergency = newZone === 'emergency';



    if (newZone !== oldZone) {
      const now = Date.now();
      if (now - this._zoneChangedAt > CFG.zoneHysteresis.debounceMs || this._zoneChangedAt === 0) {
        this._state.lastZone = oldZone;
        this._state.zone = newZone;
        this._zoneChangedAt = now;
        this.emit('zoneChange', newZone, oldZone);
      }

    }

    if (oldEmergency !== this._state.emergency && this._state.zone === newZone) {
      this.emit('emergencyChange', this._state.emergency);
    }


    this._adjustQueueDelay();
    this._adjustWorkers();
  }

  _checkEmergency() {
    if (this._state.emergency) {
      this.emit('tickEmergency');
    }



    const rssMb = this._state.rssMb || 0;
    const ceilingMb = MEMORY_LIMIT_MB - CFG.emergency.oomGuardMarginMb;
    // Re-arm after recovery well below the ceiling so a later rise fires again.
    if (this._oomGuardFired && rssMb < ceilingMb - CFG.emergency.oomGuardMarginMb) {
      this._oomGuardFired = false;
    }
    if (rssMb >= ceilingMb && !this._oomGuardFired) {
      this._oomGuardFired = true;
      this.emit('oomApproaching', rssMb, MEMORY_LIMIT_MB);
    }
  }



  _adjustQueueDelay() {
    const zone = this._state.zone;
    const qlen = this.queueLength;

    let delay = CFG.queue.baseDelayMs;
    if (zone === 'busy')    delay = Math.max(5, delay * 2);
    else if (zone === 'high') delay = Math.max(10, delay * 4);
    else if (zone === 'emergency') delay = Math.max(20, delay * 8);


    if (qlen > 100) delay = Math.max(1, Math.round(delay * 0.5));
    else if (qlen > 50) delay = Math.round(delay * 0.7);

    this._state.queueDelayMs = Math.round(delay);
  }



  _adjustWorkers() {
    const zone = this._state.zone;
    const max = CFG.workers.maxWorkers;
    const min = CFG.workers.minWorkers;

    let count = max;
    if (zone === 'busy')      count = Math.max(min, Math.round(max * 0.75));
    else if (zone === 'high')   count = Math.max(min, Math.round(max * 0.5));
    else if (zone === 'emergency') count = min;

    if (count !== this._state.workerCount) {
      const prev = this._state.workerCount;
      this._state.workerCount = count;
      this.emit('workerChange', count, prev);
    }
  }



  get cpu() { return this._state.cpuPercent; }
  get rss() { return this._state.rssPercent; }
  get ramMb() { return this._state.rssMb ?? 0; }
  get memoryLimitMb() { return MEMORY_LIMIT_MB; }
  get heap() { return this._state.heapPercent; }
  get eventLoopLag() { return this._state.eventLoopLag; }
  get zone() { return this._state.zone; }
  get emergency() { return this._state.emergency; }
  get workerCount() { return this._state.workerCount; }
  get queueDelayMs() { return this._state.queueDelayMs; }
  get startupPhase() { return this._state.startupPhase; }
  get startupComplete() { return this._state.startupComplete; }
  get queueLength() { return this._state.queueLength ?? 0; }

  set queueLength(v) { this._state.queueLength = v; }


  get isNormal()   { return this._state.zone === 'normal'; }
  get isBusy()     { return this._state.zone === 'busy'; }
  get isHigh()     { return this._state.zone === 'high'; }
  get isEmergency() { return this._state.zone === 'emergency'; }

  canStartWork(priority = 'low') {
    if (this._state.emergency) return priority === 'critical';
    if (this._state.zone === 'high')   return priority === 'critical' || priority === 'high';
    if (this._state.zone === 'busy')   return priority !== 'low';
    return true;
  }

  canContinueWork(priority = 'low') {
    return this.canStartWork(priority);
  }



  recordPhase(name, durationMs, cpuPeak, ramMb) {
    this._startupProfiler.phases.push({ name, durationMs, cpuPeak, ramMb });
  }

  getStartupReport() {
    return {
      totalTime: this._startupProfiler.phases.reduce((s, p) => s + p.durationMs, 0),
      phases: [...this._startupProfiler.phases],
    };
  }

  printStartupReport() {
    const report = this.getStartupReport();
    console.log('');
    console.log('══════════════════════ Startup Profile ══════════════════════');
    console.log('  Phase                          CPU Peak    heap     Time ');
    console.log('  ─────────────────────────────  ─────────  ───────  ─────');
    for (const p of report.phases) {
      const cpu = p.cpuPeak ? `${p.cpuPeak}%`.padStart(7) : '   N/A';
      const ram = p.ramMb ? `${p.ramMb.toFixed(0)}MB`.padStart(5) : '  N/A';
      const time = p.durationMs >= 1000
        ? `${(p.durationMs / 1000).toFixed(1)}s`.padStart(6)
        : `${p.durationMs}ms`.padStart(6);
      console.log(`  ${p.name.padEnd(32)} ${cpu} ${ram} ${time}`);
    }
    console.log(`  ───────────────────────────────────────────────────────────`);
    console.log(`  Total: ${(report.totalTime / 1000).toFixed(1)}s`);
    console.log('════════════════════════════════════════════════════════════');
    console.log('');
  }







  scheduleBackgroundTask(fn, intervalMs, { priority = 'low', label = 'bg' } = {}) {
    const timer = setInterval(async () => {
      if (!this.canStartWork(priority)) return;
      try { await fn(); } catch (err) {
        console.error(`[ResourceManager] Background task "${label}" error:`, err);
      }
    }, intervalMs);
    return () => { clearInterval(timer); };
  }

  getConfig() { return CFG; }

  getSnapshot() {
    return {
      cpuPercent: this._state.cpuPercent,
      heapPercent: this._state.heapPercent,
      rssPercent: this._state.rssPercent,
      eventLoopLag: this._state.eventLoopLag,
      zone: this._state.zone,
      emergency: this._state.emergency,
      workerCount: this._state.workerCount,
      queueDelayMs: this._state.queueDelayMs,
      queueLength: this._state.queueLength,
      startupPhase: this._state.startupPhase,
      startupComplete: this._state.startupComplete,
      cpus: this._state._cpus,
      cpuQuotaCores: CPU_QUOTA_CORES,
    };
  }
}


const resourceManager = new ResourceManager();
export default resourceManager;


export class StartupScheduler {
  constructor(rm = resourceManager) {
    this._rm = rm;
    this._phases = [];
    this._currentPhase = 0;
  }

  addPhase(name, tasks, { concurrency = 1, delay = CFG.startup.phaseDelayMs, dependsOn = null } = {}) {
    this._phases.push({ name, tasks, concurrency, delay, dependsOn, done: false });
    return this;
  }

  async execute() {

    await this._rm.measureEventLoopLag();
    await new Promise(r => setTimeout(r, 50));

    for (let i = 0; i < this._phases.length; i++) {
      const phase = this._phases[i];
      this._currentPhase = i + 1;
      this._rm._state.startupPhase = i + 1;
      console.log(`[Startup] Phase ${i + 1}/${this._phases.length}: ${phase.name}`);


      if (phase.dependsOn) {
        for (const dep of phase.dependsOn) {
          const depPhase = this._phases.find(p => p.name === dep);
          if (depPhase && !depPhase.done) {
            console.log(`[Startup]  Waiting for dependency "${dep}" to complete...`);
            await new Promise(resolve => {
              const check = setInterval(() => {
                if (depPhase.done) { clearInterval(check); resolve(); }
              }, 200);
            });
          }
        }
      }

      const tasks = Array.isArray(phase.tasks) ? phase.tasks : [phase.tasks];


      const cpu = this._rm.cpu;
      let actualConcurrency = phase.concurrency;
      if (cpu > 80) actualConcurrency = 1;
      else if (cpu > 60) actualConcurrency = Math.min(phase.concurrency, 2);


      const phaseStart = Date.now();
      let cpuPeak = 0;
      const cpuSampleId = setInterval(() => { cpuPeak = Math.max(cpuPeak, this._rm.cpu); }, 500);


      for (let j = 0; j < tasks.length; j += actualConcurrency) {
        const batch = tasks.slice(j, j + actualConcurrency);
        await Promise.all(batch.map(t => (typeof t === 'function' ? t() : t)));
        if (j + actualConcurrency < tasks.length) {
          await new Promise(r => setImmediate(r));
        }
      }


      cpuPeak = Math.max(cpuPeak, this._rm.cpu);
      clearInterval(cpuSampleId);

      const durationMs = Date.now() - phaseStart;


      const mu = process.memoryUsage();
      const heapMb = Math.round(mu.heapUsed / 1024 / 1024);
      const rssMb = Math.round(mu.rss / 1024 / 1024);

      this._rm.recordPhase(phase.name, durationMs, cpuPeak, heapMb);
      console.log(`[Startup] Phase ${i + 1} complete — ${durationMs}ms, CPU peak ${cpuPeak}%, heap ${heapMb}MB / RSS ${rssMb}MB`);

      phase.done = true;

      if (i < this._phases.length - 1 && phase.delay > 0) {


        const pause = isPrimaryHost() ? Math.min(phase.delay, 250) : phase.delay;
        await new Promise(r => setTimeout(r, pause));
      }
    }

    this._rm._state.startupPhase = this._phases.length + 1;
    this._rm._state.startupComplete = true;
    this._rm.printStartupReport();
    console.log('[Startup] All phases complete.');
  }
}
