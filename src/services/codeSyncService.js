import crypto from 'crypto';
import { db as memoryDb, isMemoryDbHandle } from '../database/memoryDb.js';
import { markTableDirty } from '../database/githubDbSync.js';
import { eventBus, Events } from './eventBus.js';

export const CODES_SYNC_INTERVAL_MS = 5 * 60 * 1000;
export const CODES_FETCH_TIMEOUT_MS = 10 * 1000;
export const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000];
export const DEFAULT_CODES_API_URL = 'https://codes.yar.gg/api/codes';

// Redeem codes are always on: no environment variable controls them.
export function isCodesEnabled() {
  return true;
}

export function getCodesApiUrl() {
  return String(process.env.CODES_API_URL || DEFAULT_CODES_API_URL).trim();
}

export function getCodesUserAgent() {
  const contact = String(
    process.env.CODES_OWNER_CONTACT || process.env.BOT_OWNER_CONTACT || 'moonstomper-owner'
  ).trim();
  return `MoonStomperBot/1.0 (+https://moonstomper.onrender.com/codes; discord bot codes mirror; contact ${contact})`;
}

function defaultSleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

function safeMarkDirty(markDirtyFn, table) {
  try {
    markDirtyFn?.(table);
  } catch {}
}

function normalizeCodeString(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 || /[\r\n\t]/.test(trimmed)) return '';
  return trimmed;
}

function optionalIsoText(val) {
  if (val === null || val === undefined || val === '') return null;
  return typeof val === 'string' ? val.trim() || null : null;
}

function parseCodeEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const code = normalizeCodeString(raw.code);
  if (!code) return null;
  return {
    code,
    addedAt: optionalIsoText(raw.addedAt ?? raw.added_at),
    verifiedAt: optionalIsoText(raw.verifiedAt ?? raw.verified_at),
    expiresAt: optionalIsoText(raw.expiresAt ?? raw.expires_at),
    expiredAt: optionalIsoText(raw.expiredAt ?? raw.expired_at),
  };
}

/**
 * Validates and normalizes the yar.gg API payload.
 * Rejects malformed shapes while explicitly recognizing maintenance mode.
 */
export function validateCodesPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, reason: 'Payload is not a JSON object' };
  }

  const maintenanceActive = payload.maintenance === true
    || (payload.maintenance && typeof payload.maintenance === 'object' && payload.maintenance.active === true);

  if (maintenanceActive) {
    const notice = payload.maintenance && typeof payload.maintenance === 'object'
      ? optionalIsoText(payload.maintenance.notice)
      : null;
    return {
      valid: true,
      maintenance: true,
      notice,
      updatedAt: optionalIsoText(payload.updatedAt)
    };
  }

  if (!Array.isArray(payload.active) || !Array.isArray(payload.expired)) {
    return { valid: false, reason: 'Payload missing active[] or expired[] arrays' };
  }
  if (payload.active.length + payload.expired.length > MAX_CODES_ENTRIES) {
    return { valid: false, reason: 'Payload has too many entries' };
  }

  const active = [];
  const activeSeen = new Set();
  for (const item of payload.active) {
    const parsed = parseCodeEntry(item);
    if (!parsed) {
      return { valid: false, reason: 'Malformed entry in active[]' };
    }
    if (!activeSeen.has(parsed.code)) {
      activeSeen.add(parsed.code);
      active.push(parsed);
    }
  }

  const expired = [];
  const expiredSeen = new Set();
  for (const item of payload.expired) {
    const parsed = parseCodeEntry(item);
    if (!parsed) {
      return { valid: false, reason: 'Malformed entry in expired[]' };
    }
    if (!activeSeen.has(parsed.code) && !expiredSeen.has(parsed.code)) {
      expiredSeen.add(parsed.code);
      expired.push(parsed);
    }
  }

  return {
    valid: true,
    maintenance: false,
    updatedAt: optionalIsoText(payload.updatedAt),
    active,
    expired,
    activeSet: activeSeen,
    expiredSet: expiredSeen
  };
}

const SYNC_TIME_PERSIST_THROTTLE_MS = 60 * 60 * 1000;
const _syncTimesByKey = new Map();
const _syncTimesByDbFallback = new WeakMap();

function syncTimesStoreKey(db) {
  // Any memory.db handle (including one captured before a reopen) shares one entry.
  if (db === memoryDb || isMemoryDbHandle(db)) return 'memoryDb';
  const name = typeof db?.name === 'string' ? db.name : '';
  if (name) return `name:${name}`;
  const filename = typeof db?.filename === 'string' ? db.filename : '';
  if (filename) return `file:${filename}`;
  return null;
}

function ensureSyncTimes(db) {
  const key = syncTimesStoreKey(db);
  const store = key ? _syncTimesByKey : _syncTimesByDbFallback;
  const mapKey = key || db;
  let entry = store.get(mapKey);
  if (entry?.initialized) return entry;
  const row = readSyncState(db);
  entry = {
    initialized: true,
    lastAttemptAt: row?.last_attempt_at != null ? Number(row.last_attempt_at) : null,
    lastSuccessAt: row?.last_ok_at != null ? Number(row.last_ok_at) : null
  };
  store.set(mapKey, entry);
  return entry;
}

export function getSyncTimes(db = memoryDb) {
  const entry = ensureSyncTimes(db);
  return {
    lastAttemptAt: entry.lastAttemptAt,
    lastSuccessAt: entry.lastSuccessAt
  };
}

function markSyncAttempt(db, at) {
  const entry = ensureSyncTimes(db);
  entry.lastAttemptAt = at;
}

function markSyncSuccess(db, at) {
  const entry = ensureSyncTimes(db);
  entry.lastAttemptAt = at;
  entry.lastSuccessAt = at;
}

function persistAttemptIfDue(db, { now, prevState, markDirty }) {
  const persistedAt = prevState?.last_attempt_at != null ? Number(prevState.last_attempt_at) : null;
  if (persistedAt !== null && now - persistedAt < SYNC_TIME_PERSIST_THROTTLE_MS) {
    return false;
  }
  db.prepare(`
    UPDATE code_sync_state
    SET last_attempt_at = ?, last_ok_at = ?
    WHERE id = 1
  `).run(now, now);
  safeMarkDirty(markDirty, 'code_sync_state');
  return true;
}

function readSyncState(db) {
  return db.prepare(
    'SELECT id, etag, payload_hash, last_ok_at, last_attempt_at, stale, last_error FROM code_sync_state WHERE id = 1'
  ).get() || null;
}

function recordSyncSuccessState(db, { etag, payloadHash, now, lastError = null }) {
  db.prepare(`
    INSERT INTO code_sync_state (id, etag, payload_hash, last_ok_at, last_attempt_at, stale, last_error)
    VALUES (1, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(id) DO UPDATE SET
      etag = COALESCE(excluded.etag, code_sync_state.etag),
      payload_hash = COALESCE(excluded.payload_hash, code_sync_state.payload_hash),
      last_ok_at = excluded.last_ok_at,
      last_attempt_at = excluded.last_attempt_at,
      stale = 0,
      last_error = excluded.last_error
  `).run(etag ?? null, payloadHash ?? null, now, now, lastError);
}

function optSame(a, b) {
  return (a ?? null) === (b ?? null);
}

function needsSyncStateWrite(prevState, { etag, payloadHash, lastError }) {
  if (!prevState) return true;
  if (Number(prevState.stale || 0) !== 0) return true;
  if ((prevState.last_error ?? null) !== (lastError ?? null)) return true;
  // Match recordSyncSuccessState COALESCE semantics: a missing new value keeps the stored one.
  if ((prevState.etag ?? null) !== (etag ?? prevState.etag ?? null)) return true;
  if ((prevState.payload_hash ?? null) !== (payloadHash ?? prevState.payload_hash ?? null)) return true;
  return false;
}

function recordSyncFailureState(db, { now, error }) {
  db.prepare(`
    INSERT INTO code_sync_state (id, last_attempt_at, stale, last_error)
    VALUES (1, ?, 1, ?)
    ON CONFLICT(id) DO UPDATE SET
      last_attempt_at = excluded.last_attempt_at,
      stale = 1,
      last_error = excluded.last_error
  `).run(now, String(error || 'Sync failed').slice(0, 500));
}

const MAX_CODES_BODY_CHARS = 2 * 1024 * 1024;
export const MAX_CODES_ENTRIES = 10000;

// Reads a response body under the same deadline, stopping as soon as the
// size cap is passed instead of buffering an unbounded body first.
async function readBodyCapped(response) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > MAX_CODES_BODY_CHARS) {
    throw new Error('Codes response is too large');
  }
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const dec = new TextDecoder();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      if (text.length > MAX_CODES_BODY_CHARS) {
        try { await reader.cancel(); } catch {}
        throw new Error('Codes response is too large');
      }
    }
    text += dec.decode();
    return text;
  }
  const body = await response.text();
  if (body.length > MAX_CODES_BODY_CHARS) throw new Error('Codes response is too large');
  return body;
}

async function fetchCodesWithTimeout({ fetchImpl, url, headers, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Timeout after ${timeoutMs}ms`));
  }, timeoutMs);
  timer.unref?.();
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: controller.signal
    });
    // Read here, while the timer is still running, so a slow-drip body is
    // covered by the same timeout as the headers.
    const body = response.status === 200 ? await readBodyCapped(response) : '';
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}

let _inFlightSync = null;

async function executeSync(options = {}) {
  const db = options.db || memoryDb;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const bus = options.bus || eventBus;
  const markDirty = options.markDirty === undefined ? markTableDirty : options.markDirty;
  const nowFn = options.nowFn || Date.now;
  const sleepFn = options.sleepFn || defaultSleep;
  const retryDelaysMs = Array.isArray(options.retryDelaysMs) ? options.retryDelaysMs : DEFAULT_RETRY_DELAYS_MS;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : CODES_FETCH_TIMEOUT_MS;
  const url = options.apiUrl || getCodesApiUrl();
  const userAgent = options.userAgent || getCodesUserAgent();
  const skipEtag = Boolean(options.skipEtag);

  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch implementation is not available');
  }

  const prevState = readSyncState(db);
  const headers = {
    'User-Agent': userAgent,
    'Accept': 'application/json'
  };
  if (prevState?.etag && !skipEtag) {
    headers['If-None-Match'] = prevState.etag;
  }

  let lastError = null;
  const maxAttempts = retryDelaysMs.length + 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const attemptAt = nowFn();
    try {
      const { response, body: rawText } = await fetchCodesWithTimeout({ fetchImpl, url, headers, timeoutMs });

      if (response.status === 304) {
        // 304 means payload is unchanged; only rewrite state when it actually
        // needs repair (missing row, stale flag, or prior error).
        markSyncSuccess(db, attemptAt);
        if (needsSyncStateWrite(prevState, {
          etag: prevState?.etag ?? null,
          payloadHash: prevState?.payload_hash ?? null,
          lastError: null
        })) {
          recordSyncSuccessState(db, { etag: null, payloadHash: null, now: attemptAt, lastError: null });
          safeMarkDirty(markDirty, 'code_sync_state');
        } else {
          persistAttemptIfDue(db, { now: attemptAt, prevState, markDirty });
        }
        return {
          ok: true,
          notModified: true,
          maintenance: false,
          stale: false,
          added: 0,
          expired: 0,
          removed: 0,
          updatedAt: prevState?.last_ok_at ? new Date(prevState.last_ok_at).toISOString() : new Date(attemptAt).toISOString()
        };
      }

      if (response.status !== 200) {
        throw new Error(`HTTP ${response.status}`);
      }

      let payload;
      try {
        payload = JSON.parse(rawText);
      } catch {
        throw new Error('Malformed JSON response');
      }

      const parsed = validateCodesPayload(payload);
      if (!parsed.valid) {
        throw new Error(parsed.reason || 'Invalid payload shape');
      }

      if (parsed.maintenance) {
        const maintenanceError = parsed.notice ? `maintenance: ${parsed.notice}` : 'maintenance';
        markSyncSuccess(db, attemptAt);
        if (needsSyncStateWrite(prevState, {
          etag: prevState?.etag ?? null,
          payloadHash: prevState?.payload_hash ?? null,
          lastError: maintenanceError
        })) {
          recordSyncSuccessState(db, {
            etag: null,
            payloadHash: null,
            now: attemptAt,
            lastError: maintenanceError
          });
          safeMarkDirty(markDirty, 'code_sync_state');
        } else {
          persistAttemptIfDue(db, { now: attemptAt, prevState, markDirty });
        }
        return {
          ok: true,
          notModified: false,
          maintenance: true,
          notice: parsed.notice,
          stale: false,
          added: 0,
          expired: 0,
          removed: 0,
          updatedAt: parsed.updatedAt || new Date(attemptAt).toISOString()
        };
      }

      // A list with no codes at all is a fault at the source, not news: taking it
      // at its word would remove every code players can still use.
      if (parsed.activeSet.size === 0 && parsed.expiredSet.size === 0
        && db.prepare("SELECT 1 FROM redeem_codes WHERE status = 'active' LIMIT 1").get()) {
        throw new Error('Source returned an empty code list');
      }

      const responseEtag = response.headers?.get?.('etag') || null;
      const payloadHash = crypto.createHash('sha256').update(rawText).digest('hex');

      const diffResult = db.transaction(() => {
        const existingRows = db.prepare(
          'SELECT code, status, added_at, verified_at, expires_at, expired_at, first_seen_at FROM redeem_codes'
        ).all();
        const existingMap = new Map(existingRows.map((r) => [r.code, r]));

        const upsertStmt = db.prepare(`
          INSERT INTO redeem_codes
            (code, status, added_at, verified_at, expires_at, expired_at, source, first_seen_at, last_synced_at)
          VALUES (?, ?, ?, ?, ?, ?, 'yar.gg', ?, ?)
          ON CONFLICT(code) DO UPDATE SET
            status = excluded.status,
            added_at = COALESCE(excluded.added_at, redeem_codes.added_at),
            verified_at = COALESCE(excluded.verified_at, redeem_codes.verified_at),
            expires_at = excluded.expires_at,
            expired_at = excluded.expired_at,
            last_synced_at = excluded.last_synced_at
        `);
        const markRemovedStmt = db.prepare(
          "UPDATE redeem_codes SET status = 'removed', last_synced_at = ? WHERE code = ?"
        );

        const newCodes = [];

        const newlyExpired = [];
        let added = 0;
        let expiredCount = 0;
        let removedCount = 0;
        let codesChanged = false;

        for (const item of parsed.active) {
          const prev = existingMap.get(item.code);
          const firstSeenAt = prev ? Number(prev.first_seen_at) : attemptAt;
          const next = {
            status: 'active',
            added_at: item.addedAt ?? (prev ? prev.added_at : null),
            verified_at: item.verifiedAt ?? (prev ? prev.verified_at : null),
            expires_at: item.expiresAt ?? null,
            expired_at: null
          };
          const changed = !prev
            || prev.status !== next.status
            || !optSame(prev.added_at, next.added_at)
            || !optSame(prev.verified_at, next.verified_at)
            || !optSame(prev.expires_at, next.expires_at)
            || !optSame(prev.expired_at, next.expired_at);
          if (changed) {
            upsertStmt.run(
              item.code,
              next.status,
              next.added_at,
              next.verified_at,
              next.expires_at,
              next.expired_at,
              firstSeenAt,
              attemptAt
            );
            codesChanged = true;
          }
          if (!prev) {
            added++;
            newCodes.push({
              code: item.code,
              addedAt: item.addedAt,
              verifiedAt: item.verifiedAt,
              expiresAt: item.expiresAt,
              firstSeenAt
            });
          }
        }

        for (const item of parsed.expired) {
          const prev = existingMap.get(item.code);
          const firstSeenAt = prev ? Number(prev.first_seen_at) : attemptAt;
          const expiredAt = item.expiredAt || prev?.expired_at || null;
          const next = {
            status: 'expired',
            added_at: item.addedAt ?? (prev ? prev.added_at : null),
            verified_at: item.verifiedAt ?? (prev ? prev.verified_at : null),
            expires_at: item.expiresAt ?? null,
            expired_at: expiredAt
          };
          const changed = !prev
            || prev.status !== next.status
            || !optSame(prev.added_at, next.added_at)
            || !optSame(prev.verified_at, next.verified_at)
            || !optSame(prev.expires_at, next.expires_at)
            || !optSame(prev.expired_at, next.expired_at);
          if (changed) {
            upsertStmt.run(
              item.code,
              next.status,
              next.added_at,
              next.verified_at,
              next.expires_at,
              next.expired_at,
              firstSeenAt,
              attemptAt
            );
            codesChanged = true;
          }
          if (prev && prev.status === 'active') {
            expiredCount++;
            newlyExpired.push({ code: item.code });
          }
        }

        for (const prev of existingRows) {
          if (!parsed.activeSet.has(prev.code) && !parsed.expiredSet.has(prev.code)) {
            if (prev.status !== 'removed') {
              markRemovedStmt.run(attemptAt, prev.code);
              removedCount++;
              codesChanged = true;
            }
          }
        }

        const stateChanged = needsSyncStateWrite(prevState, {
          etag: responseEtag,
          payloadHash,
          lastError: null
        });
        if (stateChanged) {
          recordSyncSuccessState(db, {
            etag: responseEtag,
            payloadHash,
            now: attemptAt,
            lastError: null
          });
        }

        return { newCodes, newlyExpired, added, expiredCount, removedCount, codesChanged, stateChanged };
      })();

      if (!diffResult.stateChanged) {
        persistAttemptIfDue(db, { now: attemptAt, prevState, markDirty });
      }
      markSyncSuccess(db, attemptAt);

      if (diffResult.codesChanged) safeMarkDirty(markDirty, 'redeem_codes');
      if (diffResult.stateChanged) safeMarkDirty(markDirty, 'code_sync_state');

      const updatedAt = parsed.updatedAt || new Date(attemptAt).toISOString();
      if (diffResult.newlyExpired.length > 0 && bus && typeof bus.emit === 'function') {
        bus.emit(Events.CODES_EXPIRED, { codes: diffResult.newlyExpired });
      }
      if (diffResult.newCodes.length > 0 && bus && typeof bus.emit === 'function') {
        bus.emit(Events.CODES_NEW, {
          codes: diffResult.newCodes,
          updatedAt
        });
      }

      return {
        ok: true,
        notModified: false,
        maintenance: false,
        stale: false,
        added: diffResult.added,
        expired: diffResult.expiredCount,
        removed: diffResult.removedCount,
        activeCount: parsed.active.length,
        expiredCount: parsed.expired.length,
        updatedAt
      };
    } catch (err) {
      lastError = err;
      if (attempt < retryDelaysMs.length) {
        await sleepFn(retryDelaysMs[attempt]);
      }
    }
  }

  const failedAt = nowFn();
  const errorMsg = String(lastError?.message || lastError || 'Unknown sync error');
  recordSyncFailureState(db, { now: failedAt, error: errorMsg });
  markSyncAttempt(db, failedAt);
  safeMarkDirty(markDirty, 'code_sync_state');

  return {
    ok: false,
    notModified: false,
    maintenance: false,
    stale: true,
    error: errorMsg,
    added: 0,
    expired: 0,
    removed: 0
  };
}

/**
 * Runs a single sync against the codes source. Coalesces concurrent calls on the default DB.
 */
export async function syncCodes(options = {}) {
  if (options.db) {
    return executeSync(options);
  }
  if (_inFlightSync) {
    return _inFlightSync;
  }
  _inFlightSync = executeSync(options).finally(() => {
    _inFlightSync = null;
  });
  return _inFlightSync;
}

let _syncInterval = null;
let _initialSyncTimer = null;

/**
 * Starts the 5-minute background code sync scheduler.
 */
export function startCodeSyncScheduler(options = {}) {
  if (!isCodesEnabled()) {
    return false;
  }
  if (_syncInterval) {
    return true;
  }
  const intervalMs = Number.isFinite(options.intervalMs) ? options.intervalMs : CODES_SYNC_INTERVAL_MS;
  const initialDelayMs = Number.isFinite(options.initialDelayMs) ? options.initialDelayMs : 5000;

  const runTick = async () => {
    if (!isCodesEnabled()) {
      stopCodeSyncScheduler();
      return;
    }
    try {
      const res = await syncCodes(options);
      if (!res.ok) {
        console.warn(`[CodeSync] Sync failed (stale=1): ${res.error}`);
      }
    } catch (err) {
      console.warn('[CodeSync] Unexpected sync error:', err?.message || err);
    }
  };

  _initialSyncTimer = setTimeout(() => {
    _initialSyncTimer = null;
    runTick();
  }, initialDelayMs);
  _initialSyncTimer.unref?.();

  _syncInterval = setInterval(runTick, intervalMs);
  _syncInterval.unref?.();

  console.log(`[CodeSync] Scheduler started (interval=${Math.round(intervalMs / 1000)}s).`);
  return true;
}

export function stopCodeSyncScheduler() {
  if (_initialSyncTimer) {
    clearTimeout(_initialSyncTimer);
    _initialSyncTimer = null;
  }
  if (_syncInterval) {
    clearInterval(_syncInterval);
    _syncInterval = null;
  }
}
