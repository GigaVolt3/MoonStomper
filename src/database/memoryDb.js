import Database from 'libsql';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { randomBytes } from 'crypto';
import { encryptApiKey, decryptApiKey, isEncryptionConfigured } from '../utils/crypto.js';
import { logSecurityAlert } from '../utils/clientInstance.js';
import { getMonthlyWriteCount, registerMemoryDb, registerSyncDbs, recordMemorySync } from './turso.js';
import dotenv from 'dotenv';
import { applySchemaMigrations, ensureGuideContributorsPk } from './schema/index.js';
import resourceManager from '../utils/resourceManager.js';
import {
  getUserPersonality as _getUserPersonality,
  saveUserPersonality as _saveUserPersonality,
  getPersonalityTier as _getPersonalityTier,
  incrementPersonalityMessageCount as _incrementPersonalityMessageCount,
  applyPersonalityPatch as _applyPersonalityPatch,
  formatPersonalityForPrompt as _formatPersonalityForPrompt
} from './personalityEngine.js';

if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  dotenv.config();
}


const asyncSleep = ms => new Promise(resolve => setTimeout(resolve, ms));





function syncSleep(ms) {
  const sab = new SharedArrayBuffer(4);
  const arr = new Int32Array(sab);
  Atomics.wait(arr, 0, 0, ms);
}


function fatalDbExit(code = 1) {
  try { db.close(); } catch {}
  globalThis.__setExitReason?.('fatal-db-error');

  try { fs.writeSync(2, '🛑 Fatal database error. Exiting.\n'); } catch {}
  console.log('🛑 Fatal database error. Exiting.');
  process.exit(code);
}







const MIGRATION_STATUS = {
  startedAt: null,
  finishedAt: null,
  columnsPresent: 0,
  columnsAdded: 0,
  busyRetries: 0,
  errors: []
};


export const ALTER_RETRY_DELAYS_MS = [25, 50, 100, 200];

export function getMigrationStatus() {
  return {
    ...MIGRATION_STATUS,
    errors: MIGRATION_STATUS.errors.map(e => ({ ...e }))
  };
}


export function resetMigrationStatus() {
  MIGRATION_STATUS.startedAt = null;
  MIGRATION_STATUS.finishedAt = null;
  MIGRATION_STATUS.columnsPresent = 0;
  MIGRATION_STATUS.columnsAdded = 0;
  MIGRATION_STATUS.busyRetries = 0;
  MIGRATION_STATUS.errors.length = 0;
}




export const DIRECT_COLUMN_MIGRATIONS = [
  { table: 'events', col: 'placement_mode', sql: `ALTER TABLE events ADD COLUMN placement_mode TEXT DEFAULT 'podium_only'` },
  { table: 'tournament_matches', col: 'cooldown_until', sql: `ALTER TABLE tournament_matches ADD COLUMN cooldown_until INTEGER DEFAULT 0` },
  { table: 'tournament_matches', col: 'is_placement_match', sql: `ALTER TABLE tournament_matches ADD COLUMN is_placement_match INTEGER DEFAULT 0` },
  { table: 'event_participants', col: 'final_placement', sql: `ALTER TABLE event_participants ADD COLUMN final_placement INTEGER DEFAULT 0` },
  { table: 'event_participants', col: 'is_healer', sql: `ALTER TABLE event_participants ADD COLUMN is_healer INTEGER DEFAULT 0` },
  { table: 'event_participants', col: 'role_confirmed', sql: `ALTER TABLE event_participants ADD COLUMN role_confirmed INTEGER DEFAULT 0` },
  { table: 'event_participants', col: 'checked_in', sql: `ALTER TABLE event_participants ADD COLUMN checked_in INTEGER DEFAULT 1` },
];

function quoteIdent(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

const isDuplicateColumnError = (err) => /duplicate column name/i.test(String(err?.message || err));
const isBusyError = (err) => /SQLITE_BUSY|database (table )?is locked|busy/i.test(String(err?.message || err));

function recordMigrationError(handleLabel, m, err, extra = {}) {
  const entry = {
    handle: handleLabel,
    table: m.table,
    column: m.col,
    phase: extra.phase || 'alter',
    error: String(err?.message || err),
    at: Date.now()
  };
  MIGRATION_STATUS.errors.push(entry);
  console.error(`❌ [Migration] ${handleLabel}: ${m.table}.${m.col} failed (${entry.phase}): ${entry.error}`);
  return entry;
}

function readColumnNames(handle, table) {
  const info = handle.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() || [];
  return info.map(c => c.name);
}













export function addColumnIfMissing(handle, m, handleLabel = 'local', { retryDelays = ALTER_RETRY_DELAYS_MS } = {}) {
  let cols;
  try {
    cols = readColumnNames(handle, m.table);
  } catch (err) {
    recordMigrationError(handleLabel, m, err, { phase: 'table_info' });
    return { state: 'error', error: err };
  }
  if (cols.includes(m.col)) {
    MIGRATION_STATUS.columnsPresent++;
    return { state: 'present' };
  }

  let lastErr = null;
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      handle.exec(m.sql);
      MIGRATION_STATUS.columnsAdded++;
      return { state: 'added' };
    } catch (err) {
      if (isDuplicateColumnError(err)) {
        MIGRATION_STATUS.columnsPresent++;
        return { state: 'present' };
      }
      lastErr = err;
      if (isBusyError(err) && attempt < retryDelays.length) {
        MIGRATION_STATUS.busyRetries++;
        syncSleep(retryDelays[attempt]);
        continue;
      }
      break;
    }
  }
  recordMigrationError(handleLabel, m, lastErr, { phase: 'alter' });
  return { state: 'error', error: lastErr };
}


export async function addColumnIfMissingRemote(handle, m, handleLabel = 'remote', { retryDelays = ALTER_RETRY_DELAYS_MS } = {}) {
  let cols;
  try {
    cols = readColumnNames(handle, m.table);
  } catch (err) {
    recordMigrationError(handleLabel, m, err, { phase: 'table_info' });
    return { state: 'error', error: err };
  }
  if (cols.includes(m.col)) {
    MIGRATION_STATUS.columnsPresent++;
    return { state: 'present' };
  }

  let lastErr = null;
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      await handle.exec(m.sql);
      MIGRATION_STATUS.columnsAdded++;
      return { state: 'added' };
    } catch (err) {
      if (isDuplicateColumnError(err)) {
        MIGRATION_STATUS.columnsPresent++;
        return { state: 'present' };
      }
      lastErr = err;
      if (isBusyError(err) && attempt < retryDelays.length) {
        MIGRATION_STATUS.busyRetries++;
        await asyncSleep(retryDelays[attempt]);
        continue;
      }
      break;
    }
  }
  recordMigrationError(handleLabel, m, lastErr, { phase: 'alter' });
  return { state: 'error', error: lastErr };
}



















export { ensureGuideContributorsPk };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);




const DB_PATH = process.env.MEM_DB_PATH
  || path.join(__dirname, process.env.IS_WEB === 'true' ? 'memory.web.db' : 'memory.db');


let dbOptions = { timeout: 5000 };





console.log('[SQLite] Initializing local-only memory database.');

let rawDb;
let tursoSyncInterval = null;
let flushChatInterval = null;
let pragmaOptimizeInterval = null;
const PRAGMA_OPTIMIZE_INTERVAL_MS = 6 * 60 * 60 * 1000;
try {
  rawDb = new Database(DB_PATH, dbOptions);
} catch (e) {
  const isLocalStateError = e.message.includes('local state is incorrect') || e.message.includes('InvalidLocalState') || (e.message.includes('db file exists') && e.message.includes('metadata file does not'));
  if (isLocalStateError) {




    console.warn('[SQLite] Stale local replica detected. Deleting local replica files and reopening as a fresh embedded replica...');
    try { fs.unlinkSync(DB_PATH); } catch {}
    try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
    try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}
    try { fs.unlinkSync(DB_PATH + '-info'); } catch {}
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
          if (attempt < 4) { try { syncSleep(1000); } catch {}
          }
        }
      }
      try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch {}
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
/**
 * True when any non-core table holds at least one row. Counting tables was
 * not enough: schema init creates ~70 empty tables, so after one failed boot
 * restore every later boot skipped the restore and served an empty DB.
 */
export function memoryDbHasUserRows(handle = rawDb) {
  try {
    // The tables with everyday rows are left out on purpose: a host that
    // started without its data fills them within minutes and must still
    // restore on the next start.
    // schema_migrations is filled by the migration runner on every init, so
    // it says nothing about whether real data was restored.
    const tables = handle.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('system_stats', 'chat_history', 'welcome_dm_sent', 'profiles', 'guild_config', 'user_personality', 'user_memories', 'server_memories', 'schema_migrations')").all();
    for (const { name } of tables) {
      try {
        if (handle.prepare(`SELECT 1 FROM "${String(name).replace(/"/g, '""')}" LIMIT 1`).get()) return true;
      } catch {}
    }
  } catch {}
  return false;
}

export function restoreChildResultOk(parsed) {
  return parsed?.success === true && parsed?.partial !== true;
}

export async function initMemoryDb() {


  try {
    let userTableCount = 0;
    try {
      const row = rawDb.prepare("SELECT count(*) as count FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('system_stats', 'chat_history', 'welcome_dm_sent', 'profiles', 'guild_config', 'user_personality', 'user_memories', 'server_memories')").get();
      userTableCount = row?.count || 0;
    } catch {}


    const hasUserRows = userTableCount >= 5 && memoryDbHasUserRows(rawDb);
    if (userTableCount < 5 || !hasUserRows) {
      if (userTableCount >= 5) {
        console.warn(`[Startup] memory.db has ${userTableCount} tables but no rows — restoring from GitHub instead of serving an empty database.`);
      }
      let restored = false;





      try {
        const { execFile } = await import('child_process');
        const childOut = await new Promise((resolve) => {
          execFile(process.execPath, ['scripts/restore-child.mjs'], {
            cwd: process.cwd(),
            env: { ...process.env, MEM_DB_PATH: DB_PATH },
            timeout: 5 * 60 * 1000,
            maxBuffer: 8 * 1024 * 1024,
          }, (err, stdout, stderr) => {
            resolve({ err, stdout: String(stdout), stderr: String(stderr) });
          });
        });
        if (childOut.err) {
          console.warn('[GithubDbSync] restore child failed:', childOut.err.message);
        }
        const m = childOut.stdout.match(/RESULT:(\{[\s\S]*\})/);
        const parsed = m ? (() => { try { return JSON.parse(m[1]); } catch { return null; } })() : null;
        // The child persisted the manifest in its own process; reload it here
        // so partial restores keep their failed-table guards in the parent.
        if (parsed) {
          try {
            const gh = await import('./githubDbSync.js');
            gh.reloadExportManifest();
          } catch {}
        }
        restored = restoreChildResultOk(parsed);
        console.log(parsed ? `[GithubDbSync] restore-child: ${JSON.stringify(parsed)}` : '[GithubDbSync] restore-child: no result');
      } catch (ghErr) {
        console.warn('[GithubDbSync] Initial restore check notice:', ghErr.message);
      }


      let peerRestoreAttempted = false;
      if (!restored) {
        try {
          const { restoreFromClusterPeerIfOffline } = await import('./p2pSync.js');



          try { clearStmtCache(rawDb); rawDb.close(); } catch {}
          const peer = await restoreFromClusterPeerIfOffline(DB_PATH);
          restored = peer?.success || false;
          peerRestoreAttempted = true;
        } catch (peerErr) {
          console.warn('[P2PSync] Peer restore check skipped:', peerErr.message);
          peerRestoreAttempted = true;
        }
      }






      if (restored || peerRestoreAttempted) {
        try {
          reopenMemoryDb();
        } catch (reErr) {
          console.warn('[Startup] DB reopen notice:', reErr.message);
        }
      }
    }
  } catch (err) {
    console.warn('[Startup] Database restore check notice:', err.message);
  }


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
        try { syncSleep(2000); } catch {}
      } else if (e.message.includes('Connection timed out') || e.message.includes('tcp connect error')) {
        console.warn(`[Turso] Connection timed out during schema init (${retryCount} retries left). Retrying...`);
        retryCount--;
        if (retryCount === 0) {
          console.error(`[Turso] Giving up on remote connection after multiple retries. Restarting to retry...`);
          try { db.close(); } catch {}
          fatalDbExit(1);
        }
        try { syncSleep(5000); } catch {}
      } else if (e.message.includes('local state is incorrect') || (e.message.includes('db file exists') && e.message.includes('metadata file does not'))) {
        console.warn('[SQLite] Stale local state during schema init. Deleting local db files and continuing...');
        try { db.close(); } catch {}
        try { fs.unlinkSync(DB_PATH); } catch {}
        try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
        try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}
        try { fs.unlinkSync(DB_PATH + '-info'); } catch {}
        fatalDbExit(1);
      } else if (e.message.includes('WalConflict') || e.code === 'SQLITE_CORRUPT' || e.message.includes('malformed database schema')) {
        console.error('CRITICAL DB CORRUPTION DETECTED. MOVING LOCAL MEMORY REPLICA...');
        try { db.close(); } catch {}

        function safeMove(src, dest) {
          if (!fs.existsSync(src)) return;
          for (var attempt = 0; attempt < 5; attempt++) {
            try { fs.renameSync(src, dest); return; } catch (e) {
              if (attempt < 4) {
                try { syncSleep(1000); } catch {}
              }
            }
          }
          try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch {}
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






function applyConnectionPragmas(conn) {
  try { conn.pragma('journal_mode = WAL'); } catch {}
  try { conn.pragma('synchronous = NORMAL'); } catch {}
  try { conn.pragma('cache_size = -2048'); } catch {}
  try { conn.pragma('temp_store = FILE'); } catch {}
  try { conn.pragma('mmap_size = 0'); } catch {}
  try { conn.pragma('busy_timeout = 5000'); } catch {}
  try { conn.pragma('foreign_keys = ON'); } catch {}
  try { conn.pragma('wal_autocheckpoint = 1000'); } catch {}
  try { conn.pragma('journal_size_limit = 67108864'); } catch {}
  try { conn.pragma('threads = 0'); } catch {}
  try { conn.pragma('soft_heap_limit = 8388608'); } catch {}
}

applyConnectionPragmas(rawDb);


try { registerSyncDbs(rawDb, null); } catch {}


function isTransientStreamError(err) {
  if (!err) return false;
  const msg = (typeof err === 'string' ? err : (err.message || String(err))).toLowerCase();
  if (msg.includes('duplicate column') || msg.includes('already exists')) {
    return false;
  }
  return msg.includes('stream not found') ||
         msg.includes('connection is not open') ||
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



  if (e.code === 'SQLITE_CORRUPT' || e.Code === 'SQLITE_CORRUPT' || isHardCorruptionError(msg)) {
    return false;
  }
  return (
    e.code === 'SQLITE_BUSY' ||
    e.code === 'SQLITE_BUSY_RECOVERY' ||
    e.code === 'SQLITE_LOCKED' ||
    msg.includes('database is locked') ||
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
      if (isTransientStreamError(e)) {
        if (attempt < maxRetries) continue;
      }
      if (isRetryableDbError(e) && attempt < maxRetries) {
        console.warn(`[SQLite Memory DB] Retryable query error on attempt ${attempt}/${maxRetries} (${e.message}). Retrying...`);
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

  if (isTransientStreamError(msg)) {
    console.warn(`[SQLite] Transient stream error during runtime (${msg}).`);
    return;
  }

  const isWalConflict = msg.includes('WalConflict');
  const isHardCorrupt = e.code === 'SQLITE_CORRUPT' || e.Code === 'SQLITE_CORRUPT' || isHardCorruptionError(msg);

  if (isWalConflict && !isHardCorrupt) {
    walConflictStreak++;
    console.warn(`[SQLite] WalConflict during runtime (${msg}). Attempt ${walConflictStreak}/${WAL_CONFLICT_MAX_STREAK}.`);
    if (walConflictStreak < WAL_CONFLICT_MAX_STREAK) return;
    console.error(`CRITICAL: persistent WalConflict after ${WAL_CONFLICT_MAX_STREAK} attempts. MOVING LOCAL MEMORY DB...`);
  } else if (!isHardCorrupt) {
    return;
  } else {
    console.error(`CRITICAL DB CORRUPTION DETECTED DURING RUNTIME (${msg}). MOVING LOCAL MEMORY DB...`);
  }

  try { clearStmtCache(rawDb); rawDb.close(); } catch {}
  function safeMove(src, dest) {
    if (!fs.existsSync(src)) return;
    try { fs.renameSync(src, dest); return; } catch {}
    try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch {}
  }
  const ts = Date.now();
  safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
  safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
  safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
  safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
  console.log('Local memory database moved. Forcing restart for manual recovery...');
  fatalDbExit(1);
}





function getCurrentRaw() {
  return (typeof rawDb !== 'undefined' && rawDb) ? rawDb : db;
}

const STMT_CACHE_MAX = 200;
const stmtCachesByConnection = new WeakMap();

function clearStmtCache(conn) {
  try {
    if (conn && (typeof conn === 'object' || typeof conn === 'function')) {
      stmtCachesByConnection.delete(conn);
    }
  } catch {}
}

function invalidateCachedStatement(conn, sql) {
  try {
    const cache = conn && stmtCachesByConnection.get(conn);
    if (cache) cache.delete(sql);
  } catch {}
}

function getCachedStatement(conn, sql) {
  let cache = stmtCachesByConnection.get(conn);
  if (!cache) {
    cache = new Map();
    stmtCachesByConnection.set(conn, cache);
  }
  if (cache.has(sql)) {
    const cached = cache.get(sql);
    cache.delete(sql);
    cache.set(sql, cached);
    return cached;
  }
  const stmt = conn.prepare(sql);
  cache.set(sql, stmt);
  if (cache.size > STMT_CACHE_MAX) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  return stmt;
}

function runPragmaOptimize() {
  try { db.pragma('optimize'); } catch {}
}

function stopPragmaOptimizeInterval() {
  if (pragmaOptimizeInterval) {
    clearInterval(pragmaOptimizeInterval);
    pragmaOptimizeInterval = null;
  }
}

function ensurePragmaOptimizeInterval() {
  if (pragmaOptimizeInterval) return;
  pragmaOptimizeInterval = setInterval(() => {
    runPragmaOptimize();
  }, PRAGMA_OPTIMIZE_INTERVAL_MS);
  try { pragmaOptimizeInterval.unref?.(); } catch {}
}

// Complete-database dirty tracking: every mutation through the db proxy
// (all memoryDb internals, db.js, eventsDb, personalityEngine — they all
// share this proxy) marks its table dirty for the coalesced GitHub flush.
// Lazy dynamic import avoids a static cycle with githubDbSync.
let __ghSyncModPromise = null;
function markTableDirtyLazy(table) {
  if (!table) return;
  try {
    __ghSyncModPromise ??= import('./githubDbSync.js').catch(() => null);
    __ghSyncModPromise.then(m => { try { m?.markTableDirty(table); } catch {} }).catch(() => null);
  } catch {}
}

export function parseMutatedTableForDirty(sql) {
  const s = String(sql || '').trim();
  // Match the statement verb at the start first so "update"/"into" inside a
  // string literal or comment cannot be mistaken for a table name.
  const lead = s.match(/^(?:insert(?:\s+or\s+[a-z]+)?\s+into|replace\s+into|update(?:\s+or\s+[a-z]+)?|delete\s+from|create\s+(?:temp\s+|temporary\s+)?table\s+(?:if\s+not\s+exists\s+)?|alter\s+table|drop\s+table(?:\s+if\s+exists\s+)?)\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i);
  if (lead) return lead[1];
  const create = s.match(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?["'`]?([A-Za-z_][A-Za-z0-9_]*)/i);
  if (create) return create[1];
  const alter = s.match(/\balter\s+table\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i);
  if (alter) return alter[1];
  const m =
    s.match(/\binto\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i) ||
    s.match(/\bupdate\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i) ||
    s.match(/\bdelete\s+from\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i) ||
    s.match(/\bdrop\s+table\s+(?:if\s+exists\s+)?["'`]?([A-Za-z_][A-Za-z0-9_]*)/i);
  return m ? m[1] : null;
}

function markDirtyForExecSql(sql) {
  for (const segment of String(sql || '').split(';')) {
    const trimmed = segment.trim();
    if (!/^(insert|update|delete|replace|create|alter|drop)\b/i.test(trimmed)) continue;
    markTableDirtyLazy(parseMutatedTableForDirty(trimmed));
  }
}

function createDbProxy(targetDb) {
  const handler = {
    get(target, prop, receiver) {
      const origMethod = target[prop];
      if (typeof origMethod === 'function') {
        if (prop === 'prepare') {
          return function (...args) {
            const sql = String(args[0]);
            return executeWithRetry(function () {
              const conn = getCurrentRaw();
              try {
                const cached = getCachedStatement(conn, sql);
                return createStmtProxy(cached, sql);
              } catch (e) {
                invalidateCachedStatement(conn, sql);
                throw e;
              }
            }, null, args);
          };
        }
        if (prop === 'close') {
          return function (...args) {
            const conn = getCurrentRaw();
            try {
              return conn.close(...args);
            } finally {
              clearStmtCache(conn);
              clearStmtCache(target);
            }
          };
        }
        if (prop === 'exec' || prop === 'pragma' || prop === 'sync') {
          return function (...args) {
            const result = executeWithRetry(function () {
              const t = getCurrentRaw();
              return t[prop](...args);
            }, null, args);
            if (prop === 'exec' && typeof args[0] === 'string') {
              try { markDirtyForExecSql(args[0]); } catch {}
            }
            return result;
          };
        }
        if (prop === 'transaction') {
          return function (fn) {
            return function (...tArgs) {
              return executeWithRetry(function () {
                const t = getCurrentRaw();
                return t.transaction(fn)(...tArgs);
              }, null, tArgs);
            };
          };
        }
      }
      return Reflect.get(target, prop, receiver);
    }
  };
  const proxy = new Proxy(targetDb, handler);
  _memoryDbHandles.add(proxy);
  _memoryDbHandles.add(targetDb);
  return proxy;
}

// Every handle ever exported as `db` (proxies and raw connections). Callers that
// captured an older handle before a reopen can still be recognised as memory.db.
const _memoryDbHandles = new WeakSet();
export function isMemoryDbHandle(handle) {
  return !!handle && typeof handle === 'object' && _memoryDbHandles.has(handle);
}

const STMT_MODE_METHODS = new Set(['raw', 'pluck', 'safeIntegers', 'expand']);

function unwrapPluckRow(out) {
  if (!out || typeof out !== 'object') return out;
  // libsql's get()/iterate() ignore pluck mode and return a row object.
  // Never treat blobs/binaries as row objects (their keys are byte indices).
  if (Buffer.isBuffer(out) || ArrayBuffer.isView(out) || out instanceof ArrayBuffer || Array.isArray(out)) {
    return out;
  }
  for (const key of Object.keys(out)) {
    if (key === '_metadata') continue;
    return out[key];
  }
  return out;
}

function createStmtProxy(stmt, sql, modeOps = []) {
  const hasModes = modeOps.length > 0;
  const handler = {
    get(target, prop, receiver) {
      if (STMT_MODE_METHODS.has(prop)) {
        return function (...args) {
          // Return a new independent proxy; never mutate the parent or cached statement.
          return createStmtProxy(target, sql, [...modeOps, { method: prop, args }]);
        };
      }
      const origMethod = target[prop];
      if (typeof origMethod === 'function' && (prop === 'get' || prop === 'all' || prop === 'run' || prop === 'iterate')) {
        return function (...args) {
          const result = executeWithRetry(function () {
            const conn = getCurrentRaw();
            let active;
            let pluckMode = false;
            if (hasModes) {
              try {
                active = conn.prepare(sql);
                for (const op of modeOps) {
                  const m = active[op.method];
                  if (typeof m === 'function') m.apply(active, op.args);
                  if (op.method === 'pluck') {
                    pluckMode = op.args.length ? Boolean(op.args[0]) : true;
                  }
                }
              } catch (e) {
                invalidateCachedStatement(conn, sql);
                throw e;
              }
            } else if (prop === 'iterate') {
              try {
                active = conn.prepare(sql);
              } catch (e) {
                invalidateCachedStatement(conn, sql);
                throw e;
              }
            } else {
              try {
                active = getCachedStatement(conn, sql);
              } catch (e) {
                invalidateCachedStatement(conn, sql);
                throw e;
              }
            }
            const m = active[prop];
            if (typeof m !== 'function') return active;
            try {
              const out = m.apply(active, args);
              if (pluckMode && prop === 'get') return unwrapPluckRow(out);
              if (pluckMode && prop === 'all' && Array.isArray(out)) return out.map(unwrapPluckRow);
              if (pluckMode && prop === 'iterate') {
                return (function* () {
                  for (const row of out) yield unwrapPluckRow(row);
                })();
              }
              return out;
            } catch (e) {
              if (!hasModes) invalidateCachedStatement(conn, sql);
              throw e;
            }
          }, null, args);
          if (prop === 'run') {
            try {
              if (!result || result.changes === undefined || result.changes > 0) {
                markTableDirtyLazy(parseMutatedTableForDirty(sql));
              }
            } catch {}
          }
          return result;
        };
      }
      return Reflect.get(target, prop, receiver);
    }
  };
  return new Proxy(stmt, handler);
}

export let db = createDbProxy(rawDb);




try { registerMemoryDb(db); } catch {}
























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









let lastMemorySyncTime = 0;
let lastMemorySyncStatus = 'never';
let lastMemorySyncError = null;
let lastMemorySyncDurationMs = 0;

export function getMemoryUserTableCount() {
  try {
    const row = db.prepare("SELECT count(*) as count FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('system_stats', 'chat_history', 'welcome_dm_sent', 'profiles', 'guild_config', 'user_personality', 'user_memories', 'server_memories')").get();
    return row?.count || 0;
  } catch {
    return 0;
  }
}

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
    recordMemorySync('success');
    return { success: true, durationMs: lastMemorySyncDurationMs };
  } catch (e) {
    lastMemorySyncTime = Date.now();
    lastMemorySyncDurationMs = lastMemorySyncTime - start;
    lastMemorySyncStatus = 'error';
    lastMemorySyncError = e.message || String(e);
    recordMemorySync('error', lastMemorySyncError);
    if (!isTransientStreamError(e)) {
      console.warn('[Turso] Memory DB sync error:', e.message);
    }
    return { success: false, error: lastMemorySyncError, durationMs: lastMemorySyncDurationMs };
  }
}

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

let _asyncSyncTimer = null;
export function triggerAsyncTursoSync() {


  if (process.env.TURSO_PER_WRITE_SYNC !== 'true') return;
  if (!dbOptions.syncUrl || process.env.MOONSTOMPER_DISABLE_AUTO_SYNC === 'true' || process.env.MOONSTOMPER_DISABLE_AUTO_SYNC === true) return;
  if (_asyncSyncTimer) return;
  _asyncSyncTimer = setTimeout(() => {
    _asyncSyncTimer = null;
    syncMemoryDb().catch(() => null);
  }, 5000);
  try { _asyncSyncTimer.unref?.(); } catch {}
}


function getSyncIntervalMs() {
  const override = parseInt(process.env.TURSO_SYNC_INTERVAL_MS || '', 10);
  if (!Number.isNaN(override) && override > 0) return override;
  return TWENTY_FOUR_HOURS_MS;
}


function recordIntervalSync(status, error) {
  const now = Date.now();
  lastMemorySyncTime = now;
  lastMemorySyncStatus = status;
  lastMemorySyncError = error ? String(error) : null;
  lastMemorySyncDurationMs = 0;
  recordMemorySync(status, error);
}

if (dbOptions.syncUrl && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== 'true' && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== true) {
  let syncing = false;
  let lastMemoryTransientWarnTime = 0;
  tursoSyncInterval = setInterval(async () => {
    if (syncing) return;
    syncing = true;
    try {
      const writes = getMonthlyWriteCount();
      if (writes < 9999000) {
        db.sync();
        recordIntervalSync('success');


        if (walConflictStreak > 0) {
          walConflictStreak = 0;
          console.log('[MemoryDb] Sync healthy again — WalConflict streak reset.');
        }
      } else {
        recordIntervalSync('error', 'Write limit safety buffer reached');
        console.warn(`[MemoryDb] Skipping sync, write limit reached (${writes}/10M)`);
      }
    } catch (e) {
      recordIntervalSync('error', e.message || String(e));
      if (isTransientStreamError(e)) {
        const now = Date.now();
        if (now - lastMemoryTransientWarnTime > 5 * 60 * 1000) {
          console.warn('[Turso] Memory DB sync temporarily offline (network/DNS error). Will retry automatically on next interval.');
          lastMemoryTransientWarnTime = now;
        }
      } else if (/blocked|upgrade your plan|403|forbidden/i.test(String(e?.message || e))) {
        const now = Date.now();
        if (now - lastMemoryTransientWarnTime > 5 * 60 * 1000) {
          console.warn('[Turso] Memory DB sync blocked: Turso read/sync quota exceeded or plan requires upgrade. Will retry automatically.');
          lastMemoryTransientWarnTime = now;
        }
      } else if (e.message && e.message.includes('WalConflict') && !isHardCorruptionError(e.message) && e.code !== 'SQLITE_CORRUPT' && e.Code !== 'SQLITE_CORRUPT') {


        walConflictStreak++;
        console.warn(`[SQLite] WalConflict during sync (${e.message}). Attempt ${walConflictStreak}/${WAL_CONFLICT_MAX_STREAK}...`);
        if (walConflictStreak >= WAL_CONFLICT_MAX_STREAK) {
          console.error('CRITICAL DB SYNC CORRUPTION DETECTED (persistent WalConflict). MOVING LOCAL MEMORY DB...');
          try { db.close(); } catch {}
          async function safeMove(src, dest) {
            if (!fs.existsSync(src)) return;
            for (var attempt = 0; attempt < 5; attempt++) {
              try { fs.renameSync(src, dest); return; } catch (e) {
                if (attempt < 4) { try { await asyncSleep(1000); } catch {}
                }
              }
            }
            try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch {}
          }
          const ts = Date.now();
          await safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
          await safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
          await safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
          await safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
          console.log('Local memory replica moved. Forcing restart to re-sync from cloud...');
          fatalDbExit(1);
        }
      } else if (e.message && (e.message.includes('SQLITE_CORRUPT') || e.code === 'SQLITE_CORRUPT' || e.message.includes('malformed database schema') || e.message.includes('LibsqlError') || e.message.includes('InvalidLocalState') || e.message.includes('db file exists'))) {
        console.error('CRITICAL DB SYNC CORRUPTION DETECTED. MOVING LOCAL MEMORY REPLICA...');
        try { db.close(); } catch {}
        async function safeMove(src, dest) {
          if (!fs.existsSync(src)) return;
          for (var attempt = 0; attempt < 5; attempt++) {
            try { fs.renameSync(src, dest); return; } catch (e) {
              if (attempt < 4) { try { await asyncSleep(1000); } catch {}
              }
            }
          }
          try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch {}
        }
        const ts = Date.now();
        await safeMove(DB_PATH, DB_PATH + '.corrupt.' + ts);
        await safeMove(DB_PATH + '-wal', DB_PATH + '-wal.corrupt.' + ts);
        await safeMove(DB_PATH + '-shm', DB_PATH + '-shm.corrupt.' + ts);
        await safeMove(DB_PATH + '-info', DB_PATH + '-info.corrupt.' + ts);
        console.log('Local memory replica moved. Forcing restart to re-sync from cloud...');
        fatalDbExit(1);
      } else if (e.message && (e.message.includes('SyncNotSupported') || e.message.includes('sync not supported'))) {

        clearInterval(tursoSyncInterval);
      } else {
        console.error('[Turso] Memory DB manual sync error:', e);
      }
    }
    syncing = false;



  }, getSyncIntervalMs());
  try { tursoSyncInterval.unref?.(); } catch {}
}



let onMemoryChangeCallback = null;

export function registerMemoryChangeCallback(cb) {
  onMemoryChangeCallback = cb;
}



export function _onMemoryPressure() {
  const before = process.memoryUsage().rss;
  try { flushChatHistory(); } catch {}
  try {

    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const stmt = db.prepare('DELETE FROM pending_conversations WHERE created_at <= ?');
    stmt.run(cutoff);
  } catch {}





  try { if (dbOptions.syncUrl) db.sync(); } catch {}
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


const pendingChatHistory = [];
const channelsToPrune = new Set();

export function flushChatHistory() {
  if (pendingChatHistory.length === 0 && channelsToPrune.size === 0) return;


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

    pendingChatHistory.length = 0;
    channelsToPrune.clear();
    // Chats must reach GitHub on the next coalesced dirty-table tick (60-90s),
    // not only on the 4h full sweep.
    void import('./githubDbSync.js').then(m => m.markTableDirty('chat_history')).catch(() => null);
  } catch (e) {
    if (e.code !== 'SQLITE_BUSY' && !e.message.includes('database is locked')) {
      console.error('[MemoryDB] flushChatHistory error:', e);
    }
  }
}


flushChatInterval = setInterval(flushChatHistory, 60 * 1000);
try { flushChatInterval.unref?.(); } catch {}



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
  try { db.close(); } catch {}
  try { fs.unlinkSync(DB_PATH); } catch {}
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch {}
  try { fs.unlinkSync(DB_PATH + '-info'); } catch {}
  try {
    const oldRaw = rawDb;
    rawDb = new Database(DB_PATH, dbOptions);
    applyConnectionPragmas(rawDb);
    clearStmtCache(oldRaw);
    clearStmtCache(rawDb);
    db = createDbProxy(rawDb);
    registerMemoryDb(db);
    registerSyncDbs(rawDb, null);
    const writes = getMonthlyWriteCount();
    if (writes < 9999000) {
      db.sync();
    }
  } catch (e) {
    console.error('[MemoryDb] Failed to re-create database after cleanup:', e.message);
    fatalDbExit(1);
  }
}

function createMigrationDirtyTracker(conn) {
  const committed = new Set();
  let tx = null;
  const recordTable = (table) => {
    if (!table || table.toLowerCase() === 'schema_migrations') return;
    (tx || committed).add(table);
  };
  const readTotalChanges = () => {
    try {
      const row = conn.prepare('SELECT total_changes() AS c').get();
      return typeof row?.c === 'number' ? row.c : null;
    } catch {
      return null;
    }
  };
  const proxy = new Proxy(conn, {
    get(target, prop, receiver) {
      if (prop === 'prepare') {
        return function (...args) {
          const sql = String(args[0] ?? '');
          const stmt = target.prepare(...args);
          return new Proxy(stmt, {
            get(sTarget, sProp, sReceiver) {
              if (sProp === 'run') {
                return function (...rArgs) {
                  const res = sTarget.run(...rArgs);
                  if (res && res.changes > 0) recordTable(parseMutatedTableForDirty(sql));
                  return res;
                };
              }
              const v = Reflect.get(sTarget, sProp, sReceiver);
              return typeof v === 'function' ? v.bind(sTarget) : v;
            }
          });
        };
      }
      if (prop === 'exec') {
        return function (...args) {
          const sql = String(args[0] ?? '');
          const trimmed = sql.trim();
          if (/^BEGIN\b/i.test(trimmed)) {
            tx = new Set();
            return target.exec(...args);
          }
          if (/^COMMIT\b/i.test(trimmed)) {
            const out = target.exec(...args);
            if (tx) {
              for (const t of tx) committed.add(t);
              tx = null;
            }
            return out;
          }
          if (/^ROLLBACK\b/i.test(trimmed)) {
            tx = null;
            return target.exec(...args);
          }
          const dmlSegments = sql.split(';').map(s => s.trim()).filter(s => /^(insert|update|delete|replace)\b/i.test(s));
          const before = dmlSegments.length ? readTotalChanges() : null;
          const out = target.exec(...args);
          if (before !== null) {
            const after = readTotalChanges();
            if (after !== null && after > before) {
              for (const seg of dmlSegments) recordTable(parseMutatedTableForDirty(seg));
            }
          }
          return out;
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    }
  });
  return { proxy, getMutatedTables: () => [...committed] };
}

export function initializeMemorySchemas() {
  MIGRATION_STATUS.startedAt = Date.now();
  MIGRATION_STATUS.finishedAt = null;
  ensureDbReady();

  const tracker = createMigrationDirtyTracker(rawDb);
  const result = applySchemaMigrations(tracker.proxy);
  for (const table of tracker.getMutatedTables()) {
    markTableDirtyLazy(table);
  }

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

  MIGRATION_STATUS.finishedAt = Date.now();
  try { runPragmaOptimize(); } catch {}
  try { ensurePragmaOptimizeInterval(); } catch {}
  return result;
}


export function addHistoryMessage(channelId, userId, username, role, content, modelUsed = null, category = null) {


  if (pendingChatHistory.length >= 1000) {
    try { flushChatHistory(); } catch {}
    if (pendingChatHistory.length >= 1000) pendingChatHistory.shift();
  }
  pendingChatHistory.push({
    channelId, userId, username, role, content, timestamp: Date.now(), modelUsed, category
  });
  channelsToPrune.add(channelId);
  if (channelsToPrune.size > 200) {
    const oldest = channelsToPrune.values().next().value;
    channelsToPrune.delete(oldest);
  }
}




export function getRecentHistory(channelId, limit = 15) {
  const stmt = db.prepare(`
    SELECT id, user_id, username, role, content, timestamp, model_used
    FROM chat_history
    WHERE channel_id = ?
    ORDER BY id DESC
    LIMIT ?
  `);
  let rows = stmt.all(channelId, limit);
  rows = rows.reverse();


  const pending = pendingChatHistory.filter(m => m.channelId === channelId);
  const dbContentSet = new Set(rows.map(r => `${r.user_id}:${r.content}:${r.timestamp ?? ''}`));
  const uniquePending = pending.filter(m => !dbContentSet.has(`${m.userId}:${m.content}:${m.timestamp ?? ''}`));

  const combined = rows.map(r => ({
    id: r.id,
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




export function getUserMemory(userId) {
  const stmt = db.prepare('SELECT facts FROM user_memories WHERE user_id = ?');
  const row = stmt.get(userId);
  return row ? row.facts : '';
}




export function saveUserMemory(userId, facts) {
  const stmt = db.prepare(`
    INSERT INTO user_memories (user_id, facts, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      facts = excluded.facts,
      updated_at = excluded.updated_at
  `);
  stmt.run(userId, facts, Date.now());
  markTableDirtyLazy('user_memories');

  if (onMemoryChangeCallback) {
    try {
      onMemoryChangeCallback(userId);
    } catch (e) {
      console.error("Error in onMemoryChangeCallback:", e.message);
    }
  }
}





export function isNearDuplicate(str1, str2, threshold = 0.7) {
  if (!str1 || !str2) return false;
  const s1 = str1.trim().toLowerCase();
  const s2 = str2.trim().toLowerCase();
  if (s1 === s2) return true;


  const words1 = new Set(s1.split(/\s+/).filter(w => w.length > 1));
  const words2 = new Set(s2.split(/\s+/).filter(w => w.length > 1));
  if (words1.size === 0 || words2.size === 0) {

    return s1.includes(s2) || s2.includes(s1);
  }
  let intersection = 0;
  for (const w of words1) {
    if (words2.has(w)) intersection++;
  }
  const union = words1.size + words2.size - intersection;
  return union > 0 ? (intersection / union) >= threshold : false;
}




export function cleanFact(fact) {
  if (!fact) return '';
  let cleaned = fact.trim();

  cleaned = cleaned.replace(/^[-*•\s\d.]+\s*/, '').trim();

  cleaned = cleaned.replace(/^\[\d+\]\s*/, '').trim();

  cleaned = cleaned.replace(/^\(\d+\)\s*/, '').trim();

  cleaned = cleaned.replace(/^[-*•\s\d.]+\s*/, '').trim();


  cleaned = cleaned.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (cleaned.length > 200) cleaned = cleaned.slice(0, 200).trim();
  return cleaned;
}





export function parseFactLine(line) {
  if (!line) return { text: '', importance: 5 };


  const match = line.match(/^[-*•\s\d.]*\[(\d+)\]\s*(.*)$/);
  if (match) {
    const importance = Math.max(1, Math.min(10, parseInt(match[1], 10)));
    return { text: cleanFact(match[2]), importance };
  }

  return { text: cleanFact(line), importance: 5 };
}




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

    const lines = raw.split('\n')
      .map(line => line.trim())
      .filter(line => line.length > 0)
      .map(line => cleanFact(line))
      .filter(line => line.length > 0);
    list = lines;
  }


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


  const seen = new Set();
  const uniqueObjects = [];
  for (const obj of objects) {
    const lower = obj.text.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      uniqueObjects.push(obj);
    }
  }


  uniqueObjects.sort((a, b) => {
    if (b.importance !== a.importance) {
      return b.importance - a.importance;
    }
    return b.confidence - a.confidence;
  });

  return uniqueObjects.slice(0, 10);
}




export function saveUserMemoryObjects(userId, objectsArray) {
  const jsonStr = JSON.stringify(objectsArray || []);
  saveUserMemory(userId, jsonStr);
}




export function getUserMemoryList(userId) {
  return getUserMemoryObjects(userId).map(obj => obj.text);
}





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
          created_at: Date.now(),
          type: detectFactType(text, importance)
        });
      }
    }

    const finalObjects = newObjects.slice(0, 5);
    saveUserMemoryObjects(userId, finalObjects);
}




export function getUserMemoryFormatted(userId) {
  const list = getUserMemoryList(userId);
  if (list.length === 0) return '';
  return list.map((fact, idx) => `[${idx + 1}] ${fact}`).join('\n');
}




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




export function getServerMemory(guildId) {
  const stmt = db.prepare('SELECT facts FROM server_memories WHERE guild_id = ?');
  const row = stmt.get(guildId);
  return row ? row.facts : '';
}




export function saveServerMemory(guildId, facts) {
  const stmt = db.prepare(`
    INSERT INTO server_memories (guild_id, facts, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET
      facts = excluded.facts,
      updated_at = excluded.updated_at
  `);
  stmt.run(guildId, facts, Date.now());
  markTableDirtyLazy('server_memories');
}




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

  return uniqueObjects.slice(0, 10);
}




export function saveServerMemoryObjects(guildId, objectsArray) {
  const jsonStr = JSON.stringify(objectsArray || []);
  saveServerMemory(guildId, jsonStr);
}




export function getServerMemoryList(guildId) {
  return getServerMemoryObjects(guildId).map(obj => obj.text);
}




export function saveServerMemoryList(guildId, factsArray) {
  const currentObjects = getServerMemoryObjects(guildId);
  const seen = new Set();
  const newObjects = [];
  for (const text of (factsArray || [])) {
    const clean = cleanFact(text);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    const existing = currentObjects.find(obj => obj.text.toLowerCase() === lower);
    newObjects.push(existing || {
      text: clean,
      confidence: 0.80,
      usage_count: 1,
      last_used: Date.now(),
      type: detectFactType(clean, 5)
    });
    if (newObjects.length >= 10) break;
  }

  saveServerMemoryObjects(guildId, newObjects);
}




export function getServerMemoryFormatted(guildId) {
  const list = getServerMemoryList(guildId);
  if (list.length === 0) return '';
  return list.map((fact, idx) => `[${idx + 1}] ${fact}`).join('\n');
}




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








export function applyMemoryUpdates(userId, memoryUpdatesText, guildId = null, { canManageServerFacts = false } = {}) {
  if (!memoryUpdatesText) return;

  let userObjects = getUserMemoryObjects(userId);
  let serverObjects = (guildId && guildId !== 'DM') ? getServerMemoryObjects(guildId) : [];
  // Commands name facts by the number shown to the model. Those numbers must not
  // shift when an earlier command of the same answer deletes a fact.
  const numberedUser = [...userObjects];
  const numberedServer = [...serverObjects];

    const lines = memoryUpdatesText.split('\n').map(l => l.trim()).filter(Boolean);

    let userChanged = false;
    let serverChanged = false;

    for (const line of lines) {
      const upperLine = line.toUpperCase();


      if (guildId && guildId !== 'DM' && upperLine.startsWith('ADD_SERVER_FACT:')) {
        const fact = cleanFact(line.substring(16));
        const lowerFact = fact.toLowerCase();
        const exists = serverObjects.some(obj => obj.text.toLowerCase() === lowerFact);
        if (fact && !exists && serverObjects.length < 10) {
          serverObjects.push({
            text: fact,
            confidence: 0.80,
            usage_count: 1,
            last_used: Date.now(),
            type: detectFactType(fact, 5)
          });
          serverChanged = true;
        }
      } else if (guildId && guildId !== 'DM' && upperLine.startsWith('UPDATE_SERVER_FACT:')) {
        // Server facts are shared across members; only authorized managers may edit/delete/clear them.
        if (!canManageServerFacts) continue;
        const parts = line.substring(19).split('|');
        if (parts.length >= 2) {
          const idx = parseInt(parts[0].trim(), 10) - 1;
          const fact = cleanFact(parts.slice(1).join('|'));
          if (serverObjects.includes(numberedServer[idx]) && fact) {
            Object.assign(numberedServer[idx], { text: fact, last_used: Date.now() });
            serverChanged = true;
          }
        }
      } else if (guildId && guildId !== 'DM' && upperLine.startsWith('DELETE_SERVER_FACT:')) {
        if (!canManageServerFacts) continue;
        const idx = parseInt(line.substring(19).trim(), 10) - 1;
        if (serverObjects.includes(numberedServer[idx])) {
          serverObjects = serverObjects.filter(obj => obj !== numberedServer[idx]);
          serverChanged = true;
        }
      } else if (guildId && guildId !== 'DM' && upperLine === 'CLEAR_SERVER_FACT') {
        if (!canManageServerFacts) continue;
        serverObjects = [];
        serverChanged = true;
      }


      else if (upperLine.startsWith('ADD_USER_FACT:')) {
        const fact = cleanFact(line.substring(14));
        const lowerFact = fact.toLowerCase();
        const exists = userObjects.some(obj => obj.text.toLowerCase() === lowerFact || isNearDuplicate(obj.text, fact));
        if (fact && !exists && userObjects.length < 5) {
          userObjects.push({
            text: fact,
            importance: 5,
            confidence: 0.80,
            usage_count: 1,
            last_used: Date.now(),
            created_at: Date.now(),
            type: detectFactType(fact, 5)
          });
          userChanged = true;
        }
      } else if (upperLine.startsWith('UPDATE_USER_FACT:')) {
        const parts = line.substring(17).split('|');
        if (parts.length >= 2) {
          const idx = parseInt(parts[0].trim(), 10) - 1;
          const fact = cleanFact(parts.slice(1).join('|'));
          if (userObjects.includes(numberedUser[idx]) && fact) {
            Object.assign(numberedUser[idx], { text: fact, last_used: Date.now() });
            userChanged = true;
          }
        }
      } else if (upperLine.startsWith('DELETE_USER_FACT:')) {
        const idx = parseInt(line.substring(17).trim(), 10) - 1;
        if (userObjects.includes(numberedUser[idx])) {
          userObjects = userObjects.filter(obj => obj !== numberedUser[idx]);
          userChanged = true;
        }
      } else if (upperLine === 'CLEAR_USER_FACT') {
        userObjects = [];
        userChanged = true;
      }


      else if (upperLine.startsWith('ADD:')) {
        const fact = cleanFact(line.substring(4));
        const lowerFact = fact.toLowerCase();
        const exists = userObjects.some(obj => obj.text.toLowerCase() === lowerFact || isNearDuplicate(obj.text, fact));
        if (fact && !exists && userObjects.length < 5) {
          userObjects.push({
            text: fact,
            importance: 5,
            confidence: 0.80,
            usage_count: 1,
            last_used: Date.now(),
            created_at: Date.now(),
            type: detectFactType(fact, 5)
          });
          userChanged = true;
        }
      } else if (upperLine.startsWith('UPDATE:')) {
        const parts = line.substring(7).split('|');
        if (parts.length >= 2) {
          const idx = parseInt(parts[0].trim(), 10) - 1;
          const fact = cleanFact(parts.slice(1).join('|'));
          if (userObjects.includes(numberedUser[idx]) && fact) {
            Object.assign(numberedUser[idx], { text: fact, last_used: Date.now() });
            userChanged = true;
          }
        }
      } else if (upperLine.startsWith('DELETE:')) {
        const idx = parseInt(line.substring(7).trim(), 10) - 1;
        if (userObjects.includes(numberedUser[idx])) {
          userObjects = userObjects.filter(obj => obj !== numberedUser[idx]);
          userChanged = true;
        }
      } else if (upperLine === 'CLEAR') {
        userObjects = [];
        userChanged = true;
      }
    }

  if (userChanged) {
    saveUserMemoryObjects(userId, userObjects.slice(0, 10));
    console.log(`🧠 [Memory System] Updated user facts for ${userId} (${userObjects.length} stored)`);
  }
  if (serverChanged && guildId && guildId !== 'DM') {
    saveServerMemoryObjects(guildId, serverObjects.slice(0, 10));
    console.log(`🧠 [Memory System] Updated server facts for ${guildId} (${serverObjects.length} stored)`);
  }
}




export function getChannelSummary(channelId) {
  const stmt = db.prepare('SELECT summary FROM channel_summaries WHERE channel_id = ?');
  const row = stmt.get(channelId);
  return row ? row.summary : '';
}




export function saveChannelSummary(channelId, summary) {
  const stmt = db.prepare(`
    INSERT INTO channel_summaries (channel_id, summary, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(channel_id) DO UPDATE SET
      summary = excluded.summary,
      updated_at = excluded.updated_at
  `);
  stmt.run(channelId, summary, Date.now());
  markTableDirtyLazy('channel_summaries');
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
  markTableDirtyLazy('key_prompt_sent');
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
  markTableDirtyLazy('guild_key_prompt_sent');
}



const ACTIVE_KEYS_CACHE_MAX_ENTRIES = 50;
const ACTIVE_KEYS_CACHE_TTL_MS = 15 * 60 * 1000;
const activeKeysCache = new Map();

export function clearKeysCache() {
  activeKeysCache.clear();
  console.log("🧹 [Key Cache] Decrypted API keys cache cleared.");
}

export function addContributedKey(ownerId, ownerUsername, apiKey, provider = 'groq') {

  let keyId;
  const countStmt = db.prepare('SELECT COUNT(*) as count FROM contributed_keys WHERE key_id = ?');
  do {
    keyId = randomBytes(4).toString('hex');
  } while (countStmt.get(keyId).count > 0);


  const encryptedKey = encryptApiKey(apiKey);

  const insertStmt = db.prepare(`
    INSERT INTO contributed_keys (key_id, owner_id, owner_username, api_key, provider, status, requests_helped, added_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `);
  insertStmt.run(keyId, ownerId, ownerUsername, encryptedKey, provider, 'ACTIVE', Date.now());
  markTableDirtyLazy('contributed_keys');
  clearKeysCache();
  return keyId;
}

export function getActiveKeys(provider = 'groq') {
  const cached = activeKeysCache.get(provider);
  if (cached) {
    if (Date.now() < cached.expiresAt) {
      return cached.value;
    }
    activeKeysCache.delete(provider);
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


    }
  }

  activeKeysCache.delete(provider);
  while (activeKeysCache.size >= ACTIVE_KEYS_CACHE_MAX_ENTRIES) {
    const oldestKey = activeKeysCache.keys().next().value;
    if (oldestKey === undefined) break;
    activeKeysCache.delete(oldestKey);
  }
  activeKeysCache.set(provider, {
    value: decryptedRows,
    expiresAt: Date.now() + ACTIVE_KEYS_CACHE_TTL_MS
  });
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
    markTableDirtyLazy('contributed_keys');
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
  markTableDirtyLazy('contributed_keys');
  clearKeysCache();
}

export function deleteKey(keyId, userId) {
  const stmt = db.prepare(`
    DELETE FROM contributed_keys
    WHERE key_id = ? AND owner_id = ?
  `);
  const result = stmt.run(keyId, userId);
  if (result.changes > 0) {
    markTableDirtyLazy('contributed_keys');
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
  markTableDirtyLazy('contributed_keys');
}

export function incrementRequestsServed() {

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
  markTableDirtyLazy('system_stats');
}

export function getRequestsServedCount() {
  const stmt = db.prepare("SELECT stat_value FROM system_stats WHERE stat_key = 'total_requests_served'");
  const row = stmt.get();
  return row ? parseInt(row.stat_value, 10) : 0;
}

export function incrementDailyModelUsage(model) {
  const dateStr = new Date().toISOString().split('T')[0];
  const statKey = `daily_requests:${model}:${dateStr}`;


  db.prepare(`
    INSERT OR IGNORE INTO system_stats (stat_key, stat_value)
    VALUES (?, '0')
  `).run(statKey);


  db.prepare(`
    UPDATE system_stats
    SET stat_value = CAST((CAST(stat_value AS INTEGER) + 1) AS TEXT)
    WHERE stat_key = ?
  `).run(statKey);


  try {
    const pruneStmt = db.prepare(`
      DELETE FROM system_stats
      WHERE stat_key LIKE 'daily_requests:%' AND stat_key NOT LIKE ?
    `);
    pruneStmt.run(`daily_requests:%:${dateStr}`);
  } catch (err) {
    console.error("⚠️ [Daily Stats Pruning Error]:", err.message);
  }
  markTableDirtyLazy('system_stats');
}

export function getDailyModelUsage(model) {
  const dateStr = new Date().toISOString().split('T')[0];
  const statKey = `daily_requests:${model}:${dateStr}`;
  const row = db.prepare("SELECT stat_value FROM system_stats WHERE stat_key = ?").get(statKey);
  return row ? parseInt(row.stat_value, 10) : 0;
}

export function getContributorLeaderboard(limit = 10) {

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
  markTableDirtyLazy('contributed_keys');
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
  const initialScore = Math.max(10.0, Math.min(100.0, 80.0 + deltaPercent));
  const upsertStmt = db.prepare(`
    INSERT INTO model_performance (model_name, category, score, requests_served)
    VALUES (?, ?, ?, 1)
    ON CONFLICT(model_name, category) DO UPDATE SET
      score = MAX(10.0, MIN(100.0, score + ?)),
      requests_served = requests_served + 1
  `);
  upsertStmt.run(modelName, category, initialScore, deltaPercent);
  markTableDirtyLazy('model_performance');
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
    if (result.changes > 0) markTableDirtyLazy('model_performance');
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


    const decayedObjects = objects.map(obj => {
      const copy = { ...obj };
      const daysUnused = (Date.now() - (copy.last_used || Date.now())) / (1000 * 60 * 60 * 24);
      let decayRatePerDay = 0.02;
      const importance = copy.importance || 5;

      if (importance <= 3) {
        decayRatePerDay = 0.20;
      } else if (importance >= 8) {
        decayRatePerDay = 0.001;
      } else {
        decayRatePerDay = 0.02;
      }

      if (daysUnused > 1) {
        const decayFactor = daysUnused * decayRatePerDay;
        copy.confidence = Math.round(Math.max(0.0, (copy.confidence || 0.80) - decayFactor) * 100) / 100;
      }
      return copy;
    });


    let confidenceChanged = false;
    for (let i = 0; i < objects.length; i++) {
      if (decayedObjects[i].confidence !== objects[i].confidence) {
        confidenceChanged = true;
        break;
      }
    }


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

export async function closeDb() {

  if (tursoSyncInterval) { clearInterval(tursoSyncInterval); tursoSyncInterval = null; }
  if (flushChatInterval) { clearInterval(flushChatInterval); flushChatInterval = null; }
  stopPragmaOptimizeInterval();
  try {
    flushChatHistory();
  } catch (e) {
    console.error("❌ [Database] Error flushing chat history during close:", e.message);
  }




  try {
    if (dbOptions.syncUrl) {
      await syncMemoryDb(true);
    }
  } catch (e) {
    console.error("❌ [Database] Error on final Turso sync during close:", e.message);
  }

  try { runPragmaOptimize(); } catch {}
  try {
    db.close();
    console.log("📁 [Database] memory.db connection closed successfully.");
  } catch (err) {
    console.error("❌ [Database] Error closing memory.db:", err.message);
  } finally {
    clearStmtCache(rawDb);
  }
}

export function closeMemoryDbForFileReplace() {
  try {
    clearStmtCache(rawDb);
    rawDb.close();
  } catch {}
}

export function reopenMemoryDb() {



  const previousRaw = rawDb;
  let reopenedDb = null;
  try {




    const isReplica = Boolean(dbOptions && dbOptions.syncUrl);
    reopenedDb = new Database(DB_PATH, isReplica ? dbOptions : { timeout: 5000 });
    if (!isReplica) {
      reopenedDb.pragma('journal_mode = WAL');
      reopenedDb.pragma('synchronous = NORMAL');
      reopenedDb.pragma('cache_size = -2048');
      reopenedDb.pragma('temp_store = FILE');
      reopenedDb.pragma('mmap_size = 0');
      reopenedDb.pragma('wal_autocheckpoint = 1000');
      reopenedDb.pragma('journal_size_limit = 67108864');
      reopenedDb.pragma('threads = 0');
      reopenedDb.pragma('soft_heap_limit = 8388608');
    }
    reopenedDb.pragma('busy_timeout = 5000');
    clearStmtCache(previousRaw);
    clearStmtCache(reopenedDb);
    rawDb = reopenedDb;
    db = createDbProxy(rawDb);
    registerMemoryDb(db);
    registerSyncDbs(rawDb, null);
    if (isReplica) {
      try { reopenedDb.sync(); } catch (syncErr) {
        console.warn('[Turso] Reopen sync failed:', syncErr.message);
      }
    }
    initializeMemorySchemas();
    clearKeysCache();





    if (previousRaw && previousRaw !== reopenedDb) {
      try { previousRaw.close(); } catch (closeErr) {
        console.warn('[Database] Old memory.db handle close failed:', closeErr.message);
      }
    }
    console.log("📁 [Database] memory.db connection reopened successfully.");
  } catch (err) {
    console.error("❌ [Database] Error reopening memory.db:", err.message);


    if (reopenedDb && reopenedDb !== previousRaw) {
      clearStmtCache(reopenedDb);
      try { reopenedDb.close(); } catch {}
    }
  }
}


export function checkpointMemoryDb() {
  try {
    if (dbOptions && dbOptions.syncUrl) {



      db.sync();
      console.log("📁 [Database] memory.db replica synced successfully.");
    } else {

      db.pragma('wal_checkpoint(TRUNCATE)');
      console.log("📁 [Database] memory.db checkpointed successfully.");
    }
  } catch (err) {
    console.error("❌ [Database] Error checkpointing memory.db:", err.message);
  }
}



export const getUserPersonality = (userId) => _getUserPersonality(db, userId);
export const saveUserPersonality = (userId, data) => {
  const result = _saveUserPersonality(db, userId, data);
  markTableDirtyLazy('user_personality');
  return result;
};
export const getPersonalityTier = _getPersonalityTier;
export const incrementPersonalityMessageCount = (userId) => {
  const result = _incrementPersonalityMessageCount(db, userId);
  markTableDirtyLazy('user_personality');
  return result;
};
export const applyPersonalityPatch = (userId, patch) => {
  const result = _applyPersonalityPatch(db, userId, patch);
  markTableDirtyLazy('user_personality');
  return result;
};
export const formatPersonalityForPrompt = (userId, ignSeed) => _formatPersonalityForPrompt(db, userId, ignSeed);




export function getImageDescription(imageKey) {
  const stmt = db.prepare('SELECT description FROM image_descriptions WHERE image_key = ?');
  const row = stmt.get(imageKey);
  return row ? row.description : null;
}




export function saveImageDescription(imageKey, description) {
  const stmt = db.prepare(`
    INSERT INTO image_descriptions (image_key, description, created_at)
    VALUES (?, ?, ?)
    ON CONFLICT(image_key) DO UPDATE SET
      description = excluded.description,
      created_at = excluded.created_at
  `);
  stmt.run(imageKey, description, Date.now());
  markTableDirtyLazy('image_descriptions');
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
      markTableDirtyLazy('pending_conversations');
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

/** Pass createdAt to keep the row when someone wrote again in the meantime. */
export async function removePendingConversation(channelId, createdAt = Date.now()) {
  let retries = 3;
  while (retries > 0) {
    try {
      const stmt = db.prepare('DELETE FROM pending_conversations WHERE channel_id = ? AND created_at <= ?');
      stmt.run(channelId, createdAt);
      markTableDirtyLazy('pending_conversations');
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
      } catch {}
    }
    return { ...r, username: parsedUsername };
  });
}

export function getExpiredPendingConversations(maxAgeMs) {
  const cutoff = Date.now() - maxAgeMs;
  const stmt = db.prepare('SELECT channel_id, user_id, username, guild_id, created_at FROM pending_conversations WHERE created_at <= ?');
  const rows = stmt.all(cutoff);
  return rows.map(r => {
    let parsedUsername = r.username;
    if (r.username.startsWith('{') && r.username.endsWith('}')) {
      try {
        parsedUsername = JSON.parse(r.username);
      } catch {}
    }
    return { ...r, username: parsedUsername };
  });
}







export const _test = {
  isRetryableDbError,
  isHardCorruptionError,
  handleRuntimeDbError
};
