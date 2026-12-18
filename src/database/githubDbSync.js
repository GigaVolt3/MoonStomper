import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { simpleGit } from 'simple-git';
import Database from 'libsql';
import { BETA_TABLE, getBetaDb, syncBetaTable, pruneBetaTable } from './betaChatDb.js';
import { acquireDbLock, releaseDbLock, waitForDb } from '../utils/dbLock.js';
import { githubFetchWithRetry, GithubRatePausedError } from '../utils/githubRateGuard.js';
import { memCheckpoint } from '../utils/resourceManager.js';




export const RESTORE_LIMITS = {
  maxTableBytes: parseInt(process.env.GHDB_MAX_TABLE_MB ?? '100', 10) * 1048576,
  maxRecordsPerBatch: Math.max(50, parseInt(process.env.GHDB_BATCH_RECORDS ?? '500', 10)),
  maxBatchBytes: Math.max(256 * 1024, parseInt(process.env.GHDB_BATCH_KB ?? '2048', 10) * 1024),
  maxConcurrentTables: 1,
};













export const EXPORT_GUARD = {
  maxShrinkRatio: 0.5,
  minRowsForShrinkCheck: 25,
  emptyJsonBytes: 4,
};


const _lastExportRowCounts = new Map();

// Set when boot restore fails/empties while GitHub is configured. Blocks all
// pushes until a successful pull/restore clears it (empty-overwrite hard stop).
let exportBlocked = false;

export function isGithubExportBlocked() {
  return exportBlocked;
}

export function _setExportBlockedForTests(value) {
  exportBlocked = Boolean(value);
}

function manifestPath() {
  return path.join(LOCAL_STORE_DIR, 'export-manifest.json');
}

export function persistExportManifest() {
  try {
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    fs.writeFileSync(manifestPath(), JSON.stringify({
      rowsByTable: Object.fromEntries(_lastExportRowCounts),
      bootRestoreOk: !exportBlocked,
      updatedAt: new Date().toISOString(),
    }, null, 2), 'utf8');
  } catch {}
}

function loadExportManifest() {
  try {
    const raw = fs.readFileSync(manifestPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [table, rows] of Object.entries(parsed.rowsByTable || {})) {
        _lastExportRowCounts.set(table, Number(rows) || 0);
      }
      if (parsed.bootRestoreOk === false) exportBlocked = true;
    }
  } catch {}
}



let _restoreFailedTables = new Set();

export function getLastExportRowCount(tableName) {
  return _lastExportRowCounts.get(tableName);
}


export function markTablesRestoreFailed(tableNames) {
  _restoreFailedTables = new Set((tableNames || []).filter(Boolean));
}
export function getRestoreFailedTables() {
  return [..._restoreFailedTables];
}

export function resetExportGuardState() {
  _lastExportRowCounts.clear();
  _restoreFailedTables = new Set();
  exportBlocked = false;
}






export function evaluateExportGuard(tableName, localRowCount, remoteBytes, baselineRowCount = _lastExportRowCounts.get(tableName)) {
  if (_restoreFailedTables.has(tableName)) {
    return { code: 'partial_restore', reason: `${tableName}: last restore failed to populate it` };
  }
  const rows = Number(localRowCount) || 0;
  if (rows === 0 && Number(remoteBytes) > EXPORT_GUARD.emptyJsonBytes) {
    return { code: 'emptied', reason: `${tableName}: local table is empty but the remote copy has rows` };
  }
  if (baselineRowCount != null && baselineRowCount >= EXPORT_GUARD.minRowsForShrinkCheck
      && rows < baselineRowCount * EXPORT_GUARD.maxShrinkRatio) {
    return {
      code: 'shrunk',
      reason: `${tableName}: ${rows} rows vs ${baselineRowCount} at last export (<${Math.round(EXPORT_GUARD.maxShrinkRatio * 100)}%)`
    };
  }
  return null;
}

// The beta chat mirror is pruned by retention, so a dirty-table flush may
// legitimately upload it empty (PRJ-46; allowEmpty). The periodic/boot/shutdown
// full exports are not triggered by deletions: there an empty local copy means
// a sidecar recreated after a restart, and must not replace a remote copy that
// still has rows.
export function evaluateBetaExportGuard(localRowCount, remoteBytes, { allowEmpty = false } = {}) {
  if (_restoreFailedTables.has(BETA_TABLE)) {
    return { code: 'partial_restore', reason: `${BETA_TABLE}: last restore failed to populate it` };
  }
  if (!allowEmpty && (Number(localRowCount) || 0) === 0 && Number(remoteBytes) > EXPORT_GUARD.emptyJsonBytes) {
    return { code: 'emptied', reason: `${BETA_TABLE}: local table is empty but the remote copy has rows` };
  }
  return null;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);







const LOCAL_STORE_DIR = process.env.GITHUB_DB_LOCAL_DIR
  ? path.resolve(process.env.GITHUB_DB_LOCAL_DIR)
  : path.resolve(__dirname, '.github_db_store');
export { LOCAL_STORE_DIR };











const SQL_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
function sqlIdent(name) {
  const s = String(name ?? '');
  if (!SQL_IDENT_RE.test(s)) {
    throw new Error(`Refusing to use invalid SQL identifier: ${JSON.stringify(s)}`);
  }
  return `"${s}"`;
}

function streamTableToJson(db, tableName, filePath) {
  const fd = fs.openSync(filePath, 'w');
  fs.writeSync(fd, '[\n');
  const stmt = db.prepare(`SELECT * FROM ${sqlIdent(tableName)}`);
  let first = true;
  let rowCount = 0;
  for (const row of stmt.iterate()) {
    if (!first) {
      fs.writeSync(fd, ',\n');
    }
    fs.writeSync(fd, '  ' + JSON.stringify(row));
    first = false;
    rowCount++;
  }
  fs.writeSync(fd, '\n]');
  fs.closeSync(fd);
  return rowCount;
}

// Run fn inside a single SQLite read transaction when available so a
// multi-table export is a point-in-time snapshot. Falls back to direct
// execution for handles without transaction support (test doubles).
export function withReadSnapshot(activeDb, fn) {
  if (activeDb && typeof activeDb.transaction === 'function') {
    return activeDb.transaction(fn)();
  }
  return fn();
}













const MAX_PENDING_ROW_BYTES = 32 * 1048576;











export function deleteRowsMissingFromSnapshot(activeDb, tableName, pkCols, seenKeys) {
  if (!Array.isArray(pkCols) || pkCols.length === 0 || !seenKeys || seenKeys.size === 0) return 0;
  const keyOf = (row) => pkCols.map(c => String(row[c])).join(':::');
  const selectCols = pkCols.map(c => sqlIdent(c)).join(', ');
  const existing = activeDb.prepare(`SELECT ${selectCols} FROM ${sqlIdent(tableName)}`).all();
  const stale = existing.filter(r => !seenKeys.has(keyOf(r)));
  if (stale.length === 0) return 0;
  const where = pkCols.map(c => `${sqlIdent(c)} = ?`).join(' AND ');
  const del = activeDb.prepare(`DELETE FROM ${sqlIdent(tableName)} WHERE ${where}`);
  activeDb.transaction(() => {
    for (const r of stale) del.run(...pkCols.map(c => r[c]));
  })();
  return stale.length;
}

// A stale schema.sql can recreate a table without columns the snapshot rows
// carry (e.g. events.team_mode). Add any missing column before inserting,
// instead of failing the whole table and leaving it empty.
export function ensureRestoreColumns(activeDb, tableName, keys, cache = new Map()) {
  let cols = cache.get(tableName);
  if (!cols) {
    cols = new Set();
    try { for (const c of activeDb.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`).all()) cols.add(c.name); } catch {}
    if (cols.size === 0) return;
    cache.set(tableName, cols);
  }
  for (const k of keys) {
    if (cols.has(k)) continue;
    try {
      activeDb.exec(`ALTER TABLE ${sqlIdent(tableName)} ADD COLUMN ${sqlIdent(k)}`);
      console.warn(`[GithubDbSync] Restore added missing column ${tableName}.${k}`);
    } catch (e) {
      if (!/duplicate column/i.test(e?.message || '')) throw e;
    }
    cols.add(k);
  }
}

export function streamRestoreTableFile(activeDb, tableName, filePath, opts = {}) {
  const maxRecords = opts.maxRecordsPerBatch ?? RESTORE_LIMITS.maxRecordsPerBatch;
  const maxBytes = opts.maxBatchBytes ?? RESTORE_LIMITS.maxBatchBytes;
  const isBeta = tableName === BETA_TABLE;
  // preferLocal: merge a remote snapshot into a table with unsynced local
  // edits. Remote-only rows are added, local rows are never replaced or
  // deleted. Needs a primary key, or INSERT OR IGNORE would duplicate rows.
  const preferLocal = Boolean(opts.preferLocal);
  if (preferLocal) {
    let hasPk = false;
    try { hasPk = activeDb.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`).all().some(c => c.pk > 0); } catch {}
    if (isBeta || !hasPk) return { rows: 0, batches: 0, skipped: true };
  }
  const reconcile = preferLocal ? false : (opts.reconcileDeletions ?? false);
  let pkCols = [];
  if (reconcile) {
    try {
      const colInfo = activeDb.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`).all();
      pkCols = colInfo.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
    } catch {}
  }
  const seenPks = reconcile && pkCols.length > 0 ? new Set() : null;


  const betaSeenIds = isBeta ? new Set() : null;
  const knownCols = new Map();
  const fd = fs.openSync(filePath, 'r');
  let stmt = null;
  let stmtKeys = null;
  let batch = [];
  let batchBytes = 0;
  let rows = 0;
  let batches = 0;
  const flush = () => {
    if (batch.length === 0) return;
    const rowsToWrite = batch;
    batch = [];
    batchBytes = 0;
    batches++;
    if (isBeta) {
      syncBetaTable(rowsToWrite);
      return;
    }
    activeDb.transaction(() => {
      for (const row of rowsToWrite) {
        const keys = Object.keys(row);
        if (!stmt || keys.length !== stmtKeys.length || keys.some((k, i) => k !== stmtKeys[i])) {
          stmtKeys = keys;
          ensureRestoreColumns(activeDb, tableName, keys, knownCols);
          const cols = keys.map(k => sqlIdent(k)).join(', ');
          stmt = activeDb.prepare(`INSERT OR ${preferLocal ? 'IGNORE' : 'REPLACE'} INTO ${sqlIdent(tableName)} (${cols}) VALUES (${keys.map(() => '?').join(', ')})`);
        }
        stmt.run(...stmtKeys.map(k => row[k]));
      }
    })();




    if (batches % 8 === 0) { try { activeDb.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch {} }
  };





  const submitBalanced = (text) => {
    let count = 0;
    let inStr = false;
    let esc = false;
    let depth = 0;
    let start = -1;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') {
        if (depth === 0) start = i;
        depth++;
      } else if (ch === '}') {
        if (depth === 0) continue;
        depth--;
        if (depth === 0 && start >= 0) {
          submit(text.slice(start, i + 1));
          count++;
          start = -1;
        }
      }
    }
    return count;
  };

  const submit = (objText) => {
    let parsed = null;
    try { parsed = JSON.parse(objText); } catch (e) {
      throw new SyntaxError(`unparseable row in ${tableName}.json: ${e.message}`);
    }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const row of list) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new SyntaxError(`unparseable row in ${tableName}.json: expected object`);
      }
      if (seenPks) seenPks.add(pkCols.map(c => String(row[c])).join(':::'));
      if (betaSeenIds && row.message_id) betaSeenIds.add(String(row.message_id));
      batch.push(row);
      batchBytes += objText.length;
      rows++;
      if (batch.length >= maxRecords || batchBytes >= maxBytes) flush();
    }
  };



  const stripOuter = (s) => {
    let t = s.trim();
    if (!t) return null;
    if (t[0] === '[') {
      t = t.slice(1).trimStart();
      if (!t) return null;
    }
    if (t === ']' || t === '],') return null;
    if (t.endsWith(']')) {

      t = t.slice(0, -1).trimEnd();
      if (!t) return null;
    }
    if (t.endsWith(',')) t = t.slice(0, -1).trimEnd();
    if (!t || t === '[' || t === ']') return null;
    return t;
  };
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n = 0;
    let tail = '';
    let pendingRaw = null;
    const handleLine = (rawLine) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return;
      if (pendingRaw !== null) {

        pendingRaw += '\n' + trimmed;
        if (pendingRaw.length > MAX_PENDING_ROW_BYTES) {
          throw new SyntaxError(`row exceeds ${MAX_PENDING_ROW_BYTES} bytes in ${tableName}.json`);
        }
        const cand = stripOuter(pendingRaw);
        if (cand === null) return;
        try {
          submit(cand);
          pendingRaw = null;
        } catch (e) {
          if (e instanceof SyntaxError && /unparseable row/.test(e.message)) {

            return;
          }
          throw e;
        }
        return;
      }
      const cand = stripOuter(trimmed);
      if (cand === null) return;
      try {
        submit(cand);
      } catch (e) {
        if (e instanceof SyntaxError && /unparseable row/.test(e.message)) {



          try {
            if (submitBalanced(cand) > 0) return;
          } catch (fallbackErr) {
            if (!(fallbackErr instanceof SyntaxError)) throw fallbackErr;

          }
          pendingRaw = trimmed;
          return;
        }
        throw e;
      }
    };
    while ((n = fs.readSync(fd, buf, 0, buf.length)) > 0) {
      const chunkText = tail + buf.subarray(0, n).toString('utf8');
      tail = '';
      const lines = chunkText.split('\n');
      tail = lines.pop();
      for (const line of lines) handleLine(line);
    }
    if (tail && tail.trim()) handleLine(tail);
    if (pendingRaw !== null) {

      const cand = stripOuter(pendingRaw);
      if (cand !== null) {
        try {
          submit(cand);
        } catch (e) {
          if (e instanceof SyntaxError && submitBalanced(cand) > 0) {

          } else throw e;
        }
      }
      pendingRaw = null;
    }
    flush();
    let reconciled = 0;


    if (rows > 0) {
      if (betaSeenIds) {
        reconciled = pruneBetaTable(betaSeenIds);
      } else if (seenPks) {
        reconciled = deleteRowsMissingFromSnapshot(activeDb, tableName, pkCols, seenPks);
      }
    }
    return { rows, batches, reconciled };
  } finally {
    try { fs.closeSync(fd); } catch {}
    try { stmt = null; } catch {}
  }
}







export function hashFileStreaming(filePath) {
  const h = crypto.createHash('sha1');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n = 0;
    while ((n = fs.readSync(fd, buf, 0, buf.length)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

export function filesEqualStreaming(aPath, bPath) {
  let aStat, bStat;
  try {
    aStat = fs.statSync(aPath);
    bStat = fs.statSync(bPath);
  } catch {
    return false;
  }
  if (aStat.size !== bStat.size) return false;
  if (aStat.size === 0) return true;
  return hashFileStreaming(aPath) === hashFileStreaming(bPath);
}





export function fileHasConflictMarkers(filePath) {
  let fd;
  try { fd = fs.openSync(filePath, 'r'); } catch { return false; }
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let tail = '';
    let n = 0;
    const scan = (text) => {
      const lines = text.split('\n');
      tail = lines.pop();
      for (const line of lines) {
        if (line.startsWith('<<<<<<< ') || line === '|||||||' || line === '=======' || line.startsWith('>>>>>>> ')) return true;
      }
      return false;
    };
    while ((n = fs.readSync(fd, buf, 0, buf.length)) > 0) {
      if (scan(tail + buf.subarray(0, n).toString('utf8'))) return true;
    }
    const last = tail;
    return last.startsWith('<<<<<<< ') || last === '|||||||' || last === '=======' || last.startsWith('>>>>>>> ');
  } catch {
    return false;
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}


function splitConflictSides(content) {
  const ours = [];
  const theirs = [];
  let side = null;
  for (const line of content.split('\n')) {
    if (line.startsWith('<<<<<<< ')) { side = 'ours'; continue; }
    if (line === '|||||||') continue;
    if (line === '=======') { if (side === 'ours') side = 'theirs'; continue; }
    if (line.startsWith('>>>>>>> ')) { side = null; continue; }
    if (side === 'theirs') theirs.push(line);
    else ours.push(line);
  }
  return { ours: ours.join('\n'), theirs: theirs.join('\n') };
}





export function recoverConflictedTableJson(content, tableName = '?') {
  const { ours, theirs } = splitConflictSides(content);
  let oursRows = null;
  let theirsRows = null;
  try { const v = JSON.parse(ours); if (Array.isArray(v)) oursRows = v; } catch {}
  try { const v = JSON.parse(theirs); if (Array.isArray(v)) theirsRows = v; } catch {}
  if (!oursRows && !theirsRows) {
    throw new SyntaxError(`unrecoverable conflicted JSON for table ${tableName}: neither side parses`);
  }
  const seen = new Set();
  const rows = [];
  for (const r of [...(oursRows || []), ...(theirsRows || [])]) {
    const k = JSON.stringify(r);
    if (!seen.has(k)) { seen.add(k); rows.push(r); }
  }
  return { rows, ours: (oursRows || []).length, theirs: (theirsRows || []).length };
}




export function parseTableJsonWithRecovery(content, tableName = '?') {
  try {
    return { rows: JSON.parse(content), recovered: null };
  } catch (parseErr) {
    if (!/^(<{7} |={7}$|>{7} )/m.test(content)) throw parseErr;
    const rec = recoverConflictedTableJson(content, tableName);
    console.log(`[GithubDbSync] Recovered conflicted ${tableName}.json: union of ${rec.ours}+${rec.theirs} rows.`);
    return { rows: rec.rows, recovered: rec };
  }
}





export function healWorktreeFileIfConflicted(activeDb, tableFilePath, tableName) {
  try {
    if (!fileHasConflictMarkers(tableFilePath)) return { healed: false };
  } catch { return { healed: false }; }
  let content;
  try { content = fs.readFileSync(tableFilePath, 'utf8'); } catch { return { healed: false }; }
  let rec;
  try {
    rec = recoverConflictedTableJson(content, tableName);
  } catch (e) {
    console.warn(`[GithubDbSync] Conflicted ${tableName}.json unrecoverable, keeping local rows:`, e.message);
    return { healed: false };
  }
  content = null;
  try {
    let stmt = null;
    let stmtKeys = null;
    const colCache = new Map();
    activeDb.transaction(() => {
      for (const row of rec.rows) {
        const keys = Object.keys(row);
        if (!stmt || keys.length !== stmtKeys.length || keys.some((k, i) => k !== stmtKeys[i])) {
          stmtKeys = keys;
          ensureRestoreColumns(activeDb, tableName, keys, colCache);
          const cols = keys.map(k => sqlIdent(k)).join(', ');
          stmt = activeDb.prepare(`INSERT OR REPLACE INTO ${sqlIdent(tableName)} (${cols}) VALUES (${keys.map(() => '?').join(', ')})`);
        }
        stmt.run(...stmtKeys.map(k => row[k]));
      }
    })();
  } catch (e) {
    console.warn(`[GithubDbSync] Heal upsert failed for ${tableName}:`, e.message);
    return { healed: false };
  }
  console.log(`[GithubDbSync] Healed conflicted ${tableName}.json: union of ${rec.ours}+${rec.theirs} rows upserted locally.`);
  return { healed: true, rows: rec.rows.length };
}

function processTableDiffSmart(activeDb, tableName, filePath) {

  if (fileHasConflictMarkers(filePath)) {
    const rawJson = fs.readFileSync(filePath, 'utf8');
    const rows = JSON.parse(rawJson);
    if (tableName === BETA_TABLE) {
      if (Array.isArray(rows)) { syncBetaTable(rows); return rows.length; }
      return 0;
    }
    if (Array.isArray(rows)) { syncTableDiffSmart(activeDb, tableName, rows); return rows.length; }
    return 0;
  }
  const r = streamRestoreTableFile(activeDb, tableName, filePath);
  return r.rows;
}


let backupInterval = null;
let isFullSyncing = false;

let _lastGithubSyncTime = 0;
let _lastGithubSyncStatus = 'never';
let _lastGithubSyncError = null;
let _lastGithubCommitSha = null;
let _lastTablesCount = 0;
let _lastRowsCount = 0;
let _lastSyncDurationMs = 0;


let pullSyncInterval = null;
let pullSyncInProgress = false;
let _lastPullTime = 0;
let _lastPullStatus = 'never';
let _lastPullError = null;
let _lastPullTablesCount = 0;
let _lastPullRowsCount = 0;

// Complete-database export: every user table is synced. Only derived SQLite
// internals are excluded (sqlite_sequence is repaired on restore instead).
export const EXCLUDED_TABLES = new Set(['sqlite_sequence', 'sqlite_stat1']);




export const TIER0_TABLES = new Set([
  'beta_discord_messages',
  'events',
  'event_participants',
  'event_teams',
  'event_reminders',
  'event_templates',
  'event_settings',
  'event_custom_fields',
  'event_form_responses',
  'event_guild_roles',
  'event_event_roles',
  'tournament_judges',
  'tournament_matches',
  'user_notification_settings',
  'user_notifications',
  'user_server_notification_settings',
  'guild_notification_policy',
  'guild_joining_policy',
  'server_join_requests',
  'beta_channel_reads',
  'user_channel_mutes',
  'user_channel_levels',
  'user_push_tokens',
]);

const dirtyTables = new Set();

function dirtyFilePath() {
  return path.join(LOCAL_STORE_DIR, 'dirty.json');
}

export function persistDirtyTablesNow() {
  try {
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    fs.writeFileSync(dirtyFilePath(), JSON.stringify([...dirtyTables]), 'utf8');
  } catch {}
}

let _dirtyPersistTimer = null;
function persistDirtyDebounced() {
  if (_dirtyPersistTimer) return;
  _dirtyPersistTimer = setTimeout(() => {
    _dirtyPersistTimer = null;
    persistDirtyTablesNow();
  }, 1000);
  _dirtyPersistTimer.unref?.();
}

// Reload persisted sync state (dirty queue + export guard baseline/manifest).
try {
  const rawDirty = fs.readFileSync(dirtyFilePath(), 'utf8');
  const parsedDirty = JSON.parse(rawDirty);
  if (Array.isArray(parsedDirty)) {
    for (const t of parsedDirty) if (typeof t === 'string' && t) dirtyTables.add(t);
  }
} catch {}
loadExportManifest();




const PROTECTED_SYNC_TABLES = new Set([
  'user_notifications',
  'user_notification_settings',
  'user_server_notification_settings',
  'guild_notification_policy',
  'guild_joining_policy',
  'server_join_requests',
  'beta_channel_reads',
  'user_channel_mutes',
  'user_channel_levels',
  'user_push_tokens'
]);


















export const RECONCILE_SKIP_TABLES = new Set([
  ...PROTECTED_SYNC_TABLES,
  'welcome_dm_sent',
  'key_prompt_sent',
  'guild_key_prompt_sent',
  'system_stats',
  'app_link_codes',
  'user_presence',
  'media_chunks',
  'guide_page_locks',
  'pending_conversations'
]);


export function shouldReconcileTable(tableName) {
  return !RECONCILE_SKIP_TABLES.has(tableName) && !EXCLUDED_TABLES.has(tableName);
}

let prioritySyncInterval = null;
let prioritySyncInProgress = false;
// Set when a flush is requested while a sync is running: exactly one extra
// coalesced pass runs immediately after the in-flight pass (never dropped).
let pendingResync = false;

export function _setSyncFlagsForTests(partial = {}) {
  if ('isFullSyncing' in partial) isFullSyncing = Boolean(partial.isFullSyncing);
  if ('prioritySyncInProgress' in partial) prioritySyncInProgress = Boolean(partial.prioritySyncInProgress);
  if ('pullSyncInProgress' in partial) pullSyncInProgress = Boolean(partial.pullSyncInProgress);
  if ('pendingResync' in partial) pendingResync = Boolean(partial.pendingResync);
}

export function getSyncFlagsForTests() {
  return { isFullSyncing, prioritySyncInProgress, pullSyncInProgress, pendingResync };
}

export async function waitForSyncIdle(timeoutMs = 15000) {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  while (isFullSyncing || prioritySyncInProgress || pullSyncInProgress) {
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
  return true;
}
let _lastPrioritySyncTime = 0;
let _lastPrioritySyncStatus = 'never';

export function getGithubDbConfig() {
  const rawRepo = process.env.GITHUB_DB_REPO || 'sujoykar0308-sys/MoonStomper-Database';
  const cleanRepo = rawRepo.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
  const token = process.env.GITHUB_DB_TOKEN || process.env.GITHUB_TOKEN || null;
  const branch = process.env.GITHUB_DB_BRANCH || 'main';

  return {
    repo: cleanRepo,
    token,
    branch,
    configured: Boolean(cleanRepo && token)
  };
}

export function isGithubDbConfigured() {
  return getGithubDbConfig().configured;
}

export function getGithubDbSyncStatus() {
  const config = getGithubDbConfig();
  return {
    configured: config.configured,
    repo: config.repo,
    branch: config.branch,
    lastSyncTime: _lastGithubSyncTime,
    lastSyncStatus: _lastGithubSyncStatus,
    lastSyncError: _lastGithubSyncError,
    lastCommitSha: _lastGithubCommitSha,
    tablesCount: _lastTablesCount,
    rowsCount: _lastRowsCount,
    durationMs: _lastSyncDurationMs,
    staleSecs: _lastGithubSyncTime ? Math.floor((Date.now() - _lastGithubSyncTime) / 1000) : null,
    priorityDirtyTables: [...dirtyTables],
    lastPrioritySyncTime: _lastPrioritySyncTime,
    lastPrioritySyncStatus: _lastPrioritySyncStatus,
    lastPullTime: _lastPullTime,
    lastPullStatus: _lastPullStatus,
    lastPullError: _lastPullError,
    lastPullTablesCount: _lastPullTablesCount,
    lastPullRowsCount: _lastPullRowsCount
  };
}

function getAuthenticatedRemoteUrl() {
  const config = getGithubDbConfig();
  if (!config.configured) return null;
  return `https://x-access-token:${config.token}@github.com/${config.repo}.git`;
}




async function ensureLocalGitRepo() {
  const config = getGithubDbConfig();
  const remoteUrl = getAuthenticatedRemoteUrl();
  if (!remoteUrl) throw new Error('GitHub DB not configured');

  if (!fs.existsSync(LOCAL_STORE_DIR)) {
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
  }

  const gitDir = path.join(LOCAL_STORE_DIR, '.git');
  if (!fs.existsSync(gitDir)) {
    console.log(`[GithubDbSync] Initializing local git cache from ${config.repo} (${config.branch})...`);
    try {
      await simpleGit().clone(remoteUrl, LOCAL_STORE_DIR, ['--depth', '1', '--branch', config.branch]);
    } catch (cloneErr) {
      console.log(`[GithubDbSync] Clone failed (fresh repo), initializing fresh repo...`);
      const git = simpleGit(LOCAL_STORE_DIR);
      await git.init();
      await git.addRemote('origin', remoteUrl).catch(() => null);
      await git.checkoutLocalBranch(config.branch).catch(() => null);
    }
  } else {

    const git = simpleGit(LOCAL_STORE_DIR);
    try {
      await git.remote(['set-url', 'origin', remoteUrl]).catch(() => null);
      await git.fetch('origin', config.branch, { '--depth': '1' });
      await git.checkout(config.branch).catch(() => null);
      await git.pull('origin', config.branch, { '--rebase': 'true' }).catch(() => null);
    } catch (fetchErr) {
      console.warn('[GithubDbSync] Local git cache fetch notice:', fetchErr.message);
    }
  }

  const git = simpleGit(LOCAL_STORE_DIR);
  await git.addConfig('user.name', 'MoonStomper-Bot', false, 'local').catch(() => null);
  await git.addConfig('user.email', 'bot@moonstomper.internal', false, 'local').catch(() => null);
  return git;
}




async function githubApiRequest(endpoint, method = 'GET', body = null) {
  const { repo, token } = getGithubDbConfig();
  if (!token) throw new Error('GitHub DB Token not configured (GITHUB_DB_TOKEN)');

  const url = `https://api.github.com/repos/${repo}/${endpoint.replace(/^\/+/, '')}`;
  const headers = {
    'Accept': 'application/vnd.github.v3+json',
    'Authorization': `Bearer ${token}`,
    'User-Agent': 'MoonStomper-DbSync/1.0'
  };

  if (body) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await githubFetchWithRetry((...a) => globalThis.fetch(...a), url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000)
    }, { mutating: method !== 'GET' });
  } catch (err) {
    if (err instanceof GithubRatePausedError || err?.code === 'GITHUB_RATE_PAUSED') {
      setRestBackoff(30000);
      return {
        ok: false,
        status: 503,
        headers: { get: () => null },
        text: async () => 'github_rate_paused',
        json: async () => ({ message: 'github_rate_paused' }),
      };
    }
    throw err;
  }

  if (res.status === 403 || res.status === 429 || res.status >= 500) {
    setRestBackoff();
  }

  return res;
}




export async function uploadGithubBlob(contentStr) {
  const blobRes = await githubApiRequest('git/blobs', 'POST', {
    content: Buffer.from(contentStr).toString('base64'),
    encoding: 'base64'
  });
  if (!blobRes.ok) {
    const errText = await blobRes.text();
    throw new Error(`Failed to create blob: ${errText}`);
  }
  const blobData = await blobRes.json();
  return blobData.sha;
}

// Stream a file's git blob SHA without loading the whole file into RAM.
export async function gitBlobShaOfFile(filePath) {
  const size = fs.statSync(filePath).size;
  const hash = crypto.createHash('sha1');
  hash.update(`blob ${size}\0`);
  await new Promise((resolve, reject) => {
    const rs = fs.createReadStream(filePath);
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('end', resolve);
    rs.on('error', reject);
  });
  return hash.digest('hex');
}

// Upload a file as a GitHub blob by streaming base64 chunks (bounded memory:
// one chunk at a time; the JSON body is still assembled per blob-API design,
// but the source file is never read whole and no duplicate string copy of the
// raw content is held).
export async function uploadGithubBlobFile(filePath) {
  const chunks = [];
  await new Promise((resolve, reject) => {
    const rs = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
    rs.on('data', (chunk) => chunks.push(chunk));
    rs.on('end', resolve);
    rs.on('error', reject);
  });
  const content = Buffer.concat(chunks).toString('base64');
  chunks.length = 0;
  const blobRes = await githubApiRequest('git/blobs', 'POST', {
    content,
    encoding: 'base64'
  });
  if (!blobRes.ok) {
    const errText = await blobRes.text();
    throw new Error(`Failed to create blob: ${errText}`);
  }
  const blobData = await blobRes.json();
  return blobData.sha;
}

export async function commitGithubTree(files, commitMessage) {
  const config = getGithubDbConfig();
  if (!config.configured) return { success: false, reason: 'unconfigured' };

  // Upload blobs once (content-addressed); retries only rebuild tree/commit
  // on the freshest parent. force:false means a concurrent commit landing
  // mid-flight yields 422 -> refetch + retry, never a clobber.
  const treeItems = [];
  let parentCommitSha = null;
  const MAX_ATTEMPTS = 3;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const refRes = await githubApiRequest(`git/ref/heads/${config.branch}`, 'GET');
    if (!refRes.ok) throw new Error(`Failed to get ref: ${refRes.status}`);
    const refData = await refRes.json();
    parentCommitSha = refData.object.sha;

    if (attempt === 1) {
      for (const file of files) {
        if (file.sha) {
          treeItems.push({
            path: file.path,
            mode: '100644',
            type: 'blob',
            sha: file.sha
          });
          continue;
        }
        const sha = await uploadGithubBlob(file.content);
        treeItems.push({
          path: file.path,
          mode: '100644',
          type: 'blob',
          sha: sha
        });
      }
    }

    const treeRes = await githubApiRequest('git/trees', 'POST', {
      base_tree: parentCommitSha,
      tree: treeItems
    });
    if (!treeRes.ok) {
      const errText = await treeRes.text();
      throw new Error(`Failed to create tree (${treeRes.status}): ${errText}`);
    }
    const treeData = await treeRes.json();

    const commitRes = await githubApiRequest('git/commits', 'POST', {
      message: commitMessage,
      tree: treeData.sha,
      parents: [parentCommitSha]
    });
    if (!commitRes.ok) {
      const errText = await commitRes.text();
      throw new Error(`Failed to create commit (${commitRes.status}): ${errText}`);
    }
    const commitData = await commitRes.json();

    const updateRes = await githubApiRequest(`git/refs/heads/${config.branch}`, 'PATCH', {
      sha: commitData.sha,
      force: false
    });
    if (!updateRes.ok) {
      const errText = await updateRes.text();
      if ((updateRes.status === 422 || /non-fast-forward|not a descendant/i.test(errText)) && attempt < MAX_ATTEMPTS) {
        console.warn(`[GithubDbSync] Ref moved during commit (attempt ${attempt}/${MAX_ATTEMPTS}); refetching parent and retrying on new tip.`);
        continue;
      }
      throw new Error(`Failed to update ref (${updateRes.status}): ${errText}`);
    }

    return { success: true, sha: commitData.sha };
  }
  throw new Error(`Failed to update ref: remote kept moving after ${MAX_ATTEMPTS} attempts (parent ${parentCommitSha})`);
}




export async function commitGithubFile(filePath, textContent, commitMessage) {
  const config = getGithubDbConfig();
  if (!config.configured) return { success: false, reason: 'unconfigured' };

  const base64Content = Buffer.from(textContent, 'utf8').toString('base64');

  let existingSha = null;
  try {
    const getRes = await githubApiRequest(`contents/${filePath}?ref=${config.branch}`, 'GET');
    if (getRes.ok) {
      const getData = await getRes.json();
      existingSha = getData.sha || null;
    }
  } catch {}

  const putBody = {
    message: commitMessage,
    content: base64Content,
    branch: config.branch,
    ...(existingSha ? { sha: existingSha } : {})
  };

  const res = await githubApiRequest(`contents/${filePath}`, 'PUT', putBody);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub commit failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  return { success: true, sha: data.commit?.sha };
}





// Binary files (e.g. compressed guild activity screenshots). Content-addressed
// callers pass unique paths, so an existing file means "already stored".
export async function commitGithubBinary(filePath, buffer, commitMessage) {
  const config = getGithubDbConfig();
  if (!config.configured) return { success: false, reason: 'unconfigured' };
  try {
    const head = await githubApiRequest(`contents/${filePath}?ref=${config.branch}`, 'GET');
    if (head.ok) return { success: true, existed: true };
  } catch {}
  const res = await githubApiRequest(`contents/${filePath}`, 'PUT', {
    message: commitMessage,
    content: Buffer.from(buffer).toString('base64'),
    branch: config.branch,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub binary commit failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  return { success: true, sha: data.commit?.sha };
}

export async function fetchGithubBinary(filePath) {
  const config = getGithubDbConfig();
  if (!config.configured) return null;
  try {
    const res = await githubApiRequest(`contents/${filePath}?ref=${config.branch}`, 'GET');
    if (!res.ok) return null;
    const data = await res.json();
    if (data.content) return Buffer.from(String(data.content).replace(/\s/g, ''), 'base64');
    if (data.download_url) {
      const dl = await fetch(data.download_url, { headers: { Authorization: `Bearer ${config.token}`, 'User-Agent': 'MoonStomper-DbSync/1.0' } });
      if (dl.ok) return Buffer.from(await dl.arrayBuffer());
    }
  } catch {}
  return null;
}

export async function fetchGithubFile(filePath) {
  const config = getGithubDbConfig();
  if (!config.configured) return null;


  const localFilePath = path.join(LOCAL_STORE_DIR, filePath);
  if (fs.existsSync(localFilePath)) {
    try {
      return fs.readFileSync(localFilePath, 'utf8');
    } catch {}
  }


  try {
    const res = await githubApiRequest(`contents/${filePath}?ref=${config.branch}`, 'GET');
    if (!res.ok) return null;

    const data = await res.json();
    if (data.content) {
      const cleanB64 = data.content.replace(/\s/g, '');
      return Buffer.from(cleanB64, 'base64').toString('utf8');
    } else if (data.download_url) {
      const dlRes = await fetch(data.download_url, {
        headers: {
          'Authorization': `Bearer ${config.token}`,
          'User-Agent': 'MoonStomper-DbSync/1.0'
        }
      });
      if (dlRes.ok) return await dlRes.text();
    }
    return null;
  } catch {
    return null;
  }
}




export async function syncTableToGithub(tableName, dbInstance = null, deps = {}) {
  const config = getGithubDbConfig();
  if (!config.configured) return { success: false, reason: 'unconfigured' };
  if (exportBlocked) return { success: false, reason: 'boot_restore_failed', table: tableName };


  const ensureRepo = deps.ensureRepo || ensureLocalGitRepo;

  let activeDb = dbInstance;
  if (!activeDb) {
    const mod = await import('./memoryDb.js');
    activeDb = mod.db;
  }
  if (!activeDb) return { success: false, reason: 'no_db' };



  const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
  const targetPath = path.join(tablesDir, `${tableName}.json`);
  const streamTable = () => {
    if (!fs.existsSync(tablesDir)) fs.mkdirSync(tablesDir, { recursive: true });
    const rowCount = streamTableToJson(activeDb, tableName, targetPath + '.tmp');
    if (filesEqualStreaming(targetPath, targetPath + '.tmp')) {
      try { fs.unlinkSync(targetPath + '.tmp'); } catch {}
    } else {
      fs.renameSync(targetPath + '.tmp', targetPath);
    }
    return rowCount;
  };
  try {

    try {
      const git = await ensureRepo();






      await git.fetch('origin', config.branch, { '--depth': '2' }).catch(() => null);
      await git.reset(['hard', `origin/${config.branch}`]).catch(() => null);



      const rowCount = streamTable();

      await git.add(`tables/${tableName}.json`);
      const status = await git.status();
      if (status.files.length > 0) {
        const commitMsg = `update(db): sync ${tableName} (${rowCount} rows) [${new Date().toISOString()}]`;
        await git.commit(commitMsg);
        await git.push('origin', config.branch);
      }
      return { success: true, table: tableName, rows: rowCount };
    } catch (gitErr) {
      if (isRestBackedOff()) {
        return { success: false, table: tableName, reason: 'rest_backoff' };
      }



      let rowCount = 0;
      try { rowCount = streamTable(); } catch {}
      let jsonStr = null;
      try { jsonStr = fs.readFileSync(targetPath, 'utf8'); } catch {}
      if (jsonStr == null) return { success: false, table: tableName, error: gitErr.message };
      const commitMsg = `update(db): sync ${tableName} (${rowCount} rows) [${new Date().toISOString()}]`;
      await commitGithubFile(`tables/${tableName}.json`, jsonStr, commitMsg);
      jsonStr = null;
      return { success: true, table: tableName, rows: rowCount };
    }
  } catch (err) {
    console.warn(`[GithubDbSync] Failed to sync table ${tableName} to GitHub:`, err.message);
    return { success: false, error: err.message };
  }
}






export function markTableDirty(tableName) {
  if (!isGithubDbConfigured()) return;
  if (!dirtyTables.has(tableName)) {
    dirtyTables.add(tableName);
    persistDirtyDebounced();
  }
}

export function getDirtyTables() {
  return [...dirtyTables];
}






let _restBackoffUntil = 0;
const REST_BACKOFF_MS = 2 * 60 * 1000;



const REST_COMMIT_BATCH = Math.max(1, parseInt(process.env.GHDB_REST_BATCH ?? '100', 10));



const REST_MAX_FILE_MB = Math.max(1, parseInt(process.env.GHDB_REST_MAX_MB ?? '30', 10));
function restFileTooBig(content) {
  return Buffer.byteLength(content, 'utf8') > REST_MAX_FILE_MB * 1048576;
}
function isRestBackedOff() {
  return Date.now() < _restBackoffUntil;
}

function setRestBackoff(ms = REST_BACKOFF_MS) {
  _restBackoffUntil = Date.now() + ms;
}







export async function pushTablesToGithub(tableNames, dbInstance = null) {
  const config = getGithubDbConfig();
  if (!config.configured) return { success: false, reason: 'unconfigured' };
  if (exportBlocked) return { success: false, reason: 'boot_restore_failed', results: tableNames.map(t => ({ table: t, success: false, guarded: true, code: 'boot_restore_failed' })) };
  if (!tableNames.length) return { success: true, results: [] };

  let activeDb = dbInstance;
  if (!activeDb) {
    const mod = await import('./memoryDb.js');
    activeDb = mod.db;
  }
  if (!activeDb) return { success: false, reason: 'no_db' };

  try {
    const git = await ensureLocalGitRepo();
    const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
    if (!fs.existsSync(tablesDir)) fs.mkdirSync(tablesDir, { recursive: true });

    await git.fetch('origin', config.branch, { '--depth': '2' }).catch(() => null);
    await git.reset(['hard', `origin/${config.branch}`]).catch(() => null);








    let totalRows = 0;
    const results = [];
    const targets = [];
    const __streamAllTables = () => {
    for (const tableName of tableNames) {
      try {
        const tableFilePath = path.join(tablesDir, `${tableName}.json`);



        healWorktreeFileIfConflicted(activeDb, tableFilePath, tableName);
        const rowCount = streamTableToJson(activeDb, tableName, tableFilePath + '.tmp');


        let remoteBytes = 0;
        try { remoteBytes = fs.statSync(tableFilePath).size; } catch {}
        const guard = tableName === BETA_TABLE
          ? evaluateBetaExportGuard(rowCount, remoteBytes, { allowEmpty: true })
          : evaluateExportGuard(tableName, rowCount, remoteBytes);
        if (guard) {
          try { fs.unlinkSync(tableFilePath + '.tmp'); } catch {}
          console.error(`[GithubDbSync] PRIORITY EXPORT SKIPPED (${guard.code}): ${guard.reason}`);
          results.push({ table: tableName, success: false, guarded: true, code: guard.code, error: guard.reason });
          continue;
        }

        let changed = true;
        try {
          changed = !filesEqualStreaming(tableFilePath, tableFilePath + '.tmp');
        } catch { changed = true; }
        if (changed) {
          fs.renameSync(tableFilePath + '.tmp', tableFilePath);
          targets.push(`tables/${tableName}.json`);
        } else {
          fs.unlinkSync(tableFilePath + '.tmp');
        }
        totalRows += rowCount;
        _lastExportRowCounts.set(tableName, rowCount);
        results.push({ table: tableName, success: true, rows: rowCount });
      } catch (tableErr) {
        try { fs.unlinkSync(path.join(tablesDir, `${tableName}.json.tmp`)); } catch {}
        results.push({ table: tableName, success: false, error: tableErr.message });
      }
    }
    };
    withReadSnapshot(activeDb, __streamAllTables);

    if (targets.length > 0) {
      const commitMsg = `update(db): sync ${targets.length} table(s) (${totalRows} rows) [${new Date().toISOString()}]`;
      let pushed = false;
      let lastPushErr = null;
      for (let attempt = 1; attempt <= 3 && !pushed; attempt++) {
        try {
          await git.add(targets);
          const status = await git.status();
          if (status.files.length > 0) {
            await git.commit(commitMsg);
            await git.push('origin', config.branch);
          }
          pushed = true;
        } catch (pushErr) {
          lastPushErr = pushErr;
          if (attempt >= 3) break;
          console.warn(`[GithubDbSync] Push rejected (attempt ${attempt}/3): ${pushErr.message}; refetching origin tip and re-streaming targets.`);
          await git.fetch('origin', config.branch, { '--depth': '2' }).catch(() => null);
          await git.reset(['hard', `origin/${config.branch}`]).catch(() => null);
          withReadSnapshot(activeDb, () => {
            for (const relPath of targets) {
              const tName = path.basename(relPath, '.json');
              try {
                const fp = path.join(tablesDir, `${tName}.json`);
                healWorktreeFileIfConflicted(activeDb, fp, tName);
                streamTableToJson(activeDb, tName, fp);
              } catch (reErr) {
                console.warn(`[GithubDbSync] Re-stream ${tName} failed:`, reErr.message);
              }
            }
          });
        }
      }
      if (!pushed) throw lastPushErr || new Error('git push failed after 3 attempts');
      persistExportManifest();
    }
    return { success: true, results };
  } catch (gitErr) {
    if (isRestBackedOff()) {
      return { success: false, error: 'REST API in backoff; skipping fallback', results: tableNames.map(t => ({ table: t, success: false, error: gitErr.message })) };
    }
    try {

      let batch = [];
      const flushBatch = async () => {
        if (!batch.length) return;
        const files = batch;
        batch = [];
        const commitMsg = `update(db): sync ${files.length} table(s) [${new Date().toISOString()}]`;
        await commitGithubTree(files, commitMsg);
      };
      const restResults = [];
      for (const tableName of tableNames) {
        if (isRestBackedOff()) {
          restResults.push({ table: tableName, success: false, guarded: true, code: 'rest_backoff', error: 'REST API in backoff' });
          continue;
        }
        const tableFilePath = path.join(LOCAL_STORE_DIR, 'tables', `${tableName}.json`);




        const exists = fs.existsSync(tableFilePath);
        if (exists && !fs.statSync(tableFilePath).size) {
          restResults.push({ table: tableName, success: false, guarded: true, code: 'empty_file', error: `${tableName}.json is empty` });
          continue;
        }
        if (exists && fs.statSync(tableFilePath).size > REST_MAX_FILE_MB * 1048576) {
          console.warn(`[GithubDbSync] REST skip: ${tableName}.json exceeds ${REST_MAX_FILE_MB}MB — remote keeps previous snapshot.`);
          restResults.push({ table: tableName, success: false, guarded: true, code: 'too_large', error: `${tableName}.json exceeds ${REST_MAX_FILE_MB}MB REST cap` });
          continue;
        }
        try {
          if (!exists) streamTableToJson(activeDb, tableName, tableFilePath);
          if (fs.statSync(tableFilePath).size > REST_MAX_FILE_MB * 1048576) {
            restResults.push({ table: tableName, success: false, guarded: true, code: 'too_large', error: `${tableName}.json exceeds ${REST_MAX_FILE_MB}MB REST cap` });
            continue;
          }
          const sha = await uploadGithubBlobFile(tableFilePath);
          batch.push({ path: `tables/${tableName}.json`, sha });
          restResults.push({ table: tableName, success: true });
          if (batch.length >= REST_COMMIT_BATCH) await flushBatch();
        } catch (tableRestErr) {
          restResults.push({ table: tableName, success: false, error: tableRestErr.message });
        }
      }
      await flushBatch();
      persistExportManifest();
      return { success: restResults.every(r => r.success || isParkedGuardResult(r)), results: restResults };
    } catch (restErr) {
      setRestBackoff();
      console.warn('[GithubDbSync] REST fallback failed, entering 2min backoff:', restErr.message);
      return { success: false, error: restErr.message, results: tableNames.map(t => ({ table: t, success: false, error: restErr.message })) };
    }
  }
}

// Export-guard refusals ("local table is empty but the remote has rows", a
// table that shrank too much, a file over the size cap) give the same answer
// on every retry until the table itself changes. Re-queueing them made the
// 75s priority sync run forever (fetch, reset, export, push each pass) and
// kept the free Render instance at its CPU cap. The next write to the table
// marks it dirty again, so parking it loses nothing.
const PARKED_GUARD_CODES = new Set(['emptied', 'shrunk', 'partial_restore', 'too_large', 'empty_file']);
export function isParkedGuardResult(res) {
  return Boolean(res && res.guarded && PARKED_GUARD_CODES.has(res.code));
}

export async function flushDirtyTables(deps = {}) {
  if (!isGithubDbConfigured()) return { success: false, reason: 'unconfigured' };
  if (exportBlocked) return { success: false, reason: 'boot_restore_failed' };

  // Single-flight coalescing: never drop a flush request. If another sync is
  // running, flag pendingResync so exactly one extra pass runs right after.
  if (prioritySyncInProgress || isFullSyncing || pullSyncInProgress) {
    pendingResync = true;
    return { success: false, reason: 'already_syncing', queued: true };
  }
  prioritySyncInProgress = true;
  const start = Date.now();
  const pushTables = deps.pushTablesToGithub || pushTablesToGithub;
  let results = [];
  try {
    let pass = 0;
    do {
      pendingResync = false;
      pass++;
      const tables = [...dirtyTables];
      dirtyTables.clear();
      results = [];
      if (tables.length === 0) break;
      const betaTables = tables.filter(t => t === BETA_TABLE);
      const mainTables = tables.filter(t => t !== BETA_TABLE);
      const pushAll = async () => {
        const out = [];
        if (mainTables.length) {
          const r = await pushTables(mainTables);
          out.push(...(r.results || []));
          if (!r.success) return { out, ok: false };
        }
        if (betaTables.length) {
          let betaDb = null;
          try { betaDb = getBetaDb(); } catch {}
          if (!betaDb) return { out: [...out, ...betaTables.map(t => ({ table: t, success: false, error: 'no_beta_db' }))], ok: false };
          const r = await pushTables(betaTables, betaDb);
          out.push(...(r.results || []));
          if (!r.success) return { out, ok: false };
        }
        return { out, ok: true };
      };
      try {
        const r = await pushAll();
        results = r.out || [];
        if (!r.ok) {
          for (const t of tables) dirtyTables.add(t);
        } else {
          for (const res of results) {
            if (!res.success && !isParkedGuardResult(res)) dirtyTables.add(res.table);
          }
        }
      } catch (err) {
        results = tables.map(t => ({ table: t, success: false, error: err.message }));
        for (const t of tables) dirtyTables.add(t);
      }
      // One coalesced extra pass if flushes were requested mid-flight (or new
      // writes landed during the push). Bounded: loop only while flagged.
    } while (pendingResync && dirtyTables.size > 0 && pass < 10);
  } finally {
    prioritySyncInProgress = false;
    persistDirtyTablesNow();
  }
  _lastPrioritySyncTime = Date.now();
  _lastPrioritySyncStatus = results.length > 0 && results.every(r => r.success) ? 'success' : 'error';
  console.log(`[GithubDbSync] Priority sync complete: ${results.filter(r => r.success).length}/${results.length} tables pushed in ${Date.now() - start}ms.`);
  return results;
}




export function startPriorityDbSyncScheduler(intervalMs = 75000) {
  if (prioritySyncInterval) return;
  if (!isGithubDbConfigured()) return;
  console.log(`[GithubDbSync] Started priority (Tier 0) database sync scheduler (every ${Math.round(intervalMs / 1000)}s).`);
  prioritySyncInterval = setInterval(() => {
    if (dirtyTables.size > 0) flushDirtyTables().catch(() => null);
  }, intervalMs);
  prioritySyncInterval.unref?.();
}

export function stopPriorityDbSyncScheduler() {
  if (prioritySyncInterval) {
    clearInterval(prioritySyncInterval);
    prioritySyncInterval = null;
  }
}








async function refreshLocalCloneToOrigin() {
  const config = getGithubDbConfig();
  const git = await ensureLocalGitRepo();
  await git.fetch('origin', config.branch, { '--depth': '2' }).catch(() => null);
  await git.reset(['hard', `origin/${config.branch}`]).catch(() => null);
}

let _lastPulledCommitSha = null;
const SHA_FILE = path.join(LOCAL_STORE_DIR, '.last_synced_sha');

export function getPersistedLastCommitSha() {
  if (_lastPulledCommitSha) return _lastPulledCommitSha;
  try {
    if (fs.existsSync(SHA_FILE)) {
      const sha = fs.readFileSync(SHA_FILE, 'utf8').trim();
      if (sha) {
        _lastPulledCommitSha = sha;
        return sha;
      }
    }
  } catch {}
  return null;
}

export function setPersistedLastCommitSha(sha) {
  if (!sha) return;
  _lastPulledCommitSha = sha;
  _lastGithubCommitSha = sha;
  try {
    if (!fs.existsSync(LOCAL_STORE_DIR)) fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    fs.writeFileSync(SHA_FILE, sha, 'utf8');
  } catch {}
}






export function syncTableDiffSmart(activeDb, tableName, newRows, reconcileDeletions = true) {
  if (!Array.isArray(newRows)) return;


  let pkCols = [];
  try {
    const colInfo = activeDb.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`).all();
    pkCols = colInfo.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
  } catch {}

  const colCache = new Map();
  activeDb.transaction(() => {

    for (const row of newRows) {
      const keys = Object.keys(row);
      ensureRestoreColumns(activeDb, tableName, keys, colCache);
      const cols = keys.map(k => sqlIdent(k)).join(', ');
      const placeholders = keys.map(() => '?').join(', ');
      const values = keys.map(k => row[k]);
      activeDb.prepare(`INSERT OR REPLACE INTO ${sqlIdent(tableName)} (${cols}) VALUES (${placeholders})`).run(...values);
    }


    if (reconcileDeletions && pkCols.length > 0) {
      if (newRows.length === 0) {

        activeDb.prepare(`DELETE FROM ${sqlIdent(tableName)}`).run();
      } else {
        const buildCompositeKey = (row) => pkCols.map(c => String(row[c])).join(':::');
        const incomingKeys = new Set(newRows.map(buildCompositeKey));
        const selectCols = pkCols.map(c => sqlIdent(c)).join(', ');
        const existingRows = activeDb.prepare(`SELECT ${selectCols} FROM ${sqlIdent(tableName)}`).all();

        const deleteWhere = pkCols.map(c => `${sqlIdent(c)} = ?`).join(' AND ');
        const delStmt = activeDb.prepare(`DELETE FROM ${sqlIdent(tableName)} WHERE ${deleteWhere}`);

        for (const exRow of existingRows) {
          const keyVal = buildCompositeKey(exRow);
          if (!incomingKeys.has(keyVal)) {
            const vals = pkCols.map(c => exRow[c]);
            delStmt.run(...vals);
          }
        }
      }
    }
  })();
}





export async function applyIncrementalGitDiff(git, previousSha, remoteHeadSha, activeDb, skipTables = [], storeDir = LOCAL_STORE_DIR) {
  if (!activeDb) return { success: false, reason: 'no_db' };

  try {
    const diffSummary = await git.diffSummary([`${previousSha}..${remoteHeadSha}`]);
    const changedJsonFiles = (diffSummary.files || [])
      .filter(f => f.file.startsWith('tables/') && f.file.endsWith('.json'))
      .map(f => f.file);

    if (changedJsonFiles.length === 0) {
      console.log(`[GithubDbSync] ⚡ 0 data tables modified between ${previousSha.substring(0, 7)}..${remoteHeadSha.substring(0, 7)}.`);
      return { success: true, tablesRestored: 0, totalRows: 0, diffUsed: true };
    }

    const tablesDir = path.join(storeDir, 'tables');
    let updatedTablesCount = 0;
    let totalUpdatedRows = 0;



    const restoreWrite = openRestoreWriteHandle(activeDb);
    const writeDb = restoreWrite.db;
    try {
      for (const relPath of changedJsonFiles) {
        const tableName = path.basename(relPath, '.json');
        const fullPath = path.join(storeDir, relPath);
        if (skipTables.includes(tableName)) {
          // Locally modified: merge remote-only rows instead of skipping the
          // table, so the next push does not overwrite the other node's
          // newer rows with this node's stale copy.
          if (tableName !== BETA_TABLE && fs.existsSync(fullPath)) {
            try {
              const merged = streamRestoreTableFile(writeDb, tableName, fullPath, { preferLocal: true });
              console.log(`[GithubDbSync] ⚡ Merged remote rows into locally modified table ${tableName} (local wins on conflicts${merged.skipped ? '; no primary key, skipped' : ''}).`);
            } catch (mergeErr) {
              console.warn(`[GithubDbSync] Merge into locally modified table ${tableName} failed: ${mergeErr.message}`);
            }
          } else {
            console.log(`[GithubDbSync] ⚡ Skipping table ${tableName} (locally modified — local wins).`);
          }
          continue;
        }

        if (!fs.existsSync(fullPath)) {



          if (PROTECTED_SYNC_TABLES.has(tableName)) {
            console.warn(`[GithubDbSync] Remote JSON missing for protected table ${tableName} — keeping local rows (refusing DROP).`);
            updatedTablesCount++;
            continue;
          }



          try {
            const cnt = tableName === BETA_TABLE
              ? getBetaDb().prepare(`SELECT COUNT(*) AS c FROM ${sqlIdent(tableName)}`).get()
              : writeDb.prepare(`SELECT COUNT(*) AS c FROM ${sqlIdent(tableName)}`).get();
            const rowsN = Number(cnt?.c ?? 0);
            if (rowsN > 0) {
              console.warn(`[GithubDbSync] Remote JSON missing for populated table ${tableName} (${rowsN} rows) — keeping local rows (refusing DROP).`);
              updatedTablesCount++;
              continue;
            }
          } catch {}
          if (tableName === BETA_TABLE) {
            try { getBetaDb().prepare(`DROP TABLE IF EXISTS ${sqlIdent(tableName)}`).run(); } catch {}
          } else {
            writeDb.prepare(`DROP TABLE IF EXISTS ${sqlIdent(tableName)}`).run();
          }
          updatedTablesCount++;
          continue;
        }



        try {
          if (fileHasConflictMarkers(fullPath)) {
            const rawJson = fs.readFileSync(fullPath, 'utf8');
            const parsed = parseTableJsonWithRecovery(rawJson, tableName);
            const rows = parsed.rows;
            if (tableName === BETA_TABLE) {
              if (Array.isArray(rows)) {



                const BS = RESTORE_LIMITS.maxRecordsPerBatch;
                const seen = new Set();
                for (let i = 0; i < rows.length; i += BS) {
                  const slice = rows.slice(i, i + BS);
                  syncBetaTable(slice);
                  for (const r of slice) if (r && r.message_id) seen.add(String(r.message_id));
                }
                pruneBetaTable(seen);
                updatedTablesCount++;
                totalUpdatedRows += rows.length;
              }
              continue;
            }
            if (Array.isArray(rows)) {
              syncTableDiffSmart(writeDb, tableName, rows, shouldReconcileTable(tableName));
              updatedTablesCount++;
              totalUpdatedRows += rows.length;
            }
            continue;
          }
          const r = streamRestoreTableFile(writeDb, tableName, fullPath, {
            reconcileDeletions: shouldReconcileTable(tableName)
          });
          if (r.rows > 0) { updatedTablesCount++; totalUpdatedRows += r.rows; }
        } catch (e) {
          console.warn('[GithubDbSync] Error syncing table file:', e.message);
        }
      }
    } finally {
      restoreWrite.release();
    }

    console.log(`[GithubDbSync] ⚡ Smart Git diff sync: updated ${updatedTablesCount} table(s) (${totalUpdatedRows} rows) between ${previousSha.substring(0, 7)}..${remoteHeadSha.substring(0, 7)}.`);
    return { success: true, tablesRestored: updatedTablesCount, totalRows: totalUpdatedRows, diffUsed: true };
  } catch (diffErr) {
    console.warn('[GithubDbSync] Incremental diff sync fallback to full structured restore:', diffErr.message);
    return await restoreFromGithubStructured(activeDb, skipTables);
  }
}








export async function pullFromGithub() {
  if (!isGithubDbConfigured()) return { success: false, reason: 'unconfigured' };
  if (pullSyncInProgress || isFullSyncing || prioritySyncInProgress) return { success: false, reason: 'already_syncing' };
  pullSyncInProgress = true;
  const start = Date.now();
  try {
    const config = getGithubDbConfig();
    const git = await ensureLocalGitRepo();
    await git.fetch('origin', config.branch, { '--depth': '2' }).catch(() => null);


    let remoteHeadSha = null;
    try {
      remoteHeadSha = (await git.revparse([`origin/${config.branch}`])).trim();
    } catch {}

    const previousSha = getPersistedLastCommitSha();

    if (remoteHeadSha && remoteHeadSha === previousSha) {

      pullSyncInProgress = false;
      console.log(`[GithubDbSync] 0 remote changes detected (SHA: ${remoteHeadSha.substring(0, 7)}). Database is already up-to-date.`);
      return { success: true, reason: 'up_to_date', commitSha: remoteHeadSha };
    }

    await git.reset(['hard', `origin/${config.branch}`]).catch(() => null);




    const dirtyBeforePull = getDirtyTables();

    let res;
    if (previousSha && remoteHeadSha && previousSha !== remoteHeadSha) {
      const mod = await import('./memoryDb.js');
      res = await applyIncrementalGitDiff(git, previousSha, remoteHeadSha, mod.db, dirtyBeforePull);
    } else {
      res = await restoreFromGithubStructured(null, dirtyBeforePull);
    }

    if (res.success && remoteHeadSha) {
      setPersistedLastCommitSha(remoteHeadSha);
      exportBlocked = false;
      persistExportManifest();
    }

    if (res.success && dirtyBeforePull.length > 0) {
      console.log(`[GithubDbSync] ${dirtyBeforePull.length} locally-modified table(s) survived the pull (local wins). Re-pushing...`);
      await flushDirtyTables().catch(() => null);
    }
    _lastPullTime = Date.now();
    _lastPullStatus = res.success ? 'success' : 'error';
    _lastPullError = res.success ? null : (res.error || null);
    _lastPullTablesCount = res.tablesRestored || 0;
    _lastPullRowsCount = res.totalRows || 0;
    console.log(`[GithubDbSync] Pull from GitHub complete: ${res.tablesRestored || 0} tables (${res.totalRows || 0} rows) in ${Date.now() - start}ms.`);
    return res;
  } catch (err) {
    _lastPullTime = Date.now();
    _lastPullStatus = 'error';
    _lastPullError = err.message;
    console.error('[GithubDbSync] Pull from GitHub failed:', err.message);
    return { success: false, error: err.message };
  } finally {
    pullSyncInProgress = false;
  }
}






let _lastOnDemandPullTime = 0;








export async function pullFromGithubIfStale(minIntervalMs = 60000) {
  const lastPull = Math.max(_lastPullTime, _lastOnDemandPullTime);
  if (lastPull && Date.now() - lastPull < minIntervalMs) {
    return { success: false, reason: 'recently_pulled' };
  }
  _lastOnDemandPullTime = Date.now();
  return await pullFromGithub();
}

export function startGithubDbPullScheduler(intervalMs = 300000) {
  if (pullSyncInterval) return;
  if (!isGithubDbConfigured()) return;
  console.log(`[GithubDbSync] Started GitHub -> local pull scheduler (every ${Math.round(intervalMs / 60000)}min).`);
  setTimeout(() => pullFromGithub().catch(() => null), 15000).unref?.();
  pullSyncInterval = setInterval(() => {
    pullFromGithub().catch(() => null);
  }, intervalMs);
  pullSyncInterval.unref?.();
}

export function stopGithubDbPullScheduler() {
  if (pullSyncInterval) {
    clearInterval(pullSyncInterval);
    pullSyncInterval = null;
  }
}





// Retention for high-growth tables so no single snapshot file approaches
// GitHub limits. Keeps the newest GHDB_MAX_NOTIFICATION_ROWS notifications.
export function pruneHighGrowthTables(activeDb) {
  const maxRows = parseInt(process.env.GHDB_MAX_NOTIFICATION_ROWS ?? '10000', 10);
  if (!activeDb || !Number.isFinite(maxRows) || maxRows <= 0) return 0;
  try {
    const info = activeDb.prepare(
      `DELETE FROM "user_notifications" WHERE rowid NOT IN (SELECT rowid FROM "user_notifications" ORDER BY created_at DESC, rowid DESC LIMIT ?)`
    ).run(maxRows);
    const removed = info?.changes ?? 0;
    if (removed > 0) {
      console.log(`[GithubDbSync] Pruned ${removed} old user_notifications rows (keeping newest ${maxRows}).`);
    }
    return removed;
  } catch {
    return 0;
  }
}

export async function saveAllGithubTables(dbInstance = null) {
  const config = getGithubDbConfig();
  if (!config.configured) return { success: false, reason: 'unconfigured' };
  if (exportBlocked) return { success: false, reason: 'boot_restore_failed' };


  if (isFullSyncing || prioritySyncInProgress || pullSyncInProgress) return { success: false, reason: 'already_syncing' };

  let activeDb = dbInstance;
  if (!activeDb) {
    const mod = await import('./memoryDb.js');
    activeDb = mod.db;
  }
  if (!activeDb) return { success: false, reason: 'no_db' };

  isFullSyncing = true;
  let lockHeld = false;
  const start = Date.now();
  console.log(`[GithubDbSync] 🚀 Starting structured database export to GitHub repo: ${config.repo}...`);
  try { memCheckpoint('github:export:start'); } catch {}

  const lockFile = path.join(LOCAL_STORE_DIR, '.sync_lock');
  if (fs.existsSync(lockFile)) {
    try {
      const lockStat = fs.statSync(lockFile);
      if (Date.now() - lockStat.mtimeMs < 15000) {

        await new Promise(r => setTimeout(r, 2000));
      }
    } catch {}
  }
  try {
    if (!fs.existsSync(LOCAL_STORE_DIR)) fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    fs.writeFileSync(lockFile, String(process.pid), 'utf8');
  } catch {}

  try {
    await waitForDb();
    lockHeld = acquireDbLock();
    if (!lockHeld) return { success: false, reason: 'db_locked' };

    let commitSha = null;
    let totalSyncedRows = 0;
    let tablesCount = 0;


    const guardedTables = [];
    const guardedSet = new Set();


    try {
      const git = await ensureLocalGitRepo();
      await git.fetch('origin', config.branch, { '--depth': '2' }).catch(() => null);
      await git.reset(['hard', `origin/${config.branch}`]).catch(() => null);

      const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
      if (!fs.existsSync(tablesDir)) fs.mkdirSync(tablesDir, { recursive: true });


      const tableRows = activeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      const tables = tableRows.map(t => t.name).filter(name => !EXCLUDED_TABLES.has(name));
      if (tables.length === 0) {
        // A fresh/empty local replica must never replace the remote schema or
        // table snapshots. Boot restore handles filling the replica first.
        console.warn('[GithubDbSync] Export refused: local database has no tables (empty replica). Remote copy kept.');
        return { success: false, reason: 'empty_db' };
      }
      tablesCount = tables.length;
      try { pruneHighGrowthTables(activeDb); } catch {}

      const schemaRows = activeDb.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all();
      const schemaSql = schemaRows.map(r => r.sql + ';').join('\n\n');
      fs.writeFileSync(path.join(LOCAL_STORE_DIR, 'schema.sql'), schemaSql, 'utf8');









      const writtenPaths = new Set(['schema.sql']);
      const __exportAllTables = () => {
      for (const table of tables) {
        if (isRestBackedOff()) {
          console.warn('[GithubDbSync] REST API entered backoff mid-sync. Aborting remaining tables.');
          break;
        }
        try {
          const tableFilePath = path.join(tablesDir, `${table}.json`);
          const tmpFilePath = tableFilePath + '.tmp';



          healWorktreeFileIfConflicted(activeDb, tableFilePath, table);
          const rowCount = streamTableToJson(activeDb, table, tmpFilePath);

          let remoteBytes = 0;
          try { remoteBytes = fs.statSync(tableFilePath).size; } catch {}
          const guard = evaluateExportGuard(table, rowCount, remoteBytes);
          if (guard) {
            try { fs.unlinkSync(tmpFilePath); } catch {}
            guardedTables.push({ table, code: guard.code, reason: guard.reason });
            guardedSet.add(table);
            console.error(`[GithubDbSync] EXPORT SKIPPED (${guard.code}): ${guard.reason}`);
            continue;
          }
          // GitHub hard-rejects files >100MB; guard at 90MB so one huge table
          // cannot fail the whole batch push.
          let __tmpBytes = 0;
          try { __tmpBytes = fs.statSync(tmpFilePath).size; } catch {}
          if (__tmpBytes > 90 * 1048576) {
            try { fs.unlinkSync(tmpFilePath); } catch {}
            guardedTables.push({ table, code: 'too_large', reason: `${table}: exported JSON ${( __tmpBytes / 1048576).toFixed(1)}MB exceeds 90MB GitHub safety cap` });
            guardedSet.add(table);
            console.error(`[GithubDbSync] EXPORT SKIPPED (too_large): ${table} is ${( __tmpBytes / 1048576).toFixed(1)}MB.`);
            continue;
          }
          writtenPaths.add(`tables/${table}.json`);



          let changed = true;
          try {
            changed = !filesEqualStreaming(tableFilePath, tmpFilePath);
          } catch { changed = true; }

          if (changed) {
            fs.renameSync(tmpFilePath, tableFilePath);
          } else {
            fs.unlinkSync(tmpFilePath);
          }

          totalSyncedRows += rowCount;
          _lastExportRowCounts.set(table, rowCount);
        } catch (tableErr) {
          console.warn(`[GithubDbSync] Error writing table ${table}:`, tableErr.message);
        }
      }
      };
      withReadSnapshot(activeDb, __exportAllTables);

      // beta-chat.db is a separate sidecar database, so it never appears in the
      // memory.db table list above. Include its one synced table in the full export.
      // Skip it when the main export is incomplete so a guarded run never pushes partial data.
      if (guardedTables.length === 0) {
        try {
          const betaDb = getBetaDb();
          const betaFilePath = path.join(tablesDir, `${BETA_TABLE}.json`);
          const betaTmpPath = betaFilePath + '.tmp';
          healWorktreeFileIfConflicted(betaDb, betaFilePath, BETA_TABLE);
          const betaRows = streamTableToJson(betaDb, BETA_TABLE, betaTmpPath);
          let betaRemoteBytes = 0;
          try { betaRemoteBytes = fs.statSync(betaFilePath).size; } catch {}
          const betaGuard = evaluateBetaExportGuard(betaRows, betaRemoteBytes);
          if (betaGuard) {
            try { fs.unlinkSync(betaTmpPath); } catch {}
            guardedTables.push({ table: BETA_TABLE, code: betaGuard.code, reason: betaGuard.reason });
            throw new Error(`EXPORT SKIPPED (${betaGuard.code}): ${betaGuard.reason}`);
          }
          writtenPaths.add(`tables/${BETA_TABLE}.json`);
          let betaChanged = true;
          try {
            betaChanged = !filesEqualStreaming(betaFilePath, betaTmpPath);
          } catch { betaChanged = true; }
          if (betaChanged) {
            fs.renameSync(betaTmpPath, betaFilePath);
          } else {
            fs.unlinkSync(betaTmpPath);
          }
        } catch (betaErr) {
          console.warn(`[GithubDbSync] Error writing table ${BETA_TABLE}:`, betaErr.message);
        }
      }

      const tablePathsWritten = [...writtenPaths].filter(p => p !== 'schema.sql');
      const nothingToPublish = tablePathsWritten.length === 0 && guardedTables.length > 0;
      if (nothingToPublish) {


        console.error('[GithubDbSync] Export refused: every table was skipped by the export guard — nothing pushed.');
      } else {
        await git.add([...writtenPaths]);
        const status = await git.status();



        if (status.staged && status.staged.length > 0) {
          const commitMsg = `chore(db): structured sync ${tablesCount} tables (${totalSyncedRows} total rows, ${status.staged.length} modified) [${new Date().toISOString()}]`;
          await git.commit(commitMsg);
          try {
            await git.push('origin', config.branch);
          } catch (pushErr) {







            console.warn('[GithubDbSync] Concurrent remote update detected, resetting to tip + restreaming + re-push (no force, no rebase)...');
            await git.fetch('origin', config.branch, { '--depth': '2' }).catch(() => null);
            await git.reset(['hard', `origin/${config.branch}`]).catch(() => null);


            for (const table of tables) {
              if (guardedSet.has(table)) continue;
              try {
                const fp = path.join(tablesDir, `${table}.json`);
                healWorktreeFileIfConflicted(activeDb, fp, table);
                streamTableToJson(activeDb, table, fp);
              } catch (reErr) {
                console.warn(`[GithubDbSync] Error re-streaming table ${table}:`, reErr.message);
              }
            }
            const retryPaths = ['schema.sql', ...tables
              .filter(table => !guardedSet.has(table))
              .map((table) => `tables/${table}.json`)
              .filter((rel) => fs.existsSync(path.join(LOCAL_STORE_DIR, rel)))];
            await git.add(retryPaths);
            const retryStatus = await git.status();
            if (retryStatus.staged && retryStatus.staged.length > 0) {
              await git.commit(`chore(db): structured sync retry ${tablesCount} tables [${new Date().toISOString()}]`);
            }
            await git.push('origin', config.branch);
          }
          commitSha = (await git.revparse(['HEAD'])).trim();
        } else {
          commitSha = (await git.revparse(['HEAD'])).trim();
          console.log(`[GithubDbSync] 0 table changes detected. Remote repository is already in sync with local state.`);
        }
      }

    } catch (gitErr) {
      if (isRestBackedOff()) {
        console.warn('[GithubDbSync] REST API in backoff; skipping structured sync fallback.');
        return { success: false, error: gitErr.message, reason: 'rest_backoff' };
      }
      console.warn('[GithubDbSync] Git push failed, attempting REST API tree commit fallback:', gitErr.message);
      const schemaRows = activeDb.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all();
      const schemaSql = schemaRows.map(r => r.sql + ';').join('\n\n');
      const tableRows = activeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      const tables = tableRows.map(t => t.name).filter(name => !EXCLUDED_TABLES.has(name));
      tablesCount = tables.length;



      totalSyncedRows = 0;
      let restResult = null;
      let batch = [];


      const existingTree = new Map();
      try {
        const refRes = await githubApiRequest(`git/ref/heads/${config.branch}`, 'GET');
        if (refRes.ok) {
          const refData = await refRes.json();
          const treeRes = await githubApiRequest(`git/trees/${refData.object.sha}?recursive=1`, 'GET');
          if (treeRes.ok) {
            const treeData = await treeRes.json();
            for (const item of treeData.tree) {
              if (item.type === 'blob') existingTree.set(item.path, item.sha);
            }
          }
        }
      } catch (e) {
        console.warn('[GithubDbSync] Failed to fetch current tree for diffing:', e.message);
      }

      const crypto = await import('crypto');
      const computeGitSha = (str) => {
        const buf = Buffer.from(str, 'utf8');
        const header = `blob ${buf.length}\0`;
        const store = Buffer.concat([Buffer.from(header), buf]);
        return crypto.createHash('sha1').update(store).digest('hex');
      };

      try {
        const localSchemaSha = computeGitSha(schemaSql);
        if (existingTree.get('schema.sql') !== localSchemaSha) {
          const schemaSha = await uploadGithubBlob(schemaSql);
          batch.push({ path: 'schema.sql', sha: schemaSha });
        }
      } catch (e) {
        console.warn('[GithubDbSync] Schema blob upload failed', e.message);
      }

      let batchRows = 0;
      const flushBatch = async () => {
        if (!batch.length) return;
        const files = batch;
        const rowsInBatch = batchRows;
        batch = [];
        batchRows = 0;
        const commitMsg = `chore(db): structured sync ${files.length} table(s) (${rowsInBatch} rows) [${new Date().toISOString()}]`;
        restResult = await commitGithubTree(files, commitMsg);
      };
      for (const table of tables) {
        if (isRestBackedOff()) {
          console.warn('[GithubDbSync] REST API entered backoff mid-sync. Aborting remaining tables.');
          break;
        }

        if (guardedSet.has(table)) continue;
        try {
          const tableFilePath = path.join(LOCAL_STORE_DIR, 'tables', `${table}.json`);



          const exists = fs.existsSync(tableFilePath);
          if (exists && fs.statSync(tableFilePath).size > REST_MAX_FILE_MB * 1048576) {
            console.warn(`[GithubDbSync] REST skip: ${table}.json exceeds ${REST_MAX_FILE_MB}MB — remote keeps previous snapshot.`);
            guardedTables.push({ table, code: 'too_large', reason: `${table}: exported JSON exceeds ${REST_MAX_FILE_MB}MB REST cap` });
            guardedSet.add(table);
            continue;
          }
          let rowCount = 0;
          if (exists) {
            try {
              rowCount = activeDb.prepare(`SELECT COUNT(*) as c FROM "${table}"`).get().c;
            } catch(e) {
              rowCount = 0;
            }
          } else {
            rowCount = streamTableToJson(activeDb, table, tableFilePath);
          }
          const localSha = await gitBlobShaOfFile(tableFilePath);
          if (existingTree.get(`tables/${table}.json`) !== localSha) {
            const sha = await uploadGithubBlobFile(tableFilePath);
            batch.push({ path: `tables/${table}.json`, sha });
            batchRows += rowCount;
          }
          totalSyncedRows += rowCount;
          if (batch.length >= REST_COMMIT_BATCH) await flushBatch();
        } catch (tableErr) {
          console.warn(`[GithubDbSync] Error reading table ${table}:`, tableErr.message);
        }
      }
      if (guardedSet.size === 0) {
        try {
          const betaDb = getBetaDb();
          const betaFilePath = path.join(LOCAL_STORE_DIR, 'tables', `${BETA_TABLE}.json`);
          const betaRowsCount = streamTableToJson(betaDb, BETA_TABLE, betaFilePath);
          const betaSha = await gitBlobShaOfFile(betaFilePath);
          const betaRemoteSha = existingTree.get(`tables/${BETA_TABLE}.json`);
          // REST path cannot see the remote size; an empty local table never
          // replaces an existing remote file (skipping an empty-to-empty
          // update loses nothing).
          if (betaRowsCount === 0 && betaRemoteSha) {
            console.warn(`[GithubDbSync] EXPORT SKIPPED (emptied): ${BETA_TABLE} local table is empty; keeping remote copy.`);
          } else if (betaRemoteSha !== betaSha) {
            const sha = await uploadGithubBlobFile(betaFilePath);
            batch.push({ path: `tables/${BETA_TABLE}.json`, sha });
            batchRows += betaRowsCount;
          }
        } catch (betaRestErr) {
          console.warn(`[GithubDbSync] Error reading table ${BETA_TABLE} via REST:`, betaRestErr.message);
        }
      }
      await flushBatch();
      commitSha = restResult?.sha ?? commitSha;
    }


    const durationMs = Date.now() - start;
    _lastGithubSyncTime = Date.now();
    _lastGithubSyncStatus = guardedTables.length > 0 ? 'error' : 'success';
    _lastGithubSyncError = guardedTables.length > 0
      ? `export guard skipped ${guardedTables.length} table(s): ${guardedTables.map(g => g.table).join(', ')}`
      : null;
    _lastGithubCommitSha = commitSha;
    if (commitSha) setPersistedLastCommitSha(commitSha);
    _lastTablesCount = tablesCount;
    _lastRowsCount = totalSyncedRows;
    _lastSyncDurationMs = durationMs;

    if (guardedTables.length > 0) {


      console.error(`[GithubDbSync] Structured sync INCOMPLETE: ${guardedTables.length} table(s) refused by the export guard ` +
        `(${guardedTables.map(g => `${g.table}:${g.code}`).join(', ')}). Remote copy kept.`);
      try { memCheckpoint('github:export:end-partial'); } catch {}
      return {
        success: false,
        reason: 'export_guard',
        error: _lastGithubSyncError,
        guardedTables,
        tablesCount,
        rowsCount: totalSyncedRows,
        commitSha,
        durationMs
      };
    }

    persistExportManifest();
    console.log(`✅ [GithubDbSync] Structured database sync complete: ${tablesCount} tables (${totalSyncedRows} total rows) pushed in ${durationMs}ms (SHA: ${commitSha?.substring(0, 7)}).`);
    try { memCheckpoint('github:export:end'); } catch {}

    return {
      success: true,
      tablesCount: tablesCount,
      rowsCount: totalSyncedRows,
      commitSha,
      durationMs
    };

  } catch (err) {
    _lastGithubSyncTime = Date.now();
    _lastGithubSyncStatus = 'error';
    _lastGithubSyncError = err.message;
    console.error('[GithubDbSync] Structured database sync failed:', err.message);
    return { success: false, error: err.message };
  } finally {
    try {
      if (fs.existsSync(lockFile)) fs.unlinkSync(lockFile);
    } catch {}
    if (lockHeld) releaseDbLock();
    isFullSyncing = false;
  }
}










let structuredRestoreInFlight = false;

















export function openRestoreWriteHandle(activeDb) {
  let file = '';
  try {
    const rows = activeDb.prepare('PRAGMA database_list').all() || [];
    file = rows.find(r => r && r.name === 'main')?.file || '';
  } catch {}




  const isReplicaFile = Boolean(file) && fs.existsSync(file + '-info');
  if (file && file !== ':memory:' && !isReplicaFile) {
    try {
      const dedicatedDb = new Database(file, { timeout: 5000 });


      dedicatedDb.exec('PRAGMA busy_timeout = 5000;');
      dedicatedDb.exec('PRAGMA foreign_keys = OFF;');
      dedicatedDb.exec('PRAGMA cache_size = -2048;');
      dedicatedDb.exec('PRAGMA temp_store = FILE;');
      dedicatedDb.exec('PRAGMA journal_size_limit = 67108864;');
      let released = false;
      return {
        db: dedicatedDb,
        dedicated: true,
        release: () => { if (released) return; released = true; try { dedicatedDb.close(); } catch {} }
      };
    } catch (openErr) {
      console.warn('[GithubDbSync] Dedicated restore handle unavailable, using the live handle:', openErr.message);
    }
  }
  let released = false;
  try { activeDb.exec('PRAGMA foreign_keys = OFF;'); } catch {}
  return {
    db: activeDb,
    dedicated: false,
    release: () => { if (released) return; released = true; try { activeDb.exec('PRAGMA foreign_keys = ON;'); } catch {} }
  };
}

export async function restoreFromGithubStructured(dbInstance = null, skipTables = [], deps = {}) {
  const config = getGithubDbConfig();
  if (!config.configured) return { success: false, reason: 'unconfigured' };
  if (structuredRestoreInFlight) {
    console.warn('[GithubDbSync] Structured restore already running — refusing to start a concurrent one.');
    return { success: false, reason: 'restore_in_progress' };
  }
  structuredRestoreInFlight = true;


  const ensureRepo = deps.ensureRepo || ensureLocalGitRepo;

  console.log(`[GithubDbSync] Restoring structured database from GitHub (${config.repo})...`);
  try { memCheckpoint('github:restore:start'); } catch {}

  let activeDb = dbInstance;
  if (!activeDb) {
    const mod = await import('./memoryDb.js');
    activeDb = mod.db;
  }
  if (!activeDb) {
    structuredRestoreInFlight = false;
    return { success: false, reason: 'no_db' };
  }

  let lockHeld = false;
  try {
    await waitForDb();
    lockHeld = acquireDbLock();
    if (!lockHeld) return { success: false, reason: 'db_locked' };

    let schemaSql = null;
    let tableFilesMap = new Map();


    try {
      await ensureRepo();
      const localSchema = path.join(LOCAL_STORE_DIR, 'schema.sql');
      if (fs.existsSync(localSchema)) {
        schemaSql = fs.readFileSync(localSchema, 'utf8');
      }

      const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
      if (fs.existsSync(tablesDir)) {
        const files = fs.readdirSync(tablesDir);
        for (const file of files) {
          if (file.endsWith('.json')) {
            tableFilesMap.set(file.replace(/\.json$/, ''), { type: 'local', path: path.join(tablesDir, file) });
          }
        }
      }
    } catch (gitErr) {
      console.warn('[GithubDbSync] Local git cache read failed, falling back to REST API:', gitErr.message);
    }


    if (!schemaSql || tableFilesMap.size === 0) {
      schemaSql = await fetchGithubFile('schema.sql');

      const tablesRes = await githubApiRequest(`contents/tables?ref=${config.branch}`, 'GET');
      // A failed listing used to look like "no tables": the restore reported
      // success with 0 rows, cleared exportBlocked, and the empty local DB was
      // then pushed over the remote. Only a 404 means the repo has no tables.
      if (!tablesRes || (!tablesRes.ok && tablesRes.status !== 404)) {
        throw new Error(`table listing failed (HTTP ${tablesRes?.status ?? 'no response'})`);
      }
      if (tablesRes && tablesRes.ok) {
        const tableFiles = await tablesRes.json();
        if (Array.isArray(tableFiles)) {
          for (const fileInfo of tableFiles) {
            if (fileInfo.name.endsWith('.json')) {
              const tableName = fileInfo.name.replace(/\.json$/, '');
              tableFilesMap.set(tableName, { type: 'rest', path: `tables/${fileInfo.name}` });
            }
          }
        }
      }
    }



    const schemaErrors = [];
    if (schemaSql) {
      try {
        activeDb.exec(schemaSql);
        console.log('✅ [GithubDbSync] Applied database schema from schema.sql.');
      } catch (schemaErr) {




        const createStmts = schemaSql.match(/CREATE TABLE[\s\S]*?;/gi) || [];
        let created = 0;
        for (const stmt of createStmts) {
          try { activeDb.exec(stmt); created++; }
          catch (stmtErr) {
            if (/already exists/i.test(stmtErr.message || '')) continue;
            schemaErrors.push(stmt.slice(0, 80) + ': ' + stmtErr.message);
          }
        }
        if (created > 0) console.log(`[GithubDbSync] Applied ${created} missing table definition(s).`);
        for (const e of schemaErrors) console.warn('[GithubDbSync] Schema statement failed:', e);
      }
    }


    let restoredTablesCount = 0;
    let totalRestoredRows = 0;
    const failedTables = [];

    const restoreWrite = openRestoreWriteHandle(activeDb);
    const writeDb = restoreWrite.db;

    try {
      const sortedEntries = [...tableFilesMap.entries()].sort(([a], [b]) => {
        if (a === 'sync_tombstones') return 1;
        if (b === 'sync_tombstones') return -1;
        return a.localeCompare(b);
      });




      let admission = null;
      try { admission = (await import('../utils/memoryPressure.js')).canAfford('exclusive', { name: 'github.restore' }); } catch {}
      if (admission && !admission.ok) {
        console.warn(`[GithubDbSync] Restore deferred: memory ${admission.state} RSS ${admission.rssMb}MB (${admission.reason})`);
        return { success: false, reason: `memory_${admission.reason}`, state: admission.state };
      }
      try { (await import('../utils/memoryPressure.js')).beginExclusive('github.restore'); } catch {}
      for (const [tableName, fileMeta] of sortedEntries) {
        let tmpRestPath = null;
        try {
          // Locally modified tables are merged (remote-only rows added, local
          // rows kept) rather than skipped; see streamRestoreTableFile.
          const preferLocal = skipTables.includes(tableName);
          if (preferLocal && tableName === BETA_TABLE) {
            console.log(`[GithubDbSync] Skipping table ${tableName} (locally modified — local wins).`);
            continue;
          }

          let localPath = null;
          let inputBytes = 0;
          if (fileMeta.type === 'local') {
            localPath = fileMeta.path;
            try { inputBytes = fs.statSync(localPath).size; } catch {}
          } else {
            const content = await fetchGithubFile(fileMeta.path);
            if (!content) {
              // Listed but not downloadable: record it so the export guard
              // protects this table instead of treating it as restored.
              failedTables.push(`${tableName}: download failed`);
              continue;
            }
            tmpRestPath = `${fileMeta.path.replace(/[^a-zA-Z0-9_-]/g, '_')}.${Date.now()}.restore.tmp`;
            const tmpFull = path.join(LOCAL_STORE_DIR, tmpRestPath);
            try { fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true }); } catch {}
            fs.writeFileSync(tmpFull, content, 'utf8');
            inputBytes = Buffer.byteLength(content, 'utf8');
            localPath = tmpFull;
          }
          if (inputBytes > 5 * 1024 * 1024) {
            console.log(`[GithubDbSync] Restoring large table ${tableName} (${(inputBytes / 1048576).toFixed(1)}MB JSON, streaming)…`);
          }
          if (inputBytes > RESTORE_LIMITS.maxTableBytes) {
            console.warn(`[GithubDbSync] Table ${tableName} ${(inputBytes / 1048576).toFixed(1)}MB exceeds GHDB_MAX_TABLE_MB — streaming anyway in bounded batches.`);
          }
          const rssBefore = Math.round(process.memoryUsage().rss / 1048576);
          const heapBefore = Math.round(process.memoryUsage().heapUsed / 1048576);
          const extBefore = Math.round(process.memoryUsage().external / 1048576);
          const t0 = Date.now();



          let streamed = null;
          try {
            if (preferLocal && fileHasConflictMarkers(localPath)) {
              streamed = { rows: 0, batches: 0, skipped: true };
            } else if (fileHasConflictMarkers(localPath)) {
              const raw = fs.readFileSync(localPath, 'utf8');
              const parsed = parseTableJsonWithRecovery(raw, tableName);
              const rowsArr = parsed.rows;
              if (Array.isArray(rowsArr) && rowsArr.length > 0) {

                const BS = RESTORE_LIMITS.maxRecordsPerBatch;
                const reconcile = shouldReconcileTable(tableName);
                let pkCols = [];
                if (reconcile) {
                  try {
                    pkCols = writeDb.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`).all()
                      .filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
                  } catch {}
                }
                const seenPks = reconcile && pkCols.length > 0 ? new Set() : null;
                const betaSeen = tableName === BETA_TABLE ? new Set() : null;
                for (let i = 0; i < rowsArr.length; i += BS) {
                  const slice = rowsArr.slice(i, i + BS);
                  if (tableName === BETA_TABLE) {
                    syncBetaTable(slice);
                    for (const row of slice) if (row && row.message_id) betaSeen.add(String(row.message_id));
                  } else {
                    let s = null, sk = null;
                    const colCache = new Map();
                    writeDb.transaction(() => {
                      for (const row of slice) {
                        const keys = Object.keys(row);
                        if (!s || keys.length !== sk.length || keys.some((k, j) => k !== sk[j])) {
                          sk = keys;
                          ensureRestoreColumns(writeDb, tableName, keys, colCache);
                          s = writeDb.prepare(`INSERT OR REPLACE INTO ${sqlIdent(tableName)} (${keys.map(k => sqlIdent(k)).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`);
                        }
                        s.run(...sk.map(k => row[k]));
                      }
                    })();
                  }
                  if (seenPks) {
                    for (const row of slice) seenPks.add(pkCols.map(c => String(row[c])).join(':::'));
                  }
                }

                if (betaSeen) pruneBetaTable(betaSeen);
                else if (seenPks) deleteRowsMissingFromSnapshot(writeDb, tableName, pkCols, seenPks);
                streamed = { rows: rowsArr.length, batches: Math.ceil(rowsArr.length / BS) };
              } else { streamed = { rows: 0, batches: 0 }; }
            } else {
              streamed = streamRestoreTableFile(writeDb, tableName, localPath, {
                reconcileDeletions: shouldReconcileTable(tableName),
                preferLocal,
              });
            }
          } catch (rowErr) {
            failedTables.push(`${tableName}: ${rowErr.message}`);
            console.warn(`[GithubDbSync] Error populating table ${tableName}:`, rowErr.message);
            continue;
          } finally {
            if (tmpRestPath) { try { fs.unlinkSync(localPath); } catch {} }
          }
          if (streamed && streamed.rows > 0) {
            restoredTablesCount++;
            totalRestoredRows += streamed.rows;
          } else if (inputBytes > 16 && !streamed?.skipped && !preferLocal) {
            // The file had content (an empty table is "[]") but nothing was
            // restored: truncated or unparsable. Guard it like a failure.
            failedTables.push(`${tableName}: ${inputBytes} bytes but 0 rows restored`);
          }
          const rssAfter = Math.round(process.memoryUsage().rss / 1048576);
          console.log(`[MEMORY_OPERATION] operation=github.restore.${tableName} input_bytes=${inputBytes} ` +
            `rss_before=${rssBefore}MB rss_after=${rssAfter}MB ` +
            `heap_before=${heapBefore}MB ext_before=${extBefore}MB ` +
            `dur_ms=${Date.now() - t0} items=${streamed?.rows ?? 0} batches=${streamed?.batches ?? 0}`);
          try { memCheckpoint(`github:restore:${tableName}`); } catch {}
        } catch (rowErr) {
          failedTables.push(`${tableName}: ${rowErr.message}`);
          console.warn(`[GithubDbSync] Error populating table ${tableName}:`, rowErr.message);
        }
      }
      try { (await import('../utils/memoryPressure.js')).endExclusive('github.restore'); } catch {}



      // Repair AUTOINCREMENT sequences: sqlite_sequence is excluded from
      // snapshots, and pruned-tail restores must not reuse ids.
      for (const seqTable of ['chat_history', 'command_history']) {
        try {
          writeDb.exec(`UPDATE sqlite_sequence SET seq = (SELECT COALESCE(MAX(id), 0) FROM ${sqlIdent(seqTable)}) WHERE name = '${seqTable}';`);
          writeDb.exec(`INSERT INTO sqlite_sequence (name, seq) SELECT '${seqTable}', COALESCE(MAX(id), 0) FROM ${sqlIdent(seqTable)} WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = '${seqTable}');`);
        } catch {}
      }

      try { writeDb.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
      var _hadSchema = Boolean(schemaSql);
      schemaSql = null;
    } finally {
      restoreWrite.release();
    }






    if (!_hadSchema && restoredTablesCount === 0) {
      console.warn('[GithubDbSync] Snapshot empty (no schema, 0 tables) — treating as failed restore. Exports blocked until a successful pull.');
      exportBlocked = true;
      persistExportManifest();
      return { success: false, reason: 'empty_snapshot' };
    }




    if (failedTables.length > 0 || schemaErrors.length > 0) {
      const failed = [...failedTables, ...schemaErrors.map(e => `schema: ${e}`)];



      const failedNames = [...new Set(failedTables.map(f => f.split(':')[0].trim()))];
      markTablesRestoreFailed(failedNames);
      console.warn(`[GithubDbSync] Restore partial: ${restoredTablesCount} tables / ${totalRestoredRows} rows ok, ${failed.length} failed: ${failed.join('; ')}`);
      console.warn(`[GithubDbSync] Export guard armed for: ${failedNames.join(', ') || '(schema only)'}`);
      try { memCheckpoint('github:restore:end-partial'); } catch {}
      persistExportManifest();
      return { success: true, partial: true, tablesRestored: restoredTablesCount, totalRows: totalRestoredRows, failedTables: failed, guardedTables: failedNames };
    }

    markTablesRestoreFailed([]);
    exportBlocked = false;
    persistExportManifest();
    console.log(`✅ [GithubDbSync] Successfully restored structured database from GitHub (${restoredTablesCount} tables, ${totalRestoredRows} rows).`);
    try { memCheckpoint('github:restore:end'); } catch {}
    return { success: true, tablesRestored: restoredTablesCount, totalRows: totalRestoredRows };
  } catch (err) {
    console.error('[GithubDbSync] Structured database restore error:', err.message);
    exportBlocked = true;
    persistExportManifest();
    return { success: false, error: err.message };
  } finally {
    if (lockHeld) releaseDbLock();
    structuredRestoreInFlight = false;
  }
}




export async function restoreFromGithubIfConfigured(dbPath) {
  const config = getGithubDbConfig();
  if (!config.configured) return { success: false, reason: 'unconfigured' };

  try {
    const mod = await import('./memoryDb.js');
    if (mod.db) {
      const structRes = await restoreFromGithubStructured(mod.db);
      if (structRes.success) return structRes;
    }
  } catch {}

  try {
    const res = await githubApiRequest(`contents/memory.db.gz?ref=${config.branch}`, 'GET');
    if (!res.ok) return { success: false, reason: `http_${res.status}` };

    const data = await res.json();
    let gzippedBuffer;
    if (data.content) {
      const cleanB64 = data.content.replace(/\s/g, '');
      gzippedBuffer = Buffer.from(cleanB64, 'base64');
    } else if (data.download_url || data.sha) {
      const blobUrl = data.download_url || `https://api.github.com/repos/${config.repo}/git/blobs/${data.sha}`;
      const blobRes = await fetch(blobUrl, {
        headers: {
          'Accept': 'application/vnd.github.v3.raw',
          'Authorization': `Bearer ${config.token}`,
          'User-Agent': 'MoonStomper-DbSync/1.0'
        },
        signal: AbortSignal.timeout(30000)
      });
      if (!blobRes.ok) throw new Error(`Blob download failed: ${blobRes.status}`);
      const arrayBuf = await blobRes.arrayBuffer();
      gzippedBuffer = Buffer.from(arrayBuf);
    } else {
      return { success: false, reason: 'no_content' };
    }

    const { gunzipSync } = await import('zlib');
    const decompressed = gunzipSync(gzippedBuffer);






    fs.writeFileSync(dbPath + '.restore.tmp', decompressed);
    try {
      fs.renameSync(dbPath + '.restore.tmp', dbPath);
    } catch (renameErr) {

      fs.copyFileSync(dbPath + '.restore.tmp', dbPath);
      try { fs.unlinkSync(dbPath + '.restore.tmp'); } catch {}
    }
    console.log(`✅ [GithubDbSync] Successfully restored binary database from GitHub (${decompressed.length} bytes).`);
    return { success: true, size: decompressed.length };
  } catch (err) {
    console.warn('[GithubDbSync] Binary snapshot restore skipped:', err.message);
    return { success: false, error: err.message };
  }
}










export async function syncGithubDatabaseBidirectional() {
  if (!isGithubDbConfigured()) return { success: false, reason: 'unconfigured' };

  console.log('[GithubDbSync] 🔄 Starting 2-way bidirectional sync with Git Commit SHA check...');


  const pullResult = await pullFromGithub().catch(err => ({ success: false, error: err.message }));


  const pushResult = await saveAllGithubTables().catch(err => ({ success: false, error: err.message }));

  return {
    success: (pullResult.success !== false) && (pushResult.success !== false),
    pull: pullResult,
    push: pushResult
  };
}

const DEFAULT_SYNC_INTERVAL_MS = parseInt(process.env.GITHUB_DB_SYNC_INTERVAL_MS, 10) || (4 * 60 * 60 * 1000);




export function startGithubDbBackupScheduler(intervalMs = DEFAULT_SYNC_INTERVAL_MS) {
  if (backupInterval) return;
  const config = getGithubDbConfig();
  if (!config.configured) return;

  console.log(`[GithubDbSync] Started 2-way bidirectional GitHub database sync scheduler (every ${Math.round(intervalMs / (60 * 60 * 1000))}h to ${config.repo}).`);
  backupInterval = setInterval(async () => {
    await syncGithubDatabaseBidirectional().catch(() => null);
  }, intervalMs);
  backupInterval.unref?.();
}

export function stopGithubDbBackupScheduler() {
  if (backupInterval) {
    clearInterval(backupInterval);
    backupInterval = null;
  }
}

export const getGithubSyncStatus = getGithubDbSyncStatus;
