/**
 * DiscordSyncQueue
 *
 * Asynchronous, rate-limit-aware job queue for every NON-CRITICAL Discord
 * write: role sync, nickname sync, embed/message refresh, roster rebuilds,
 * announcements and notifications.
 *
 * Contract for callers (website + bot):
 *   1. Validate the request (auth/permissions happen BEFORE this point).
 *   2. Perform the critical database write and await it.
 *   3. enqueue() the Discord mirror job — this never throws and never blocks.
 *   4. Respond to the user immediately.
 *
 * The queue owns execution, ordering, retries, backoff, rate-limit handling,
 * error isolation and logging, so callers never create floating promises.
 *
 * Ordering: jobs sharing a `lane` run strictly FIFO relative to each other.
 * Different lanes run concurrently up to `concurrency`. Use the guild id (or
 * `guild:user`) as the lane so per-entity ordering is preserved while unrelated
 * guilds still progress in parallel.
 *
 * Coalescing: state-mirror jobs (A -> B, B -> C, C -> D) collapse to a single
 * "render current state" job keyed by `key`. Event-like jobs (a DM, an
 * announcement) must pass `coalesce: false` so every occurrence is delivered.
 */

const CFG = {
  concurrency: parseInt(process.env.DSQ_CONCURRENCY ?? '3', 10),
  maxSize: parseInt(process.env.DSQ_MAX_SIZE ?? '500', 10),
  maxRetries: parseInt(process.env.DSQ_MAX_RETRIES ?? '4', 10),
  baseBackoffMs: parseInt(process.env.DSQ_BASE_BACKOFF ?? '500', 10),
  maxBackoffMs: parseInt(process.env.DSQ_MAX_BACKOFF ?? '30000', 10),
  jobTimeoutMs: parseInt(process.env.DSQ_JOB_TIMEOUT ?? '30000', 10),
  shutdownGraceMs: parseInt(process.env.DSQ_SHUTDOWN_GRACE ?? '8000', 10),
  depthWarnAt: parseInt(process.env.DSQ_DEPTH_WARN ?? '50', 10),
};

const PRIORITY = { high: 0, normal: 1, low: 2 };

/** Discord API errors that will never succeed on retry — drop, do not requeue. */
const PERMANENT_CODES = new Set([
  10003, // Unknown channel
  10004, // Unknown guild
  10007, // Unknown member
  10008, // Unknown message
  10011, // Unknown role
  10013, // Unknown user
  50001, // Missing access
  50007, // Cannot send messages to this user
  50013, // Missing permissions
  50035, // Invalid form body
]);

let _seq = 0;

export class DiscordSyncQueue {
  constructor(options = {}) {
    this.cfg = { ...CFG, ...options };

    /** @type {Map<string, Array<object>>} lane id -> FIFO job list */
    this._lanes = new Map();
    /** @type {Set<string>} lanes with an in-flight job (guarantees FIFO) */
    this._busyLanes = new Set();
    /** @type {Map<string, object>} coalesce key -> queued (not yet started) job */
    this._keyIndex = new Map();

    this._size = 0;
    this._active = 0;
    this._draining = false;
    this._closed = false;
    this._globalResumeAt = 0; // set by 429 handling; blocks all lanes
    this._drainTimer = null;
    this._idleWaiters = [];

    this.stats = {
      enqueued: 0,
      coalesced: 0,
      completed: 0,
      retried: 0,
      failed: 0,
      dropped: 0,
      rateLimited: 0,
      totalMs: 0,
    };
  }

  get size() { return this._size; }
  get active() { return this._active; }

  /**
   * Add a job. Returns true if accepted (or coalesced), false if rejected.
   * Never throws — a rejected enqueue must not break the caller's response.
   *
   * @param {object} job
   * @param {string} job.lane       ordering group (usually a guild id)
   * @param {string} job.type       short operation name, used in logs
   * @param {Function} job.run      async () => void, performs the Discord call
   * @param {string} [job.key]      coalesce key; defaults to `lane:type`
   * @param {'high'|'normal'|'low'} [job.priority]
   * @param {boolean} [job.coalesce] default true
   * @param {number} [job.maxRetries]
   */
  enqueue({ lane, type, run, key, priority = 'normal', coalesce = true, maxRetries } = {}) {
    if (this._closed) {
      console.warn(`[SYNC] Queue closed — dropping ${type || 'unknown'} job`);
      this.stats.dropped++;
      return false;
    }
    if (typeof run !== 'function') {
      console.warn('[SYNC] enqueue() called without a run function — ignored');
      return false;
    }

    const laneId = String(lane || 'global');
    const coalesceKey = coalesce ? (key || `${laneId}:${type}`) : null;

    if (coalesceKey) {
      const existing = this._keyIndex.get(coalesceKey);
      if (existing) {
        // Latest authoritative state wins: replace the work, keep queue position.
        existing.run = run;
        existing.coalescedCount = (existing.coalescedCount || 0) + 1;
        if (PRIORITY[priority] < PRIORITY[existing.priority]) existing.priority = priority;
        this.stats.coalesced++;
        return true;
      }
    }

    if (this._size >= this.cfg.maxSize && !this._evictOne()) {
      console.warn(`[SYNC] Queue full (${this._size}/${this.cfg.maxSize}) — dropped ${type}`);
      this.stats.dropped++;
      return false;
    }

    const job = {
      id: ++_seq,
      lane: laneId,
      key: coalesceKey,
      type: type || 'discord-sync',
      run,
      priority: PRIORITY[priority] !== undefined ? priority : 'normal',
      attempts: 0,
      maxRetries: Number.isInteger(maxRetries) ? maxRetries : this.cfg.maxRetries,
      notBefore: 0,
      enqueuedAt: Date.now(),
      coalescedCount: 0,
    };

    let laneJobs = this._lanes.get(laneId);
    if (!laneJobs) { laneJobs = []; this._lanes.set(laneId, laneJobs); }
    laneJobs.push(job);
    if (coalesceKey) this._keyIndex.set(coalesceKey, job);
    this._size++;
    this.stats.enqueued++;

    if (this._size === this.cfg.depthWarnAt) {
      console.warn(`[SYNC] Queue depth reached ${this._size} — Discord sync is falling behind`);
    }

    this._scheduleDrain();
    return true;
  }

  /**
   * Convenience wrapper: enqueue and never surface failure to the caller.
   * Intended for route handlers that have already committed the DB write.
   */
  mirror(lane, type, run, opts = {}) {
    return this.enqueue({ lane, type, run, ...opts });
  }

  /** Drop the oldest low-priority job to make room. Returns true if space was freed. */
  _evictOne() {
    let victim = null;
    let victimLane = null;
    for (const [laneId, jobs] of this._lanes) {
      for (const job of jobs) {
        if (job.priority !== 'low') continue;
        if (!victim || job.enqueuedAt < victim.enqueuedAt) { victim = job; victimLane = laneId; }
      }
    }
    if (!victim) return false;
    const jobs = this._lanes.get(victimLane);
    jobs.splice(jobs.indexOf(victim), 1);
    if (jobs.length === 0) this._lanes.delete(victimLane);
    if (victim.key) this._keyIndex.delete(victim.key);
    this._size--;
    this.stats.dropped++;
    return true;
  }

  _scheduleDrain() {
    if (this._drainTimer) return;
    this._drainTimer = setImmediate(() => {
      this._drainTimer = null;
      this._drain();
    });
  }

  _drain() {
    if (this._draining) return;
    this._draining = true;
    try {
      while (this._active < this.cfg.concurrency) {
        const job = this._nextJob();
        if (!job) break;
        this._active++;
        this._busyLanes.add(job.lane);
        this._execute(job);
      }
    } finally {
      this._draining = false;
    }
    this._maybeIdle();
  }

  /** Pick the highest-priority ready job from a lane that has nothing in flight. */
  _nextJob() {
    const now = Date.now();
    if (now < this._globalResumeAt) {
      this._armWakeup(this._globalResumeAt - now);
      return null;
    }

    let best = null;
    let bestLane = null;
    let earliestBlocked = Infinity;

    for (const [laneId, jobs] of this._lanes) {
      if (this._busyLanes.has(laneId)) continue;
      const head = jobs[0]; // FIFO within a lane
      if (!head) continue;
      if (head.notBefore > now) {
        earliestBlocked = Math.min(earliestBlocked, head.notBefore);
        continue;
      }
      if (!best
        || PRIORITY[head.priority] < PRIORITY[best.priority]
        || (PRIORITY[head.priority] === PRIORITY[best.priority] && head.id < best.id)) {
        best = head; bestLane = laneId;
      }
    }

    if (!best) {
      if (earliestBlocked !== Infinity) this._armWakeup(earliestBlocked - now);
      return null;
    }

    const jobs = this._lanes.get(bestLane);
    jobs.shift();
    if (jobs.length === 0) this._lanes.delete(bestLane);
    // Once started, the job is no longer a coalescing target — later updates
    // must queue a fresh job so they are not lost to an in-flight render.
    if (best.key && this._keyIndex.get(best.key) === best) this._keyIndex.delete(best.key);
    this._size--;
    return best;
  }

  _armWakeup(delayMs) {
    if (this._wakeTimer) return;
    this._wakeTimer = setTimeout(() => {
      this._wakeTimer = null;
      this._drain();
    }, Math.max(1, Math.min(delayMs, 60000)));
    if (this._wakeTimer.unref) this._wakeTimer.unref();
  }

  async _execute(job) {
    const started = Date.now();
    job.attempts++;

    let timer;
    try {
      await Promise.race([
        Promise.resolve().then(() => job.run()),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Discord sync job "${job.type}" timed out after ${this.cfg.jobTimeoutMs}ms`)),
            this.cfg.jobTimeoutMs
          );
        }),
      ]);

      const ms = Date.now() - started;
      this.stats.completed++;
      this.stats.totalMs += ms;
      // Only log the slow or retried ones — successful fast syncs would flood logs.
      if (ms > 2000 || job.attempts > 1) {
        console.log(`[SYNC] ${job.type} lane=${job.lane} done in ${ms}ms (attempt ${job.attempts})`);
      }
    } catch (err) {
      this._handleFailure(job, err);
    } finally {
      clearTimeout(timer);
      this._active--;
      this._busyLanes.delete(job.lane);
      this._scheduleDrain();
    }
  }

  _handleFailure(job, err) {
    const code = err?.code ?? err?.rawError?.code;
    const status = err?.status ?? err?.httpStatus;

    // 429 — respect Discord's own backoff and pause the whole queue.
    if (status === 429) {
      const retryAfterMs = Math.max(1000, Math.round((err.retryAfter ?? err.retry_after ?? 1) * 1000));
      this._globalResumeAt = Date.now() + retryAfterMs;
      this.stats.rateLimited++;
      console.warn(`[SYNC] Rate limited by Discord — pausing queue ${retryAfterMs}ms (${job.type})`);
      this._requeue(job, retryAfterMs, /* countRetry */ false);
      return;
    }

    if (PERMANENT_CODES.has(code)) {
      this.stats.failed++;
      console.warn(`[SYNC] ${job.type} lane=${job.lane} permanently failed (code ${code}): ${err.message}`);
      return;
    }

    if (job.attempts > job.maxRetries) {
      this.stats.failed++;
      console.error(`[SYNC] ${job.type} lane=${job.lane} gave up after ${job.attempts} attempts: ${err.message}`);
      return;
    }

    const backoff = Math.min(
      this.cfg.maxBackoffMs,
      this.cfg.baseBackoffMs * 2 ** (job.attempts - 1)
    );
    // Jitter avoids a thundering herd when Discord recovers from an outage.
    const delay = backoff + Math.floor(backoff * 0.25 * Math.random());
    this.stats.retried++;
    console.warn(`[SYNC] ${job.type} lane=${job.lane} failed (attempt ${job.attempts}), retrying in ${delay}ms: ${err.message}`);
    this._requeue(job, delay, true);
  }

  /** Put a failed job back at the FRONT of its lane so ordering survives retries. */
  _requeue(job, delayMs, countRetry) {
    if (this._closed) return;
    if (!countRetry) job.attempts--; // 429 is not the job's fault
    job.notBefore = Date.now() + delayMs;

    let jobs = this._lanes.get(job.lane);
    if (!jobs) { jobs = []; this._lanes.set(job.lane, jobs); }
    jobs.unshift(job);
    this._size++;
    // A retry is a stale render by definition; let newer state coalesce onto it.
    if (job.key && !this._keyIndex.has(job.key)) this._keyIndex.set(job.key, job);
    this._armWakeup(delayMs);
  }

  _maybeIdle() {
    if (this._size === 0 && this._active === 0 && this._idleWaiters.length) {
      const waiters = this._idleWaiters;
      this._idleWaiters = [];
      for (const resolve of waiters) resolve();
    }
  }

  /** Resolves once the queue has fully drained (or immediately if already idle). */
  onIdle() {
    if (this._size === 0 && this._active === 0) return Promise.resolve();
    return new Promise(resolve => this._idleWaiters.push(resolve));
  }

  /**
   * Graceful shutdown: stop accepting work, let in-flight and queued jobs finish
   * within the grace window, then abandon the rest. Never throws.
   */
  async close(graceMs = this.cfg.shutdownGraceMs) {
    if (this._closed) return;
    this._closed = true;
    // Retries during shutdown would extend teardown past the grace window.
    for (const jobs of this._lanes.values()) {
      for (const job of jobs) job.maxRetries = 0;
    }
    this._scheduleDrain();

    const pending = this._size + this._active;
    if (pending === 0) return;
    console.log(`[SYNC] Draining ${pending} pending Discord job(s) (max ${graceMs}ms)...`);

    let timeout;
    await Promise.race([
      this.onIdle(),
      new Promise(resolve => { timeout = setTimeout(resolve, graceMs); }),
    ]);
    clearTimeout(timeout);
    if (this._wakeTimer) { clearTimeout(this._wakeTimer); this._wakeTimer = null; }
    if (this._drainTimer) { clearImmediate(this._drainTimer); this._drainTimer = null; }

    const abandoned = this._size + this._active;
    if (abandoned > 0) {
      console.warn(`[SYNC] Shutdown grace elapsed — ${abandoned} Discord job(s) abandoned`);
    } else {
      console.log('[SYNC] Discord queue drained cleanly.');
    }
  }

  getStats() {
    const { completed, totalMs } = this.stats;
    return {
      ...this.stats,
      size: this._size,
      active: this._active,
      lanes: this._lanes.size,
      concurrency: this.cfg.concurrency,
      avgMs: completed ? Math.round(totalMs / completed) : 0,
      paused: Date.now() < this._globalResumeAt,
    };
  }
}

/** Process-wide singleton — both the bot and the web process use their own. */
export const discordSyncQueue = new DiscordSyncQueue();

/**
 * Enqueue a non-critical Discord operation. Safe to call from any request
 * handler after the critical DB write has committed.
 */
export function queueDiscordSync(lane, type, run, opts) {
  return discordSyncQueue.enqueue({ lane, type, run, ...opts });
}
