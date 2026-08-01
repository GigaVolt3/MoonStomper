import { createClient } from "@libsql/client";
import { LRUCache } from "lru-cache";

// LRU caches for Turso read queries (5 min TTL, max 500 entries)
const tursoReadCache = new LRUCache({ max: 500, ttl: 1000 * 60 * 5 });

export function invalidateTursoCache(pattern) {
  if (!pattern) { tursoReadCache.clear(); return; }
  for (const key of tursoReadCache.keys()) {
    if (key.includes(pattern)) tursoReadCache.delete(key);
  }
}

let memoryClient = null;
let gameClient = null;

let localMemoryDb = null;
let localGameDb = null;

export function registerLocalDbs(memoryDb, gameDb) {
  localMemoryDb = memoryDb;
  localGameDb = gameDb;
}

export function registerMemoryDb(memoryDb) {
  localMemoryDb = memoryDb;
}

export function registerGameDb(gameDb) {
  localGameDb = gameDb;
}

export function getDbMode() {
  if (!localMemoryDb) return 'turso';
  try {
    const row = localMemoryDb.prepare("SELECT stat_value FROM system_stats WHERE stat_key = 'turso_db_mode'").get();
    return row ? row.stat_value : 'turso';
  } catch (e) {
    return 'turso';
  }
}

export function setDbMode(mode) {
  if (!localMemoryDb) return;
  try {
    localMemoryDb.prepare(`
      INSERT INTO system_stats (stat_key, stat_value)
      VALUES ('turso_db_mode', ?)
      ON CONFLICT(stat_key) DO UPDATE SET stat_value = excluded.stat_value
    `).run(mode);
    console.log(`[Turso] Database mode set to: ${mode}`);
  } catch (e) {
    console.error("[Turso Settings] Failed to save db mode:", e.message);
  }
}

// Get monthly writes limit count from system_stats
export function getMonthlyWriteCount() {
  if (!localMemoryDb) return 0;
  const monthStr = new Date().toISOString().slice(0, 7);
  const key = `turso_writes_${monthStr}`;
  try {
    const row = localMemoryDb.prepare("SELECT stat_value FROM system_stats WHERE stat_key = ?").get(key);
    return row ? parseInt(row.stat_value, 10) : 0;
  } catch (e) {
    return 0;
  }
}

export function getMemoryClient(bypassLimit = false) {
  if (getDbMode() === 'local' && !isStandaloneTursoMode()) return null;
  if (!bypassLimit) {
    const currentWrites = getMonthlyWriteCount();
    if (currentWrites >= 9999000) {
      console.warn(`🚨 [Turso Rate Limiter] Write limit safety buffer reached (${currentWrites}/10M). Main sync suspended to preserve remaining requests for backups.`);
      return null;
    }
  }

  if (memoryClient) return memoryClient;
  const url = process.env.TURSO_MEMORY_DATABASE_URL.replace(/^libsql:\/\//, 'https://').replace(/^wss:\/\//, 'https://');
  const authToken = process.env.TURSO_MEMORY_AUTH_TOKEN;
  if (url && authToken) {
    memoryClient = createClient({ url, authToken });
  }
  return memoryClient;
}

export function getGameClient(bypassLimit = false) {
  if (getDbMode() === 'local' && !isStandaloneTursoMode()) return null;
  if (!bypassLimit) {
    const currentWrites = getMonthlyWriteCount();
    if (currentWrites >= 9999000) {
      console.warn(`🚨 [Turso Rate Limiter] Write limit safety buffer reached (${currentWrites}/10M). Main sync suspended to preserve remaining requests for backups.`);
      return null;
    }
  }

  if (gameClient) return gameClient;
  const url = process.env.TURSO_GAME_DATABASE_URL.replace(/^libsql:\/\//, 'https://').replace(/^wss:\/\//, 'https://');
  const authToken = process.env.TURSO_GAME_AUTH_TOKEN;
  if (url && authToken) {
    gameClient = createClient({ url, authToken });
  }
  return gameClient;
}

// Cached Turso read — returns cached result if available, otherwise queries Turso
export async function tursoCachedQuery(dbType, sql, args = [], cacheKey = null) {
  const key = cacheKey || dbType + ':' + sql + ':' + JSON.stringify(args);
  const cached = tursoReadCache.get(key);
  if (cached) return cached;

  const client = dbType === 'game' ? getGameClient() : getMemoryClient();
  if (!client) return null;

  const result = await client.execute({ sql, args });
  tursoReadCache.set(key, result);
  return result;
}

export function closeClients() {
  if (memoryClient) {
    memoryClient.close();
    memoryClient = null;
  }
  if (gameClient) {
    gameClient.close();
    gameClient = null;
  }
  console.log('[Turso] Clients closed.');
}

// Sync tracking state (module-level, shared across callers)
let _memorySyncDb = null;
let _gameSyncDb = null;
let _lastMemorySyncTime = 0;
let _lastMemorySyncStatus = 'never';
let _lastGameSyncTime = 0;
let _lastGameSyncStatus = 'never';

/** Register the raw DB handles for use in syncDatabases() */
export function registerSyncDbs(memDb, gameDb) {
  if (memDb) _memorySyncDb = memDb;
  if (gameDb) _gameSyncDb = gameDb;
}

/** Returns sync observability stats for the health/status endpoint */
export function getSyncStatus() {
  return {
    memoryDb: {
      lastSyncTime: _lastMemorySyncTime,
      lastSyncStatus: _lastMemorySyncStatus,
      staleSecs: _lastMemorySyncTime ? Math.floor((Date.now() - _lastMemorySyncTime) / 1000) : null
    },
    gameDb: {
      lastSyncTime: _lastGameSyncTime,
      lastSyncStatus: _lastGameSyncStatus,
      staleSecs: _lastGameSyncTime ? Math.floor((Date.now() - _lastGameSyncTime) / 1000) : null
    }
  };
}

/**
 * Explicitly sync memory and/or game embedded replicas from Turso cloud.
 * Previously a no-op — now actively calls rawDb.sync() on both DBs when available.
 */
export async function syncDatabases(force = false) {
  const errors = [];

  // Memory DB sync
  if (_memorySyncDb && _memorySyncDb.sync) {
    const start = Date.now();
    try {
      _memorySyncDb.sync();
      _lastMemorySyncTime = Date.now();
      _lastMemorySyncStatus = 'success';
      console.log(`[Turso] Memory DB synced. (${Date.now() - start}ms)`);
    } catch (e) {
      _lastMemorySyncTime = Date.now();
      _lastMemorySyncStatus = 'error';
      const msg = e.message || String(e);
      if (!msg.toLowerCase().includes('hrana') && !msg.includes('stream not found') && !msg.includes('connection')) {
        console.warn('[Turso] Memory DB sync error during syncDatabases():', msg);
      }
      errors.push({ db: 'memory', error: msg });
    }
  } else if (process.env.TURSO_MEMORY_DATABASE_URL) {
    console.warn('[Turso] syncDatabases() called but memory DB handle not registered. Call registerSyncDbs() first.');
  }

  // Game DB sync
  if (_gameSyncDb && _gameSyncDb.sync) {
    const start = Date.now();
    try {
      _gameSyncDb.sync();
      _lastGameSyncTime = Date.now();
      _lastGameSyncStatus = 'success';
      console.log(`[Turso] Game DB synced. (${Date.now() - start}ms)`);
    } catch (e) {
      _lastGameSyncTime = Date.now();
      _lastGameSyncStatus = 'error';
      const msg = e.message || String(e);
      if (!msg.toLowerCase().includes('hrana') && !msg.includes('stream not found') && !msg.includes('connection')) {
        console.warn('[Turso] Game DB sync error during syncDatabases():', msg);
      }
      errors.push({ db: 'game', error: msg });
    }
  }

  if (errors.length === 0) return;
  // Non-fatal — don't throw, just return errors for callers that care
}

export function isStandaloneTursoMode() {
  if (!localMemoryDb) return false;
  try {
    const row = localMemoryDb.prepare("SELECT stat_value FROM system_stats WHERE stat_key = 'standalone_turso_mode'").get();
    return row && row.stat_value === 'true';
  } catch (e) {
    return false;
  }
}
