// Shared GitHub API rate-limit guard used by githubDbSync and appChatGithubSync.
//
// Responsibilities:
//  - Serialize mutating calls through a single async mutex (GitHub secondary
//    rate limits penalize concurrent writes).
//  - Retry transient failures (429 / 502 / 503 / 504, 403 with rate-limit
//    headers, network errors) with exponential backoff + jitter.
//  - Honor Retry-After / X-RateLimit-Reset / X-RateLimit-Remaining: when the
//    remaining quota drops below the safety threshold, pause syncs until the
//    reset time instead of hammering the API.
//  - Track request counts/hour so the total budget stays auditable.

export class GithubRatePausedError extends Error {
  constructor(pausedUntil) {
    super(`GitHub sync paused until ${new Date(pausedUntil).toISOString()} (rate-limit guard)`);
    this.name = 'GithubRatePausedError';
    this.code = 'GITHUB_RATE_PAUSED';
    this.pausedUntil = pausedUntil;
  }
}

const SAFETY_REMAINING_THRESHOLD = parseInt(process.env.GITHUB_RATE_LIMIT_SAFETY_REMAINING || '200', 10) || 200;
const MAX_PAUSE_WAIT_MS = parseInt(process.env.GITHUB_RATE_LIMIT_MAX_PAUSE_WAIT_MS || '5000', 10) || 5000;
const BACKOFF_SCHEDULE_MS = [250, 2000, 5000];
const WINDOW_MS = 60 * 60 * 1000;

function rollWindowIfExpired(nowMs) {
  if (nowMs - state.windowStart >= WINDOW_MS) {
    state.windowStart = nowMs;
    state.windowRequests = 0;
  }
}

const state = {
  remaining: null,
  limit: null,
  resetAt: null,
  pausedUntil: 0,
  totalRequests: 0,
  retriedRequests: 0,
  pausedCount: 0,
  windowStart: Date.now(),
  windowRequests: 0,
  mutexChain: Promise.resolve(),
};

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

function headerGet(headers, name) {
  try {
    if (!headers) return null;
    if (typeof headers.get === 'function') return headers.get(name);
    const lower = String(name).toLowerCase();
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === lower) return headers[key];
    }
  } catch {}
  return null;
}

export function recordRateLimitHeaders(headers) {
  const remainingRaw = headerGet(headers, 'x-ratelimit-remaining');
  const limitRaw = headerGet(headers, 'x-ratelimit-limit');
  const resetRaw = headerGet(headers, 'x-ratelimit-reset');
  if (remainingRaw != null && remainingRaw !== '') {
    const remaining = Number(remainingRaw);
    if (Number.isFinite(remaining)) state.remaining = remaining;
  }
  if (limitRaw != null && limitRaw !== '') {
    const limit = Number(limitRaw);
    if (Number.isFinite(limit) && limit > 0) state.limit = limit;
  }
  if (resetRaw != null && resetRaw !== '') {
    const resetSec = Number(resetRaw);
    if (Number.isFinite(resetSec) && resetSec > 0) state.resetAt = resetSec * 1000;
  }
  // GitHub tokens can have very different hourly quotas (classic 5000,
  // observed fine-grained tokens as low as 60). A fixed 200-request reserve
  // pauses every call forever on low-quota tokens, which blocked app-chat
  // backups from ever creating their release asset. Scale the reserve to the
  // advertised limit: 200 for 5000/h, 10% (min 1) for smaller quotas.
  const threshold = effectiveSafetyThreshold();
  if (
    state.remaining != null &&
    state.remaining < threshold &&
    state.resetAt &&
    state.resetAt > Date.now()
  ) {
    state.pausedUntil = Math.max(state.pausedUntil, state.resetAt);
    state.pausedCount++;
  }
}

function effectiveSafetyThreshold() {
  if (state.limit != null && state.limit > 0) {
    return Math.min(SAFETY_REMAINING_THRESHOLD, Math.max(1, Math.floor(state.limit * 0.1)));
  }
  return SAFETY_REMAINING_THRESHOLD;
}

function parseRetryAfterMs(headers, now) {
  const retryAfter = headerGet(headers, 'retry-after');
  if (retryAfter == null || retryAfter === '') return null;
  const secs = Number(retryAfter);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const when = Date.parse(String(retryAfter));
  if (Number.isFinite(when)) return Math.max(0, when - now);
  return null;
}

function isRateLimitResponse(res) {
  if (!res) return false;
  const status = res.status;
  const remaining = headerGet(res.headers, 'x-ratelimit-remaining');
  const retryAfter = headerGet(res.headers, 'retry-after');
  if (status === 429) return true;
  if (status === 403 && (retryAfter != null || (remaining != null && Number(remaining) === 0))) return true;
  return false;
}

function isRetryableStatus(res) {
  if (!res) return false;
  if (isRateLimitResponse(res)) return true;
  return res.status === 502 || res.status === 503 || res.status === 504;
}

export function isGithubSyncPaused(now = Date.now()) {
  return state.pausedUntil > now;
}

export function getGithubRateState(now = Date.now()) {
  rollWindowIfExpired(now);
  return {
    remaining: state.remaining,
    limit: state.limit,
    resetAt: state.resetAt,
    pausedUntil: state.pausedUntil || null,
    paused: isGithubSyncPaused(now),
    totalRequests: state.totalRequests,
    retriedRequests: state.retriedRequests,
    pausedCount: state.pausedCount,
    windowRequests: state.windowRequests,
    safetyThreshold: effectiveSafetyThreshold(),
  };
}

export function resetGithubRateGuardForTests() {
  state.remaining = null;
  state.limit = null;
  state.resetAt = null;
  state.pausedUntil = 0;
  state.totalRequests = 0;
  state.retriedRequests = 0;
  state.pausedCount = 0;
  state.windowStart = Date.now();
  state.windowRequests = 0;
  state.mutexChain = Promise.resolve();
}

function withMutex(fn) {
  const run = state.mutexChain.then(fn, fn);
  // Keep the chain alive regardless of outcome.
  state.mutexChain = run.then(() => null, () => null);
  return run;
}

function backoffDelayMs(attempt, res, now) {
  const retryAfterMs = res ? parseRetryAfterMs(res.headers, now) : null;
  if (retryAfterMs != null) return retryAfterMs;
  // X-RateLimit-Reset based wait when quota is exhausted.
  const resetRaw = res ? headerGet(res.headers, 'x-ratelimit-reset') : null;
  const remaining = res ? headerGet(res.headers, 'x-ratelimit-remaining') : null;
  if (resetRaw != null && remaining != null && Number(remaining) === 0) {
    const wait = Number(resetRaw) * 1000 - now;
    if (Number.isFinite(wait) && wait > 0) return wait;
  }
  const base = BACKOFF_SCHEDULE_MS[Math.min(attempt, BACKOFF_SCHEDULE_MS.length - 1)];
  return base + Math.floor(Math.random() * 250);
}

/**
 * Fetch through the rate guard.
 * opts: { mutating, attempts=3, sleepImpl, nowImpl, bypassPause, fetchImpl }
 * Throws GithubRatePausedError when paused beyond the short-wait window so
 * callers can defer the sync instead of hammering the API.
 */
export async function githubFetchWithRetry(fetchImpl, url, init = {}, opts = {}) {
  const doFetch = fetchImpl || ((...a) => globalThis.fetch(...a));
  const sleep = opts.sleepImpl || defaultSleep;
  const now = opts.nowImpl || (() => Date.now());
  const attempts = opts.attempts ?? 3;
  const mutating = Boolean(opts.mutating);

  const attemptLoop = async () => {
    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const nowMs = now();
      if (!opts.bypassPause && state.pausedUntil > nowMs) {
        const waitMs = state.pausedUntil - nowMs;
        if (waitMs <= MAX_PAUSE_WAIT_MS) {
          await sleep(waitMs);
        } else {
          throw new GithubRatePausedError(state.pausedUntil);
        }
      }
      let res;
      try {
        rollWindowIfExpired(now());
        state.totalRequests++;
        state.windowRequests++;
        res = await doFetch(url, init);
      } catch (err) {
        lastError = err;
        if (attempt < attempts - 1) {
          state.retriedRequests++;
          await sleep(backoffDelayMs(attempt, null, now()));
          continue;
        }
        throw err;
      }
      if (res && typeof res === 'object') recordRateLimitHeaders(res.headers);
      if (res && isRetryableStatus(res) && attempt < attempts - 1) {
        state.retriedRequests++;
        const delay = backoffDelayMs(attempt, res, now());
        // Never sleep through a long rate-limit window inline; surface the
        // pause to the caller so the sync defers to its next tick.
        if (delay > MAX_PAUSE_WAIT_MS && isRateLimitResponse(res)) {
          if (res.headers) recordRateLimitHeaders(res.headers);
          if (!state.pausedUntil || state.pausedUntil <= now()) {
            state.pausedUntil = now() + delay;
          }
          throw new GithubRatePausedError(state.pausedUntil);
        }
        await sleep(delay);
        continue;
      }
      return res;
    }
    if (lastError) throw lastError;
    return undefined;
  };

  return mutating ? withMutex(attemptLoop) : attemptLoop();
}
