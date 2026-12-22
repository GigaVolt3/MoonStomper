import { LRUCache } from "lru-cache";


let _triggerAsyncTursoSync = null;
async function triggerMemorySync() {
  if (!_triggerAsyncTursoSync) {
    const mod = await import('./memoryDb.js');
    _triggerAsyncTursoSync = mod.triggerAsyncTursoSync;
  }
  if (_triggerAsyncTursoSync) _triggerAsyncTursoSync();
}


const queryReadCache = new LRUCache({ max: 500, ttl: 1000 * 60 * 5 });

export function invalidateTursoCache(pattern) {
  if (!pattern) { queryReadCache.clear(); return; }
  for (const key of queryReadCache.keys()) {
    if (key.includes(pattern)) queryReadCache.delete(key);
  }
}

export function markTursoBlocked() {}
export function unmarkTursoBlocked() {}
export function isTursoBlocked() { return false; }

let localMemoryDb = null;
let localGameDb = null;

export function registerLocalDbs(memoryDb, gameDb) {
  if (memoryDb) localMemoryDb = memoryDb;
  if (gameDb) localGameDb = gameDb;
}

export function registerMemoryDb(memoryDb) {
  if (memoryDb) localMemoryDb = memoryDb;
}

export function registerGameDb(gameDb) {
  if (gameDb) localGameDb = gameDb;
}

export function getDbMode() {
  return 'sqlite';
}

export function getMonthlyWriteCount() {
  return 0;
}

export async function tursoCachedQuery(dbType, sql, args = [], cacheKey = null, ttl = 0) {
  const key = cacheKey || dbType + ':' + sql + ':' + JSON.stringify(args);
  const cached = queryReadCache.get(key);
  if (cached) return cached;

  const localDb = dbType === 'game' ? localGameDb : localMemoryDb;
  if (localDb) {
    const rows = localDb.prepare(sql).all(...args);
    const res = { rows, rowsAffected: 0 };
    queryReadCache.set(key, res, ttl > 0 ? { ttl } : undefined);
    return res;
  }
  return { rows: [], rowsAffected: 0 };
}

export function closeClients() {
  queryReadCache.clear();
}


let _memorySyncDb = null;
let _gameSyncDb = null;

export function registerSyncDbs(memDb, gameDb) {
  if (memDb) {
    _memorySyncDb = memDb;
    if (!localMemoryDb) localMemoryDb = memDb;
  }
  if (gameDb) {
    _gameSyncDb = gameDb;
    if (!localGameDb) localGameDb = gameDb;
  }
}

const syncStatus = {
  memory: { lastSync: null, status: 'idle', error: null, inFlight: false },
  game:   { lastSync: null, status: 'idle', error: null, inFlight: false }
};

export function recordMemorySync(status, error) {
  syncStatus.memory.lastSync = new Date().toISOString();
  syncStatus.memory.status = status;
  syncStatus.memory.error = error || null;
}

export function recordGameSync(status, error) {
  syncStatus.game.lastSync = new Date().toISOString();
  syncStatus.game.status = status;
  syncStatus.game.error = error || null;
}

export function getSyncStatus() {
  return syncStatus;
}




export async function syncDatabases() {
  try {
    const { isGithubDbConfigured, pullFromGithub, restoreFromGithubStructured, saveAllGithubTables, getGithubDbSyncStatus } = await import('./githubDbSync.js');
    if (isGithubDbConfigured()) {
      const status = getGithubDbSyncStatus();
      if (
        status &&
        status.lastSyncStatus === 'success' &&
        status.lastSyncTime &&
        (Date.now() - status.lastSyncTime < 45000)
      ) {
        recordMemorySync('success');
        return;
      }

      const localDb = localMemoryDb || (await import('./memoryDb.js')).db;
      let tableCount = 0;
      try {
        tableCount = localDb.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().c;
      } catch {}

      // Pull the GitHub snapshot before pushing local state. A fresh web/bot
      // node starts with an empty or partial replica; pushing first would
      // overwrite the authoritative remote tables (events, tournaments, wiki).
      // Schema-only replicas (tables but no rows) need a full restore too:
      // pullFromGithub skips tables whose remote SHA is unchanged.
      let hasRows = true;
      if (tableCount >= 5) {
        try { hasRows = (await import('./memoryDb.js')).memoryDbHasUserRows(localDb); } catch {}
      }
      const remote = (tableCount < 5 || !hasRows)
        ? await restoreFromGithubStructured(localDb)
        : await pullFromGithub();
      if (remote && remote.success === false) {
        if (remote.reason === 'already_syncing') return;
        const firstRun = ['no_release', 'no_asset', 'empty_snapshot'].includes(remote.reason);
        if (!firstRun) {
          recordMemorySync('error', remote.error || remote.reason || 'pull_failed');
          return;
        }
      }

      let canPush = true;
      try {
        const { isBotActive } = await import('../utils/syncManager.js');
        const { isSelfPrimary } = await import('../utils/instanceRegistry.js');
        canPush = isBotActive() || isSelfPrimary();
      } catch {}
      if (!canPush) {
        console.log('[GithubDbSync] Standby node: skipping boot push to GitHub (pull-only).');
        recordMemorySync('success');
        return;
      }
      const res = await saveAllGithubTables(localDb);
      if (res && (res.success || res.reason === 'empty_db')) {
        recordMemorySync('success');
        return;
      }
      recordMemorySync('error', res?.error || res?.reason || 'sync_failed');
    }
  } catch (ghErr) {
    recordMemorySync('error', ghErr.message);
  }
}



export async function memoryGet(sql, args = [], opts = {}) {
  const db = localMemoryDb || (await import('./memoryDb.js')).rawDb;
  if (!db) throw new Error('Memory database not initialized');
  return db.prepare(sql).get(...args);
}

export async function memoryAll(sql, args = [], opts = {}) {
  const db = localMemoryDb || (await import('./memoryDb.js')).rawDb;
  if (!db) throw new Error('Memory database not initialized');
  return db.prepare(sql).all(...args);
}

export function parseMutatedTable(sql) {
  const s = String(sql || '').trim();
  // Match the statement verb at the start so values inside string literals
  // cannot be mistaken for the mutated table.
  const lead = s.match(/^(?:insert(?:\s+or\s+[a-z]+)?\s+into|replace\s+into|update(?:\s+or\s+[a-z]+)?|delete\s+from|create\s+(?:temp\s+|temporary\s+)?table\s+(?:if\s+not\s+exists\s+)?|alter\s+table|drop\s+table(?:\s+if\s+exists\s+)?)\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i);
  if (lead) return lead[1];
  // "WITH ... INSERT" and statements that start with a comment.
  if (!/^(?:with\b|--|\/\*)/i.test(s)) return null;
  const m = s.match(/\binto\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i)
    || s.match(/\bupdate\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i)
    || s.match(/\bdelete\s+from\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)/i);
  return m ? m[1] : null;
}

function markDirtyForSql(sql) {
  const table = parseMutatedTable(sql);
  if (!table) return;
  import('./githubDbSync.js').then(m => m.markTableDirty(table)).catch(() => null);
}

export async function memoryRun(sql, args = [], opts = {}) {
  const db = localMemoryDb || (await import('./memoryDb.js')).rawDb;
  if (!db) throw new Error('Memory database not initialized');
  const res = db.prepare(sql).run(...args);
  if (res && res.changes > 0) {
    triggerMemorySync().catch(() => null);
    markDirtyForSql(sql);
  }
  return { rowsAffected: res.changes, lastInsertRowid: BigInt(res.lastInsertRowid || 0) };
}

export async function gameGet(sql, args = [], opts = {}) {
  const db = localGameDb || localMemoryDb || (await import('./memoryDb.js')).rawDb;
  if (!db) throw new Error('Game database not initialized');
  return db.prepare(sql).get(...args);
}

export async function gameAll(sql, args = [], opts = {}) {
  const db = localGameDb || localMemoryDb || (await import('./memoryDb.js')).rawDb;
  if (!db) throw new Error('Game database not initialized');
  return db.prepare(sql).all(...args);
}

export async function gameRun(sql, args = [], opts = {}) {
  const db = localGameDb || localMemoryDb || (await import('./memoryDb.js')).rawDb;
  if (!db) throw new Error('Game database not initialized');
  const res = db.prepare(sql).run(...args);
  if (res && res.changes > 0) {
    triggerMemorySync().catch(() => null);
    markDirtyForSql(sql);
  }
  return { rowsAffected: res.changes, lastInsertRowid: BigInt(res.lastInsertRowid || 0) };
}

export async function memoryBatch(statements, opts = {}) {
  const db = localMemoryDb || (await import('./memoryDb.js')).rawDb;
  if (!db) throw new Error('Memory database not initialized');

  const tx = db.transaction((stmts) => {
    for (const stmt of stmts) {
      if (typeof stmt === 'string') {
        db.prepare(stmt).run();
      } else if (stmt && stmt.sql) {
        const info = db.prepare(stmt.sql).run(...(stmt.args || []));
        // mustChange undoes the whole batch when the row was not in the expected state.
        if (stmt.mustChange && info.changes === 0) {
          throw Object.assign(new Error('The record changed in the meantime'), { code: 'NOTHING_CHANGED' });
        }
      }
    }
  });

  tx(statements);
  triggerMemorySync().catch(() => null);
  for (const stmt of statements) {
    markDirtyForSql(typeof stmt === 'string' ? stmt : stmt?.sql);
  }
  return { success: true };
}


