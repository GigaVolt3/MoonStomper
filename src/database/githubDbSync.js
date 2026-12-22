import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'url';
import { simpleGit } from 'simple-git';
import Database from 'libsql';
import { BETA_TABLE, getBetaDb, syncBetaTable, pruneBetaTable } from './betaChatDb.js';
import { acquireDbLock, releaseDbLock, waitForDb } from '../utils/dbLock.js';
import { githubFetchWithRetry, GithubRatePausedError } from '../utils/githubRateGuard.js';
import { memCheckpoint } from '../utils/resourceManager.js';

// Re-entrant wrapper around the single global db lock for nested sync phases.
let _syncDbLockDepth = 0;
async function acquireSyncDbLock() {
  if (_syncDbLockDepth > 0) {
    _syncDbLockDepth++;
    return true;
  }
  await waitForDb();
  if (!acquireDbLock()) return false;
  _syncDbLockDepth = 1;
  return true;
}
function releaseSyncDbLock() {
  if (_syncDbLockDepth <= 0) return;
  _syncDbLockDepth--;
  if (_syncDbLockDepth === 0) releaseDbLock();
}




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
const _parkedGuards = Object.create(null);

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

let _restoreFailedTables = new Set();

export function persistExportManifest() {
  try {
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    fs.writeFileSync(manifestPath(), JSON.stringify({
      rowsByTable: Object.fromEntries(_lastExportRowCounts),
      bootRestoreOk: !exportBlocked,
      restoreFailedTables: [..._restoreFailedTables],
      updatedAt: new Date().toISOString(),
    }, null, 2), 'utf8');
  } catch {}
}

function loadExportManifest() {
  try {
    const raw = fs.readFileSync(manifestPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      _lastExportRowCounts.clear();
      for (const [table, rows] of Object.entries(parsed.rowsByTable || {})) {
        _lastExportRowCounts.set(table, Number(rows) || 0);
      }
      if (parsed.bootRestoreOk === false) exportBlocked = true;
      else if (parsed.bootRestoreOk === true) exportBlocked = false;
      if (Array.isArray(parsed.restoreFailedTables)) {
        _restoreFailedTables = new Set(parsed.restoreFailedTables.filter(t => typeof t === 'string' && t));
      }
    }
  } catch {}
}

export function reloadExportManifest() {
  loadExportManifest();
}

export function getLastExportRowCount(tableName) {
  return _lastExportRowCounts.get(tableName);
}

export function getParkedGuardTables() {
  return { ..._parkedGuards };
}

export function clearExportGuardBaseline(tableName) {
  _lastExportRowCounts.delete(tableName);
  delete _parkedGuards[tableName];
}


export function markTablesRestoreFailed(tableNames) {
  _restoreFailedTables = new Set((tableNames || []).filter(Boolean));
}

function addTablesRestoreFailed(tableNames) {
  for (const name of tableNames || []) {
    if (name) _restoreFailedTables.add(name);
  }
}

function clearTableRestoreFailed(tableName) {
  return _restoreFailedTables.delete(tableName);
}

export function getRestoreFailedTables() {
  return [..._restoreFailedTables];
}

export function resetExportGuardState() {
  _lastExportRowCounts.clear();
  for (const k of Object.keys(_parkedGuards)) delete _parkedGuards[k];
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
    const allowShrink = String(process.env.GHDB_ALLOW_SHRINK_TABLES || '')
      .split(',').map(s => s.trim()).filter(Boolean);
    if (!allowShrink.includes(tableName)) {
      return {
        code: 'shrunk',
        reason: `${tableName}: ${rows} rows vs ${baselineRowCount} at last export (<${Math.round(EXPORT_GUARD.maxShrinkRatio * 100)}%)`
      };
    }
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

// --- Table sharding helpers ------------------------------------------------

export function getGithubDbShardRows() {
  return parsePositiveIntEnv('GITHUB_DB_SHARD_ROWS', 1000);
}

// Shard bucket for a rowid (or ordinal for WITHOUT ROWID tables):
// fixed ranges of shardSize ids, so appending rows only touches the last shard.
export function computeShardBucket(rowOrOrdinal, shardSize = getGithubDbShardRows()) {
  const sizeNum = Number(shardSize);
  const size = Number.isFinite(sizeNum) && sizeNum > 0 ? Math.floor(sizeNum) : 1000;
  const value = Number(rowOrOrdinal);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value / size));
}

export function shardFileName(bucket) {
  const bNum = Number(bucket);
  const b = Number.isFinite(bNum) && bNum > 0 ? Math.floor(bNum) : 0;
  return `part-${String(b).padStart(4, '0')}.json`;
}

// Map a repo-relative table path (single file or shard) back to its table name.
// Returns null for anything that is not a tables/<table>.json or
// tables/<table>/part-NNNN.json path.
export function parseTablePath(relPath) {
  if (typeof relPath !== 'string') return null;
  const p = relPath.replace(/\\/g, '/');
  let m = /^tables\/([^/]+)\.json$/.exec(p);
  if (m) return m[1];
  m = /^tables\/([^/]+)\/part-\d{4,}\.json$/.exec(p);
  if (m) return m[1];
  return null;
}

function getTableRowCount(db, tableName) {
  try {
    const stmt = db.prepare(`SELECT COUNT(*) AS c FROM ${sqlIdent(tableName)}`);
    let row = null;
    if (stmt && typeof stmt.get === 'function') row = stmt.get();
    else if (stmt && typeof stmt.all === 'function') {
      const arr = stmt.all();
      row = Array.isArray(arr) ? arr[0] : arr;
    }
    if (row && row.c != null && Number.isFinite(Number(row.c))) return Number(row.c);
  } catch {}
  return null;
}

function getShardOrderInfo(db, tableName) {
  let withoutRowid = false;
  let pkCols = [];
  try {
    const stmt = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`);
    let row = null;
    if (stmt && typeof stmt.get === 'function') row = stmt.get(tableName);
    else if (stmt && typeof stmt.all === 'function') row = (stmt.all(tableName) || [])[0];
    if (row && typeof row.sql === 'string' && /WITHOUT\s+ROWID/i.test(row.sql)) withoutRowid = true;
  } catch {}
  try {
    const stmt = db.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`);
    const cols = stmt && typeof stmt.all === 'function' ? stmt.all() : [];
    if (Array.isArray(cols)) {
      pkCols = cols.filter(c => c && Number(c.pk) > 0)
        .sort((a, b) => Number(a.pk) - Number(b.pk))
        .map(c => c.name)
        .filter(Boolean);
    }
  } catch {}
  if (withoutRowid) {
    return pkCols.length > 0 ? { mode: 'pk', pkCols } : null;
  }
  for (const alias of ['_rowid_', 'rowid', 'oid']) {
    try {
      db.prepare(`SELECT ${alias} AS __ghdb_rowid__ FROM ${sqlIdent(tableName)} LIMIT 1`);
      return { mode: 'rowid', rowidExpr: alias };
    } catch {}
  }
  return null;
}

function getTableLayoutOnDisk(tablesDir, tableName) {
  const singlePath = path.join(tablesDir, `${tableName}.json`);
  const shardDir = path.join(tablesDir, tableName);
  const shardFiles = [];
  try {
    if (fs.existsSync(shardDir) && fs.statSync(shardDir).isDirectory()) {
      for (const f of fs.readdirSync(shardDir)) {
        if (/^part-\d{4,}\.json$/.test(f)) shardFiles.push(f);
      }
      shardFiles.sort();
    }
  } catch {}
  return { singlePath, shardDir, shardFiles };
}

function getExistingLayoutBytes(tablesDir, tableName) {
  const { singlePath, shardDir, shardFiles } = getTableLayoutOnDisk(tablesDir, tableName);
  let total = 0;
  try { total += fs.statSync(singlePath).size; } catch {}
  for (const f of shardFiles) {
    try { total += fs.statSync(path.join(shardDir, f)).size; } catch {}
  }
  return total;
}

function writeShardRow(fd, row, first) {
  if (!first) fs.writeSync(fd, ',\n');
  fs.writeSync(fd, '  ' + JSON.stringify(row));
}

// Stream a large table into fixed-bucket shard temp files inside shardDir.
// Returns { rowCount, tempFiles: [{ bucket, name, tmpPath }] }.
function streamTableShardsToDir(db, tableName, shardDir, shardSize, orderInfo) {
  fs.mkdirSync(shardDir, { recursive: true });
  const tempFiles = [];
  let currentBucket = null;
  let currentFd = null;
  let currentFirst = true;
  let rowCount = 0;
  let ordinal = 0;
  const closeCurrent = () => {
    if (currentFd === null) return;
    fs.writeSync(currentFd, '\n]');
    fs.closeSync(currentFd);
    currentFd = null;
  };
  const openBucket = (bucket) => {
    closeCurrent();
    const name = shardFileName(bucket);
    const tmpPath = path.join(shardDir, name + '.tmp');
    currentFd = fs.openSync(tmpPath, 'w');
    fs.writeSync(currentFd, '[\n');
    currentBucket = bucket;
    currentFirst = true;
    tempFiles.push({ bucket, name, tmpPath });
  };
  try {
    let stmt;
    if (orderInfo.mode === 'rowid') {
      const alias = orderInfo.rowidExpr;
      stmt = db.prepare(`SELECT ${alias} AS __ghdb_rowid__, * FROM ${sqlIdent(tableName)} ORDER BY ${alias} ASC`);
      for (const row of stmt.iterate()) {
        const rowid = row.__ghdb_rowid__;
        delete row.__ghdb_rowid__;
        const bucket = computeShardBucket(rowid, shardSize);
        if (bucket !== currentBucket) openBucket(bucket);
        writeShardRow(currentFd, row, currentFirst);
        currentFirst = false;
        rowCount++;
      }
    } else {
      const orderBy = orderInfo.pkCols.map(c => `${sqlIdent(c)} ASC`).join(', ');
      stmt = db.prepare(`SELECT * FROM ${sqlIdent(tableName)} ORDER BY ${orderBy}`);
      for (const row of stmt.iterate()) {
        const bucket = computeShardBucket(ordinal, shardSize);
        ordinal++;
        if (bucket !== currentBucket) openBucket(bucket);
        writeShardRow(currentFd, row, currentFirst);
        currentFirst = false;
        rowCount++;
      }
    }
    if (currentFd === null) {
      // Empty result despite a large count estimate: keep a valid empty shard.
      openBucket(0);
    }
    closeCurrent();
    return { rowCount, tempFiles };
  } catch (err) {
    try { closeCurrent(); } catch {}
    for (const t of tempFiles) { try { fs.unlinkSync(t.tmpPath); } catch {} }
    throw err;
  }
}

// Write the local snapshot for one table in whichever layout it currently
// needs (single file or shards), deleting files from the old layout and stale
// shards. opts.beforeCommit(info) may return a guard object to abort before any
// existing file is replaced/removed.
function writeTableSnapshotToLocal(activeDb, tableName, tablesDir, opts = {}) {
  if (!fs.existsSync(tablesDir)) fs.mkdirSync(tablesDir, { recursive: true });
  const shardRows = opts.shardRows ?? getGithubDbShardRows();
  const { singlePath, shardDir, shardFiles } = getTableLayoutOnDisk(tablesDir, tableName);

  const existingBytes = getExistingLayoutBytes(tablesDir, tableName);
  const rowCountEstimate = getTableRowCount(activeDb, tableName);
  const orderInfo = rowCountEstimate != null && rowCountEstimate > shardRows
    ? getShardOrderInfo(activeDb, tableName)
    : null;
  const useShards = Boolean(orderInfo);

  if (!useShards) {
    const tmpPath = singlePath + '.tmp';
    let rowCount = 0;
    try {
      rowCount = streamTableToJson(activeDb, tableName, tmpPath);
      let producedBytes = 0;
      try { producedBytes = fs.statSync(tmpPath).size; } catch {}
      const guard = opts.beforeCommit
        ? opts.beforeCommit({ rowCount, layout: 'single', existingBytes, tmpFiles: [tmpPath], producedBytes })
        : null;
      if (guard) {
        try { fs.unlinkSync(tmpPath); } catch {}
        return { guarded: guard, rowCount, layout: 'single' };
      }
      let changed = true;
      try { changed = !filesEqualStreaming(singlePath, tmpPath); } catch { changed = true; }
      if (changed) fs.renameSync(tmpPath, singlePath);
      else { try { fs.unlinkSync(tmpPath); } catch {} }

      const targets = changed ? [`tables/${tableName}.json`] : [];
      const removed = [];
      for (const f of shardFiles) {
        try { fs.unlinkSync(path.join(shardDir, f)); } catch {}
        removed.push(`tables/${tableName}/${f}`);
      }
      try {
        if (fs.existsSync(shardDir) && fs.readdirSync(shardDir).length === 0) fs.rmdirSync(shardDir);
      } catch {}
      return {
        rowCount,
        layout: 'single',
        files: [`tables/${tableName}.json`],
        targets,
        removed,
        changed: targets.length > 0 || removed.length > 0,
      };
    } catch (err) {
      try { fs.unlinkSync(tmpPath); } catch {}
      throw err;
    }
  }

  // Sharded layout.
  let streamed = null;
  try {
    streamed = streamTableShardsToDir(activeDb, tableName, shardDir, shardRows, orderInfo);
    const tmpFiles = streamed.tempFiles.map(t => t.tmpPath);
    let producedBytes = 0;
    for (const p of tmpFiles) { try { producedBytes += fs.statSync(p).size; } catch {} }
    const guard = opts.beforeCommit
      ? opts.beforeCommit({ rowCount: streamed.rowCount, layout: 'shards', existingBytes, tmpFiles, producedBytes })
      : null;
    if (guard) {
      for (const p of tmpFiles) { try { fs.unlinkSync(p); } catch {} }
      return { guarded: guard, rowCount: streamed.rowCount, layout: 'shards' };
    }
    const producedNames = new Set(streamed.tempFiles.map(t => t.name));
    const targets = [];
    const files = [];
    for (const t of streamed.tempFiles) {
      const relPath = `tables/${tableName}/${t.name}`;
      files.push(relPath);
      const finalPath = path.join(shardDir, t.name);
      let changed = true;
      try { changed = !filesEqualStreaming(finalPath, t.tmpPath); } catch { changed = true; }
      if (changed) {
        fs.renameSync(t.tmpPath, finalPath);
        targets.push(relPath);
      } else {
        try { fs.unlinkSync(t.tmpPath); } catch {}
      }
    }
    const removed = [];
    for (const f of shardFiles) {
      if (producedNames.has(f)) continue;
      try { fs.unlinkSync(path.join(shardDir, f)); } catch {}
      removed.push(`tables/${tableName}/${f}`);
    }
    // Layout switch: remove the old single file in the same commit.
    if (fs.existsSync(singlePath)) {
      try { fs.unlinkSync(singlePath); } catch {}
      removed.push(`tables/${tableName}.json`);
    }
    return {
      rowCount: streamed.rowCount,
      layout: 'shards',
      files,
      targets,
      removed,
      changed: targets.length > 0 || removed.length > 0,
    };
  } catch (err) {
    if (streamed && Array.isArray(streamed.tempFiles)) {
      for (const t of streamed.tempFiles) { try { fs.unlinkSync(t.tmpPath); } catch {} }
    }
    throw err;
  }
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











export function deleteRowsMissingFromSnapshot(activeDb, tableName, pkCols, seenKeys, allowEmpty = false) {
  if (!Array.isArray(pkCols) || pkCols.length === 0 || !seenKeys) return 0;
  if (seenKeys.size === 0 && !allowEmpty) return 0;
  const keyOf = (row) => JSON.stringify(pkCols.map(c => String(row[c])));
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

// True only when every snapshot file is an explicitly valid JSON empty array
// ("[]"), never for a blank/truncated file.
function isExplicitEmptySnapshot(paths) {
  if (!Array.isArray(paths) || paths.length === 0) return false;
  try {
    for (const p of paths) {
      const text = fs.readFileSync(p, 'utf8');
      if (!/^\s*\[\s*\]\s*$/.test(text)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Stage one table's restore in a temporary table so the whole table is
// replaced/swapped inside a single transaction. A failure in any batch/shard
// leaves the live table untouched.
const STAGE_PREFIX = '__ghdb_stage_';

function createRestoreStaging(activeDb, tableName, info) {
  if (!Array.isArray(info) || info.length === 0) return null;
  const stageName = `${STAGE_PREFIX}${tableName}_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const pkCols = info.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
  const defs = info.map(c => {
    const type = c.type ? ` ${c.type}` : '';
    const dflt = c.dflt_value != null ? ` DEFAULT (${c.dflt_value})` : '';
    return `${sqlIdent(c.name)}${type}${dflt}`;
  });
  if (pkCols.length > 0) defs.push(`PRIMARY KEY (${pkCols.map(c => sqlIdent(c)).join(', ')})`);
  activeDb.exec(`CREATE TEMP TABLE ${sqlIdent(stageName)} (${defs.join(', ')})`);
  const cols = new Set(info.map(c => c.name));
  let stmt = null;
  let stmtKeys = null;
  let rowCount = 0;

  const insertBatch = (rowsToWrite, preferLocal) => {
    if (!rowsToWrite || rowsToWrite.length === 0) return;
    activeDb.transaction(() => {
      for (const row of rowsToWrite) {
        const keys = Object.keys(row);
        let schemaChanged = false;
        for (const k of keys) {
          if (cols.has(k)) continue;
          activeDb.exec(`ALTER TABLE ${sqlIdent(stageName)} ADD COLUMN ${sqlIdent(k)}`);
          cols.add(k);
          schemaChanged = true;
        }
        if (schemaChanged) { stmt = null; stmtKeys = null; }
        if (!stmt || keys.length !== stmtKeys.length || keys.some((k, i) => k !== stmtKeys[i])) {
          stmtKeys = keys;
          const colSql = keys.map(k => sqlIdent(k)).join(', ');
          stmt = activeDb.prepare(`INSERT OR ${preferLocal ? 'IGNORE' : 'REPLACE'} INTO ${sqlIdent(stageName)} (${colSql}) VALUES (${keys.map(() => '?').join(', ')})`);
        }
        stmt.run(...stmtKeys.map(k => row[k]));
        rowCount++;
      }
    })();
  };

  const finalize = ({ reconcile, preferLocal, allowEmpty }) => {
    const activeCols = [...cols];
    if (activeCols.length > 0) ensureRestoreColumns(activeDb, tableName, activeCols, new Map());
    const colSql = activeCols.map(k => sqlIdent(k)).join(', ');
    let reconciled = 0;
    activeDb.transaction(() => {
      if (preferLocal) {
        activeDb.prepare(`INSERT OR IGNORE INTO ${sqlIdent(tableName)} (${colSql}) SELECT ${colSql} FROM ${sqlIdent(stageName)}`).run();
        return;
      }
      if (reconcile && pkCols.length > 0 && (rowCount > 0 || allowEmpty)) {
        const cond = pkCols.map(c => `s.${sqlIdent(c)} = ${sqlIdent(tableName)}.${sqlIdent(c)}`).join(' AND ');
        const countRow = activeDb.prepare(`SELECT COUNT(*) AS c FROM ${sqlIdent(tableName)} WHERE NOT EXISTS (SELECT 1 FROM ${sqlIdent(stageName)} s WHERE ${cond})`).get();
        reconciled = Number(countRow?.c) || 0;
        activeDb.prepare(`DELETE FROM ${sqlIdent(tableName)} WHERE NOT EXISTS (SELECT 1 FROM ${sqlIdent(stageName)} s WHERE ${cond})`).run();
      }
      if (colSql) {
        activeDb.prepare(`INSERT OR REPLACE INTO ${sqlIdent(tableName)} (${colSql}) SELECT ${colSql} FROM ${sqlIdent(stageName)}`).run();
      }
    })();
    return reconciled;
  };

  const drop = () => {
    try { activeDb.exec(`DROP TABLE IF EXISTS ${sqlIdent(stageName)}`); } catch {}
  };

  return { pkCols, insertBatch, finalize, drop, get rowCount() { return rowCount; } };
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

export function streamRestoreTableFiles(activeDb, tableName, filePaths, opts = {}) {
  const paths = Array.isArray(filePaths) ? filePaths.filter(Boolean) : (filePaths ? [filePaths] : []);
  const maxRecords = opts.maxRecordsPerBatch ?? RESTORE_LIMITS.maxRecordsPerBatch;
  const maxBytes = opts.maxBatchBytes ?? RESTORE_LIMITS.maxBatchBytes;
  const isBeta = tableName === BETA_TABLE;
  // preferLocal: merge a remote snapshot into a table with unsynced local
  // edits. Remote-only rows are added, local rows are never replaced or
  // deleted. Needs a primary key, or INSERT OR IGNORE would duplicate rows.
  const preferLocal = Boolean(opts.preferLocal);
  let tableInfo = null;
  if (!isBeta) {
    try {
      const stmt = activeDb.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`);
      if (stmt && typeof stmt.all === 'function') {
        const rows = stmt.all() || [];
        if (rows.length > 0) tableInfo = rows;
      }
    } catch {}
  }
  if (preferLocal) {
    const hasPk = tableInfo ? tableInfo.some(c => c.pk > 0) : false;
    if (isBeta || !hasPk) return { rows: 0, batches: 0, skipped: true };
  }
  const reconcile = preferLocal ? false : (opts.reconcileDeletions ?? false);
  let pkCols = [];
  if (reconcile && tableInfo) {
    pkCols = tableInfo.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
  }
  const seenPks = reconcile && pkCols.length > 0 ? new Set() : null;


  const betaSeenIds = isBeta ? new Set() : null;
  const stager = isBeta ? null : createRestoreStaging(activeDb, tableName, tableInfo);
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
    if (stager) {
      stager.insertBatch(rowsToWrite, preferLocal);
    } else {
      // Handles without PRAGMA table_info (minimal test doubles).
      let stmt = null;
      let stmtKeys = null;
      const colCache = new Map();
      activeDb.transaction(() => {
        for (const row of rowsToWrite) {
          const keys = Object.keys(row);
          if (!stmt || keys.length !== stmtKeys.length || keys.some((k, i) => k !== stmtKeys[i])) {
            stmtKeys = keys;
            ensureRestoreColumns(activeDb, tableName, keys, colCache);
            const cols = keys.map(k => sqlIdent(k)).join(', ');
            stmt = activeDb.prepare(`INSERT OR ${preferLocal ? 'IGNORE' : 'REPLACE'} INTO ${sqlIdent(tableName)} (${cols}) VALUES (${keys.map(() => '?').join(', ')})`);
          }
          stmt.run(...stmtKeys.map(k => row[k]));
        }
      })();
    }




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
      if (seenPks) seenPks.add(JSON.stringify(pkCols.map(c => String(row[c]))));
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
    for (const filePath of paths) {
      const fd = fs.openSync(filePath, 'r');
      try {
        const buf = Buffer.alloc(1024 * 1024);
        // Holds back the first bytes of a character that continues in the next block.
        const decoder = new StringDecoder('utf8');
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
      const chunkText = tail + decoder.write(buf.subarray(0, n));
      tail = '';
      const lines = chunkText.split('\n');
      tail = lines.pop();
      for (const line of lines) handleLine(line);
    }
    tail += decoder.end();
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
      } finally {
        try { fs.closeSync(fd); } catch {}
      }
    }
    flush();
    let reconciled = 0;
    if (isBeta) {
      if (rows > 0 && betaSeenIds) reconciled = pruneBetaTable(betaSeenIds);
    } else if (stager) {
      // Empty deletes are allowed only for an explicitly valid "[]" snapshot
      // and only on tables whose deletions are reconciled.
      const allowEmpty = reconcile && rows === 0 && isExplicitEmptySnapshot(paths);
      reconciled = stager.finalize({ reconcile, preferLocal, allowEmpty });
    } else if (rows > 0 && seenPks) {
      reconciled = deleteRowsMissingFromSnapshot(activeDb, tableName, pkCols, seenPks);
    }
    return { rows, batches, reconciled };
  } finally {
    try { stager?.drop(); } catch {}
  }
}

export function streamRestoreTableFile(activeDb, tableName, filePath, opts = {}) {
  return streamRestoreTableFiles(activeDb, tableName, [filePath], opts);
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





function isConflictMarkerLine(line) {
  const t = line.replace(/\r$/, '');
  return t.startsWith('<<<<<<< ') || t === '|||||||' || t.startsWith('||||||| ') || t === '=======' || t.startsWith('>>>>>>> ');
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
        if (isConflictMarkerLine(line)) return true;
      }
      return false;
    };
    while ((n = fs.readSync(fd, buf, 0, buf.length)) > 0) {
      if (scan(tail + buf.subarray(0, n).toString('utf8'))) return true;
    }
    return isConflictMarkerLine(tail);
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
  for (const rawLine of content.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith('<<<<<<< ')) { side = 'ours'; continue; }
    if (line === '|||||||' || line.startsWith('||||||| ')) { side = 'base'; continue; }
    if (line === '=======') { if (side === 'ours' || side === 'base') side = 'theirs'; continue; }
    if (line.startsWith('>>>>>>> ')) { side = null; continue; }
    if (side === 'base') continue;
    if (side === 'theirs') theirs.push(line);
    else ours.push(line);
  }
  return { ours: ours.join('\n'), theirs: theirs.join('\n') };
}





export function recoverConflictedTableJson(content, tableName = '?', pkCols = []) {
  const { ours, theirs } = splitConflictSides(content);
  let oursRows = null;
  let theirsRows = null;
  try { const v = JSON.parse(ours); if (Array.isArray(v)) oursRows = v; } catch {}
  try { const v = JSON.parse(theirs); if (Array.isArray(v)) theirsRows = v; } catch {}
  if (!oursRows && !theirsRows) {
    throw new SyntaxError(`unrecoverable conflicted JSON for table ${tableName}: neither side parses`);
  }
  let rows;
  if (Array.isArray(pkCols) && pkCols.length > 0) {
    const byPk = new Map();
    for (const r of [...(oursRows || []), ...(theirsRows || [])]) {
      const k = JSON.stringify(pkCols.map(c => r?.[c]));
      byPk.set(k, r);
    }
    rows = [...byPk.values()];
  } else {
    const seen = new Set();
    rows = [];
    for (const r of [...(oursRows || []), ...(theirsRows || [])]) {
      const k = JSON.stringify(r);
      if (!seen.has(k)) { seen.add(k); rows.push(r); }
    }
  }
  return { rows, ours: (oursRows || []).length, theirs: (theirsRows || []).length };
}




export function parseTableJsonWithRecovery(content, tableName = '?', pkCols = []) {
  try {
    return { rows: JSON.parse(content), recovered: null };
  } catch (parseErr) {
    if (!/^(<{7} |\|{7}(?: |\r?$)|={7}\r?$|>{7} )/m.test(content)) throw parseErr;
    const rec = recoverConflictedTableJson(content, tableName, pkCols);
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
  let pkCols = [];
  try {
    pkCols = activeDb.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`).all()
      .filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
  } catch {}
  if (pkCols.length === 0) {
    console.warn(`[GithubDbSync] Skipping conflict heal for PK-less table ${tableName} to avoid duplicate rows.`);
    return { healed: false, reason: 'no_pk' };
  }
  let rec;
  try {
    rec = recoverConflictedTableJson(content, tableName, pkCols);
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
          // Never overwrite existing local rows from a stale conflicted worktree file.
          stmt = activeDb.prepare(`INSERT OR IGNORE INTO ${sqlIdent(tableName)} (${cols}) VALUES (${keys.map(() => '?').join(', ')})`);
        }
        stmt.run(...stmtKeys.map(k => row[k]));
      }
    })();
  } catch (e) {
    console.warn(`[GithubDbSync] Heal upsert failed for ${tableName}:`, e.message);
    return { healed: false };
  }
  console.log(`[GithubDbSync] Healed conflicted ${tableName}.json: union of ${rec.ours}+${rec.theirs} rows merged locally.`);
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

// Restore a whole table from either its single JSON file or all of its shard
// files. Deletions are reconciled once against the union of all files so a
// single shard never deletes rows owned by another shard.
function restoreTableFromPaths(activeDb, tableName, filePaths, opts = {}) {
  const paths = Array.isArray(filePaths) ? filePaths.filter(Boolean) : [];
  if (paths.length === 0) return { rows: 0, batches: 0, skipped: true };
  const preferLocal = Boolean(opts.preferLocal);
  const reconcile = preferLocal ? false : (opts.reconcileDeletions ?? false);
  const anyConflict = paths.some(p => fileHasConflictMarkers(p));
  if (!anyConflict) {
    return streamRestoreTableFiles(activeDb, tableName, paths, {
      preferLocal,
      reconcileDeletions: reconcile,
    });
  }
  if (preferLocal) return { rows: 0, batches: 0, skipped: true };
  const isBeta = tableName === BETA_TABLE;
  let pkCols = [];
  let tableInfo = null;
  if (!isBeta) {
    try {
      const stmt = activeDb.prepare(`PRAGMA table_info(${sqlIdent(tableName)})`);
      if (stmt && typeof stmt.all === 'function') {
        const rows = stmt.all() || [];
        if (rows.length > 0) tableInfo = rows;
        pkCols = rows.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
      }
    } catch {}
  }
  const allRows = [];
  for (const p of paths) {
    const raw = fs.readFileSync(p, 'utf8');
    const parsed = parseTableJsonWithRecovery(raw, tableName, pkCols);
    if (Array.isArray(parsed.rows)) allRows.push(...parsed.rows);
  }
  if (allRows.length === 0) return { rows: 0, batches: 0 };
  const BS = RESTORE_LIMITS.maxRecordsPerBatch;
  const betaSeen = isBeta ? new Set() : null;
  const seenPks = !isBeta && reconcile && pkCols.length > 0 ? new Set() : null;
  const stager = isBeta ? null : createRestoreStaging(activeDb, tableName, tableInfo);
  let batches = 0;
  try {
    for (let i = 0; i < allRows.length; i += BS) {
      const slice = allRows.slice(i, i + BS);
      batches++;
      if (isBeta) {
        syncBetaTable(slice);
        for (const row of slice) if (row && row.message_id) betaSeen.add(String(row.message_id));
      } else if (stager) {
        stager.insertBatch(slice, false);
      } else {
        let s = null, sk = null;
        const colCache = new Map();
        activeDb.transaction(() => {
          for (const row of slice) {
            const keys = Object.keys(row);
            if (!s || keys.length !== sk.length || keys.some((k, j) => k !== sk[j])) {
              sk = keys;
              ensureRestoreColumns(activeDb, tableName, keys, colCache);
              s = activeDb.prepare(`INSERT OR REPLACE INTO ${sqlIdent(tableName)} (${keys.map(k => sqlIdent(k)).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`);
            }
            s.run(...sk.map(k => row[k]));
          }
        })();
      }
      if (seenPks) for (const row of slice) seenPks.add(JSON.stringify(pkCols.map(c => String(row[c]))));
    }
    let reconciled = 0;
    if (isBeta) reconciled = pruneBetaTable(betaSeen);
    else if (stager) reconciled = stager.finalize({ reconcile, preferLocal: false, allowEmpty: false });
    else if (seenPks) reconciled = deleteRowsMissingFromSnapshot(activeDb, tableName, pkCols, seenPks);
    return { rows: allRows.length, batches, reconciled };
  } finally {
    try { stager?.drop(); } catch {}
  }
}

// Discover table layouts under tables/ (local worktree). Shard dirs with at
// least one part file win over a leftover single file for the same table.
function discoverLocalTableLayouts(tablesDir) {
  const singles = new Map();
  const shards = new Map();
  let entries = [];
  try { entries = fs.readdirSync(tablesDir, { withFileTypes: true }); } catch {}
  for (const ent of entries) {
    const name = ent.name;
    if (ent.isFile() && name.endsWith('.json')) {
      const table = name.slice(0, -'.json'.length);
      if (table) singles.set(table, path.join(tablesDir, name));
    } else if (ent.isDirectory()) {
      const dir = path.join(tablesDir, name);
      let parts = [];
      try { parts = fs.readdirSync(dir).filter(f => /^part-\d{4,}\.json$/.test(f)).sort(); } catch {}
      if (parts.length > 0) shards.set(name, parts.map(f => path.join(dir, f)));
    }
  }
  const map = new Map();
  for (const [table, p] of singles) map.set(table, { type: 'local', paths: [p] });
  for (const [table, paths] of shards) map.set(table, { type: 'local', paths });
  return map;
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

export const PRIORITY_TABLES = new Set([
  ...TIER0_TABLES,
  'discord_users',
  'profiles',
  'user_discord_tokens',
  'user_push_tokens',
  'app_link_codes',
  'otp_verifications',
  'wwm_link',
  'guild_memberships',
  'guild_approval',
  'reward_campaigns',
  'reward_claims',
  'reward_items',
  'reward_schedules',
  'reward_schedule_items',
  'reward_audit_log',
  'guild_activity_weekly',
  'guild_activity_reports',
  'guild_activity_report_rows',
  'redeem_codes',
  'code_usage',
  'code_reports',
  'code_sync_state',
  'guild_code_channels',
  'posted_codes',
  'items',
  'event_audit_logs',
  'event_role_audit_logs',
  'command_history',
  'contributed_keys',
  'user_invitations',
]);

const dirtyTables = new Set();
const _dirtyFirstTimes = new Map();
const _dirtyVersions = new Map();
const _dirtyLastMarkTimes = new Map();

function dirtyFilePath() {
  return path.join(LOCAL_STORE_DIR, 'dirty.json');
}

export function persistDirtyTablesNow() {
  try {
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    fs.writeFileSync(dirtyFilePath(), JSON.stringify([...dirtyTables]), 'utf8');
  } catch {}
}

// Reload persisted sync state (dirty queue + export guard baseline/manifest).
try {
  const rawDirty = fs.readFileSync(dirtyFilePath(), 'utf8');
  const parsedDirty = JSON.parse(rawDirty);
  const loadedAt = Date.now();
  if (Array.isArray(parsedDirty)) {
    for (const t of parsedDirty) {
      if (typeof t === 'string' && t) {
        dirtyTables.add(t);
        _dirtyFirstTimes.set(t, loadedAt);
        _dirtyLastMarkTimes.set(t, loadedAt);
        _dirtyVersions.set(t, 0);
      }
    }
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
  'wiki_page_locks',
  'pending_conversations'
]);


export function shouldReconcileTable(tableName) {
  return !RECONCILE_SKIP_TABLES.has(tableName) && !EXCLUDED_TABLES.has(tableName);
}

let _adaptiveFlushTimer = null;
let _adaptiveFlushStarted = false;
let prioritySyncInProgress = false;
// Set when a flush is requested while a sync is running: exactly one extra
// coalesced pass runs immediately after the in-flight pass (never dropped).
let pendingResync = false;

const _commitTimestamps = [];
let _adaptiveConsecutiveFailures = 0;
let _adaptiveNextRetryAt = 0;

export const ADAPTIVE_FLUSH_DEFAULTS = Object.freeze({
  priorityDelayMs: 30000,
  normalDelayMs: 60000,
  maxStalenessMs: 1800000,
  dailySoftCap: 300,
  hourWindowMs: 60 * 60 * 1000,
  dayWindowMs: 24 * 60 * 60 * 1000,
  gapLowMs: 60000,
  gapMidMs: 180000,
  gapHighMs: 360000,
  gapOverCapMs: 600000,
  retryBaseMs: 15000,
  retryMaxMs: 300000,
});

function parsePositiveIntEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getGithubDbFullSyncIntervalMs() {
  return parsePositiveIntEnv('GITHUB_DB_SYNC_INTERVAL_MS', 24 * 60 * 60 * 1000);
}

function getAdaptiveEnvOptions() {
  const D = ADAPTIVE_FLUSH_DEFAULTS;
  return {
    priorityDelayMs: parsePositiveIntEnv('GITHUB_DB_PRIORITY_DELAY_MS', D.priorityDelayMs),
    normalDelayMs: parsePositiveIntEnv('GITHUB_DB_NORMAL_DELAY_MS', D.normalDelayMs),
    maxStalenessMs: parsePositiveIntEnv('GITHUB_DB_MAX_STALENESS_MS', D.maxStalenessMs),
    dailySoftCap: parsePositiveIntEnv('GITHUB_DB_DAILY_SOFT_CAP', D.dailySoftCap),
    gapLowMs: parsePositiveIntEnv('GITHUB_DB_MIN_GAP_LOW_MS', D.gapLowMs),
    gapMidMs: parsePositiveIntEnv('GITHUB_DB_MIN_GAP_MID_MS', D.gapMidMs),
    gapHighMs: parsePositiveIntEnv('GITHUB_DB_MIN_GAP_HIGH_MS', D.gapHighMs),
    gapOverCapMs: parsePositiveIntEnv('GITHUB_DB_MIN_GAP_OVERCAP_MS', D.gapOverCapMs),
  };
}

function computeCommitGap({
  now,
  commitTimes,
  dailySoftCap,
  hourWindowMs,
  dayWindowMs,
  gapLowMs,
  gapMidMs,
  gapHighMs,
  gapOverCapMs,
}) {
  const hourAgo = now - hourWindowMs;
  const dayAgo = now - dayWindowMs;
  let commitsLastHour = 0;
  let commitsLastDay = 0;
  let lastCommitAt = 0;
  for (const t of commitTimes) {
    if (!Number.isFinite(t) || t > now) continue;
    if (t > hourAgo) commitsLastHour++;
    if (t > dayAgo) commitsLastDay++;
    if (t > lastCommitAt) lastCommitAt = t;
  }
  const overSoftCap = dailySoftCap > 0 && commitsLastDay >= dailySoftCap;
  const minGapMs = overSoftCap
    ? gapOverCapMs
    : commitsLastHour >= 20
      ? gapHighMs
      : commitsLastHour >= 10
        ? gapMidMs
        : gapLowMs;
  return { commitsLastHour, commitsLastDay, minGapMs, overSoftCap, lastCommitAt };
}

// Pure decision logic for the adaptive flush controller. Returns ms until the
// next allowed flush (0 = flush now, Infinity = nothing dirty).
export function computeNextFlushDelay(options = {}) {
  const D = ADAPTIVE_FLUSH_DEFAULTS;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const priorityDelayMs = options.priorityDelayMs ?? D.priorityDelayMs;
  const normalDelayMs = options.normalDelayMs ?? D.normalDelayMs;
  const maxStalenessMs = options.maxStalenessMs ?? D.maxStalenessMs;
  const dailySoftCap = options.dailySoftCap ?? D.dailySoftCap;
  const hourWindowMs = options.hourWindowMs ?? D.hourWindowMs;
  const dayWindowMs = options.dayWindowMs ?? D.dayWindowMs;
  const gapLowMs = options.gapLowMs ?? options.gaps?.low ?? D.gapLowMs;
  const gapMidMs = options.gapMidMs ?? options.gaps?.mid ?? D.gapMidMs;
  const gapHighMs = options.gapHighMs ?? options.gaps?.high ?? D.gapHighMs;
  const gapOverCapMs = options.gapOverCapMs ?? options.gaps?.overCap ?? D.gapOverCapMs;
  const priorityTables = options.priorityTables instanceof Set
    ? options.priorityTables
    : new Set(options.priorityTables || PRIORITY_TABLES);

  const rawDirty = options.dirtyTables ?? options.dirtyFirstTimes ?? options.dirty ?? [];
  let entries = [];
  if (rawDirty instanceof Map) {
    entries = [...rawDirty.entries()].map(([table, firstDirtyAt]) => ({ table, firstDirtyAt }));
  } else if (Array.isArray(rawDirty)) {
    entries = rawDirty.map((item) => {
      if (typeof item === 'string') return { table: item, firstDirtyAt: now };
      if (item && typeof item === 'object') {
        return {
          table: item.table ?? item.name,
          firstDirtyAt: item.firstDirtyAt ?? item.firstDirtyTime ?? item.at ?? now,
        };
      }
      return null;
    }).filter(Boolean);
  } else if (rawDirty && typeof rawDirty === 'object') {
    entries = Object.entries(rawDirty).map(([table, firstDirtyAt]) => ({
      table,
      firstDirtyAt: Number.isFinite(Number(firstDirtyAt)) ? Number(firstDirtyAt) : now,
    }));
  }
  if (entries.length === 0) return Infinity;

  const commitTimes = Array.isArray(options.commitTimes)
    ? options.commitTimes.filter((t) => Number.isFinite(t) && t <= now)
    : [];
  const gap = computeCommitGap({
    now,
    commitTimes,
    dailySoftCap,
    hourWindowMs,
    dayWindowMs,
    gapLowMs,
    gapMidMs,
    gapHighMs,
    gapOverCapMs,
  });

  let oldestFirstDirtyAt = Infinity;
  let earliestTriggerAt = Infinity;
  for (const entry of entries) {
    const firstDirtyAt = Number.isFinite(entry.firstDirtyAt) ? entry.firstDirtyAt : now;
    if (firstDirtyAt < oldestFirstDirtyAt) oldestFirstDirtyAt = firstDirtyAt;
    const delay = priorityTables.has(entry.table) ? priorityDelayMs : normalDelayMs;
    const triggerAt = firstDirtyAt + delay;
    if (triggerAt < earliestTriggerAt) earliestTriggerAt = triggerAt;
  }
  if (maxStalenessMs > 0 && now - oldestFirstDirtyAt >= maxStalenessMs) return 0;

  const explicitLastCommitAt = Number.isFinite(options.lastCommitAt) ? options.lastCommitAt : 0;
  const lastCommitAt = explicitLastCommitAt > 0 ? explicitLastCommitAt : gap.lastCommitAt;
  const gapWaitMs = lastCommitAt > 0 ? Math.max(0, lastCommitAt + gap.minGapMs - now) : 0;
  const triggerWaitMs = Math.max(0, earliestTriggerAt - now);
  const dueWaitMs = Math.max(triggerWaitMs, gapWaitMs);
  if (maxStalenessMs > 0) {
    const stalenessWaitMs = Math.max(0, oldestFirstDirtyAt + maxStalenessMs - now);
    return Math.max(0, Math.min(dueWaitMs, stalenessWaitMs));
  }
  return Math.max(0, dueWaitMs);
}

function pruneCommitTimestamps(now = Date.now()) {
  const cutoff = now - ADAPTIVE_FLUSH_DEFAULTS.dayWindowMs;
  while (_commitTimestamps.length > 0 && _commitTimestamps[0] < cutoff) {
    _commitTimestamps.shift();
  }
}

function recordCommitTimestamp(ts = Date.now()) {
  _commitTimestamps.push(ts);
  pruneCommitTimestamps(ts);
}

function getDirtyEntriesWithTimes(now = Date.now()) {
  const out = [];
  for (const table of dirtyTables) {
    out.push({ table, firstDirtyAt: _dirtyFirstTimes.get(table) ?? now });
  }
  return out;
}

export function getAdaptiveSyncStats(now = Date.now()) {
  pruneCommitTimestamps(now);
  const env = getAdaptiveEnvOptions();
  const gap = computeCommitGap({
    now,
    commitTimes: _commitTimestamps,
    dailySoftCap: env.dailySoftCap,
    hourWindowMs: ADAPTIVE_FLUSH_DEFAULTS.hourWindowMs,
    dayWindowMs: ADAPTIVE_FLUSH_DEFAULTS.dayWindowMs,
    gapLowMs: env.gapLowMs,
    gapMidMs: env.gapMidMs,
    gapHighMs: env.gapHighMs,
    gapOverCapMs: env.gapOverCapMs,
  });
  let oldestDirtyAt = null;
  for (const table of dirtyTables) {
    const t = _dirtyFirstTimes.get(table);
    if (Number.isFinite(t) && (oldestDirtyAt === null || t < oldestDirtyAt)) oldestDirtyAt = t;
  }
  return {
    schedulerRunning: _adaptiveFlushStarted,
    dirtyTablesCount: dirtyTables.size,
    oldestDirtyAgeMs: oldestDirtyAt === null ? 0 : Math.max(0, now - oldestDirtyAt),
    commitsLastHour: gap.commitsLastHour,
    commitsLastDay: gap.commitsLastDay,
    dailySoftCap: env.dailySoftCap,
    overDailySoftCap: gap.overSoftCap,
    currentMinGapMs: gap.minGapMs,
    lastCommitAt: gap.lastCommitAt || null,
    consecutiveFailures: _adaptiveConsecutiveFailures,
    nextRetryAt: _adaptiveNextRetryAt || null,
  };
}

export function _resetAdaptiveSyncStateForTests() {
  _commitTimestamps.length = 0;
  _adaptiveConsecutiveFailures = 0;
  _adaptiveNextRetryAt = 0;
  if (_adaptiveFlushTimer) {
    clearTimeout(_adaptiveFlushTimer);
    _adaptiveFlushTimer = null;
  }
  _adaptiveFlushStarted = false;
}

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
  const adaptiveSync = getAdaptiveSyncStats();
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
    oldestDirtyAgeMs: adaptiveSync.oldestDirtyAgeMs,
    commitsLastHour: adaptiveSync.commitsLastHour,
    commitsLastDay: adaptiveSync.commitsLastDay,
    fullSyncIntervalMs: getGithubDbFullSyncIntervalMs(),
    adaptiveSync,
    lastPrioritySyncTime: _lastPrioritySyncTime,
    lastPrioritySyncStatus: _lastPrioritySyncStatus,
    parkedGuardTables: { ..._parkedGuards },
    lastPullTime: _lastPullTime,
    lastPullStatus: _lastPullStatus,
    lastPullError: _lastPullError,
    lastPullTablesCount: _lastPullTablesCount,
    lastPullRowsCount: _lastPullRowsCount
  };
}

function getRemoteUrl() {
  const config = getGithubDbConfig();
  if (!config.configured) return null;
  return `https://github.com/${config.repo}.git`;
}

// Pass the GitHub token as a per-command HTTP header instead of embedding it
// in the remote URL (never persisted in .git/config or error messages).
function getGitAuthConfig() {
  const config = getGithubDbConfig();
  if (!config.configured || !config.token) return [];
  const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${config.token}`).toString('base64')}`;
  return [`http.https://github.com/.extraheader=${header}`];
}

function createGitClient(baseDir = null) {
  const options = { config: getGitAuthConfig() };
  return baseDir ? simpleGit(baseDir, options) : simpleGit(options);
}




async function ensureLocalGitRepo() {
  const config = getGithubDbConfig();
  const remoteUrl = getRemoteUrl();
  if (!remoteUrl) throw new Error('GitHub DB not configured');

  if (!fs.existsSync(LOCAL_STORE_DIR)) {
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
  }

  const gitDir = path.join(LOCAL_STORE_DIR, '.git');
  if (!fs.existsSync(gitDir)) {
    console.log(`[GithubDbSync] Initializing local git cache from ${config.repo} (${config.branch})...`);
    try {
      await createGitClient().clone(remoteUrl, LOCAL_STORE_DIR, ['--depth', '1', '--branch', config.branch]);
    } catch (cloneErr) {
      console.log(`[GithubDbSync] Clone failed (fresh repo), initializing fresh repo...`);
      const git = createGitClient(LOCAL_STORE_DIR);
      await git.init();
      await git.addRemote('origin', remoteUrl).catch(() => null);
      await git.checkoutLocalBranch(config.branch).catch(() => null);
    }
  } else {

    const git = createGitClient(LOCAL_STORE_DIR);
    const hasRebaseState = () => (
      fs.existsSync(path.join(gitDir, 'rebase-merge')) ||
      fs.existsSync(path.join(gitDir, 'rebase-apply'))
    );
    try {
      // Also rewrites legacy remotes that still embed credentials in the URL.
      await git.remote(['set-url', 'origin', remoteUrl]).catch(() => null);
      if (hasRebaseState() && typeof git.rebase === 'function') {
        await git.rebase(['--abort']).catch(() => null);
      }
      if (fs.existsSync(path.join(gitDir, 'MERGE_HEAD')) && typeof git.merge === 'function') {
        await git.merge(['--abort']).catch(() => null);
      }
      await git.fetch('origin', config.branch, { '--depth': '1' });
      await git.checkout(config.branch).catch(() => null);
      await git.pull('origin', config.branch, { '--rebase': 'true' }).catch(async (pullErr) => {
        console.warn('[GithubDbSync] Local git pull --rebase failed, aborting rebase:', pullErr.message);
        if (typeof git.rebase === 'function') {
          await git.rebase(['--abort']).catch(() => null);
        }
      });
    } catch (fetchErr) {
      console.warn('[GithubDbSync] Local git cache fetch failed:', fetchErr.message);
      throw fetchErr;
    }
  }

  const git = createGitClient(LOCAL_STORE_DIR);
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
    const baseInit = {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    };
    res = await githubFetchWithRetry(
      (reqUrl, reqInit) => globalThis.fetch(reqUrl, { ...reqInit, signal: AbortSignal.timeout(20000) }),
      url,
      baseInit,
      { mutating: method !== 'GET' }
    );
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




async function fetchRemoteBlobShaMap(config = getGithubDbConfig()) {
  const map = new Map();
  try {
    const refRes = await githubApiRequest(`git/ref/heads/${config.branch}`, 'GET');
    if (!refRes.ok) {
      console.warn(`[GithubDbSync] Failed to fetch current tree: ref lookup returned ${refRes.status}`);
      return null;
    }
    const refData = await refRes.json();
    const treeRes = await githubApiRequest(`git/trees/${refData.object.sha}?recursive=1`, 'GET');
    if (!treeRes.ok) {
      console.warn(`[GithubDbSync] Failed to fetch current tree: tree lookup returned ${treeRes.status}`);
      return null;
    }
    const treeData = await treeRes.json();
    for (const item of treeData.tree || []) {
      if (item && item.type === 'blob') map.set(item.path, item.sha);
    }
  } catch (e) {
    console.warn('[GithubDbSync] Failed to fetch current tree for diffing:', e.message);
    return null;
  }
  return map;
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
  const size = fs.statSync(filePath).size;
  if (size > MAX_BLOB_UPLOAD_BYTES) {
    throw new Error(`File is ${(size / 1048576).toFixed(1)}MB, exceeding the memory-safe blob upload cap (${Math.round(MAX_BLOB_UPLOAD_BYTES / 1048576)}MB)`);
  }
  // Encode chunks to base64 as they are read (no full raw Buffer copy).
  const b64Chunks = [];
  let remainder = Buffer.alloc(0);
  for await (const chunk of fs.createReadStream(filePath, { highWaterMark: 64 * 1024 })) {
    const buf = remainder.length ? Buffer.concat([remainder, chunk]) : chunk;
    const usable = buf.length - (buf.length % 3);
    if (usable > 0) b64Chunks.push(buf.subarray(0, usable).toString('base64'));
    remainder = usable < buf.length ? Buffer.from(buf.subarray(usable)) : Buffer.alloc(0);
  }
  if (remainder.length) b64Chunks.push(remainder.toString('base64'));
  const content = b64Chunks.join('');
  b64Chunks.length = 0;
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
        if (file.delete || file.sha === null) {
          // Git tree deletion entry (used to remove stale shard/old layout files).
          treeItems.push({
            path: file.path,
            mode: '100644',
            type: 'blob',
            sha: null
          });
          continue;
        }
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
      const dl = await fetch(data.download_url, {
        headers: { Authorization: `Bearer ${config.token}`, 'User-Agent': 'MoonStomper-DbSync/1.0' },
        signal: AbortSignal.timeout(30000)
      });
      if (dl.ok) return Buffer.from(await dl.arrayBuffer());
    }
  } catch {}
  return null;
}

export async function fetchGithubFile(filePath, opts = {}) {
  const config = getGithubDbConfig();
  if (!config.configured) return null;

  if (!opts.bypassLocal) {
    const storeRoot = path.resolve(LOCAL_STORE_DIR);
    const localFilePath = path.resolve(storeRoot, String(filePath || ''));
    const rel = path.relative(storeRoot, localFilePath);
    const insideStore = Boolean(rel) && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
    if (insideStore && fs.existsSync(localFilePath)) {
      try {
        return fs.readFileSync(localFilePath, 'utf8');
      } catch {}
    }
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
        },
        signal: AbortSignal.timeout(30000)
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
  const snapshot = () => writeTableSnapshotToLocal(activeDb, tableName, tablesDir);
  try {

    try {
      const git = await ensureRepo();






      await git.fetch('origin', config.branch, { '--depth': '2' });
      await git.reset(['hard', `origin/${config.branch}`]);



      const snap = snapshot();
      const stagePaths = [...snap.targets, ...snap.removed];

      if (stagePaths.length > 0) {
        await git.add(stagePaths);
        const status = await git.status();
        if (status.files.length > 0) {
          const commitMsg = `update(db): sync ${tableName} (${snap.rowCount} rows) [${new Date().toISOString()}]`;
          await git.commit(commitMsg);
          await git.push('origin', config.branch);
        }
      }
      return { success: true, table: tableName, rows: snap.rowCount };
    } catch (gitErr) {
      if (isRestBackedOff()) {
        return { success: false, table: tableName, reason: 'rest_backoff' };
      }




      let snap;
      try { snap = snapshot(); } catch { return { success: false, table: tableName, error: gitErr.message }; }
      const commitMsg = `update(db): sync ${tableName} (${snap.rowCount} rows) [${new Date().toISOString()}]`;
      const remoteTree = await fetchRemoteBlobShaMap(config);
      if (!remoteTree) throw new Error('Failed to fetch remote tree for REST fallback');
      const produced = new Set(snap.files);
      const files = [];
      for (const rel of snap.files) {
        const abs = path.join(LOCAL_STORE_DIR, rel);
        let localSha = null;
        try { localSha = await gitBlobShaOfFile(abs); } catch {}
        if (localSha && remoteTree.get(rel) === localSha) continue;
        const sha = await uploadGithubBlobFile(abs);
        files.push({ path: rel, sha });
      }
      for (const remotePath of remoteTree.keys()) {
        if (parseTablePath(remotePath) !== tableName) continue;
        if (!produced.has(remotePath)) files.push({ path: remotePath, sha: null, delete: true });
      }
      if (files.length > 0) await commitGithubTree(files, commitMsg);
      return { success: true, table: tableName, rows: snap.rowCount };
    }
  } catch (err) {
    console.warn(`[GithubDbSync] Failed to sync table ${tableName} to GitHub:`, err.message);
    return { success: false, error: err.message };
  }
}






export function markTableDirty(tableName) {
  if (!isGithubDbConfigured()) return;
  if (String(tableName).startsWith(STAGE_PREFIX)) return;
  const now = Date.now();
  _dirtyVersions.set(tableName, (_dirtyVersions.get(tableName) || 0) + 1);
  _dirtyLastMarkTimes.set(tableName, now);
  if (!dirtyTables.has(tableName)) {
    dirtyTables.add(tableName);
    _dirtyFirstTimes.set(tableName, now);
    // Persist immediately so a crash in the first second cannot lose the mark.
    persistDirtyTablesNow();
  }
  if (prioritySyncInProgress) pendingResync = true;
  scheduleAdaptiveFlush();
}

export function getDirtyTables() {
  return [...dirtyTables];
}






let _restBackoffUntil = 0;
const REST_BACKOFF_MS = 2 * 60 * 1000;



const REST_COMMIT_BATCH = Math.max(1, parseInt(process.env.GHDB_REST_BATCH ?? '100', 10));



const REST_MAX_FILE_MB = Math.max(1, parseInt(process.env.GHDB_REST_MAX_MB ?? '30', 10));
const MAX_BLOB_UPLOAD_BYTES = Math.max(1, parseInt(process.env.GHDB_BLOB_MAX_MB ?? '30', 10)) * 1048576;
function restFileTooBig(content) {
  return Buffer.byteLength(content, 'utf8') > REST_MAX_FILE_MB * 1048576;
}
function isRestBackedOff() {
  return Date.now() < _restBackoffUntil;
}

function setRestBackoff(ms = REST_BACKOFF_MS) {
  _restBackoffUntil = Date.now() + ms;
}







const MAX_GIT_FILE_BYTES = 90 * 1048576;
function checkTmpSizeCap(table, tmpFiles) {
  // GitHub hard-rejects files >100MB; guard at 90MB so one huge
  // file cannot fail the whole batch push.
  let maxTmpBytes = 0;
  for (const p of tmpFiles || []) {
    try { maxTmpBytes = Math.max(maxTmpBytes, fs.statSync(p).size); } catch {}
  }
  if (maxTmpBytes > MAX_GIT_FILE_BYTES) {
    const reason = `${table}: exported JSON ${(maxTmpBytes / 1048576).toFixed(1)}MB exceeds 90MB GitHub safety cap`;
    console.error(`[GithubDbSync] EXPORT SKIPPED (too_large): ${table} is ${(maxTmpBytes / 1048576).toFixed(1)}MB.`);
    return { code: 'too_large', reason };
  }
  return null;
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

    await git.fetch('origin', config.branch, { '--depth': '2' });
    await git.reset(['hard', `origin/${config.branch}`]);








    let totalRows = 0;
    const results = [];
    const setResult = (entry) => {
      const idx = results.findIndex(r => r.table === entry.table);
      if (idx >= 0) results[idx] = entry;
      else results.push(entry);
    };
    const makePriorityBeforeCommit = (tableName) => ({ rowCount, existingBytes, tmpFiles }) => {
      const guard = tableName === BETA_TABLE
        ? evaluateBetaExportGuard(rowCount, existingBytes, { allowEmpty: true })
        : evaluateExportGuard(tableName, rowCount, existingBytes);
      if (guard) {
        console.error(`[GithubDbSync] PRIORITY EXPORT SKIPPED (${guard.code}): ${guard.reason}`);
        return guard;
      }
      return checkTmpSizeCap(tableName, tmpFiles);
    };
    let stagePaths = new Set();
    const changedTables = new Set();
    const __streamAllTables = () => {
    for (const tableName of tableNames) {
      try {
        const snap = writeTableSnapshotToLocal(activeDb, tableName, tablesDir, {
          beforeCommit: makePriorityBeforeCommit(tableName)
        });
        if (snap.guarded) {
          setResult({ table: tableName, success: false, guarded: true, code: snap.guarded.code, error: snap.guarded.reason });
          continue;
        }
        const rowCount = snap.rowCount;
        const changedPaths = [...snap.targets, ...snap.removed];
        if (changedPaths.length > 0) {
          changedTables.add(tableName);
          for (const p of changedPaths) stagePaths.add(p);
        }
        totalRows += rowCount;
        _lastExportRowCounts.set(tableName, rowCount);
        setResult({ table: tableName, success: true, rows: rowCount });
      } catch (tableErr) {
        setResult({ table: tableName, success: false, error: tableErr.message });
      }
    }
    };
    await waitForDb();
    if (!(await acquireSyncDbLock())) {
      return { success: false, reason: 'db_locked', results: tableNames.map(t => ({ table: t, success: false, error: 'Database is locked' })) };
    }
    try { withReadSnapshot(activeDb, __streamAllTables); } finally { releaseSyncDbLock(); }

    // Snapshot generation is the only DB-touching phase; git I/O runs unlocked.
    let committed = false;
    if (stagePaths.size > 0) {
      const commitMsg = `update(db): sync ${changedTables.size || tableNames.length} table(s) (${totalRows} rows) [${new Date().toISOString()}]`;
      let pushed = false;
      let lastPushErr = null;
      for (let attempt = 1; attempt <= 3 && !pushed; attempt++) {
        try {
          await git.add([...stagePaths]);
          const status = await git.status();
          if (status.files.length > 0) {
            await git.commit(commitMsg);
            await git.push('origin', config.branch);
            committed = true;
          }
          pushed = true;
        } catch (pushErr) {
          lastPushErr = pushErr;
          if (attempt >= 3) break;
          console.warn(`[GithubDbSync] Push rejected (attempt ${attempt}/3): ${pushErr.message}; refetching origin tip and re-streaming targets.`);
          await git.fetch('origin', config.branch, { '--depth': '2' });
          await git.reset(['hard', `origin/${config.branch}`]);
          stagePaths = new Set();
          await waitForDb();
          if (!(await acquireSyncDbLock())) return { success: false, reason: 'db_locked', results };
          try {
          withReadSnapshot(activeDb, () => {
            for (const tName of [...changedTables]) {
              try {
                const snap = writeTableSnapshotToLocal(activeDb, tName, tablesDir, {
                  beforeCommit: makePriorityBeforeCommit(tName)
                });
                if (snap.guarded) {
                  changedTables.delete(tName);
                  setResult({ table: tName, success: false, guarded: true, code: snap.guarded.code, error: snap.guarded.reason });
                  continue;
                }
                for (const p of [...snap.targets, ...snap.removed]) stagePaths.add(p);
                _lastExportRowCounts.set(tName, snap.rowCount);
                setResult({ table: tName, success: true, rows: snap.rowCount });
              } catch (reErr) {
                changedTables.delete(tName);
                setResult({ table: tName, success: false, error: reErr.message });
                console.warn(`[GithubDbSync] Re-stream ${tName} failed:`, reErr.message);
              }
            }
          });
          } finally { releaseSyncDbLock(); }
          if (stagePaths.size === 0) {
            if (changedTables.size === 0) {
              pushed = true;
              break;
            }
            // Local snapshots matched the refetched worktree but the push was
            // rejected; fall back to REST, which checks the real remote tree.
            throw pushErr;
          }
        }
      }
      if (!pushed) throw lastPushErr || new Error('git push failed after 3 attempts');
      persistExportManifest();
    }
    return {
      success: results.every(r => r.success || isParkedGuardResult(r)),
      results,
      committed
    };
  } catch (gitErr) {
    if (isRestBackedOff()) {
      return { success: false, error: 'REST API in backoff; skipping fallback', results: tableNames.map(t => ({ table: t, success: false, error: gitErr.message })) };
    }
    try {

      const remoteTree = await fetchRemoteBlobShaMap(config);
      if (!remoteTree) throw new Error('Failed to fetch remote tree for REST fallback');
      const remoteTables = new Set();
      for (const remotePath of remoteTree.keys()) {
        const name = parseTablePath(remotePath);
        if (name) remoteTables.add(name);
      }
      let restCommitted = false;
      let batch = [];
      const flushBatch = async () => {
        if (!batch.length) return;
        const files = batch;
        batch = [];
        const commitMsg = `update(db): sync ${files.length} table(s) [${new Date().toISOString()}]`;
        await commitGithubTree(files, commitMsg);
        restCommitted = true;
      };
      const restResults = [];
      for (const tableName of tableNames) {
        if (isRestBackedOff()) {
          restResults.push({ table: tableName, success: false, guarded: true, code: 'rest_backoff', error: 'REST API in backoff' });
          continue;
        }
        const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
        try {
          const remoteHasTable = remoteTables.has(tableName);
          await waitForDb();
          if (!(await acquireSyncDbLock())) {
            restResults.push({ table: tableName, success: false, error: 'Database is locked' });
            continue;
          }
          let snap;
          try {
            snap = writeTableSnapshotToLocal(activeDb, tableName, tablesDir, {
              beforeCommit: ({ rowCount, existingBytes }) => {
                const remoteBytes = remoteHasTable
                  ? Math.max(existingBytes || 0, EXPORT_GUARD.emptyJsonBytes + 1)
                  : existingBytes;
                const guard = tableName === BETA_TABLE
                  ? evaluateBetaExportGuard(rowCount, remoteBytes, { allowEmpty: true })
                  : evaluateExportGuard(tableName, rowCount, remoteBytes);
                if (guard) console.warn(`[GithubDbSync] REST skip (${guard.code}): ${guard.reason}`);
                return guard;
              }
            });
          } finally {
            releaseSyncDbLock();
          }
          if (snap.guarded) {
            restResults.push({ table: tableName, success: false, guarded: true, code: snap.guarded.code, error: snap.guarded.reason });
            continue;
          }
          let badGuard = null;
          for (const rel of snap.files) {
            const abs = path.join(LOCAL_STORE_DIR, rel);
            let st = null;
            try { st = fs.statSync(abs); } catch {}
            if (!st || !st.size) { badGuard = { code: 'empty_file', error: `${rel} is empty` }; break; }
            if (st.size > REST_MAX_FILE_MB * 1048576) { badGuard = { code: 'too_large', error: `${rel} exceeds ${REST_MAX_FILE_MB}MB REST cap` }; break; }
          }
          if (badGuard) {
            console.warn(`[GithubDbSync] REST skip: ${badGuard.error} — remote keeps previous snapshot.`);
            restResults.push({ table: tableName, success: false, guarded: true, code: badGuard.code, error: badGuard.error });
            continue;
          }
          const produced = new Set(snap.files);
          const tableFiles = [];
          let tableChanged = false;
          for (const rel of snap.files) {
            const abs = path.join(LOCAL_STORE_DIR, rel);
            let localSha = null;
            try { localSha = await gitBlobShaOfFile(abs); } catch {}
            const remoteSha = remoteTree.get(rel);
            if (localSha && remoteSha && localSha === remoteSha) continue;
            const sha = await uploadGithubBlobFile(abs);
            tableFiles.push({ path: rel, sha });
            tableChanged = true;
          }
          for (const remotePath of remoteTree.keys()) {
            if (parseTablePath(remotePath) !== tableName) continue;
            if (produced.has(remotePath)) continue;
            tableFiles.push({ path: remotePath, sha: null, delete: true });
            tableChanged = true;
          }
          if (tableFiles.length > 0) {
            if (batch.length > 0 && batch.length + tableFiles.length > REST_COMMIT_BATCH) await flushBatch();
            batch.push(...tableFiles);
          }
          _lastExportRowCounts.set(tableName, snap.rowCount);
          if (tableChanged) restResults.push({ table: tableName, success: true });
          else restResults.push({ table: tableName, success: true, skipped: true, reason: 'unchanged' });
        } catch (tableRestErr) {
          restResults.push({ table: tableName, success: false, error: tableRestErr.message });
        }
      }
      await flushBatch();
      persistExportManifest();
      return { success: restResults.every(r => r.success || isParkedGuardResult(r)), results: restResults, committed: restCommitted };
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
      const snapshotTables = [...dirtyTables];
      const snapshotMeta = new Map();
      for (const table of snapshotTables) {
        snapshotMeta.set(table, {
          version: _dirtyVersions.get(table) || 0,
          firstDirtyAt: _dirtyFirstTimes.get(table) ?? start,
        });
      }
      results = [];
      if (snapshotTables.length === 0) break;
      const betaTables = snapshotTables.filter(t => t === BETA_TABLE);
      const mainTables = snapshotTables.filter(t => t !== BETA_TABLE);
      const pushAll = async () => {
        const out = [];
        let ok = true;
        let committed = false;
        let committedReported = false;
        const absorb = (r) => {
          out.push(...((r && r.results) || []));
          if (r && typeof r.committed === 'boolean') {
            committedReported = true;
            if (r.committed) committed = true;
          }
          if (!r || !r.success) ok = false;
        };
        if (mainTables.length) {
          absorb(await pushTables(mainTables));
        }
        if (betaTables.length) {
          let betaDb = null;
          try { betaDb = getBetaDb(); } catch {}
          if (!betaDb) {
            out.push(...betaTables.map(t => ({ table: t, success: false, error: 'no_beta_db' })));
            ok = false;
          } else {
            absorb(await pushTables(betaTables, betaDb));
          }
        }
        return { out, ok, committed: committedReported ? committed : null };
      };
      try {
        const r = await pushAll();
        results = r.out || [];
        const resultByTable = new Map();
        for (const res of results) {
          if (res && typeof res.table === 'string') resultByTable.set(res.table, res);
        }
        for (const table of snapshotTables) {
          const meta = snapshotMeta.get(table);
          const res = resultByTable.get(table);
          const cleared = Boolean(res && (res.success || isParkedGuardResult(res)));
          if (!cleared) continue;
          if (isParkedGuardResult(res)) {
            if (!_parkedGuards[table] || _parkedGuards[table].code !== res.code) {
              console.warn(`[GithubDbSync] ${table} parked by export guard (${res.code || 'guard'}): ${res.error || 'not exported'}. Remote copy kept; configure GHDB_ALLOW_SHRINK_TABLES=${table} for a deliberate bulk delete.`);
            }
            _parkedGuards[table] = { code: res.code || 'guard', reason: res.error || null, parkedAt: Date.now() };
          } else {
            delete _parkedGuards[table];
          }
          const currentVersion = _dirtyVersions.get(table) || 0;
          if (currentVersion !== meta.version) {
            // Marked dirty again while the push was in flight: stay dirty and
            // restart its trigger delay from the latest mark.
            _dirtyFirstTimes.set(table, _dirtyLastMarkTimes.get(table) || Date.now());
            continue;
          }
          dirtyTables.delete(table);
          _dirtyFirstTimes.delete(table);
          _dirtyVersions.delete(table);
          _dirtyLastMarkTimes.delete(table);
        }
        if (!r.ok) {
          for (const table of snapshotTables) {
            const res = resultByTable.get(table);
            if (res && (res.success || isParkedGuardResult(res))) continue;
            if (dirtyTables.has(table)) continue;
            dirtyTables.add(table);
            if (!_dirtyFirstTimes.has(table)) {
              _dirtyFirstTimes.set(table, snapshotMeta.get(table)?.firstDirtyAt ?? start);
            }
          }
        }
        if (r.committed === true || (r.committed === null && results.some(x => x.success && !x.skipped))) {
          recordCommitTimestamp();
        }
      } catch (err) {
        results = snapshotTables.map(t => ({ table: t, success: false, error: err.message }));
        for (const t of snapshotTables) {
          if (!dirtyTables.has(t)) dirtyTables.add(t);
          if (!_dirtyFirstTimes.has(t)) {
            _dirtyFirstTimes.set(t, snapshotMeta.get(t)?.firstDirtyAt ?? start);
          }
        }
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

function computeCurrentFlushDelay(now = Date.now()) {
  pruneCommitTimestamps(now);
  const env = getAdaptiveEnvOptions();
  return computeNextFlushDelay({
    now,
    dirtyTables: getDirtyEntriesWithTimes(now),
    priorityTables: PRIORITY_TABLES,
    commitTimes: _commitTimestamps,
    ...env,
  });
}

function scheduleAdaptiveFlush(delayOverrideMs = null) {
  if (!_adaptiveFlushStarted) return;
  if (_adaptiveFlushTimer) {
    clearTimeout(_adaptiveFlushTimer);
    _adaptiveFlushTimer = null;
  }
  if (dirtyTables.size === 0) return;
  const now = Date.now();
  let delayMs;
  if (delayOverrideMs !== null && Number.isFinite(delayOverrideMs)) {
    delayMs = Math.max(0, delayOverrideMs);
  } else {
    delayMs = computeCurrentFlushDelay(now);
    if (!Number.isFinite(delayMs)) delayMs = ADAPTIVE_FLUSH_DEFAULTS.normalDelayMs;
    if (_adaptiveConsecutiveFailures > 0 && _adaptiveNextRetryAt > now) {
      delayMs = Math.max(delayMs, _adaptiveNextRetryAt - now);
    }
  }
  _adaptiveFlushTimer = setTimeout(() => {
    _adaptiveFlushTimer = null;
    runAdaptiveFlushTick().catch((err) => {
      console.warn('[GithubDbSync] Adaptive flush tick failed:', err?.message || err);
      if (_adaptiveFlushStarted && dirtyTables.size > 0) {
        scheduleAdaptiveFlush(ADAPTIVE_FLUSH_DEFAULTS.retryMaxMs);
      }
    });
  }, Math.max(0, delayMs));
  _adaptiveFlushTimer.unref?.();
}

async function runAdaptiveFlushTick() {
  if (!_adaptiveFlushStarted) return;
  if (dirtyTables.size === 0) return;
  if (prioritySyncInProgress || isFullSyncing || pullSyncInProgress) {
    scheduleAdaptiveFlush(5000);
    return;
  }
  const now = Date.now();
  const delayMs = computeCurrentFlushDelay(now);
  if (_adaptiveConsecutiveFailures > 0 && _adaptiveNextRetryAt > now) {
    scheduleAdaptiveFlush(Math.max(delayMs, _adaptiveNextRetryAt - now));
    return;
  }
  if (delayMs > 0) {
    scheduleAdaptiveFlush(delayMs);
    return;
  }
  const res = await flushDirtyTables();
  if (res && !Array.isArray(res) && (res.reason === 'already_syncing' || res.reason === 'unconfigured')) {
    if (res.reason === 'already_syncing') scheduleAdaptiveFlush(2000);
    return;
  }
  const resultArray = Array.isArray(res) ? res : null;
  const allOk = Boolean(resultArray && resultArray.length > 0 && resultArray.every(r => r.success || isParkedGuardResult(r)));
  if (allOk || (resultArray && dirtyTables.size === 0)) {
    _adaptiveConsecutiveFailures = 0;
    _adaptiveNextRetryAt = 0;
  } else if (resultArray || (res && res.reason === 'boot_restore_failed')) {
    _adaptiveConsecutiveFailures++;
    const base = parsePositiveIntEnv('GITHUB_DB_RETRY_BASE_MS', ADAPTIVE_FLUSH_DEFAULTS.retryBaseMs);
    const backoff = Math.min(
      ADAPTIVE_FLUSH_DEFAULTS.retryMaxMs,
      base * (2 ** Math.min(20, _adaptiveConsecutiveFailures - 1))
    );
    _adaptiveNextRetryAt = Date.now() + backoff;
    console.warn(`[GithubDbSync] Adaptive flush failed; keeping ${dirtyTables.size} table(s) dirty, retry in ${Math.round(backoff / 1000)}s (attempt ${_adaptiveConsecutiveFailures}).`);
  }
  scheduleAdaptiveFlush();
}

export function startPriorityDbSyncScheduler(intervalMs = 75000) {
  void intervalMs;
  if (_adaptiveFlushStarted) return;
  if (!isGithubDbConfigured()) return;
  _adaptiveFlushStarted = true;
  const env = getAdaptiveEnvOptions();
  console.log(`[GithubDbSync] Started adaptive database flush controller (priority ${Math.round(env.priorityDelayMs / 1000)}s, normal ${Math.round(env.normalDelayMs / 1000)}s, gaps ${Math.round(env.gapLowMs / 1000)}s/${Math.round(env.gapMidMs / 1000)}s/${Math.round(env.gapHighMs / 1000)}s, cap gap ${Math.round(env.gapOverCapMs / 1000)}s, staleness ${Math.round(env.maxStalenessMs / 60000)}min).`);
  scheduleAdaptiveFlush();
}

export function stopPriorityDbSyncScheduler() {
  _adaptiveFlushStarted = false;
  if (_adaptiveFlushTimer) {
    clearTimeout(_adaptiveFlushTimer);
    _adaptiveFlushTimer = null;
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
        const buildCompositeKey = (row) => JSON.stringify(pkCols.map(c => String(row[c])));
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
    const changedTables = [];
    const seenTables = new Set();
    for (const f of (diffSummary.files || [])) {
      const tableName = parseTablePath(f && f.file);
      if (!tableName || seenTables.has(tableName)) continue;
      seenTables.add(tableName);
      changedTables.push(tableName);
    }

    if (changedTables.length === 0) {
      console.log(`[GithubDbSync] ⚡ 0 data tables modified between ${previousSha.substring(0, 7)}..${remoteHeadSha.substring(0, 7)}.`);
      if (_restoreFailedTables.size > 0) {
        return {
          success: true,
          partial: true,
          tablesRestored: 0,
          totalRows: 0,
          guardedTables: [..._restoreFailedTables],
          diffUsed: true
        };
      }
      return { success: true, tablesRestored: 0, totalRows: 0, diffUsed: true };
    }

    const tablesDir = path.join(storeDir, 'tables');
    let updatedTablesCount = 0;
    let totalUpdatedRows = 0;
    const failedTables = [];
    let clearedAny = false;



    const restoreWrite = openRestoreWriteHandle(activeDb);
    const writeDb = restoreWrite.db;
    try {
      for (const tableName of changedTables) {
        const layout = getTableLayoutOnDisk(tablesDir, tableName);
        let filePaths = [];
        if (layout.shardFiles.length > 0) {
          filePaths = layout.shardFiles.map(f => path.join(layout.shardDir, f));
        } else if (fs.existsSync(layout.singlePath)) {
          filePaths = [layout.singlePath];
        }
        const hasFiles = filePaths.length > 0;
        if (skipTables.includes(tableName)) {
          // Locally modified: merge remote-only rows instead of skipping the
          // table, so the next push does not overwrite the other node's
          // newer rows with this node's stale copy.
          if (tableName !== BETA_TABLE && hasFiles) {
            try {
              const merged = restoreTableFromPaths(writeDb, tableName, filePaths, { preferLocal: true });
              console.log(`[GithubDbSync] ⚡ Merged remote rows into locally modified table ${tableName} (local wins on conflicts${merged.skipped ? '; no primary key, skipped' : ''}).`);
              if (!merged?.skipped && clearTableRestoreFailed(tableName)) clearedAny = true;
            } catch (mergeErr) {
              failedTables.push(`${tableName}: ${mergeErr.message}`);
              console.warn(`[GithubDbSync] Merge into locally modified table ${tableName} failed: ${mergeErr.message}`);
            }
          } else {
            console.log(`[GithubDbSync] ⚡ Skipping table ${tableName} (locally modified — local wins).`);
          }
          continue;
        }

        if (!hasFiles) {
          // Remote files for this table are gone/unreadable: never wipe the
          // local table, keep current rows and log it.
          console.warn(`[GithubDbSync] Remote files missing for table ${tableName} — keeping local rows (refusing to wipe).`);
          continue;
        }

        try {
          const r = restoreTableFromPaths(writeDb, tableName, filePaths, {
            reconcileDeletions: shouldReconcileTable(tableName)
          });
          if (r.rows > 0) {
            updatedTablesCount++;
            totalUpdatedRows += r.rows;
            if (clearTableRestoreFailed(tableName)) clearedAny = true;
          } else {
            let inputBytes = 0;
            for (const p of filePaths) { try { inputBytes += fs.statSync(p).size; } catch {} }
            if (inputBytes > 16 * Math.max(1, filePaths.length) && !r.skipped) {
              failedTables.push(`${tableName}: ${inputBytes} bytes but 0 rows restored`);
            } else if (clearTableRestoreFailed(tableName)) {
              clearedAny = true;
            }
          }
        } catch (e) {
          failedTables.push(`${tableName}: ${e.message}`);
          console.warn(`[GithubDbSync] Error syncing table ${tableName}:`, e.message);
        }
      }
    } finally {
      restoreWrite.release();
    }

    if (failedTables.length > 0) {
      const failedNames = [...new Set(failedTables.map(f => f.split(':')[0].trim()))];
      addTablesRestoreFailed(failedNames);
      persistExportManifest();
      console.warn(`[GithubDbSync] Incremental diff sync partial: ${updatedTablesCount} table(s) ok, ${failedTables.length} failed: ${failedTables.join('; ')}`);
      return {
        success: true,
        partial: true,
        tablesRestored: updatedTablesCount,
        totalRows: totalUpdatedRows,
        failedTables,
        guardedTables: [..._restoreFailedTables],
        diffUsed: true
      };
    }
    if (clearedAny) {
      persistExportManifest();
    }
    if (_restoreFailedTables.size > 0) {
      return {
        success: true,
        partial: true,
        tablesRestored: updatedTablesCount,
        totalRows: totalUpdatedRows,
        guardedTables: [..._restoreFailedTables],
        diffUsed: true
      };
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
  let pullRes = null;
  let dirtyBeforePull = [];
  let shouldRepush = false;
  try {
    const config = getGithubDbConfig();
    const git = await ensureLocalGitRepo();
    await git.fetch('origin', config.branch, { '--depth': '2' });


    let remoteHeadSha = null;
    try {
      remoteHeadSha = (await git.revparse([`origin/${config.branch}`])).trim();
    } catch {}

    const previousSha = getPersistedLastCommitSha();

    if (remoteHeadSha && remoteHeadSha === previousSha && _restoreFailedTables.size === 0 && !exportBlocked) {
      console.log(`[GithubDbSync] 0 remote changes detected (SHA: ${remoteHeadSha.substring(0, 7)}). Database is already up-to-date.`);
      return { success: true, reason: 'up_to_date', commitSha: remoteHeadSha };
    }

    await git.reset(['hard', `origin/${config.branch}`]);




    dirtyBeforePull = getDirtyTables();

    let res;
    if (previousSha && remoteHeadSha && previousSha !== remoteHeadSha) {
      const mod = await import('./memoryDb.js');
      await waitForDb();
      if (!(await acquireSyncDbLock())) return { success: false, reason: 'db_locked' };
      try {
        res = await applyIncrementalGitDiff(git, previousSha, remoteHeadSha, mod.db, dirtyBeforePull);
      } finally {
        releaseSyncDbLock();
      }
    } else {
      res = await restoreFromGithubStructured(null, dirtyBeforePull);
    }

    if (res.success && remoteHeadSha) {
      if (!res.partial && _restoreFailedTables.size === 0) {
        setPersistedLastCommitSha(remoteHeadSha);
        exportBlocked = false;
      }
      persistExportManifest();
    }

    shouldRepush = Boolean(res.success && dirtyBeforePull.length > 0);
    pullRes = res;
    _lastPullTime = Date.now();
    _lastPullStatus = res.success ? 'success' : 'error';
    _lastPullError = res.success ? null : (res.error || null);
    _lastPullTablesCount = res.tablesRestored || 0;
    _lastPullRowsCount = res.totalRows || 0;
    console.log(`[GithubDbSync] Pull from GitHub complete: ${res.tablesRestored || 0} tables (${res.totalRows || 0} rows) in ${Date.now() - start}ms.`);
  } catch (err) {
    _lastPullTime = Date.now();
    _lastPullStatus = 'error';
    _lastPullError = err.message;
    console.error('[GithubDbSync] Pull from GitHub failed:', err.message);
    return { success: false, error: err.message };
  } finally {
    pullSyncInProgress = false;
  }
  if (shouldRepush) {
    console.log(`[GithubDbSync] ${dirtyBeforePull.length} locally-modified table(s) survived the pull (local wins). Re-pushing...`);
    await flushDirtyTables().catch(() => null);
  }
  return pullRes;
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

export function startGithubDbPullScheduler(intervalMs = parsePositiveIntEnv('GITHUB_DB_PULL_INTERVAL_MS', 300000)) {
  if (pullSyncInterval) return;
  if (!isGithubDbConfigured()) return;
  console.log(`[GithubDbSync] Started GitHub -> local pull scheduler (every ${Math.round(intervalMs / 60000)}min).`);
  const initialPullTimer = setTimeout(() => pullFromGithub().catch(() => null), 15000);
  initialPullTimer.unref?.();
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
    let commitSha = null;
    let totalSyncedRows = 0;
    let tablesCount = 0;


    const guardedTables = [];
    const guardedSet = new Set();


    try {
      const git = await ensureLocalGitRepo();
      await git.fetch('origin', config.branch, { '--depth': '2' });
      await git.reset(['hard', `origin/${config.branch}`]);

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
      // Hold the DB lock only for DB work; git/REST network I/O runs unlocked.
      lockHeld = await acquireSyncDbLock();
      if (!lockHeld) return { success: false, reason: 'db_locked' };
      try { pruneHighGrowthTables(activeDb); } catch {}

      const schemaRows = activeDb.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all();
      const schemaSql = schemaRows.map(r => r.sql + ';').join('\n\n');
      fs.writeFileSync(path.join(LOCAL_STORE_DIR, 'schema.sql'), schemaSql, 'utf8');









      const writtenPaths = new Set(['schema.sql']);
      const changedTables = new Set();
      const makeMainBeforeCommit = (table) => ({ rowCount, existingBytes, tmpFiles }) => {
        const guard = evaluateExportGuard(table, rowCount, existingBytes);
        if (guard) {
          console.error(`[GithubDbSync] EXPORT SKIPPED (${guard.code}): ${guard.reason}`);
          return guard;
        }
        return checkTmpSizeCap(table, tmpFiles);
      };
      const makeBetaBeforeCommit = () => ({ rowCount, existingBytes, tmpFiles }) => {
        const guard = evaluateBetaExportGuard(rowCount, existingBytes);
        if (guard) {
          console.error(`[GithubDbSync] EXPORT SKIPPED (${guard.code}): ${guard.reason}`);
          return guard;
        }
        return checkTmpSizeCap(BETA_TABLE, tmpFiles);
      };
      const __exportAllTables = () => {
      for (const table of tables) {
        if (isRestBackedOff()) {
          console.warn('[GithubDbSync] REST API entered backoff mid-sync. Aborting remaining tables.');
          break;
        }
        try {
          const snap = writeTableSnapshotToLocal(activeDb, table, tablesDir, {
            beforeCommit: makeMainBeforeCommit(table)
          });
          if (snap.guarded) {
            guardedTables.push({ table, code: snap.guarded.code, reason: snap.guarded.reason });
            guardedSet.add(table);
            continue;
          }
          const rowCount = snap.rowCount;
          for (const p of snap.files) writtenPaths.add(p);
          for (const p of snap.removed) writtenPaths.add(p);
          if (snap.targets.length > 0 || snap.removed.length > 0) changedTables.add(table);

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
          const snap = writeTableSnapshotToLocal(betaDb, BETA_TABLE, tablesDir, {
            beforeCommit: makeBetaBeforeCommit()
          });
          if (snap.guarded) {
            guardedTables.push({ table: BETA_TABLE, code: snap.guarded.code, reason: snap.guarded.reason });
            guardedSet.add(BETA_TABLE);
            throw new Error(`EXPORT SKIPPED (${snap.guarded.code}): ${snap.guarded.reason}`);
          }
          for (const p of snap.files) writtenPaths.add(p);
          for (const p of snap.removed) writtenPaths.add(p);
          if (snap.targets.length > 0 || snap.removed.length > 0) changedTables.add(BETA_TABLE);
        } catch (betaErr) {
          console.warn(`[GithubDbSync] Error writing table ${BETA_TABLE}:`, betaErr.message);
        }
      }
      if (lockHeld) { releaseSyncDbLock(); lockHeld = false; }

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
            await git.fetch('origin', config.branch, { '--depth': '2' });
            await git.reset(['hard', `origin/${config.branch}`]);
            fs.writeFileSync(path.join(LOCAL_STORE_DIR, 'schema.sql'), schemaSql, 'utf8');


            const retryPaths = new Set(['schema.sql']);
            lockHeld = await acquireSyncDbLock();
            if (!lockHeld) throw new Error('Database lock busy during push retry');
            try {
            withReadSnapshot(activeDb, () => {
              for (const table of tables) {
                if (guardedSet.has(table)) continue;
                try {
                  const snap = writeTableSnapshotToLocal(activeDb, table, tablesDir, {
                    beforeCommit: makeMainBeforeCommit(table)
                  });
                  if (snap.guarded) {
                    guardedTables.push({ table, code: snap.guarded.code, reason: snap.guarded.reason });
                    guardedSet.add(table);
                    continue;
                  }
                  for (const p of snap.files) retryPaths.add(p);
                  for (const p of snap.removed) retryPaths.add(p);
                  _lastExportRowCounts.set(table, snap.rowCount);
                } catch (reErr) {
                  guardedTables.push({ table, code: 'restream_failed', reason: reErr.message });
                  guardedSet.add(table);
                  console.warn(`[GithubDbSync] Error re-streaming table ${table}:`, reErr.message);
                }
              }
            });
            if (!guardedSet.has(BETA_TABLE) && !tables.includes(BETA_TABLE)) {
              try {
                const betaDb = getBetaDb();
                const snap = writeTableSnapshotToLocal(betaDb, BETA_TABLE, tablesDir, {
                  beforeCommit: makeBetaBeforeCommit()
                });
                if (snap.guarded) {
                  guardedTables.push({ table: BETA_TABLE, code: snap.guarded.code, reason: snap.guarded.reason });
                  guardedSet.add(BETA_TABLE);
                } else {
                  for (const p of snap.files) retryPaths.add(p);
                  for (const p of snap.removed) retryPaths.add(p);
                }
              } catch (reErr) {
                guardedTables.push({ table: BETA_TABLE, code: 'restream_failed', reason: reErr.message });
                guardedSet.add(BETA_TABLE);
                console.warn(`[GithubDbSync] Error re-streaming table ${BETA_TABLE}:`, reErr.message);
              }
            }
            } finally {
              if (lockHeld) { releaseSyncDbLock(); lockHeld = false; }
            }
            const retryTablePaths = [...retryPaths].filter(p => p !== 'schema.sql');
            if (retryTablePaths.length === 0 && guardedTables.length > 0) {
              console.error('[GithubDbSync] Retry export refused: no safe tables remained after re-stream guards — nothing pushed.');
            } else {
              await git.add([...retryPaths]);
              const retryStatus = await git.status();
              if (retryStatus.staged && retryStatus.staged.length > 0) {
                await git.commit(`chore(db): structured sync retry ${tablesCount} tables [${new Date().toISOString()}]`);
              }
              await git.push('origin', config.branch);
            }
          }
          commitSha = (await git.revparse(['HEAD'])).trim();
        } else {
          commitSha = (await git.revparse(['HEAD'])).trim();
          console.log(`[GithubDbSync] 0 table changes detected. Remote repository is already in sync with local state.`);
        }
      }

    } catch (gitErr) {
      // An error while the tables were written leaves the lock held; the
      // fallback below would wait for itself.
      if (lockHeld) { releaseSyncDbLock(); lockHeld = false; }
      if (isRestBackedOff()) {
        console.warn('[GithubDbSync] REST API in backoff; skipping structured sync fallback.');
        return { success: false, error: gitErr.message, reason: 'rest_backoff' };
      }
      console.warn('[GithubDbSync] Git push failed, attempting REST API tree commit fallback:', gitErr.message);
      const schemaRows = activeDb.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all();
      const schemaSql = schemaRows.map(r => r.sql + ';').join('\n\n');
      const tableRows = activeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      const tables = tableRows.map(t => t.name).filter(name => !EXCLUDED_TABLES.has(name));
      if (tables.length === 0) {
        console.warn('[GithubDbSync] REST export refused: local database has no tables (empty replica). Remote copy kept.');
        return { success: false, reason: 'empty_db' };
      }
      tablesCount = tables.length;



      totalSyncedRows = 0;
      let restResult = null;
      let batch = [];


      const existingTree = await fetchRemoteBlobShaMap(config);
      if (!existingTree) throw new Error('Failed to fetch remote tree for REST fallback');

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

      const existingRemoteTables = new Set();
      for (const remotePath of existingTree.keys()) {
        const name = parseTablePath(remotePath);
        if (name) existingRemoteTables.add(name);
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
      const tablesDirRest = path.join(LOCAL_STORE_DIR, 'tables');
      for (const table of tables) {
        if (isRestBackedOff()) {
          console.warn('[GithubDbSync] REST API entered backoff mid-sync. Aborting remaining tables.');
          break;
        }

        if (guardedSet.has(table)) continue;
        try {
          const remoteHasTable = existingRemoteTables.has(table);
          await waitForDb();
          lockHeld = await acquireSyncDbLock();
          if (!lockHeld) throw new Error('Database lock busy');
          let snap;
          try {
            snap = writeTableSnapshotToLocal(activeDb, table, tablesDirRest, {
              beforeCommit: ({ rowCount, existingBytes }) => {
                const remoteBytes = remoteHasTable
                  ? Math.max(existingBytes || 0, EXPORT_GUARD.emptyJsonBytes + 1)
                  : existingBytes;
                const guard = evaluateExportGuard(table, rowCount, remoteBytes);
                if (guard) {
                  console.error(`[GithubDbSync] REST EXPORT SKIPPED (${guard.code}): ${guard.reason}`);
                  return guard;
                }
                return null;
              }
            });
          } finally {
            if (lockHeld) { releaseSyncDbLock(); lockHeld = false; }
          }
          if (snap.guarded) {
            guardedTables.push({ table, code: snap.guarded.code, reason: snap.guarded.reason });
            guardedSet.add(table);
            continue;
          }
          let tooLargeRel = null;
          for (const rel of snap.files) {
            const abs = path.join(LOCAL_STORE_DIR, rel);
            let st = null;
            try { st = fs.statSync(abs); } catch {}
            if (st && st.size > REST_MAX_FILE_MB * 1048576) { tooLargeRel = rel; break; }
          }
          if (tooLargeRel) {
            console.warn(`[GithubDbSync] REST skip: ${tooLargeRel} exceeds ${REST_MAX_FILE_MB}MB — remote keeps previous snapshot.`);
            guardedTables.push({ table, code: 'too_large', reason: `${table}: exported JSON exceeds ${REST_MAX_FILE_MB}MB REST cap` });
            guardedSet.add(table);
            continue;
          }
          const rowCount = snap.rowCount;
          const produced = new Set(snap.files);
          let uploaded = false;
          const tableFiles = [];
          for (const rel of snap.files) {
            const abs = path.join(LOCAL_STORE_DIR, rel);
            const localSha = await gitBlobShaOfFile(abs);
            if (existingTree.get(rel) !== localSha) {
              const sha = await uploadGithubBlobFile(abs);
              tableFiles.push({ path: rel, sha });
              uploaded = true;
            }
          }
          for (const remotePath of existingTree.keys()) {
            if (parseTablePath(remotePath) !== table) continue;
            if (produced.has(remotePath)) continue;
            tableFiles.push({ path: remotePath, sha: null, delete: true });
          }
          if (tableFiles.length > 0) {
            if (batch.length > 0 && batch.length + tableFiles.length > REST_COMMIT_BATCH) await flushBatch();
            batch.push(...tableFiles);
          }
          _lastExportRowCounts.set(table, rowCount);
          if (uploaded) batchRows += rowCount;
          totalSyncedRows += rowCount;
        } catch (tableErr) {
          console.warn(`[GithubDbSync] Error reading table ${table}:`, tableErr.message);
        }
      }
      if (guardedSet.size === 0) {
        try {
          const betaDb = getBetaDb();
          const remoteBetaPaths = [...existingTree.keys()].filter(p => parseTablePath(p) === BETA_TABLE);
          await waitForDb();
          lockHeld = await acquireSyncDbLock();
          if (!lockHeld) throw new Error('Database lock busy');
          let betaSnap;
          try {
            betaSnap = writeTableSnapshotToLocal(betaDb, BETA_TABLE, tablesDirRest, {
              beforeCommit: ({ rowCount, existingBytes }) => {
                const remoteBytes = remoteBetaPaths.length > 0
                  ? Math.max(existingBytes || 0, EXPORT_GUARD.emptyJsonBytes + 1)
                  : existingBytes;
                return evaluateBetaExportGuard(rowCount, remoteBytes);
              }
            });
          } finally {
            if (lockHeld) { releaseSyncDbLock(); lockHeld = false; }
          }
          // REST path cannot see the remote size; a table present in the remote
          // tree counts as previously non-empty, so an empty local table never
          // replaces an existing remote copy.
          if (betaSnap.guarded) {
            console.warn(`[GithubDbSync] REST EXPORT SKIPPED (${betaSnap.guarded.code}): ${betaSnap.guarded.reason}`);
            guardedTables.push({ table: BETA_TABLE, code: betaSnap.guarded.code, reason: betaSnap.guarded.reason });
            guardedSet.add(BETA_TABLE);
          } else {
            const produced = new Set(betaSnap.files);
            let uploaded = false;
            const tableFiles = [];
            for (const rel of betaSnap.files) {
              const abs = path.join(LOCAL_STORE_DIR, rel);
              const localSha = await gitBlobShaOfFile(abs);
              if (existingTree.get(rel) !== localSha) {
                const sha = await uploadGithubBlobFile(abs);
                tableFiles.push({ path: rel, sha });
                uploaded = true;
              }
            }
            for (const remotePath of remoteBetaPaths) {
              if (produced.has(remotePath)) continue;
              tableFiles.push({ path: remotePath, sha: null, delete: true });
            }
            if (tableFiles.length > 0) {
              if (batch.length > 0 && batch.length + tableFiles.length > REST_COMMIT_BATCH) await flushBatch();
              batch.push(...tableFiles);
            }
            _lastExportRowCounts.set(BETA_TABLE, betaSnap.rowCount);
            if (uploaded) batchRows += betaSnap.rowCount;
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
    if (commitSha && _restoreFailedTables.size === 0) setPersistedLastCommitSha(commitSha);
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
    if (lockHeld) { releaseSyncDbLock(); lockHeld = false; }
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
    let schemaSql = null;
    let tableFilesMap = new Map();
    const discoveryFailures = [];


    try {
      await ensureRepo();
      const localSchema = path.join(LOCAL_STORE_DIR, 'schema.sql');
      if (fs.existsSync(localSchema)) {
        schemaSql = fs.readFileSync(localSchema, 'utf8');
      }

      const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
      if (fs.existsSync(tablesDir)) {
        tableFilesMap = discoverLocalTableLayouts(tablesDir);
      }
    } catch (gitErr) {
      console.warn('[GithubDbSync] Local git cache read failed, falling back to REST API:', gitErr.message);
    }


    if (!schemaSql || tableFilesMap.size === 0) {
      schemaSql = await fetchGithubFile('schema.sql', { bypassLocal: true });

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
          const restSingles = new Map();
          const restShards = new Map();
          for (const fileInfo of tableFiles) {
            if (!fileInfo || typeof fileInfo.name !== 'string') continue;
            if (fileInfo.name.endsWith('.json')) {
              const tableName = fileInfo.name.replace(/\.json$/, '');
              if (tableName) restSingles.set(tableName, { type: 'rest', paths: [`tables/${fileInfo.name}`] });
            } else if (fileInfo.type === 'dir') {
              try {
                const dirRes = await githubApiRequest(`contents/tables/${fileInfo.name}?ref=${config.branch}`, 'GET');
                if (!dirRes || !dirRes.ok) {
                  discoveryFailures.push(`${fileInfo.name}: shard listing failed`);
                  console.warn(`[GithubDbSync] Shard listing failed for table ${fileInfo.name} (HTTP ${dirRes?.status ?? 'no response'}) — keeping local rows.`);
                  continue;
                }
                const dirFiles = await dirRes.json();
                if (Array.isArray(dirFiles)) {
                  const parts = dirFiles
                    .filter(f => f && typeof f.name === 'string' && /^part-\d{4,}\.json$/.test(f.name))
                    .map(f => f.name)
                    .sort();
                  if (parts.length > 0) {
                    restShards.set(fileInfo.name, {
                      type: 'rest',
                      paths: parts.map(f => `tables/${fileInfo.name}/${f}`)
                    });
                  }
                }
              } catch (dirErr) {
                discoveryFailures.push(`${fileInfo.name}: shard listing failed`);
                console.warn(`[GithubDbSync] Shard listing failed for table ${fileInfo.name}: ${dirErr.message} — keeping local rows.`);
              }
            }
          }
          for (const [tableName, meta] of restSingles) tableFilesMap.set(tableName, meta);
          // Shard dir wins over a leftover single file for the same table.
          for (const [tableName, meta] of restShards) tableFilesMap.set(tableName, meta);
        }
      }
    }



    // DB writes start here; network/discovery above ran without holding the lock.
    lockHeld = await acquireSyncDbLock();
    if (!lockHeld) return { success: false, reason: 'db_locked' };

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
    const failedTables = [...discoveryFailures];
    const restoredOkNames = new Set();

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
        let tempPaths = [];
        try {
          // Locally modified tables are merged (remote-only rows added, local
          // rows kept) rather than skipped; see streamRestoreTableFile.
          const preferLocal = skipTables.includes(tableName);
          if (preferLocal && tableName === BETA_TABLE) {
            console.log(`[GithubDbSync] Skipping table ${tableName} (locally modified — local wins).`);
            continue;
          }

          const metaPaths = Array.isArray(fileMeta.paths)
            ? fileMeta.paths
            : (fileMeta.path ? [fileMeta.path] : []);
          let localPaths = [];
          let inputBytes = 0;
          let downloadFailed = false;
          if (fileMeta.type === 'local') {
            localPaths = metaPaths.filter(p => fs.existsSync(p));
            if (localPaths.length === 0) {
              console.warn(`[GithubDbSync] Local snapshot files missing for table ${tableName} — keeping local rows.`);
              continue;
            }
            for (const p of localPaths) { try { inputBytes += fs.statSync(p).size; } catch {} }
          } else {
            for (let i = 0; i < metaPaths.length; i++) {
              const relPath = metaPaths[i];
              const content = await fetchGithubFile(relPath, { bypassLocal: true });
              if (!content) {
                // Listed but not downloadable: record it so the export guard
                // protects this table instead of treating it as restored.
                failedTables.push(`${tableName}: download failed`);
                downloadFailed = true;
                break;
              }
              const tmpRel = `${relPath.replace(/[^a-zA-Z0-9_-]/g, '_')}.${Date.now()}.${i}.restore.tmp`;
              const tmpFull = path.join(LOCAL_STORE_DIR, tmpRel);
              try { fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true }); } catch {}
              fs.writeFileSync(tmpFull, content, 'utf8');
              tempPaths.push(tmpFull);
              inputBytes += Buffer.byteLength(content, 'utf8');
            }
            if (downloadFailed) continue;
            localPaths = tempPaths;
          }
          if (localPaths.length === 0) continue;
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
            streamed = restoreTableFromPaths(writeDb, tableName, localPaths, {
              reconcileDeletions: shouldReconcileTable(tableName),
              preferLocal,
            });
          } catch (rowErr) {
            failedTables.push(`${tableName}: ${rowErr.message}`);
            console.warn(`[GithubDbSync] Error populating table ${tableName}:`, rowErr.message);
            continue;
          } finally {
            for (const p of tempPaths) { try { fs.unlinkSync(p); } catch {} }
          }
          if (streamed && streamed.rows > 0) {
            restoredTablesCount++;
            totalRestoredRows += streamed.rows;
            if (!streamed.skipped) restoredOkNames.add(tableName);
          } else if (inputBytes > 16 * Math.max(1, localPaths.length) && !streamed?.skipped && !preferLocal) {
            // The file had content (an empty table is "[]") but nothing was
            // restored: truncated or unparsable. Guard it like a failure.
            failedTables.push(`${tableName}: ${inputBytes} bytes but 0 rows restored`);
          } else if (!streamed?.skipped) {
            restoredOkNames.add(tableName);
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
        } finally {
          for (const p of tempPaths) { try { fs.unlinkSync(p); } catch {} }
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




    const preservedFailed = [..._restoreFailedTables].filter(t => skipTables.includes(t) && !restoredOkNames.has(t));
    if (failedTables.length > 0 || schemaErrors.length > 0 || preservedFailed.length > 0) {
      const failed = [...failedTables, ...schemaErrors.map(e => `schema: ${e}`)];
      const failedNames = [...new Set([...preservedFailed, ...failedTables.map(f => f.split(':')[0].trim())])];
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
    if (lockHeld) releaseSyncDbLock();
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

    const { applyDbGzipBuffer } = await import('./p2pSync.js');
    const activePath = process.env.MEM_DB_PATH
      ? path.resolve(process.env.MEM_DB_PATH)
      : path.resolve(__dirname, process.env.IS_WEB === 'true' ? 'memory.web.db' : 'memory.db');
    let mem = null;
    let closedActive = false;
    if (path.resolve(dbPath) === activePath) {
      try {
        mem = await import('./memoryDb.js');
        if (typeof mem.closeMemoryDbForFileReplace === 'function') {
          mem.closeMemoryDbForFileReplace();
          closedActive = true;
        }
      } catch {}
    }
    try {
      await applyDbGzipBuffer(gzippedBuffer, dbPath);
    } catch (applyErr) {
      if (closedActive) { try { mem.reopenMemoryDb(); } catch {} }
      throw applyErr;
    }
    if (closedActive) { try { mem.reopenMemoryDb(); } catch {} }
    const size = fs.statSync(dbPath).size;
    console.log(`✅ [GithubDbSync] Successfully restored binary database from GitHub (${size} bytes).`);
    return { success: true, size };
  } catch (err) {
    console.warn('[GithubDbSync] Binary snapshot restore skipped:', err.message);
    return { success: false, error: err.message };
  }
}










export async function syncGithubDatabaseBidirectional() {
  if (!isGithubDbConfigured()) return { success: false, reason: 'unconfigured' };

  console.log('[GithubDbSync] 🔄 Starting 2-way bidirectional sync with Git Commit SHA check...');


  const pullResult = await pullFromGithub().catch(err => ({ success: false, error: err.message }));
  if (pullResult && pullResult.success === false) {
    const firstRun = ['no_release', 'no_asset', 'empty_snapshot'].includes(pullResult.reason);
    if (!firstRun) {
      return {
        success: false,
        reason: pullResult.reason || 'pull_failed',
        pull: pullResult,
        push: { success: false, skipped: true, reason: 'pull_failed' }
      };
    }
  }

  const pushResult = await saveAllGithubTables().catch(err => ({ success: false, error: err.message }));

  return {
    success: (pullResult.success !== false) && (pushResult.success !== false),
    pull: pullResult,
    push: pushResult
  };
}

const DEFAULT_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function startGithubDbBackupScheduler(intervalMs = getGithubDbFullSyncIntervalMs()) {
  if (backupInterval) return;
  const config = getGithubDbConfig();
  if (!config.configured) return;

  const effectiveMs = Number.isFinite(Number(intervalMs)) && Number(intervalMs) > 0
    ? Number(intervalMs)
    : DEFAULT_SYNC_INTERVAL_MS;
  console.log(`[GithubDbSync] Started 2-way bidirectional GitHub database sync scheduler (every ${Math.round(effectiveMs / 60000)}min to ${config.repo}).`);
  backupInterval = setInterval(async () => {
    await syncGithubDatabaseBidirectional().catch(() => null);
  }, effectiveMs);
  backupInterval.unref?.();
}

export function stopGithubDbBackupScheduler() {
  if (backupInterval) {
    clearInterval(backupInterval);
    backupInterval = null;
  }
}

export const getGithubSyncStatus = getGithubDbSyncStatus;
