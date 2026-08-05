import Database from 'libsql';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { randomBytes } from 'crypto';
import { encryptApiKey, decryptApiKey, isEncryptionConfigured } from '../utils/crypto.js';
import { logSecurityAlert } from '../utils/clientInstance.js';
import { getDbMode, getMonthlyWriteCount, registerMemoryDb, registerSyncDbs } from './turso.js';
import dotenv from 'dotenv';
import { initializeGuideSchemas } from './guideSchemas.js';
import resourceManager from '../utils/resourceManager.js';
import {
  getUserPersonality as _getUserPersonality,
  saveUserPersonality as _saveUserPersonality,
  getPersonalityTier as _getPersonalityTier,
  incrementPersonalityMessageCount as _incrementPersonalityMessageCount,
  applyPersonalityPatch as _applyPersonalityPatch,
  formatPersonalityForPrompt as _formatPersonalityForPrompt
} from './personalityEngine.js';

dotenv.config();

// Async sleep that does not block the event loop
const asyncSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Synchronous sleep - blocks the event loop but is only used in startup/corruption
// recovery paths where the process is about to exit.
// Atomics.wait is used because Node.js has no true synchronous sleep API
// that doesn't require C++ addons or shell exec. The process exits right after.
function syncSleep(ms) {
  const sab = new SharedArrayBuffer(4);
  const arr = new Int32Array(sab);
  Atomics.wait(arr, 0, 0, ms);
}

// Graceful shutdown on fatal DB corruption — close connections before exit
function fatalDbExit(code = 1) {
  try { db.close(); } catch (_) {}
  console.log('🛑 Fatal database error. Exiting.');
  process.exit(code);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH = path.join(__dirname, 'memory.db');

// Initialize database connection
let dbOptions = { timeout: 5000 };

// Standalone web mode: the dashboard process is a pure HTTP consumer of Turso
// and must NOT hold an embedded replica (two replicas syncing one primary is
// the WalConflict source). Open a plain local file for schema/flag storage;
// all real data access goes through the HTTP helpers in turso.js.
if (process.env.IS_WEB === 'true' && process.env.MOONSTOMPER_STANDALONE_TURSO === 'true') {
  console.log('[SQLite] Web process in Standalone Turso Mode — opening plain local memory.db (no replica, no sync).');
} else if (getDbMode() === 'turso' && process.env.TURSO_MEMORY_DATABASE_URL && process.env.TURSO_MEMORY_AUTH_TOKEN) {
  console.log('[Turso] Initializing memory database with Embedded Replica.');
  dbOptions = {
    syncUrl: process.env.TURSO_MEMORY_DATABASE_URL.replace(/^libsql:\/\//, 'https://').replace(/^wss:\/\//, 'https://'),
    authToken: process.env.TURSO_MEMORY_AUTH_TOKEN
  };
} else {
  console.log('[SQLite] Initializing local-only memory database (or disabled sync).');
}

let rawDb;
let tursoSyncInterval = null;
let flushChatInterval = null;
try {
  rawDb = new Database(DB_PATH, dbOptions);
} catch (e) {
  const isLocalStateError = e.message.includes('local state is incorrect') || e.message.includes('InvalidLocalState') || (e.message.includes('db file exists') && e.message.includes('metadata file does not'));
  if (isLocalStateError) {
    // Stale replica from a previous crash (e.g. missing -info metadata): delete
    // the local files and reopen as a FRESH embedded replica so boot re-syncs
    // from the cloud — instead of silently degrading to a disconnected
    // local-only DB that never receives host data.
    console.warn('[SQLite] Stale local replica detected. Deleting local replica files and reopening as a fresh embedded replica...');
    try { fs.unlinkSync(DB_PATH); } catch (_) {}
    try { fs.unlinkSync(DB_PATH + '-wal'); } catch (_) {}
    try { fs.unlinkSync(DB_PATH + '-shm'); } catch (_) {}
    try { fs.unlinkSync(DB_PATH + '-info'); } catch (_) {}
    try {
      rawDb = new Database(DB_PATH, dbOptions);
      console.log('✅ [SQLite] Fresh embedded replica opened after stale-state recovery.');
    } catch (e2) {
      console.warn('[SQLite] Fresh replica retry failed. Falling back to local SQLite mode...', e2.message);
      try {
        rawDb = new Database(DB_PATH, { timeout: 5000 });
      } catch (e3) {
        console.error('[SQLite] Plain local fallback failed:', e3.message);
        throw e3;
      }
    }
  } else if (e.message.includes('WalConflict') || e.code === 'SQLITE_CORRUPT' || e.message.includes('malformed database schema') || e.message.includes('db file exists')) {
    console.error('CRITICAL DB CORRUPTION ON INIT. MOVING LOCAL MEMORY REPLICA...');
    const ts = Date.now();
    function safeMove(src, dest) {
      if (!fs.existsSync(src)) return;
      for (var attempt = 0; attempt < 5; attempt++) {
        try { fs.renameSync(src, dest); return; } catch (e) {
          if (attempt < 4) { try { syncSleep(1000); } catch(_){}
          }
        }
      }
      try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch(_){}
    }
    safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
    safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
    safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
    safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
    console.log('Local memory replica moved. Forcing restart...');
    fatalDbExit(1);
  } else if (e.message.includes('Connection timed out') || e.message.includes('tcp connect error') || e.message.includes('UnexpectedEof') || e.message.includes('Sync(')) {
    console.error(`[Turso] Memory DB Network Error during init: ${e.message}. Restarting to retry...`);
    fatalDbExit(1);
  } else {
    throw e;
  }
}
export async function initMemoryDb() {
  if (dbOptions.syncUrl) {
    if (process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== 'true' && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== true) {
      console.log('[Turso] Syncing embedded replica for the first time...');
    const initialSyncStart = Date.now();
    try {
      rawDb.sync();
      console.log('[Turso] Embedded replica synchronized. (' + (Date.now() - initialSyncStart) + 'ms)');
    } catch (e) {
      if (e.message.includes('WalConflict')) {
        console.warn('[Turso] WalConflict on initial sync - clearing WAL and retrying...');
        try {
          rawDb.pragma('wal_checkpoint(TRUNCATE)');
        } catch(_){}
        try {
          rawDb.sync();
          console.log('[Turso] Re-synced after WAL checkpoint.');
        } catch (e2) {
          console.warn('[Turso] Re-sync also failed (will use local data):', e2.message);
        }
      } else {
        console.warn('[Turso] Initial sync failed:', e.message);
      }
    }
    }
  }

  // Initialize schemas
  let retryCount = 3;
  while (retryCount > 0) {
    try {
      initializeMemorySchemas();
      break;
    } catch (e) {
      if (e.code === 'SQLITE_BUSY' || e.message.includes('database is locked') || e.message.includes('wal_insert_begin failed')) {
        console.warn(`[SQLite] Database busy during memory schema init, retrying... (${retryCount} left)`);
        retryCount--;
        if (retryCount === 0) {
          console.warn(`[SQLite] Gave up waiting for schema init lock. Assuming other process completed it.`);
          break;
        }
        try { syncSleep(2000); } catch(_){}
      } else if (e.message.includes('Connection timed out') || e.message.includes('tcp connect error')) {
        console.warn(`[Turso] Connection timed out during schema init (${retryCount} retries left). Retrying...`);
        retryCount--;
        if (retryCount === 0) {
          console.error(`[Turso] Giving up on remote connection after multiple retries. Restarting to retry...`);
          try { db.close(); } catch(_){}
          fatalDbExit(1);
        }
        try { syncSleep(5000); } catch(_){}
      } else if (e.message.includes('local state is incorrect') || (e.message.includes('db file exists') && e.message.includes('metadata file does not'))) {
        console.warn('[SQLite] Stale local state during schema init. Deleting local db files and continuing...');
        try { db.close(); } catch(_){}
        try { fs.unlinkSync(DB_PATH); } catch (_) {}
        try { fs.unlinkSync(DB_PATH + '-wal'); } catch (_) {}
        try { fs.unlinkSync(DB_PATH + '-shm'); } catch (_) {}
        try { fs.unlinkSync(DB_PATH + '-info'); } catch (_) {}
        fatalDbExit(1);
      } else if (e.message.includes('WalConflict') || e.code === 'SQLITE_CORRUPT' || e.message.includes('malformed database schema')) {
        console.error('CRITICAL DB CORRUPTION DETECTED. MOVING LOCAL MEMORY REPLICA...');
        try { db.close(); } catch(err){}

        function safeMove(src, dest) {
          if (!fs.existsSync(src)) return;
          for (var attempt = 0; attempt < 5; attempt++) {
            try { fs.renameSync(src, dest); return; } catch (e) {
              if (attempt < 4) {
                try { syncSleep(1000); } catch(_){}
              }
            }
          }
          try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch(_){}
        }

        const ts = Date.now();
        safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
        safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
        safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
        safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
        console.log('Local memory replica moved. Forcing restart to re-sync from cloud...');
        fatalDbExit(1);
      } else {
        throw e;
      }
    }
  }
}

// Enable performance optimizations — wrapped in try/catch because embedded
// replicas require network connectivity for pragma calls; non-fatal if unavailable.
try { rawDb.pragma('busy_timeout = 5000'); } catch (_) {}
try { rawDb.pragma('foreign_keys = ON'); } catch (_) {}

// Register rawDb with turso.js so syncDatabases() can call rawDb.sync() directly
try { registerSyncDbs(rawDb, null); } catch (_) {}

// Check if an error is a transient Turso stream/replication/network error
function isTransientStreamError(err) {
  if (!err) return false;
  const msg = (typeof err === 'string' ? err : (err.message || String(err))).toLowerCase();
  if (msg.includes('duplicate column') || msg.includes('already exists')) {
    return false;
  }
  return msg.includes('stream not found') ||
         msg.includes('hrana') ||
         msg.includes('connectionreset') ||
         msg.includes('connection reset') ||
         msg.includes('dns error') ||
         msg.includes('no such host is known') ||
         msg.includes('httpdispatch') ||
         msg.includes('connecterror') ||
         msg.includes('hyper::error') ||
         msg.includes('connect timeout error') ||
         msg.includes('connecttimeout') ||
         msg.includes('etimedout') ||
         msg.includes('enotfound') ||
         msg.includes('econnreset') ||
         msg.includes('econnrefused') ||
         msg.includes('epipe') ||
         msg.includes('broken pipe') ||
         msg.includes('connection timed out') ||
         msg.includes('tcp connect error') ||
         msg.includes('unexpectedeof') ||
         msg.includes('fetch failed') ||
         msg.includes('network timeout') ||
         msg.includes('failed to fetch') ||
         msg.includes('10054') ||
         msg.includes('11001');
}

function isRetryableDbError(e) {
  if (!e) return false;
  const msg = e.message || '';
  return (
    e.code === 'SQLITE_BUSY' ||
    e.code === 'SQLITE_BUSY_RECOVERY' ||
    e.code === 'SQLITE_LOCKED' ||
    e.code === 'SQLITE_CORRUPT' ||
    e.Code === 'SQLITE_CORRUPT' ||
    msg.includes('database is locked') ||
    msg.includes('disk image is malformed') ||
    msg.includes('WalConflict') ||
    msg.includes('wal_insert_begin failed')
  );
}

function executeWithRetry(origFn, thisArg, args, maxRetries = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return origFn.apply(thisArg, args);
    } catch (e) {
      lastErr = e;
      if (isRetryableDbError(e) && attempt < maxRetries) {
        console.warn(`[SQLite/Turso Memory DB] Retryable query error on attempt ${attempt}/${maxRetries} (${e.message}). Retrying...`);
        if (dbOptions && dbOptions.syncUrl) {
          try { (rawDb || db).sync(); } catch (_) {}
        }
        syncSleep(100 * attempt);
        continue;
      }
      break;
    }
  }
  handleRuntimeDbError(lastErr);
  throw lastErr;
}

function handleRuntimeDbError(e) {
  if (!e) return;
  const msg = e.message || '';

  // Transient stream errors (replication stream expired, network issues) — re-sync on next interval
  if (isTransientStreamError(msg)) {
    console.warn(`[Turso] Transient stream/network error during runtime (${msg}). Will re-sync on next interval.`);
    return;
  }

  const isWalConflict = msg.includes('WalConflict');
  const isHardCorrupt = e.code === 'SQLITE_CORRUPT' || e.Code === 'SQLITE_CORRUPT' || isHardCorruptionError(msg);

  // WalConflict is transient (concurrent replica writers / stale WAL base).
  // Recover in place via WAL checkpoint + cloud resync instead of treating it
  // as fatal corruption. Escalate to move+restart only after a persistent streak.
  if (isWalConflict && !isHardCorrupt) {
    walConflictStreak++;
    console.warn(`[Turso] WalConflict during runtime (${msg}). Recovery attempt ${walConflictStreak}/${WAL_CONFLICT_MAX_STREAK}...`);
    if (attemptWalConflictRecovery()) {
      console.log('✅ [Turso] Memory DB replica recovered after WalConflict (no restart).');
      walConflictStreak = 0;
      return;
    }
    if (walConflictStreak >= WAL_CONFLICT_MAX_STREAK) {
      console.error(`CRITICAL DB CORRUPTION DETECTED DURING RUNTIME (persistent WalConflict after ${WAL_CONFLICT_MAX_STREAK} attempts). MOVING LOCAL MEMORY REPLICA...`);
      try { rawDb.close(); } catch (err) {}
      function safeMove(src, dest) {
        if (!fs.existsSync(src)) return;
        try { fs.renameSync(src, dest); return; } catch (e) {}
        try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch (_) {}
      }
      const ts = Date.now();
      safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
      safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
      safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
      safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
      console.log('Local memory replica moved. Forcing restart to re-sync from cloud...');
      fatalDbExit(1);
    }
    // Non-fatal — the next query/sync interval will retry recovery.
    return;
  }

  // Actual corruption errors — move replica and restart
  if (isHardCorrupt) {
    if (dbOptions && dbOptions.syncUrl) {
      console.warn(`[Turso] DB error encountered (${msg}). Attempting emergency replica resync before purging...`);
      try {
        (rawDb || db).sync();
        console.log('✅ [Turso] Emergency memory DB replica resync succeeded. Recovered without restart.');
        return;
      } catch (syncErr) {
        console.error('[Turso] Emergency memory DB resync failed:', syncErr.message);
      }
    }
    console.error(`CRITICAL DB CORRUPTION DETECTED DURING RUNTIME (${msg}). MOVING LOCAL MEMORY REPLICA...`);
    try { rawDb.close(); } catch(err){}
    function safeMove(src, dest) {
      if (!fs.existsSync(src)) return;
      try { fs.renameSync(src, dest); return; } catch (e) {}
      try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch(_){}
    }
    const ts = Date.now();
    safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
    safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
    safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
    safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
    console.log('Local memory replica moved. Forcing restart to re-sync from cloud...');
    fatalDbExit(1);
  }
}

function createDbProxy(targetDb) {
  const handler = {
    get(target, prop, receiver) {
      const origMethod = target[prop];
      if (typeof origMethod === 'function') {
        if (prop === 'prepare') {
          return function (...args) {
            return executeWithRetry(function(...pArgs) {
              const stmt = origMethod.apply(target, pArgs);
              return createStmtProxy(stmt);
            }, target, args);
          };
        }
        if (prop === 'exec' || prop === 'pragma' || prop === 'sync') {
          return function (...args) {
            return executeWithRetry(origMethod, target, args);
          };
        }
      }
      return Reflect.get(target, prop, receiver);
    }
  };
  return new Proxy(targetDb, handler);
}

function createStmtProxy(stmt) {
  const handler = {
    get(target, prop, receiver) {
      const origMethod = target[prop];
      if (typeof origMethod === 'function' && (prop === 'get' || prop === 'all' || prop === 'run' || prop === 'iterate')) {
        return function (...args) {
          return executeWithRetry(origMethod, target, args);
        };
      }
      return Reflect.get(target, prop, receiver);
    }
  };
  return new Proxy(stmt, handler);
}

export let db = createDbProxy(rawDb);

// Register the active handle with turso.js so the mode-aware helpers
// (memoryGet/memoryAll/memoryRun) can fall back to the local replica in
// non-standalone mode.
try { registerMemoryDb(db); } catch (_) {}

// ── WalConflict resilience ───────────────────────────────────────────────────
// WalConflict is thrown when the local replica's WAL frame sequence diverges
// from the remote primary — typically because another embedded replica (e.g.
// the host bot) wrote the same primary concurrently, or the local WAL base is
// stale after a crash. It is TRANSIENT, not corruption: the fix is to resync
// from the cloud. Only escalate to move-replica + restart after a persistent
// streak of consecutive failures.
let walConflictStreak = 0;
const WAL_CONFLICT_MAX_STREAK = 3;

function isHardCorruptionError(msg) {
  return (
    msg.includes('disk image is malformed') ||
    msg.includes('database disk image is malformed') ||
    msg.includes('InvalidLocalState') ||
    msg.includes('malformed database schema') ||
    msg.includes('SQLITE_CORRUPT')
  );
}

// Try to recover from a WalConflict in place. Prefer a plain sync first (it
// pushes un-synced local frames to the cloud); only if that still conflicts,
// checkpoint/truncate the local WAL (dropping the conflicting frames — the cloud
// remains the source of truth) and resync. Returns true on success.
function attemptWalConflictRecovery() {
  if (!dbOptions || !dbOptions.syncUrl) return false;
  try {
    (rawDb || db).sync();
    return true;
  } catch (firstErr) {
    console.warn(`[Turso] WalConflict recovery: plain resync failed (${firstErr.message}); falling back to WAL checkpoint + resync...`);
  }
  try { (rawDb || db).pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
  try {
    (rawDb || db).sync();
    return true;
  } catch (secondErr) {
    console.warn(`[Turso] WalConflict recovery: checkpoint + resync also failed (${secondErr.message}).`);
    return false;
  }
}

let lastMemorySyncTime = 0;
let lastMemorySyncStatus = 'never';
let lastMemorySyncError = null;
let lastMemorySyncDurationMs = 0;

export function getMemorySyncStats() {
  return {
    enabled: Boolean(dbOptions && dbOptions.syncUrl),
    lastSyncTime: lastMemorySyncTime,
    lastSyncStatus: lastMemorySyncStatus,
    lastSyncError: lastMemorySyncError,
    lastSyncDurationMs: lastMemorySyncDurationMs
  };
}

export async function syncMemoryDb(force = false) {
  if (!dbOptions.syncUrl || process.env.MOONSTOMPER_DISABLE_AUTO_SYNC === 'true' || process.env.MOONSTOMPER_DISABLE_AUTO_SYNC === true) {
    return { success: false, reason: 'Sync not configured or disabled' };
  }
  const start = Date.now();
  try {
    const writes = getMonthlyWriteCount();
    if (!force && writes >= 9999000) {
      console.warn(`[MemoryDb] Skipping sync, write limit reached (${writes}/10M)`);
      return { success: false, reason: 'Write limit safety buffer reached' };
    }
    db.sync();
    lastMemorySyncTime = Date.now();
    lastMemorySyncDurationMs = lastMemorySyncTime - start;
    lastMemorySyncStatus = 'success';
    lastMemorySyncError = null;
    return { success: true, durationMs: lastMemorySyncDurationMs };
  } catch (e) {
    lastMemorySyncTime = Date.now();
    lastMemorySyncDurationMs = lastMemorySyncTime - start;
    lastMemorySyncStatus = 'error';
    lastMemorySyncError = e.message || String(e);
    if (!isTransientStreamError(e)) {
      console.warn('[Turso] Memory DB sync error:', e.message);
    }
    return { success: false, error: lastMemorySyncError, durationMs: lastMemorySyncDurationMs };
  }
}

export function triggerAsyncTursoSync() {
  if (!dbOptions.syncUrl || process.env.MOONSTOMPER_DISABLE_AUTO_SYNC === 'true' || process.env.MOONSTOMPER_DISABLE_AUTO_SYNC === true) return;
  setTimeout(() => {
    syncMemoryDb().catch(() => null);
  }, 50);
}

if (dbOptions.syncUrl && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== 'true' && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== true) {
  let syncing = false;
  let lastMemoryTransientWarnTime = 0;
  tursoSyncInterval = setInterval(() => {
    if (syncing) return;
    syncing = true;
    try {
      const writes = getMonthlyWriteCount();
      if (writes < 9999000) {
        db.sync();
        // Healthy sync — reset the WalConflict streak so transient conflicts
        // don't accumulate across periods of normal operation.
        if (walConflictStreak > 0) {
          walConflictStreak = 0;
          console.log('[MemoryDb] Sync healthy again — WalConflict streak reset.');
        }
      } else {
        console.warn(`[MemoryDb] Skipping sync, write limit reached (${writes}/10M)`);
      }
    } catch (e) {
      if (isTransientStreamError(e)) {
        const now = Date.now();
        if (now - lastMemoryTransientWarnTime > 5 * 60 * 1000) {
          console.warn('[Turso] Memory DB sync temporarily offline (network/DNS error). Will retry automatically on next interval.');
          lastMemoryTransientWarnTime = now;
        }      } else if (e.message && e.message.includes('WalConflict') && !isHardCorruptionError(e.message) && e.code !== 'SQLITE_CORRUPT' && e.Code !== 'SQLITE_CORRUPT') {
        // Transient concurrent-writer conflict — recover in place and keep the
        // process alive. Only escalate to move+restart after a persistent streak.
        walConflictStreak++;
        console.warn(`[Turso] WalConflict during sync (${e.message}). Recovery attempt ${walConflictStreak}/${WAL_CONFLICT_MAX_STREAK}...`);
        if (attemptWalConflictRecovery()) {
          console.log('✅ [Turso] Memory DB sync recovered after WalConflict (no restart).');
          walConflictStreak = 0;
        } else if (walConflictStreak >= WAL_CONFLICT_MAX_STREAK) {
          console.error('CRITICAL DB SYNC CORRUPTION DETECTED (persistent WalConflict). MOVING LOCAL MEMORY REPLICA...');
          try { db.close(); } catch(err){}
          function safeMove(src, dest) {
            if (!fs.existsSync(src)) return;
            for (var attempt = 0; attempt < 5; attempt++) {
              try { fs.renameSync(src, dest); return; } catch (e) {
                if (attempt < 4) { try { asyncSleep(1000); } catch(_){}
                }
              }
            }
            try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch(_){}
          }
          const ts = Date.now();
          safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
          safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
          safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
          safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
          console.log('Local memory replica moved. Forcing restart to re-sync from cloud...');
          fatalDbExit(1);
        }
      } else if (e.message && (e.message.includes('SQLITE_CORRUPT') || e.code === 'SQLITE_CORRUPT' || e.message.includes('malformed database schema') || e.message.includes('LibsqlError') || e.message.includes('InvalidLocalState') || e.message.includes('db file exists'))) {
        console.error('CRITICAL DB SYNC CORRUPTION DETECTED. MOVING LOCAL MEMORY REPLICA...');
        try { db.close(); } catch(err){}
        function safeMove(src, dest) {
          if (!fs.existsSync(src)) return;
          for (var attempt = 0; attempt < 5; attempt++) {
            try { fs.renameSync(src, dest); return; } catch (e) {
              if (attempt < 4) { try { asyncSleep(1000); } catch(_){}
              }
            }
          }
          try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch(_){}
        }
        const ts = Date.now();
        safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
        safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
        safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
        safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
        console.log('Local memory replica moved. Forcing restart to re-sync from cloud...');
        fatalDbExit(1);
      } else if (e.message && (e.message.includes('SyncNotSupported') || e.message.includes('sync not supported'))) {
        // Running in local-only file mode — remote sync not available, silently stop the interval
        clearInterval(tursoSyncInterval);
      } else {
        console.error('[Turso] Memory DB manual sync error:', e);
      }
    }
    syncing = false;
  }, 10000);
}


// Observer callback for user memory changes
let onMemoryChangeCallback = null;

export function registerMemoryChangeCallback(cb) {
  onMemoryChangeCallback = cb;
}

// ── Memory Pressure Handler ──────────────────────────────────────────────

export function _onMemoryPressure() {
  const before = process.memoryUsage().rss;
  try { flushChatHistory(); } catch (_) {}
  try {
    // Prune expired pending conversations (> 24h stale)
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const stmt = db.prepare('DELETE FROM pending_conversations WHERE created_at <= ?');
    stmt.run(cutoff);
  } catch (_) {}
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
  const after = process.memoryUsage().rss;
  const freedMB = Math.round((before - after) / 1024 / 1024);
  if (freedMB > 0) {
    console.log(`[MemoryDb] Memory pressure handler freed ${freedMB} MB RSS`);
  }
}

export function registerCacheManager() {
  if (resourceManager.on) {
    resourceManager.on('zoneChange', (zone) => {
      if (zone === 'high' || zone === 'emergency') {
        _onMemoryPressure();
      }
    });
  }
}

// --- Write-Behind Cache for Chat History ---
const pendingChatHistory = [];
const channelsToPrune = new Set();

function flushChatHistory() {
  if (pendingChatHistory.length === 0 && channelsToPrune.size === 0) return;
  
  // Clone the pending data before the transaction so we can retry on failure
  const toFlush = pendingChatHistory.slice();
  const toPrune = new Set(channelsToPrune);
  
  try {
    db.transaction(() => {
      if (toFlush.length > 0) {
        const insertStmt = db.prepare(`
          INSERT INTO chat_history (channel_id, user_id, username, role, content, timestamp, model_used, category)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const msg of toFlush) {
          insertStmt.run(msg.channelId, msg.userId, msg.username, msg.role, msg.content, msg.timestamp, msg.modelUsed, msg.category);
        }
      }

      if (toPrune.size > 0) {
        for (const channelId of toPrune) {
          const countStmt = db.prepare('SELECT COUNT(*) as count FROM chat_history WHERE channel_id = ?');
          const result = countStmt.get(channelId);
          
          if (result && result.count > 30) {
            const pruneStmt = db.prepare(`
              DELETE FROM chat_history 
              WHERE id IN (
                SELECT id FROM chat_history 
                WHERE channel_id = ? 
                ORDER BY id ASC 
                LIMIT ?
              )
            `);
            pruneStmt.run(channelId, result.count - 30);
          }
        }
      }
    })();
    // Only clear after transaction succeeds
    pendingChatHistory.length = 0;
    channelsToPrune.clear();
  } catch (e) {
    if (e.code !== 'SQLITE_BUSY' && !e.message.includes('database is locked')) {
      console.error('[MemoryDB] flushChatHistory error:', e);
    }
  }
}

// Flush every 60 seconds
flushChatInterval = setInterval(flushChatHistory, 60 * 1000);
// Signal handlers removed — bot.js handles shutdown and calls flushChatHistory via closeDb
// ------------------------------------------

function ensureDbReady() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      db.exec('SELECT 1');
      return;
    } catch (err) {
      if (err.message.includes('InvalidParserState')) {
        console.warn(`[MemoryDb] DB in invalid parser state (attempt ${attempt + 1}/3). Syncing...`);
        try {
          const writes = getMonthlyWriteCount();
          if (writes < 9999000) {
            db.sync();
            console.log('[MemoryDb] Sync succeeded.');
          } else {
            console.warn(`[MemoryDb] Skipping sync, write limit reached (${writes}/10M)`);
          }
          continue;
        } catch (syncErr) {
          console.warn('[MemoryDb] Sync failed:', syncErr.message);
          if (attempt < 2) syncSleep(1000);
        }
      } else {
        throw err;
      }
    }
  }
  console.warn('[MemoryDb] Could not initialize parser after 3 attempts. Deleting replica and starting fresh...');
  try { db.close(); } catch (_) {}
  try { fs.unlinkSync(DB_PATH); } catch (_) {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch (_) {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch (_) {}
  try { fs.unlinkSync(DB_PATH + '-info'); } catch (_) {}
  try {
    rawDb = new Database(DB_PATH, dbOptions);
    db = rawDb;
    const writes = getMonthlyWriteCount();
    if (writes < 9999000) {
      db.sync();
    }
  } catch (e) {
    console.error('[MemoryDb] Failed to re-create database after cleanup:', e.message);
    fatalDbExit(1);
  }
}

export function initializeMemorySchemas() {
  ensureDbReady();

  const schemaSql = `
    CREATE TABLE IF NOT EXISTS user_personality (
      user_id TEXT PRIMARY KEY,
      personality_data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      model_used TEXT,
      category TEXT
    );

    CREATE TABLE IF NOT EXISTS user_memories (
      user_id TEXT PRIMARY KEY,
      facts TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS server_memories (
      guild_id TEXT PRIMARY KEY,
      facts TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      profile_data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_config (
      guild_id TEXT PRIMARY KEY,
      config_data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS welcome_dm_sent (
      user_id TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS key_prompt_sent (
      user_id TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_key_prompt_sent (
      guild_id TEXT PRIMARY KEY,
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_approval (
      guild_id TEXT PRIMARY KEY,
      guild_name TEXT NOT NULL,
      status TEXT NOT NULL,
      approved_by TEXT,
      modules TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_history_channel_time ON chat_history (channel_id, timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_profiles_game_username ON profiles (json_extract(profile_data, '$.game_username'));
    CREATE INDEX IF NOT EXISTS idx_profiles_sect ON profiles (json_extract(profile_data, '$.sect'));
    CREATE INDEX IF NOT EXISTS idx_profiles_vacation ON profiles (json_extract(profile_data, '$.vacation.on_vacation'));

    CREATE TABLE IF NOT EXISTS contributed_keys (
      key_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      owner_username TEXT NOT NULL,
      api_key TEXT NOT NULL,
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      requests_helped INTEGER DEFAULT 0,
      added_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_stats (
      stat_key TEXT PRIMARY KEY,
      stat_value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_performance (
      model_name TEXT,
      category TEXT,
      score REAL DEFAULT 1.0,
      requests_served INTEGER DEFAULT 0,
      PRIMARY KEY (model_name, category)
    );

    CREATE TABLE IF NOT EXISTS channel_summaries (
      channel_id TEXT PRIMARY KEY,
      summary TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS image_descriptions (
      image_key TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_conversations (
      channel_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS command_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      command_name TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      guild_id TEXT,
      execution_time INTEGER NOT NULL,
      success INTEGER NOT NULL,
      error_message TEXT,
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guide_pages (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      content TEXT NOT NULL,
      content_blocks TEXT,
      page_type TEXT DEFAULT 'standard',
      tags TEXT DEFAULT '',
      game_version TEXT DEFAULT '',
      summary TEXT DEFAULT '',
      metadata TEXT,
      version INTEGER DEFAULT 1,
      sort_order INTEGER DEFAULT 0,
      is_pinned INTEGER DEFAULT 0,
      status TEXT DEFAULT 'published',
      locked INTEGER DEFAULT 0,
      needs_update INTEGER DEFAULT 0,
      last_verified_at INTEGER,
      last_verified_by TEXT,
      patch_version TEXT DEFAULT '',
      created_by TEXT,
      created_by_name TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guide_changes (
      id TEXT PRIMARY KEY,
      guide_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      old_content TEXT,
      new_content TEXT,
      new_content_blocks TEXT,
      new_title TEXT,
      new_category TEXT,
      new_tags TEXT,
      new_game_version TEXT,
      new_summary TEXT,
      change_reason TEXT,
      status TEXT NOT NULL,
      reviewed_by TEXT,
      reviewed_at INTEGER,
      moderator_notes TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guide_versions (
      id TEXT PRIMARY KEY,
      guide_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      snapshot TEXT NOT NULL,
      snapshot_blocks TEXT,
      changed_by TEXT NOT NULL,
      changed_by_id TEXT DEFAULT '',
      approved_by TEXT,
      reason TEXT,
      game_version TEXT DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guide_contributors (
      user_id TEXT NOT NULL,
      page_id TEXT NOT NULL,
      approved_changes INTEGER DEFAULT 0,
      rejected_changes INTEGER DEFAULT 0,
      total_edits INTEGER DEFAULT 0,
      last_edit_time INTEGER,
      PRIMARY KEY (user_id, page_id)
    );

    CREATE TABLE IF NOT EXISTS wiki_categories (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      icon TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      created_by TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_comments (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      content TEXT NOT NULL,
      parent_id TEXT,
      type TEXT DEFAULT 'comment',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (page_id) REFERENCES guide_pages(id)
    );

    CREATE TABLE IF NOT EXISTS wiki_page_locks (
      page_id TEXT PRIMARY KEY,
      locked_by TEXT NOT NULL,
      locked_at INTEGER NOT NULL,
      reason TEXT DEFAULT '',
      FOREIGN KEY (page_id) REFERENCES guide_pages(id)
    );

    CREATE TABLE IF NOT EXISTS wiki_user_roles (
      user_id TEXT NOT NULL,
      wiki_role TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      granted_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, wiki_role)
    );

    CREATE TABLE IF NOT EXISTS wiki_media (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      url TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      uploaded_by TEXT NOT NULL,
      alt_text TEXT DEFAULT '',
      storage TEXT DEFAULT 'disk',
      data TEXT,
      width INTEGER,
      height INTEGER,
      duration_ms INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_page_reactions (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      reaction TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(page_id, user_id, reaction),
      FOREIGN KEY (page_id) REFERENCES guide_pages(id)
    );

    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      title TEXT NOT NULL,
      description TEXT,
      timestamp INTEGER NOT NULL,
      template_id TEXT,
      leader_id TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      created_at INTEGER NOT NULL,
      banner_url TEXT,
      start_time INTEGER,
      end_time INTEGER,
      reg_open_time INTEGER,
      reg_close_time INTEGER,
      max_participants INTEGER DEFAULT 0,
      allow_waitlist INTEGER DEFAULT 1,
      require_approval INTEGER DEFAULT 0,
      auto_role_id TEXT,
      auto_channel_type TEXT DEFAULT 'none',
      custom_messages_json TEXT,
      embed_color TEXT DEFAULT '#5865F2',
      recurrence_type TEXT DEFAULT 'none',
      recurrence_days TEXT DEFAULT '[]',
      recurrence_weeks INTEGER DEFAULT 0,
      ping_everyone INTEGER DEFAULT 0,
      channel_config TEXT,
      dm_15min_sent INTEGER DEFAULT 0,
      announcement_9hr_sent INTEGER DEFAULT 0,
      event_started_sent INTEGER DEFAULT 0,
      temp_text_channel_id TEXT,
      temp_voice_channel_id TEXT,
      event_type TEXT DEFAULT 'standard',
      reward TEXT,
      winner_count INTEGER DEFAULT 1,
      tournament_format TEXT DEFAULT '1v1',
      winners_json TEXT DEFAULT '[]',
      podium_json TEXT DEFAULT '{}',
      series_id TEXT,
      bracket_seed TEXT,
      updated_at INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS tournament_judges (
      event_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      assigned_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (event_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS tournament_matches (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      match_number INTEGER NOT NULL,
      round INTEGER DEFAULT 1,
      player_ids_json TEXT NOT NULL,
      winner_id TEXT,
      status TEXT DEFAULT 'pending',
      declared_by TEXT,
      created_at INTEGER NOT NULL
    );

    -- One row per (event, round) that has been generated. The PRIMARY KEY is the
    -- cross-process lock on round advancement: the bot and the dashboard are
    -- separate processes, so an in-memory lock cannot stop them both generating
    -- the same round after two near-simultaneous winner declarations.
    CREATE TABLE IF NOT EXISTS tournament_round_claims (
      event_id TEXT NOT NULL,
      round INTEGER NOT NULL,
      claimed_by TEXT,
      claimed_at INTEGER NOT NULL,
      PRIMARY KEY (event_id, round)
    );

    CREATE TABLE IF NOT EXISTS event_participants (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      status TEXT NOT NULL,
      role_selected TEXT,
      timestamp INTEGER NOT NULL,
      approval_status TEXT DEFAULT 'approved',
      check_in_time INTEGER,
      team_id TEXT,
      is_healer INTEGER DEFAULT 0,
      role_confirmed INTEGER DEFAULT 0,
      checked_in INTEGER DEFAULT 1,
      FOREIGN KEY (event_id) REFERENCES events(id)
    );

    CREATE TABLE IF NOT EXISTS event_templates (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      roles_json TEXT NOT NULL,
      layout_config TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_settings (
      guild_id TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_stickers (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      name TEXT NOT NULL,
      image_url TEXT NOT NULL,
      storage TEXT DEFAULT 'disk',
      data TEXT,
      mime_type TEXT DEFAULT 'image/png',
      size_bytes INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_custom_fields (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      field_key TEXT NOT NULL,
      label TEXT NOT NULL,
      field_type TEXT NOT NULL,
      options_json TEXT,
      required INTEGER DEFAULT 0,
      validation_rules_json TEXT,
      order_index INTEGER DEFAULT 0,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS event_form_responses (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      field_id TEXT NOT NULL,
      response_value TEXT,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS event_teams (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      team_name TEXT NOT NULL,
      captain_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS event_reminders (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      remind_at INTEGER NOT NULL,
      target_role_id TEXT,
      status TEXT DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_event_participants_event ON event_participants(event_id);
    CREATE INDEX IF NOT EXISTS idx_event_participants_event_user ON event_participants(event_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_events_guild ON events(guild_id);
    CREATE INDEX IF NOT EXISTS idx_events_status_start ON events(status, start_time);
    CREATE INDEX IF NOT EXISTS idx_tournament_matches_event ON tournament_matches(event_id, match_number);
    CREATE INDEX IF NOT EXISTS idx_event_reminders_status_time ON event_reminders(status, remind_at);
    CREATE INDEX IF NOT EXISTS idx_event_custom_fields_event ON event_custom_fields(event_id);
    CREATE INDEX IF NOT EXISTS idx_event_form_responses_event_user ON event_form_responses(event_id, user_id);

    CREATE TABLE IF NOT EXISTS event_guild_roles (
      id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      emoji TEXT,
      color TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_event_roles (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      guild_role_id TEXT,
      name TEXT NOT NULL,
      emoji TEXT,
      max_slots INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_event_guild_roles_guild ON event_guild_roles(guild_id);
    CREATE INDEX IF NOT EXISTS idx_event_event_roles_event ON event_event_roles(event_id);

    CREATE TABLE IF NOT EXISTS discord_users (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL DEFAULT '',
      ign TEXT DEFAULT '',
      avatar_url TEXT DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_discord_users_ign ON discord_users(ign);
  `;
  // Run schema DDL through a plain local-only connection to guarantee tables are
  // created even when Turso remote is unreachable. The embedded replica will pick
  // up the local WAL on next sync automatically.
  let localDb;
  try {
    localDb = new Database(DB_PATH);
  } catch (localErr) {
    console.error('[MemoryDb] CRITICAL: Could not open local DB for schema init:', localErr.message);
    throw localErr;
  }

  const statements = schemaSql.split(';').map(s => s.trim()).filter(s => s.length > 0);
  const alterMigrations = [
    { table: "contributed_keys", col: "tokens_contributed", sql: "ALTER TABLE contributed_keys ADD COLUMN tokens_contributed INTEGER DEFAULT 0" },
    { table: "chat_history", col: "model_used", sql: "ALTER TABLE chat_history ADD COLUMN model_used TEXT" },
    { table: "chat_history", col: "category", sql: "ALTER TABLE chat_history ADD COLUMN category TEXT" },
    { table: "guide_pages", col: "sort_order", sql: "ALTER TABLE guide_pages ADD COLUMN sort_order INTEGER DEFAULT 0" },
    { table: "guide_pages", col: "metadata", sql: "ALTER TABLE guide_pages ADD COLUMN metadata TEXT" },
    { table: "guide_pages", col: "content_blocks", sql: "ALTER TABLE guide_pages ADD COLUMN content_blocks TEXT" },
    { table: "guide_pages", col: "page_type", sql: "ALTER TABLE guide_pages ADD COLUMN page_type TEXT DEFAULT 'standard'" },
    { table: "guide_pages", col: "tags", sql: "ALTER TABLE guide_pages ADD COLUMN tags TEXT DEFAULT ''" },
    { table: "guide_pages", col: "game_version", sql: "ALTER TABLE guide_pages ADD COLUMN game_version TEXT DEFAULT ''" },
    { table: "guide_pages", col: "summary", sql: "ALTER TABLE guide_pages ADD COLUMN summary TEXT DEFAULT ''" },
    { table: "guide_pages", col: "status", sql: "ALTER TABLE guide_pages ADD COLUMN status TEXT DEFAULT 'published'" },
    { table: "guide_pages", col: "locked", sql: "ALTER TABLE guide_pages ADD COLUMN locked INTEGER DEFAULT 0" },
    { table: "guide_pages", col: "needs_update", sql: "ALTER TABLE guide_pages ADD COLUMN needs_update INTEGER DEFAULT 0" },
    { table: "guide_pages", col: "last_verified_at", sql: "ALTER TABLE guide_pages ADD COLUMN last_verified_at INTEGER" },
    { table: "guide_pages", col: "last_verified_by", sql: "ALTER TABLE guide_pages ADD COLUMN last_verified_by TEXT" },
    { table: "guide_pages", col: "patch_version", sql: "ALTER TABLE guide_pages ADD COLUMN patch_version TEXT DEFAULT ''" },
    { table: "guide_pages", col: "created_by", sql: "ALTER TABLE guide_pages ADD COLUMN created_by TEXT" },
    { table: "guide_pages", col: "created_by_name", sql: "ALTER TABLE guide_pages ADD COLUMN created_by_name TEXT" },
    { table: "guide_changes", col: "new_content_blocks", sql: "ALTER TABLE guide_changes ADD COLUMN new_content_blocks TEXT" },
    { table: "guide_changes", col: "reviewed_at", sql: "ALTER TABLE guide_changes ADD COLUMN reviewed_at INTEGER" },
    { table: "guide_changes", col: "moderator_notes", sql: "ALTER TABLE guide_changes ADD COLUMN moderator_notes TEXT" },
    { table: "guide_versions", col: "snapshot_blocks", sql: "ALTER TABLE guide_versions ADD COLUMN snapshot_blocks TEXT" },
    { table: "guide_versions", col: "changed_by_id", sql: "ALTER TABLE guide_versions ADD COLUMN changed_by_id TEXT DEFAULT ''" },
    { table: "guide_versions", col: "game_version", sql: "ALTER TABLE guide_versions ADD COLUMN game_version TEXT DEFAULT ''" },
    { table: "events", col: "banner_url", sql: "ALTER TABLE events ADD COLUMN banner_url TEXT" },
    { table: "events", col: "start_time", sql: "ALTER TABLE events ADD COLUMN start_time INTEGER" },
    { table: "events", col: "end_time", sql: "ALTER TABLE events ADD COLUMN end_time INTEGER" },
    { table: "events", col: "reg_open_time", sql: "ALTER TABLE events ADD COLUMN reg_open_time INTEGER" },
    { table: "events", col: "reg_close_time", sql: "ALTER TABLE events ADD COLUMN reg_close_time INTEGER" },
    { table: "events", col: "max_participants", sql: "ALTER TABLE events ADD COLUMN max_participants INTEGER DEFAULT 0" },
    { table: "events", col: "allow_waitlist", sql: "ALTER TABLE events ADD COLUMN allow_waitlist INTEGER DEFAULT 1" },
    { table: "events", col: "require_approval", sql: "ALTER TABLE events ADD COLUMN require_approval INTEGER DEFAULT 0" },
    { table: "events", col: "auto_role_id", sql: "ALTER TABLE events ADD COLUMN auto_role_id TEXT" },
    { table: "events", col: "auto_channel_type", sql: "ALTER TABLE events ADD COLUMN auto_channel_type TEXT DEFAULT 'none'" },
    { table: "events", col: "custom_messages_json", sql: "ALTER TABLE events ADD COLUMN custom_messages_json TEXT" },
    { table: "events", col: "embed_color", sql: "ALTER TABLE events ADD COLUMN embed_color TEXT DEFAULT '#5865F2'" },
    { table: "events", col: "recurrence_type", sql: "ALTER TABLE events ADD COLUMN recurrence_type TEXT DEFAULT 'none'" },
    { table: "events", col: "recurrence_days", sql: "ALTER TABLE events ADD COLUMN recurrence_days TEXT DEFAULT '[]'" },
    { table: "events", col: "recurrence_weeks", sql: "ALTER TABLE events ADD COLUMN recurrence_weeks INTEGER DEFAULT 0" },
    { table: "events", col: "ping_everyone", sql: "ALTER TABLE events ADD COLUMN ping_everyone INTEGER DEFAULT 0" },
    { table: "events", col: "channel_config", sql: "ALTER TABLE events ADD COLUMN channel_config TEXT" },
    { table: "events", col: "dm_15min_sent", sql: "ALTER TABLE events ADD COLUMN dm_15min_sent INTEGER DEFAULT 0" },
    { table: "events", col: "announcement_9hr_sent", sql: "ALTER TABLE events ADD COLUMN announcement_9hr_sent INTEGER DEFAULT 0" },
    { table: "events", col: "event_started_sent", sql: "ALTER TABLE events ADD COLUMN event_started_sent INTEGER DEFAULT 0" },
    { table: "events", col: "temp_text_channel_id", sql: "ALTER TABLE events ADD COLUMN temp_text_channel_id TEXT" },
    { table: "events", col: "temp_voice_channel_id", sql: "ALTER TABLE events ADD COLUMN temp_voice_channel_id TEXT" },
    { table: "events", col: "event_type", sql: "ALTER TABLE events ADD COLUMN event_type TEXT DEFAULT 'standard'" },
    { table: "events", col: "reward", sql: "ALTER TABLE events ADD COLUMN reward TEXT" },
    { table: "events", col: "winner_count", sql: "ALTER TABLE events ADD COLUMN winner_count INTEGER DEFAULT 1" },
    { table: "events", col: "tournament_format", sql: "ALTER TABLE events ADD COLUMN tournament_format TEXT DEFAULT '1v1'" },
    { table: "events", col: "winners_json", sql: "ALTER TABLE events ADD COLUMN winners_json TEXT DEFAULT '[]'" },
    { table: "events", col: "podium_json", sql: "ALTER TABLE events ADD COLUMN podium_json TEXT DEFAULT '{}'" },
    { table: "events", col: "series_id", sql: "ALTER TABLE events ADD COLUMN series_id TEXT" },
    { table: "events", col: "placement_mode", sql: "ALTER TABLE events ADD COLUMN placement_mode TEXT DEFAULT 'podium_only'" },
    { table: "tournament_matches", col: "updated_at", sql: "ALTER TABLE tournament_matches ADD COLUMN updated_at INTEGER DEFAULT 0" },
    { table: "tournament_matches", col: "cooldown_until", sql: "ALTER TABLE tournament_matches ADD COLUMN cooldown_until INTEGER DEFAULT 0" },
    { table: "tournament_matches", col: "is_placement_match", sql: "ALTER TABLE tournament_matches ADD COLUMN is_placement_match INTEGER DEFAULT 0" },
    { table: "event_participants", col: "approval_status", sql: "ALTER TABLE event_participants ADD COLUMN approval_status TEXT DEFAULT 'approved'" },
    { table: "event_participants", col: "check_in_time", sql: "ALTER TABLE event_participants ADD COLUMN check_in_time INTEGER" },
    { table: "event_participants", col: "team_id", sql: "ALTER TABLE event_participants ADD COLUMN team_id TEXT" },
    { table: "event_participants", col: "is_healer", sql: "ALTER TABLE event_participants ADD COLUMN is_healer INTEGER DEFAULT 0" },
    { table: "event_participants", col: "role_confirmed", sql: "ALTER TABLE event_participants ADD COLUMN role_confirmed INTEGER DEFAULT 0" },
    { table: "event_participants", col: "checked_in", sql: "ALTER TABLE event_participants ADD COLUMN checked_in INTEGER DEFAULT 1" },
    { table: "event_participants", col: "final_placement", sql: "ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0" },
    { table: "discord_users", col: "ign", sql: "ALTER TABLE discord_users ADD COLUMN ign TEXT DEFAULT ''" },
    { table: "discord_users", col: "avatar_url", sql: "ALTER TABLE discord_users ADD COLUMN avatar_url TEXT DEFAULT ''" },
    { table: "custom_stickers", col: "storage", sql: "ALTER TABLE custom_stickers ADD COLUMN storage TEXT DEFAULT 'disk'" },
    { table: "custom_stickers", col: "data", sql: "ALTER TABLE custom_stickers ADD COLUMN data TEXT" },
    { table: "custom_stickers", col: "mime_type", sql: "ALTER TABLE custom_stickers ADD COLUMN mime_type TEXT DEFAULT 'image/png'" },
    { table: "custom_stickers", col: "size_bytes", sql: "ALTER TABLE custom_stickers ADD COLUMN size_bytes INTEGER DEFAULT 0" },
  ];

  try {
    const auditSql = `
      CREATE TABLE IF NOT EXISTS event_role_audit_logs (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        original_role TEXT NOT NULL,
        final_role TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_role_audit_event ON event_role_audit_logs(event_id);
    `;
    localDb.exec(auditSql);
    rawDb.exec(auditSql);

    // Direct schema migration on rawDb & localDb for Placement Phase columns
    try { localDb.exec(`ALTER TABLE events ADD COLUMN placement_mode TEXT DEFAULT 'podium_only'`); } catch (_) {}
    try { rawDb.exec(`ALTER TABLE events ADD COLUMN placement_mode TEXT DEFAULT 'podium_only'`); } catch (_) {}

    try { localDb.exec(`ALTER TABLE tournament_matches ADD COLUMN cooldown_until INTEGER DEFAULT 0`); } catch (_) {}
    try { rawDb.exec(`ALTER TABLE tournament_matches ADD COLUMN cooldown_until INTEGER DEFAULT 0`); } catch (_) {}
    try { localDb.exec(`ALTER TABLE tournament_matches ADD COLUMN is_placement_match INTEGER DEFAULT 0`); } catch (_) {}
    try { rawDb.exec(`ALTER TABLE tournament_matches ADD COLUMN is_placement_match INTEGER DEFAULT 0`); } catch (_) {}

    try { localDb.exec(`ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0`); } catch (_) {}
    try { rawDb.exec(`ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0`); } catch (_) {}

    for (const colName of ['is_healer', 'role_confirmed', 'checked_in']) {
      const defVal = colName === 'checked_in' ? 1 : 0;
      try { localDb.exec(`ALTER TABLE event_participants ADD COLUMN ${colName} INTEGER DEFAULT ${defVal}`); } catch (_) {}
      try { rawDb.exec(`ALTER TABLE event_participants ADD COLUMN ${colName} INTEGER DEFAULT ${defVal}`); } catch (_) {}
    }
  } catch (_) {}

  // Close local-only connection — the embedded replica (db) takes over from here
  try { localDb.close(); } catch (_) {}

  // Run ALTER TABLE migrations through a local-only connection for the same reason.
  let localDb2;
  try {
    localDb2 = new Database(DB_PATH);
    for (const m of alterMigrations) {
      try {
        const info = localDb2.prepare(`PRAGMA table_info(${m.table})`).all();
        const cols = info.map(c => c.name);
        if (!cols.includes(m.col)) {
          localDb2.exec(m.sql);
        }
      } catch (_) {}

      // Also apply schema alterations to active rawDb instance
      try {
        const info = rawDb.prepare(`PRAGMA table_info(${m.table})`).all();
        const cols = info.map(c => c.name);
        if (!cols.includes(m.col)) {
          rawDb.exec(m.sql);
        }
      } catch (_) {}
    }

    // ── guide_contributors composite PK migration (local-only) ─────────────────
    try {
      const contributorInfo = localDb2.prepare('PRAGMA table_info(guide_contributors)').all();
      const hasPageId = contributorInfo.some(c => c.name === 'page_id');
      const pkColumns = contributorInfo.filter(c => c.pk > 0).map(c => c.name);
      if (hasPageId && pkColumns.length === 1 && pkColumns[0] === 'user_id') {
        localDb2.exec('CREATE TABLE IF NOT EXISTS guide_contributors_new (user_id TEXT NOT NULL, page_id TEXT NOT NULL, approved_changes INTEGER DEFAULT 0, rejected_changes INTEGER DEFAULT 0, total_edits INTEGER DEFAULT 0, last_edit_time INTEGER, PRIMARY KEY (user_id, page_id))');
        localDb2.exec("INSERT OR IGNORE INTO guide_contributors_new SELECT user_id, COALESCE(NULLIF(page_id, ''), 'legacy'), approved_changes, COALESCE(rejected_changes, 0), COALESCE(total_edits, 0), last_edit_time FROM guide_contributors");
        localDb2.exec('DROP TABLE IF EXISTS guide_contributors_old');
        localDb2.exec('ALTER TABLE guide_contributors RENAME TO guide_contributors_old');
        localDb2.exec('ALTER TABLE guide_contributors_new RENAME TO guide_contributors');
        localDb2.exec('DROP TABLE IF EXISTS guide_contributors_old');
        console.log('  ✅ guide_contributors migrated to composite primary key');
      }
    } catch (contribErr) {
      console.warn(`⚠️ Could not migrate guide_contributors PK: ${contribErr.message}`);
    }

    // Verify critical tables were actually created
    const CRITICAL_TABLES = ['guild_approval', 'welcome_dm_sent', 'contributed_keys', 'pending_conversations', 'system_stats'];
    const missing = CRITICAL_TABLES.filter(t => !localDb2.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(t));
    if (missing.length > 0) {
      console.error(`❌ [MemoryDb] CRITICAL: Schema init failed — missing tables: ${missing.join(', ')}`);
    } else {
      console.log('✅ [MemoryDb] All critical tables verified in local database.');
    }
  } catch (localErr2) {
    console.error('[MemoryDb] CRITICAL: Local-only migration pass failed:', localErr2.message);
  } finally {
    try { localDb2.close(); } catch (_) {}
  }

  // Also execute schema statements & migrations on primary embedded replica client (db)
  // so remote Turso cloud database creates missing tables (e.g. event_form_responses) and columns.
  for (const stmt of statements) {
    try { db.exec(stmt); } catch (_) {}
  }
  for (const m of alterMigrations) {
    try {
      const info = db.prepare(`PRAGMA table_info(${m.table})`).all();
      const cols = info.map(c => c.name);
      if (!cols.includes(m.col)) {
        db.exec(m.sql);
      }
    } catch (e) {
      // If table info check fails or column is missing, attempt alter safely
      try {
        db.exec(m.sql);
      } catch (alterErr) {
        // Ignore duplicate column errors
      }
    }
  }

  // Migrate legacy model performance scores (≤ 2.0) to percentages (10–100)
  try {
    const tableExists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_performance'").get();
    if (tableExists) {
      const legacyScores = db.prepare('SELECT model_name, category, score FROM model_performance WHERE score <= 2.0').all();
      if (legacyScores.length > 0) {
        console.log(`📦 [Migration] Found ${legacyScores.length} legacy model scores. Migrating to percentages...`);
        const updateStmt = db.prepare('UPDATE model_performance SET score = ? WHERE model_name = ? AND category = ?');
        const transaction = db.transaction(() => {
          for (const row of legacyScores) {
            const newScore = Math.max(10.0, Math.min(100.0, row.score * 80.0));
            updateStmt.run(newScore, row.model_name, row.category);
          }
        });
        transaction();
        console.log("✅ [Migration] Legacy model scores migrated successfully!");
      }
    }
  } catch (err) {
    console.error("❌ [Migration Error] Failed to migrate model performance scores:", err.message);
  }

  // Initialize guide/wiki schema migrations and column verification
  initializeGuideSchemas(db);
}

/**
 * Adds a message to the chat history and caps the history length to 30 messages per channel.
 */
export function addHistoryMessage(channelId, userId, username, role, content, modelUsed = null, category = null) {
  pendingChatHistory.push({
    channelId, userId, username, role, content, timestamp: Date.now(), modelUsed, category
  });
  channelsToPrune.add(channelId);
}

/**
 * Retrieves the recent chat history for a channel, ordered chronologically.
 */
export function getRecentHistory(channelId, limit = 15) {
  const stmt = db.prepare(`
    SELECT user_id, username, role, content, timestamp, model_used 
    FROM chat_history 
    WHERE channel_id = ? 
    ORDER BY id DESC 
    LIMIT ?
  `);
  let rows = stmt.all(channelId, limit);
  rows = rows.reverse();

  // Combine DB history with pending history, deduplicating by content+user
  const pending = pendingChatHistory.filter(m => m.channelId === channelId);
  const dbContentSet = new Set(rows.map(r => `${r.user_id}:${r.content}`));
  const uniquePending = pending.filter(m => !dbContentSet.has(`${m.userId}:${m.content}`));

  const combined = rows.map(r => ({
    user_id: r.user_id,
    username: r.username,
    role: r.role,
    content: r.content,
    timestamp: r.timestamp,
    model_used: r.model_used
  })).concat(uniquePending.map(m => ({
    user_id: m.userId,
    username: m.username,
    role: m.role,
    content: m.content,
    timestamp: m.timestamp,
    model_used: m.modelUsed
  })));

  return combined.slice(-limit);
}

/**
 * Gets long-term facts/memories stored about a specific user.
 */
export function getUserMemory(userId) {
  const stmt = db.prepare('SELECT facts FROM user_memories WHERE user_id = ?');
  const row = stmt.get(userId);
  return row ? row.facts : '';
}

/**
 * Upserts facts/memories stored about a specific user.
 */
export function saveUserMemory(userId, facts) {
  const stmt = db.prepare(`
    INSERT INTO user_memories (user_id, facts, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      facts = excluded.facts,
      updated_at = excluded.updated_at
  `);
  stmt.run(userId, facts, Date.now());

  if (onMemoryChangeCallback) {
    try {
      onMemoryChangeCallback(userId);
    } catch (e) {
      console.error("Error in onMemoryChangeCallback:", e.message);
    }
  }
}

/**
 * Gets long-term facts/memories stored about a specific user as an array.
 * Migrates legacy string format (bullet points) to JSON array format if needed.
 */
export function isNearDuplicate(str1, str2, threshold = 0.7) {
  if (!str1 || !str2) return false;
  const s1 = str1.trim().toLowerCase();
  const s2 = str2.trim().toLowerCase();
  if (s1 === s2) return true;

  // Fast Jaccard similarity on word tokens — O(n+m) instead of O(n*m) Levenshtein
  const words1 = new Set(s1.split(/\s+/).filter(w => w.length > 1));
  const words2 = new Set(s2.split(/\s+/).filter(w => w.length > 1));
  if (words1.size === 0 || words2.size === 0) {
    // Fallback: short strings use simple includes
    return s1.includes(s2) || s2.includes(s1);
  }
  let intersection = 0;
  for (const w of words1) {
    if (words2.has(w)) intersection++;
  }
  const union = words1.size + words2.size - intersection;
  return union > 0 ? (intersection / union) >= threshold : false;
}

/**
 * Helper to clean index numbers and bullet prefix symbols from LLM fact extractions.
 */
export function cleanFact(fact) {
  if (!fact) return '';
  let cleaned = fact.trim();
  // Strip leading bullets/numbers: -, *, •, 1., 2.
  cleaned = cleaned.replace(/^[-*•\s\d.]+\s*/, '').trim();
  // Strip leading bracketed indices: [1], [2], [6]
  cleaned = cleaned.replace(/^\[\d+\]\s*/, '').trim();
  // Strip leading parenthesized indices: (1), (2)
  cleaned = cleaned.replace(/^\(\d+\)\s*/, '').trim();
  // Strip leading bullets/numbers again in case they were nested
  cleaned = cleaned.replace(/^[-*•\s\d.]+\s*/, '').trim();
  return cleaned;
}

/**
 * Helper to parse a fact line and extract its importance score if present.
 * Format: "[score] fact description" or just "fact description"
 */
export function parseFactLine(line) {
  if (!line) return { text: '', importance: 5 };
  
  // Try to match [importance] at the beginning, ignoring leading bullets
  const match = line.match(/^[-*•\s\d.]*\[(\d+)\]\s*(.*)$/);
  if (match) {
    const importance = Math.max(1, Math.min(10, parseInt(match[1], 10)));
    return { text: cleanFact(match[2]), importance };
  }
  
  return { text: cleanFact(line), importance: 5 };
}

/**
 * Helper to detect the memory category type for importance decay logic.
 */
export function detectFactType(text, importance = 5) {
  const txt = (text || '').toLowerCase();
  if (txt.startsWith('correction:') || txt.includes('currently') || txt.includes('today') || txt.includes('now') || importance <= 3) {
    return 'temporary';
  }
  if (txt.includes('developer') || txt.includes('owner') || txt.includes('admin') || txt.includes('name is') || importance >= 9) {
    return 'identity';
  }
  if (txt.includes('build') || txt.includes('sect') || txt.includes('weapon') || txt.includes('plays') || txt.includes('uses') || txt.includes('skill')) {
    return 'skill';
  }
  return 'preference';
}

/**
 * Gets long-term facts/memories stored about a specific user as an array of metadata objects.
 */
export function getUserMemoryObjects(userId) {
  const raw = getUserMemory(userId);
  if (!raw) return [];
  
  let list = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      list = parsed;
    }
  } catch (e) {
    // legacy newline-separated string
    const lines = raw.split('\n')
      .map(line => line.trim())
      .filter(line => line.length > 0)
      .map(line => cleanFact(line))
      .filter(line => line.length > 0);
    list = lines;
  }
  
  // Map and migrate legacy string facts to object metadata
  const objects = list.map(item => {
    if (typeof item === 'string') {
      const parsed = parseFactLine(item);
      return {
        text: parsed.text,
        importance: parsed.importance,
        confidence: 0.80,
        usage_count: 1,
        last_used: Date.now(),
        created_at: Date.now(),
        type: detectFactType(parsed.text, parsed.importance)
      };
    }
    // Already an object, self-heal missing fields
    return {
      text: cleanFact(item.text),
      importance: typeof item.importance === 'number' ? Math.max(1, Math.min(10, item.importance)) : 5,
      confidence: typeof item.confidence === 'number' ? item.confidence : 0.80,
      usage_count: typeof item.usage_count === 'number' ? item.usage_count : 1,
      last_used: typeof item.last_used === 'number' ? item.last_used : Date.now(),
      created_at: typeof item.created_at === 'number' ? item.created_at : Date.now(),
      type: item.type && ['identity', 'preference', 'skill', 'temporary'].includes(item.type)
        ? item.type
        : detectFactType(item.text, item.importance || 5)
    };
  }).filter(item => item.text.length > 0);

  // Remove duplicates case-insensitively
  const seen = new Set();
  const uniqueObjects = [];
  for (const obj of objects) {
    const lower = obj.text.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      uniqueObjects.push(obj);
    }
  }

  // Sort by importance descending, then confidence descending
  uniqueObjects.sort((a, b) => {
    if (b.importance !== a.importance) {
      return b.importance - a.importance;
    }
    return b.confidence - a.confidence;
  });

  return uniqueObjects.slice(0, 10); // Max 10 user facts in database pool
}

/**
 * Saves long-term facts/memories stored about a specific user as a JSON array of objects.
 */
export function saveUserMemoryObjects(userId, objectsArray) {
  const jsonStr = JSON.stringify(objectsArray || []);
  saveUserMemory(userId, jsonStr);
}

/**
 * Gets long-term facts/memories stored about a specific user as a simple string array.
 */
export function getUserMemoryList(userId) {
  return getUserMemoryObjects(userId).map(obj => obj.text);
}

/**
 * Saves long-term facts/memories stored about a specific user as a JSON array.
 * Merges with existing objects to preserve confidence/usage metadata.
 */
export function saveUserMemoryList(userId, factsArray) {
  const currentObjects = getUserMemoryObjects(userId);
    
    const uniqueIncoming = [];
    for (const item of (factsArray || [])) {
      let text = '';
      let importance = 5;
      if (typeof item === 'string') {
        const parsed = parseFactLine(item);
        text = parsed.text;
        importance = parsed.importance;
      } else if (item && typeof item === 'object') {
        text = cleanFact(item.text);
        importance = typeof item.importance === 'number' ? item.importance : 5;
      }
      if (!text) continue;
      
      text = text.trim();
      const isDup = uniqueIncoming.some(f => f.text.toLowerCase() === text.toLowerCase() || isNearDuplicate(f.text, text));
      if (!isDup) {
        uniqueIncoming.push({ text, importance });
      }
    }

    const newObjects = [];
    for (const item of uniqueIncoming) {
      const text = item.text;
      const importance = item.importance;
      
      const existingExact = currentObjects.find(obj => obj.text.trim().toLowerCase() === text.toLowerCase());
      const existingNear = existingExact ? null : currentObjects.find(obj => isNearDuplicate(obj.text, text));
      
      if (existingExact) {
        newObjects.push({
          ...existingExact,
          importance: importance
        });
      } else if (existingNear) {
        console.log(`🧠 [Memory] Fact "${text}" is a near-duplicate of "${existingNear.text}". Retaining existing.`);
        newObjects.push(existingNear);
      } else {
        newObjects.push({
          text: text,
          importance: importance,
          confidence: 0.80,
          usage_count: 1,
          last_used: Date.now(),
          created_at: Date.now()
        });
      }
    }

    const finalObjects = newObjects.slice(0, 5);
    saveUserMemoryObjects(userId, finalObjects);
}

/**
 * Gets formatted list of facts for the LLM system prompt.
 */
export function getUserMemoryFormatted(userId) {
  const list = getUserMemoryList(userId);
  if (list.length === 0) return '';
  return list.map((fact, idx) => `[${idx + 1}] ${fact}`).join('\n');
}

/**
 * Increments usage statistics and confidence of user facts when they are referenced.
 */
export function recordMemoryUsage(userId, usedTexts) {
  if (!usedTexts || usedTexts.length === 0) return;
  const objects = getUserMemoryObjects(userId);
  let changed = false;
  
  for (const obj of objects) {
    const isUsed = usedTexts.some(t => t.toLowerCase() === obj.text.toLowerCase());
    if (isUsed) {
      obj.usage_count = (obj.usage_count || 0) + 1;
      obj.last_used = Date.now();
      obj.confidence = Math.round(Math.min(1.0, (obj.confidence || 0.80) + 0.05) * 100) / 100;
      changed = true;
    }
  }
  
  if (changed) {
    saveUserMemoryObjects(userId, objects);
  }
}

/**
 * Gets raw facts/memories stored about a specific guild/server.
 */
export function getServerMemory(guildId) {
  const stmt = db.prepare('SELECT facts FROM server_memories WHERE guild_id = ?');
  const row = stmt.get(guildId);
  return row ? row.facts : '';
}

/**
 * Upserts raw facts/memories stored about a specific guild/server.
 */
export function saveServerMemory(guildId, facts) {
  const stmt = db.prepare(`
    INSERT INTO server_memories (guild_id, facts, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET
      facts = excluded.facts,
      updated_at = excluded.updated_at
  `);
  stmt.run(guildId, facts, Date.now());
}

/**
 * Gets server-wide facts/memories as a JSON array of metadata objects.
 */
export function getServerMemoryObjects(guildId) {
  const raw = getServerMemory(guildId);
  if (!raw) return [];
  
  let list = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      list = parsed;
    }
  } catch (e) {
    const lines = raw.split('\n')
      .map(line => line.trim())
      .filter(line => line.length > 0)
      .map(line => cleanFact(line))
      .filter(line => line.length > 0);
    list = lines;
  }
  
  const objects = list.map(item => {
    if (typeof item === 'string') {
      const clean = cleanFact(item);
      return {
        text: clean,
        confidence: 0.80,
        usage_count: 1,
        last_used: Date.now(),
        type: detectFactType(clean, 5)
      };
    }
    return {
      text: cleanFact(item.text),
      confidence: typeof item.confidence === 'number' ? item.confidence : 0.80,
      usage_count: typeof item.usage_count === 'number' ? item.usage_count : 1,
      last_used: typeof item.last_used === 'number' ? item.last_used : Date.now(),
      type: item.type && ['identity', 'preference', 'skill', 'temporary'].includes(item.type)
        ? item.type
        : detectFactType(item.text, 5)
    };
  }).filter(item => item.text.length > 0);

  const seen = new Set();
  const uniqueObjects = [];
  for (const obj of objects) {
    const lower = obj.text.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      uniqueObjects.push(obj);
    }
  }

  return uniqueObjects.slice(0, 10); // Max 10 server facts
}

/**
 * Saves server-wide facts/memories as a JSON array of objects.
 */
export function saveServerMemoryObjects(guildId, objectsArray) {
  const jsonStr = JSON.stringify(objectsArray || []);
  saveServerMemory(guildId, jsonStr);
}

/**
 * Gets server-wide facts/memories as a simple string array.
 */
export function getServerMemoryList(guildId) {
  return getServerMemoryObjects(guildId).map(obj => obj.text);
}

/**
 * Saves server-wide facts/memories as a JSON array, merging metadata where possible.
 */
export function saveServerMemoryList(guildId, factsArray) {
  const currentObjects = getServerMemoryObjects(guildId);
    const newObjects = (factsArray || []).map(text => {
      const clean = cleanFact(text);
      if (!clean) return null;
      const existing = currentObjects.find(obj => obj.text.toLowerCase() === clean.toLowerCase());
      if (existing) {
        return existing;
      }
      return {
        text: clean,
        confidence: 0.80,
        usage_count: 1,
        last_used: Date.now()
      };
    }).filter(Boolean);

    saveServerMemoryObjects(guildId, newObjects);
}

/**
 * Gets formatted list of server facts for the LLM system prompt.
 */
export function getServerMemoryFormatted(guildId) {
  const list = getServerMemoryList(guildId);
  if (list.length === 0) return '';
  return list.map((fact, idx) => `[${idx + 1}] ${fact}`).join('\n');
}

/**
 * Increments usage statistics and confidence of server facts when they are referenced.
 */
export function recordServerMemoryUsage(guildId, usedTexts) {
  if (!guildId || guildId === 'DM' || !usedTexts || usedTexts.length === 0) return;
  const objects = getServerMemoryObjects(guildId);
  let changed = false;
  
  for (const obj of objects) {
    const isUsed = usedTexts.some(t => t.toLowerCase() === obj.text.toLowerCase());
    if (isUsed) {
      obj.usage_count = (obj.usage_count || 0) + 1;
      obj.last_used = Date.now();
      obj.confidence = Math.round(Math.min(1.0, (obj.confidence || 0.80) + 0.05) * 100) / 100;
      changed = true;
    }
  }
  
  if (changed) {
    saveServerMemoryObjects(guildId, objects);
  }
}

/**
 * Parses and applies memory updates from LLM.
 * Commands: 
 *   - ADD_USER_FACT: <fact>, UPDATE_USER_FACT: <idx> | <new_fact>, DELETE_USER_FACT: <idx>, CLEAR_USER_FACT
 *   - ADD_SERVER_FACT: <fact>, UPDATE_SERVER_FACT: <idx> | <new_fact>, DELETE_SERVER_FACT: <idx>, CLEAR_SERVER_FACT
 * Supports legacy formats (ADD:, UPDATE:, DELETE:, CLEAR) for compatibility with tests.
 */
export function applyMemoryUpdates(userId, memoryUpdatesText, guildId = null) {
  if (!memoryUpdatesText) return;
  
  let userFacts = getUserMemoryList(userId);
  let serverFacts = (guildId && guildId !== 'DM') ? getServerMemoryList(guildId) : [];
    
    const lines = memoryUpdatesText.split('\n').map(l => l.trim()).filter(Boolean);
    
    let userChanged = false;
    let serverChanged = false;
    
    for (const line of lines) {
      const upperLine = line.toUpperCase();
      
      // Server Facts (only if guildId is valid)
      if (guildId && guildId !== 'DM' && upperLine.startsWith('ADD_SERVER_FACT:')) {
        const fact = cleanFact(line.substring(16));
        const lowerFact = fact.toLowerCase();
        const exists = serverFacts.some(f => f.toLowerCase() === lowerFact);
        if (fact && !exists && serverFacts.length < 10) {
          serverFacts.push(fact);
          serverChanged = true;
        }
      } else if (guildId && guildId !== 'DM' && upperLine.startsWith('UPDATE_SERVER_FACT:')) {
        const parts = line.substring(19).split('|');
        if (parts.length >= 2) {
          const idx = parseInt(parts[0].trim(), 10) - 1;
          const fact = cleanFact(parts.slice(1).join('|'));
          if (idx >= 0 && idx < serverFacts.length && fact) {
            serverFacts[idx] = fact;
            serverChanged = true;
          }
        }
      } else if (guildId && guildId !== 'DM' && upperLine.startsWith('DELETE_SERVER_FACT:')) {
        const idx = parseInt(line.substring(19).trim(), 10) - 1;
        if (idx >= 0 && idx < serverFacts.length) {
          serverFacts.splice(idx, 1);
          serverChanged = true;
        }
      } else if (guildId && guildId !== 'DM' && upperLine === 'CLEAR_SERVER_FACT') {
        serverFacts = [];
        serverChanged = true;
      }
      
      // User Facts (Modern structured tags)
      else if (upperLine.startsWith('ADD_USER_FACT:')) {
        const fact = cleanFact(line.substring(14));
        const lowerFact = fact.toLowerCase();
        const exists = userFacts.some(f => f.toLowerCase() === lowerFact || isNearDuplicate(f, fact));
        if (fact && !exists && userFacts.length < 5) {
          userFacts.push(fact);
          userChanged = true;
        }
      } else if (upperLine.startsWith('UPDATE_USER_FACT:')) {
        const parts = line.substring(17).split('|');
        if (parts.length >= 2) {
          const idx = parseInt(parts[0].trim(), 10) - 1;
          const fact = cleanFact(parts.slice(1).join('|'));
          if (idx >= 0 && idx < userFacts.length && fact) {
            userFacts[idx] = fact;
            userChanged = true;
          }
        }
      } else if (upperLine.startsWith('DELETE_USER_FACT:')) {
        const idx = parseInt(line.substring(17).trim(), 10) - 1;
        if (idx >= 0 && idx < userFacts.length) {
          userFacts.splice(idx, 1);
          userChanged = true;
        }
      } else if (upperLine === 'CLEAR_USER_FACT') {
        userFacts = [];
        userChanged = true;
      }
      
      // Legacy support (ADD:, UPDATE:, DELETE:, CLEAR) mapped to user facts
      else if (upperLine.startsWith('ADD:')) {
        const fact = cleanFact(line.substring(4));
        const lowerFact = fact.toLowerCase();
        const exists = userFacts.some(f => f.toLowerCase() === lowerFact || isNearDuplicate(f, fact));
        if (fact && !exists && userFacts.length < 5) {
          userFacts.push(fact);
          userChanged = true;
        }
      } else if (upperLine.startsWith('UPDATE:')) {
        const parts = line.substring(7).split('|');
        if (parts.length >= 2) {
          const idx = parseInt(parts[0].trim(), 10) - 1;
          const fact = cleanFact(parts.slice(1).join('|'));
          if (idx >= 0 && idx < userFacts.length && fact) {
            userFacts[idx] = fact;
            userChanged = true;
          }
        }
      } else if (upperLine.startsWith('DELETE:')) {
        const idx = parseInt(line.substring(7).trim(), 10) - 1;
        if (idx >= 0 && idx < userFacts.length) {
          userFacts.splice(idx, 1);
          userChanged = true;
        }
      } else if (upperLine === 'CLEAR') {
        userFacts = [];
        userChanged = true;
      }
    }
    
  if (userChanged) {
    saveUserMemoryList(userId, userFacts);
    console.log(`🧠 [Memory System] Updated user facts for ${userId}: ${JSON.stringify(userFacts)}`);
  }
  if (serverChanged && guildId && guildId !== 'DM') {
    saveServerMemoryList(guildId, serverFacts);
    console.log(`🧠 [Memory System] Updated server facts for ${guildId}: ${JSON.stringify(serverFacts)}`);
  }
}

/**
 * Gets the consolidated conversation summary stored for a specific channel.
 */
export function getChannelSummary(channelId) {
  const stmt = db.prepare('SELECT summary FROM channel_summaries WHERE channel_id = ?');
  const row = stmt.get(channelId);
  return row ? row.summary : '';
}

/**
 * Saves/updates the consolidated conversation summary for a channel.
 */
export function saveChannelSummary(channelId, summary) {
  const stmt = db.prepare(`
    INSERT INTO channel_summaries (channel_id, summary, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(channel_id) DO UPDATE SET
      summary = excluded.summary,
      updated_at = excluded.updated_at
  `);
  stmt.run(channelId, summary, Date.now());
}

export function getLastKeyPromptTime(userId) {
  const stmt = db.prepare('SELECT timestamp FROM key_prompt_sent WHERE user_id = ?');
  const row = stmt.get(userId);
  return row ? row.timestamp : 0;
}

export function markKeyPromptSent(userId, timestamp = Date.now()) {
  const stmt = db.prepare(`
    INSERT INTO key_prompt_sent (user_id, timestamp)
    VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET timestamp = excluded.timestamp
  `);
  stmt.run(userId, timestamp);
}

export function getLastGuildKeyPromptTime(guildId) {
  const stmt = db.prepare('SELECT timestamp FROM guild_key_prompt_sent WHERE guild_id = ?');
  const row = stmt.get(guildId);
  return row ? row.timestamp : 0;
}

export function markGuildKeyPromptSent(guildId, timestamp = Date.now()) {
  const stmt = db.prepare(`
    INSERT INTO guild_key_prompt_sent (guild_id, timestamp)
    VALUES (?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET timestamp = excluded.timestamp
  `);
  stmt.run(guildId, timestamp);
}

// --- COMMUNITY API KEY HELPER FUNCTIONS ---

const activeKeysCache = new Map();

export function clearKeysCache() {
  activeKeysCache.clear();
  console.log("🧹 [Key Cache] Decrypted API keys cache cleared.");
}

export function addContributedKey(ownerId, ownerUsername, apiKey, provider = 'groq') {
  // Generate a random 8-char hex string as key ID
  let keyId;
  const countStmt = db.prepare('SELECT COUNT(*) as count FROM contributed_keys WHERE key_id = ?');
  do {
    keyId = randomBytes(4).toString('hex');
  } while (countStmt.get(keyId).count > 0);

  // Encrypt the API key before persisting to SQLite
  const encryptedKey = encryptApiKey(apiKey);

  const insertStmt = db.prepare(`
    INSERT INTO contributed_keys (key_id, owner_id, owner_username, api_key, provider, status, requests_helped, added_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `);
  insertStmt.run(keyId, ownerId, ownerUsername, encryptedKey, provider, 'ACTIVE', Date.now());
  clearKeysCache();
  return keyId;
}

export function getActiveKeys(provider = 'groq') {
  if (activeKeysCache.has(provider)) {
    return activeKeysCache.get(provider);
  }

  if (!isEncryptionConfigured()) {
    console.warn('⚠️ [Security] ENCRYPTION_SECRET is missing or invalid in .env. Skipping contributed keys loading to prevent disabling them.');
    return [];
  }

  const stmt = db.prepare(`
    SELECT key_id, owner_id, owner_username, api_key, provider, requests_helped 
    FROM contributed_keys 
    WHERE status = 'ACTIVE' AND provider = ?
  `);
  const rows = stmt.all(provider);
  const decryptedRows = [];
  for (const row of rows) {
    try {
      const decrypted = decryptApiKey(row.api_key);
      if (decrypted === null) {
        throw new Error('Decryption returned null');
      }
      decryptedRows.push({ ...row, api_key: decrypted });
    } catch (err) {
      console.error(`[Security] Key decryption failed for key ${row.key_id} (owner: ${row.owner_username}):`, err.message);
      // Skip the key for this session, but DO NOT automatically disable it in the database.
      // This prevents a bad/mismatched secret key on a bot instance from permanently disabling keys.
    }
  }
  
  activeKeysCache.set(provider, decryptedRows);
  return decryptedRows;
}

export function getContributorKeys(userId) {
  const stmt = db.prepare(`
    SELECT key_id, owner_id, owner_username, status, requests_helped, added_at, api_key, provider
    FROM contributed_keys
    WHERE owner_id = ?
    ORDER BY added_at DESC
  `);
  const rows = stmt.all(userId);

  if (!isEncryptionConfigured()) {
    return rows.map(row => ({ ...row, api_key: '[ENCRYPTION_SECRET missing or invalid on server]' }));
  }

  return rows.map(row => {
    try {
      const decrypted = decryptApiKey(row.api_key);
      if (decrypted === null) {
        throw new Error('Decryption returned null');
      }
      return { ...row, api_key: decrypted };
    } catch (err) {
      console.error(`[Security] Key decryption failed for contributor key ${row.key_id}:`, err.message);
      // Skip decryption showing failed message, but DO NOT automatically disable it in the database.
      return { ...row, api_key: '[decryption failed]' };
    }
  });
}

export function updateKeyStatus(keyId, userId, newStatus) {
  const stmt = db.prepare(`
    UPDATE contributed_keys
    SET status = ?
    WHERE key_id = ? AND owner_id = ?
  `);
  const result = stmt.run(newStatus, keyId, userId);
  if (result.changes > 0) {
    clearKeysCache();
  }
  return result.changes > 0;
}

export function disableKeyAutomatically(keyId) {
  const stmt = db.prepare(`
    UPDATE contributed_keys
    SET status = 'DISABLED'
    WHERE key_id = ?
  `);
  stmt.run(keyId);
  clearKeysCache();
}

export function deleteKey(keyId, userId) {
  const stmt = db.prepare(`
    DELETE FROM contributed_keys
    WHERE key_id = ? AND owner_id = ?
  `);
  const result = stmt.run(keyId, userId);
  if (result.changes > 0) {
    clearKeysCache();
  }
  return result.changes > 0;
}

export function incrementKeyUsage(keyId) {
  const stmt = db.prepare(`
    UPDATE contributed_keys
    SET requests_helped = requests_helped + 1
    WHERE key_id = ?
  `);
  stmt.run(keyId);
}

export function incrementRequestsServed() {
  // Initialize if not present
  db.prepare(`
    INSERT OR IGNORE INTO system_stats (stat_key, stat_value)
    VALUES ('total_requests_served', '0')
  `).run();

  const stmt = db.prepare(`
    UPDATE system_stats
    SET stat_value = CAST((CAST(stat_value AS INTEGER) + 1) AS TEXT)
    WHERE stat_key = 'total_requests_served'
  `);
  stmt.run();
}

export function getRequestsServedCount() {
  const stmt = db.prepare("SELECT stat_value FROM system_stats WHERE stat_key = 'total_requests_served'");
  const row = stmt.get();
  return row ? parseInt(row.stat_value, 10) : 0;
}

export function incrementDailyModelUsage(model) {
  const dateStr = new Date().toISOString().split('T')[0];
  const statKey = `daily_requests:${model}:${dateStr}`;

  // Initialize if not present
  db.prepare(`
    INSERT OR IGNORE INTO system_stats (stat_key, stat_value)
    VALUES (?, '0')
  `).run(statKey);

  // Increment
  db.prepare(`
    UPDATE system_stats
    SET stat_value = CAST((CAST(stat_value AS INTEGER) + 1) AS TEXT)
    WHERE stat_key = ?
  `).run(statKey);

  // Prune historical daily usage stats from previous days to keep the table clean
  try {
    const pruneStmt = db.prepare(`
      DELETE FROM system_stats
      WHERE stat_key LIKE 'daily_requests:%' AND stat_key NOT LIKE ?
    `);
    pruneStmt.run(`daily_requests:%:${dateStr}`);
  } catch (err) {
    console.error("⚠️ [Daily Stats Pruning Error]:", err.message);
  }
}

export function getDailyModelUsage(model) {
  const dateStr = new Date().toISOString().split('T')[0];
  const statKey = `daily_requests:${model}:${dateStr}`;
  const row = db.prepare("SELECT stat_value FROM system_stats WHERE stat_key = ?").get(statKey);
  return row ? parseInt(row.stat_value, 10) : 0;
}

export function getContributorLeaderboard(limit = 10) {
  // Returns contributors grouped by username/id with total requests helped and total tokens contributed
  const stmt = db.prepare(`
    SELECT owner_id, owner_username, SUM(requests_helped) as total_helped, SUM(tokens_contributed) as total_tokens
    FROM contributed_keys
    GROUP BY owner_id
    ORDER BY total_helped DESC
    LIMIT ?
  `);
  return stmt.all(limit);
}

export function incrementKeyTokens(keyId, tokens) {
  const stmt = db.prepare(`
    UPDATE contributed_keys
    SET tokens_contributed = tokens_contributed + ?
    WHERE key_id = ?
  `);
  stmt.run(tokens, keyId);
}

export function getModelPerformanceScores(category) {
  const stmt = db.prepare(`
    SELECT model_name, score, requests_served 
    FROM model_performance 
    WHERE category = ?
  `);
  return stmt.all(category);
}

export function updateModelScore(modelName, category, delta) {
  const deltaPercent = delta * 100;
  const upsertStmt = db.prepare(`
    INSERT INTO model_performance (model_name, category, score, requests_served)
    VALUES (?, ?, ?, 1)
    ON CONFLICT(model_name, category) DO UPDATE SET
      score = MAX(10.0, MIN(100.0, score + ?)),
      requests_served = requests_served + 1
  `);
  upsertStmt.run(modelName, category, 80.0 + deltaPercent, deltaPercent);
}

export function getModelSkills(modelName) {
  const categories = ['coding', 'roleplay', 'math', 'general'];
  const skills = {};
  for (const cat of categories) {
    const stmt = db.prepare('SELECT score FROM model_performance WHERE model_name = ? AND category = ?');
    const row = stmt.get(modelName, cat);
    skills[cat] = row ? Math.round(row.score) : 80;
  }
  return skills;
}

export function decayModelPerformanceScores() {
  console.log(`📉 [Model Decay] Decaying model performance scores toward baseline of 80.0%...`);
  try {
    const stmt = db.prepare(`
      UPDATE model_performance 
      SET score = MAX(10.0, MIN(100.0, score + (80.0 - score) * 0.05))
    `);
    const result = stmt.run();
    console.log(`📉 [Model Decay] Successfully decayed model scores. Rows affected: ${result.changes}`);
    return result.changes;
  } catch (err) {
    console.error('❌ [Model Decay Error] Failed to decay model performance scores:', err.message);
    return 0;
  }
}


export function getLastAssistantMessage(channelId) {
  const stmt = db.prepare(`
    SELECT model_used, content, category 
    FROM chat_history 
    WHERE channel_id = ? AND role = 'assistant' 
    ORDER BY id DESC 
    LIMIT 1
  `);
  return stmt.get(channelId);
}

export function decayAndPruneMemories() {
  const allUserRows = db.prepare('SELECT user_id FROM user_memories').all();
  let prunedUsersCount = 0;
  let prunedFactsCount = 0;
  
  for (const row of allUserRows) {
    const userId = row.user_id;
    const objects = getUserMemoryObjects(userId);
    const initialLength = objects.length;
    
    // Decay confidence based on elapsed time and importance score
    const decayedObjects = objects.map(obj => {
      const copy = { ...obj };
      const daysUnused = (Date.now() - (copy.last_used || Date.now())) / (1000 * 60 * 60 * 24);
      let decayRatePerDay = 0.02; // default Monthly decay
      const importance = copy.importance || 5;
      
      if (importance <= 3) {
        decayRatePerDay = 0.20; // Temporary decays very fast
      } else if (importance >= 8) {
        decayRatePerDay = 0.001; // Permanent decays extremely slowly
      } else {
        decayRatePerDay = 0.02; // Monthly decays at normal rate
      }
      
      if (daysUnused > 1) {
        const decayFactor = daysUnused * decayRatePerDay;
        copy.confidence = Math.round(Math.max(0.0, (copy.confidence || 0.80) - decayFactor) * 100) / 100;
      }
      return copy;
    });

    // Check if any confidence score actually changed
    let confidenceChanged = false;
    for (let i = 0; i < objects.length; i++) {
      if (decayedObjects[i].confidence !== objects[i].confidence) {
        confidenceChanged = true;
        break;
      }
    }
    
    // Filter out facts with confidence < 0.30
    const activeObjects = decayedObjects.filter(obj => obj.confidence >= 0.30);
    
    if (activeObjects.length !== initialLength || confidenceChanged) {
      saveUserMemoryObjects(userId, activeObjects);
      if (activeObjects.length !== initialLength) {
        prunedUsersCount++;
        prunedFactsCount += (initialLength - activeObjects.length);
      }
    }
  }
  
  console.log(`🧹 [AFK Memory Cleaner] Decayed and pruned ${prunedFactsCount} stale fact(s) across ${prunedUsersCount} user(s).`);
  return { prunedUsersCount, prunedFactsCount };
}

export function getGardenRank(tokens, requests) {
  const tok = tokens || 0;
  if (tok >= 10000000) return '✨ Legendary Tree 🌟';
  if (tok >= 1000000)  return '🌲 Ancient Pine 🌲';
  if (tok >= 100000)   return '🌳 Sapling 🌳';
  if (tok >= 10000)    return '🌿 Sprout 🌿';
  return '🌱 Seedling 🌱';
}

export function closeDb() {
  // Clear interval handles so process.exit() can terminate immediately
  if (tursoSyncInterval) { clearInterval(tursoSyncInterval); tursoSyncInterval = null; }
  if (flushChatInterval) { clearInterval(flushChatInterval); flushChatInterval = null; }
  try {
    flushChatHistory();
  } catch (e) {
    console.error("❌ [Database] Error flushing chat history during close:", e.message);
  }
  try {
    db.close();
    console.log("📁 [Database] memory.db connection closed successfully.");
  } catch (err) {
    console.error("❌ [Database] Error closing memory.db:", err.message);
  }
}

export function reopenMemoryDb() {
  try {
    const reopenedDb = new Database(DB_PATH, { timeout: 5000 });
    reopenedDb.pragma('journal_mode = WAL');
    reopenedDb.pragma('synchronous = NORMAL');
    reopenedDb.pragma('busy_timeout = 5000');
    registerMemoryDb(reopenedDb);
    db = reopenedDb;
    initializeMemorySchemas();
    clearKeysCache();
    console.log("📁 [Database] memory.db connection reopened successfully.");
  } catch (err) {
    console.error("❌ [Database] Error reopening memory.db:", err.message);
  }
}


export function checkpointMemoryDb() {
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
    console.log("📁 [Database] memory.db checkpointed successfully.");
  } catch (err) {
    console.error("❌ [Database] Error checkpointing memory.db:", err.message);
  }
}

// ── Personality Engine ───────────────────────────────────────────────────────────────
// Delegated to src/database/personalityEngine.js — re-exported for backwards compatibility.
export const getUserPersonality = (userId) => _getUserPersonality(db, userId);
export const saveUserPersonality = (userId, data) => _saveUserPersonality(db, userId, data);
export const getPersonalityTier = _getPersonalityTier;
export const incrementPersonalityMessageCount = (userId) => _incrementPersonalityMessageCount(db, userId);
export const applyPersonalityPatch = (userId, patch) => _applyPersonalityPatch(db, userId, patch);
export const formatPersonalityForPrompt = (userId, ignSeed) => _formatPersonalityForPrompt(db, userId, ignSeed);

/**
 * Gets cached image description from database.
 */
export function getImageDescription(imageKey) {
  const stmt = db.prepare('SELECT description FROM image_descriptions WHERE image_key = ?');
  const row = stmt.get(imageKey);
  return row ? row.description : null;
}

/**
 * Saves/updates image description in database.
 */
export function saveImageDescription(imageKey, description) {
  const stmt = db.prepare(`
    INSERT INTO image_descriptions (image_key, description, created_at)
    VALUES (?, ?, ?)
    ON CONFLICT(image_key) DO UPDATE SET
      description = excluded.description,
      created_at = excluded.created_at
  `);
  stmt.run(imageKey, description, Date.now());
}

export async function addPendingConversation(channelId, userId, username, guildId) {
  let retries = 3;
  while (retries > 0) {
    try {
      const usernameStr = typeof username === 'object'
        ? JSON.stringify(username)
        : (username || 'unknown');
      const stmt = db.prepare(`
        INSERT OR REPLACE INTO pending_conversations (channel_id, user_id, username, guild_id, created_at)
        VALUES (?, ?, ?, ?, ?)
      `);
      stmt.run(channelId, userId, usernameStr, guildId, Date.now());
      break;
    } catch (e) {
      if (e.message.includes('WalConflict') || e.message.includes('database is locked') || e.code === 'SQLITE_BUSY' || e.message.includes('atomic rename') || e.message.includes('PermissionDenied')) {
        retries--;
        if (retries === 0) {
          console.error('[MemoryDB] addPendingConversation error after retries:', e.message);
          return;
        }
        await new Promise(r => setTimeout(r, 1000));
      } else {
        console.error('[MemoryDB] addPendingConversation error:', e.message);
        return;
      }
    }
  }
}

export async function removePendingConversation(channelId) {
  let retries = 3;
  while (retries > 0) {
    try {
      const stmt = db.prepare('DELETE FROM pending_conversations WHERE channel_id = ?');
      stmt.run(channelId);
      break;
    } catch (e) {
      if (e.message.includes('WalConflict') || e.message.includes('database is locked') || e.code === 'SQLITE_BUSY' || e.message.includes('atomic rename') || e.message.includes('PermissionDenied')) {
        retries--;
        if (retries === 0) {
          console.error('[MemoryDB] removePendingConversation error after retries:', e.message);
          return;
        }
        await new Promise(r => setTimeout(r, 1000));
      } else {
        console.error('[MemoryDB] removePendingConversation error:', e.message);
        return;
      }
    }
  }
}

export function getAllPendingConversations() {
  const stmt = db.prepare('SELECT channel_id, user_id, username, guild_id FROM pending_conversations');
  const rows = stmt.all();
  return rows.map(r => {
    let parsedUsername = r.username;
    if (r.username.startsWith('{') && r.username.endsWith('}')) {
      try {
        parsedUsername = JSON.parse(r.username);
      } catch (e) {}
    }
    return { ...r, username: parsedUsername };
  });
}

export function getExpiredPendingConversations(maxAgeMs) {
  const cutoff = Date.now() - maxAgeMs;
  const stmt = db.prepare('SELECT channel_id, user_id, username, guild_id FROM pending_conversations WHERE created_at <= ?');
  const rows = stmt.all(cutoff);
  return rows.map(r => {
    let parsedUsername = r.username;
    if (r.username.startsWith('{') && r.username.endsWith('}')) {
      try {
        parsedUsername = JSON.parse(r.username);
      } catch (e) {}
    }
    return { ...r, username: parsedUsername };
  });
}

