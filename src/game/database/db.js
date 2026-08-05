import Database from 'libsql';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { getDbMode, registerGameDb, registerSyncDbs } from '../../database/turso.js';
import dotenv from 'dotenv';
import resourceManager from '../../utils/resourceManager.js';

dotenv.config();

// Synchronous sleep helper (portable, no shell dependency)
function syncSleep(ms) {
  const sab = new SharedArrayBuffer(4);
  const arr = new Int32Array(sab);
  Atomics.wait(arr, 0, 0, ms);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH = path.join(__dirname, 'game.db');

// Initialize database connection
export let db;
let tursoSyncInterval = null;
let flushPlayerInterval = null;

// Enable performance optimizations & pragmas
function applyPragmas(rawDb) {
  rawDb.pragma('busy_timeout = 5000');
  rawDb.pragma('cache_size = -2000'); // ~2MB cache
  rawDb.pragma('foreign_keys = ON');
}

let dbOptions = { timeout: 5000 };

// Standalone web mode: the dashboard process is a pure HTTP consumer of Turso
// and must NOT hold an embedded replica (two replicas syncing one primary is
// the WalConflict source). Open a plain local file; game data flows over HTTP.
if (process.env.IS_WEB === 'true' && process.env.MOONSTOMPER_STANDALONE_TURSO === 'true') {
  console.log('[SQLite] Web process in Standalone Turso Mode — opening plain local game.db (no replica, no sync).');
} else if (getDbMode() === 'turso' && process.env.TURSO_GAME_DATABASE_URL && process.env.TURSO_GAME_AUTH_TOKEN) {
  console.log('[Turso] Initializing game database with Embedded Replica.');
  dbOptions = {
    syncUrl: process.env.TURSO_GAME_DATABASE_URL.replace(/^libsql:\/\//, 'https://').replace(/^wss:\/\//, 'https://'),
    authToken: process.env.TURSO_GAME_AUTH_TOKEN
  };
} else {
  console.log('[SQLite] Initializing local-only game database (or disabled sync).');
}

let rawDb;
{
  let connRetries = 5;
  while (connRetries > 0) {
    try {
      rawDb = new Database(DB_PATH, dbOptions);
      applyPragmas(rawDb);
      break;
    } catch (e) {
      if (e.code === 'SQLITE_BUSY' || e.code === 'SQLITE_BUSY_RECOVERY' || e.message.includes('database is locked')) {
        connRetries--;
        if (connRetries === 0) {
          console.error(`[SQLite] Failed to connect to game database after multiple retries.`);
          throw e;
        }
        console.warn(`[SQLite] Database busy during connection (${e.code}), retrying... (${connRetries} left)`);
        try { syncSleep(2000); } catch(_){}
        continue;
      }
      if (e.message.includes('Connection timed out') || e.message.includes('tcp connect error') || e.message.includes('UnexpectedEof') || e.message.includes('Sync(')) {
        connRetries--;
        if (connRetries === 0) {
          console.error(`[Turso] Failed to connect to remote during game DB init after multiple retries. Restarting to retry...`);
          process.exit(1);
        }
        console.warn(`[Turso] Connection timed out during game DB init, retrying... (${connRetries} left)`);
        try { syncSleep(5000); } catch(_){}
        continue;
      }
      if (e.message.includes('WalConflict') || e.code === 'SQLITE_CORRUPT' || e.message.includes('malformed database schema') || e.message.includes('LibsqlError') || e.message.includes('InvalidLocalState') || e.message.includes('db file exists')) {
        console.error('CRITICAL DB CORRUPTION ON INIT. PURGING LOCAL GAME REPLICA...');
        if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
        if (fs.existsSync(DB_PATH + '-wal')) fs.unlinkSync(DB_PATH + '-wal');
        if (fs.existsSync(DB_PATH + '-shm')) fs.unlinkSync(DB_PATH + '-shm');
        if (fs.existsSync(DB_PATH + '-info')) fs.unlinkSync(DB_PATH + '-info');
        console.log('Local game replica deleted. Forcing restart...');
        process.exit(1);
      }
      throw e;
    }
  }
}
// Register rawDb with turso.js so syncDatabases() can call rawDb.sync() directly
try { registerSyncDbs(null, rawDb); } catch (_) {}

export async function initGameDb() {
  if (dbOptions.syncUrl) {
    if (process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== 'true' && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== true) {
      console.log('[Turso] Syncing game embedded replica for the first time...');
      try {
        rawDb.sync();
        console.log('[Turso] Game embedded replica synchronized.');
      } catch (e) {
        console.warn('[Turso] Game DB initial sync failed (often harmless WalConflict from previous crash):', e.message);
      }
    }
  }

  // Initialize schemas
  let retryCount = 3;
  while (retryCount > 0) {
    try {
      initializeGameSchemas();
      break;
    } catch (e) {
      if (e.code === 'SQLITE_BUSY' || e.code === 'SQLITE_BUSY_RECOVERY' || e.message.includes('database is locked') || e.message.includes('wal_insert_begin failed')) {
        console.warn(`[SQLite] Database busy during game schema init, retrying... (${retryCount} left)`);
        retryCount--;
        if (retryCount === 0) {
          console.warn(`[SQLite] Gave up waiting for schema init lock. Assuming other process completed it.`);
          break;
        }
        try { syncSleep(2000); } catch(_){}
      } else if (e.message.includes('Connection timed out') || e.message.includes('tcp connect error')) {
        console.warn(`[Turso] Connection timed out during game schema init (${retryCount} retries left). Retrying...`);
        retryCount--;
        if (retryCount === 0) {
          console.error(`[Turso] Giving up on remote connection after multiple retries. Restarting to retry...`);
          try { if (db) db.close(); else if (rawDb) rawDb.close(); } catch(_){}
          process.exit(1);
        }
        try { syncSleep(5000); } catch(_){}
      } else if (e.message.includes('WalConflict') || e.code === 'SQLITE_CORRUPT' || e.message.includes('malformed database schema') || e.message.includes('LibsqlError') || e.message.includes('InvalidLocalState') || e.message.includes('db file exists')) {
        console.error('CRITICAL DB CORRUPTION DETECTED. MOVING LOCAL GAME REPLICA...');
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
        console.log('Local game replica moved. Forcing restart...');
        process.exit(1);
      } else {
        throw e;
      }
    }
  }
}

function isTransientNetworkError(err) {
  if (!err) return false;
  const msg = (typeof err === 'string' ? err : (err.message || String(err))).toLowerCase();
  return (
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
    msg.includes('11001') ||
    msg.includes('stream not found') ||
    msg.includes('hrana')
  );
}

if (dbOptions.syncUrl && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== 'true' && process.env.MOONSTOMPER_DISABLE_AUTO_SYNC !== true) {
  let syncing = false;
  let lastTransientWarnTime = 0;
  tursoSyncInterval = setInterval(() => {
    if (syncing) return;
    syncing = true;
    try {
      if (db) db.sync();
      else if (rawDb) rawDb.sync();
      // Healthy sync — reset the WalConflict streak so transient conflicts
      // don't accumulate across periods of normal operation.
      if (walConflictStreak > 0) {
        walConflictStreak = 0;
        console.log('[GameDb] Sync healthy again — WalConflict streak reset.');
      }
    } catch (e) {
      if (isTransientNetworkError(e)) {
        const now = Date.now();
        if (now - lastTransientWarnTime > 5 * 60 * 1000) {
          console.warn('[Turso] Game DB sync temporarily offline (network/DNS error). Will retry automatically on next interval.');
          lastTransientWarnTime = now;
        }
      } else if (e.message && e.message.includes('WalConflict') && !isHardCorruptionError(e.message) && e.code !== 'SQLITE_CORRUPT' && e.Code !== 'SQLITE_CORRUPT') {
        // Transient concurrent-writer conflict — recover in place and keep the
        // process alive. Only escalate to purge+restart after a persistent streak.
        walConflictStreak++;
        console.warn(`[Turso] WalConflict during sync (${e.message}). Recovery attempt ${walConflictStreak}/${WAL_CONFLICT_MAX_STREAK}...`);
        if (attemptWalConflictRecovery()) {
          console.log('✅ [Turso] Game DB sync recovered after WalConflict (no restart).');
          walConflictStreak = 0;
        } else if (walConflictStreak >= WAL_CONFLICT_MAX_STREAK) {
          console.error('CRITICAL DB SYNC CORRUPTION DETECTED (persistent WalConflict). PURGING LOCAL GAME REPLICA...');
          try { if (db) db.close(); else if (rawDb) rawDb.close(); } catch(err){}
          if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
          if (fs.existsSync(DB_PATH + '-wal')) fs.unlinkSync(DB_PATH + '-wal');
          if (fs.existsSync(DB_PATH + '-shm')) fs.unlinkSync(DB_PATH + '-shm');
          if (fs.existsSync(DB_PATH + '-info')) fs.unlinkSync(DB_PATH + '-info');
          console.log('Local game replica deleted. Forcing restart to re-sync from cloud...');
          process.exit(1);
        }
      } else if (e.message && (e.message.includes('SQLITE_CORRUPT') || e.code === 'SQLITE_CORRUPT' || e.message.includes('malformed database schema') || e.message.includes('LibsqlError') || e.message.includes('InvalidLocalState') || e.message.includes('db file exists'))) {
        console.error('CRITICAL DB SYNC CORRUPTION DETECTED. PURGING LOCAL GAME REPLICA...');
        try { if (db) db.close(); else if (rawDb) rawDb.close(); } catch(err){}
        if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
        if (fs.existsSync(DB_PATH + '-wal')) fs.unlinkSync(DB_PATH + '-wal');
        if (fs.existsSync(DB_PATH + '-shm')) fs.unlinkSync(DB_PATH + '-shm');
        if (fs.existsSync(DB_PATH + '-info')) fs.unlinkSync(DB_PATH + '-info');
        console.log('Local game replica deleted. Forcing restart to re-sync from cloud...');
        process.exit(1);
      } else if (e.message && (e.message.includes('SyncNotSupported') || e.message.includes('sync not supported'))) {
        clearInterval(tursoSyncInterval);
      } else {
        console.error('[Turso] Game DB manual sync error:', e);
      }
    }
    syncing = false;
  }, 5000);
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
        console.warn(`[SQLite/Turso Game DB] Retryable query error on attempt ${attempt}/${maxRetries} (${e.message}). Retrying...`);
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
  if (isTransientNetworkError(e)) {
    console.warn(`[Turso] Transient network/stream error during game DB query (${e.message || e}). Will retry on next interval.`);
    return;
  }
  const msg = e.message || '';
  const isWalConflict = msg.includes('WalConflict');
  const isHardCorrupt = e.code === 'SQLITE_CORRUPT' || e.Code === 'SQLITE_CORRUPT' || isHardCorruptionError(msg);

  // WalConflict is transient (concurrent replica writers / stale WAL base).
  // Recover in place via WAL checkpoint + cloud resync instead of treating it
  // as fatal corruption. Escalate to purge+restart only after a persistent streak.
  if (isWalConflict && !isHardCorrupt) {
    walConflictStreak++;
    console.warn(`[Turso] WalConflict during runtime (${msg}). Recovery attempt ${walConflictStreak}/${WAL_CONFLICT_MAX_STREAK}...`);
    if (attemptWalConflictRecovery()) {
      console.log('✅ [Turso] Game DB replica recovered after WalConflict (no restart).');
      walConflictStreak = 0;
      return;
    }
    if (walConflictStreak >= WAL_CONFLICT_MAX_STREAK) {
      console.error(`CRITICAL DB CORRUPTION DETECTED DURING RUNTIME (persistent WalConflict after ${WAL_CONFLICT_MAX_STREAK} attempts). PURGING LOCAL GAME REPLICA...`);
      try { if (db) db.close(); else if (rawDb) rawDb.close(); } catch(err){}
      if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
      if (fs.existsSync(DB_PATH + '-wal')) fs.unlinkSync(DB_PATH + '-wal');
      if (fs.existsSync(DB_PATH + '-shm')) fs.unlinkSync(DB_PATH + '-shm');
      if (fs.existsSync(DB_PATH + '-info')) fs.unlinkSync(DB_PATH + '-info');
      console.log('Local game replica deleted. Forcing restart to re-sync from cloud...');
      process.exit(1);
    }
    // Non-fatal — the next query/sync interval will retry recovery.
    return;
  }

  if (isHardCorrupt) {
    if (dbOptions && dbOptions.syncUrl) {
      console.warn(`[Turso] DB error encountered (${msg}). Attempting emergency replica resync before purging...`);
      try {
        (rawDb || db).sync();
        console.log('✅ [Turso] Emergency game DB replica resync succeeded. Recovered without restart.');
        return;
      } catch (syncErr) {
        console.error('[Turso] Emergency game DB resync failed:', syncErr.message);
      }
    }
    console.error(`CRITICAL DB CORRUPTION DETECTED DURING RUNTIME (${msg}). PURGING LOCAL GAME REPLICA...`);
    try { if (db) db.close(); else if (rawDb) rawDb.close(); } catch(err){}
    if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
    if (fs.existsSync(DB_PATH + '-wal')) fs.unlinkSync(DB_PATH + '-wal');
    if (fs.existsSync(DB_PATH + '-shm')) fs.unlinkSync(DB_PATH + '-shm');
    if (fs.existsSync(DB_PATH + '-info')) fs.unlinkSync(DB_PATH + '-info');
    console.log('Local game replica deleted. Forcing restart to re-sync from cloud...');
    process.exit(1);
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

db = createDbProxy(rawDb);

// Register the active handle with turso.js so the mode-aware helpers
// (gameGet/gameAll/gameRun) can fall back to the local replica in
// non-standalone mode.
try { registerGameDb(db); } catch (_) {}

// ── WalConflict resilience ───────────────────────────────────────────────────
// WalConflict is thrown when the local replica's WAL frame sequence diverges
// from the remote primary — typically because another embedded replica (e.g.
// the host bot) wrote the same primary concurrently, or the local WAL base is
// stale after a crash. It is TRANSIENT, not corruption: the fix is to resync
// from the cloud. Only escalate to purge+restart after a persistent streak of
// consecutive failures.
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

export function initializeGameSchemas() {
  // Drop old player_story table if it hasn't been reworked to use branching schemas
  try {
    db.prepare("SELECT current_node_id FROM player_story LIMIT 1").get();
  } catch (e) {
    try {
      db.exec("DROP TABLE IF EXISTS player_story");
      console.log("✅ Successfully dropped old linear player_story table.");
    } catch (err) {
      // Ignore if table doesn't exist
    }
  }

  // Initialize Schemas
  db.exec(`
    CREATE TABLE IF NOT EXISTS players (
      user_id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      level INTEGER DEFAULT 1,
      realm TEXT DEFAULT 'Beginner',
      xp INTEGER DEFAULT 0,
      stored_xp INTEGER DEFAULT 0,
      rested_xp INTEGER DEFAULT 0,
      hp INTEGER DEFAULT 150,
      qi INTEGER DEFAULT 50,
      body INTEGER DEFAULT 10,
      power INTEGER DEFAULT 10,
      defense INTEGER DEFAULT 10,
      agility INTEGER DEFAULT 10,
      momentum INTEGER DEFAULT 10,
      gold INTEGER DEFAULT 1000,
      sect TEXT DEFAULT 'Sectless',
      precept_points INTEGER DEFAULT 100,
      career TEXT DEFAULT 'None',
      career_xp INTEGER DEFAULT 0,
      career_level INTEGER DEFAULT 1,
      stamina INTEGER DEFAULT 100,
      max_stamina INTEGER DEFAULT 100,
      stamina_last_regen INTEGER DEFAULT 0,
      primary_weapon_id TEXT,
      secondary_weapon_id TEXT,
      ranged_weapon_id TEXT,
      head_id TEXT,
      chest_id TEXT,
      arms_id TEXT,
      legs_id TEXT,
      pendant_id TEXT,
      disc_id TEXT,
      ring_id TEXT,
      boss_kills INTEGER DEFAULT 0,
      fire_craft_level INTEGER DEFAULT 0,
      water_craft_level INTEGER DEFAULT 0,
      poison_craft_level INTEGER DEFAULT 0,
      breakthrough_cooldown INTEGER DEFAULT 0,
      active_state TEXT DEFAULT 'town',
      game_thread_id TEXT
    );

    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      item_type TEXT NOT NULL, -- 'weapon', 'armor', 'accessory', 'material', 'consumable', 'skill_book'
      name TEXT NOT NULL,
      rarity TEXT NOT NULL, -- 'Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythic', 'Divine'
      slot TEXT, -- 'head', 'chest', 'arms', 'legs', 'pendant', 'disc', 'ring', 'primary', 'secondary', 'ranged'
      weapon_type TEXT, -- 'Sword', 'Spear', 'Fan', 'Umbrella', 'Twin Blades', 'Rope Dart', 'Bow'
      stat_atk_min INTEGER DEFAULT 0,
      stat_atk_max INTEGER DEFAULT 0,
      stat_def INTEGER DEFAULT 0,
      stat_hp INTEGER DEFAULT 0,
      tuning_slots INTEGER DEFAULT 3,
      tuning_1 TEXT, -- JSON string
      tuning_2 TEXT,
      tuning_3 TEXT,
      tuning_4 TEXT,
      tuning_5 TEXT,
      quantity INTEGER DEFAULT 1,
      special_effect TEXT,
      description TEXT,
      FOREIGN KEY(user_id) REFERENCES players(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS player_skills (
      user_id TEXT NOT NULL,
      skill_name TEXT NOT NULL,
      category TEXT NOT NULL,
      tier INTEGER DEFAULT 1,
      rank INTEGER DEFAULT 1,
      PRIMARY KEY(user_id, skill_name),
      FOREIGN KEY(user_id) REFERENCES players(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cooldowns (
      user_id TEXT NOT NULL,
      command_name TEXT NOT NULL,
      ends_at INTEGER NOT NULL,
      PRIMARY KEY(user_id, command_name)
    );

    -- Indexes for optimization
    CREATE INDEX IF NOT EXISTS idx_players_level ON players(level DESC);
    CREATE INDEX IF NOT EXISTS idx_players_level_xp ON players(level DESC, xp DESC);
    CREATE INDEX IF NOT EXISTS idx_players_gold ON players(gold DESC);
    CREATE INDEX IF NOT EXISTS idx_players_boss_kills ON players(boss_kills DESC);
    CREATE INDEX IF NOT EXISTS idx_items_user_id ON items(user_id);

    CREATE TABLE IF NOT EXISTS combat_states (
      user_id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      target TEXT NOT NULL,
      phase INTEGER DEFAULT 1,
      player_hp INTEGER NOT NULL,
      player_max_hp INTEGER NOT NULL,
      player_shield INTEGER DEFAULT 0,
      vitality INTEGER DEFAULT 0,
      enemy_name TEXT NOT NULL,
      enemy_hp INTEGER NOT NULL,
      enemy_max_hp INTEGER NOT NULL,
      enemy_atk INTEGER NOT NULL,
      enemy_def INTEGER NOT NULL,
      enemy_lvl INTEGER NOT NULL,
      enemy_elite INTEGER DEFAULT 0,
      enemy_def_debuff INTEGER DEFAULT 0,
      enemy_atk_stolen INTEGER DEFAULT 0,
      player_def_boost_timer INTEGER DEFAULT 0,
      player_def_boost_amount REAL DEFAULT 1.0,
      combat_log TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS story_nodes (
      node_id TEXT PRIMARY KEY,
      parent_id TEXT,
      action_taken TEXT NOT NULL,
      story_text TEXT NOT NULL,
      image_url TEXT,
      choices TEXT DEFAULT '[]',
      is_canonical INTEGER DEFAULT 0,
      convergence_node_id TEXT,
      depth INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(parent_id) REFERENCES story_nodes(node_id) ON DELETE SET NULL,
      FOREIGN KEY(convergence_node_id) REFERENCES story_nodes(node_id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_story_nodes_parent ON story_nodes(parent_id);

    CREATE TABLE IF NOT EXISTS player_story (
      user_id TEXT PRIMARY KEY,
      current_node_id TEXT NOT NULL,
      history_nodes TEXT DEFAULT '[]',
      last_platform TEXT DEFAULT 'discord',
      updated_at INTEGER NOT NULL,
      FOREIGN KEY(user_id) REFERENCES players(user_id) ON DELETE CASCADE,
      FOREIGN KEY(current_node_id) REFERENCES story_nodes(node_id)
    );
  `);

  // Migration: Add active_state column if it does not exist
  try {
    db.prepare("SELECT active_state FROM players LIMIT 1").get();
  } catch (e) {
    try {
      db.exec("ALTER TABLE players ADD COLUMN active_state TEXT DEFAULT 'town'");
      console.log("✅ Successfully migrated players table schema: added active_state column.");
    } catch (err) {
      console.error("❌ Failed to migrate database schema:", err);
    }
  }

  // Migration: Add energy and energy_last_regen columns if they do not exist
  try {
    db.prepare("SELECT energy FROM players LIMIT 1").get();
  } catch (e) {
    try {
      db.exec("ALTER TABLE players ADD COLUMN energy INTEGER DEFAULT 100");
      db.exec("ALTER TABLE players ADD COLUMN energy_last_regen INTEGER DEFAULT 0");
      console.log("✅ Successfully migrated players table schema: added energy columns.");
    } catch (err) {
      console.error("❌ Failed to migrate database schema for energy columns:", err);
    }
  }

  // Migration: Add game_thread_id column if it does not exist
  try {
    db.prepare("SELECT game_thread_id FROM players LIMIT 1").get();
  } catch (e) {
    try {
      db.exec("ALTER TABLE players ADD COLUMN game_thread_id TEXT");
      console.log("✅ Successfully migrated players table schema: added game_thread_id column.");
    } catch (err) {
      console.error("❌ Failed to migrate database schema for game_thread_id column:", err);
    }
  }

  // Legacy sync versioning & tombstone triggers have been removed as Turso handles replication natively.
}



// Compiled Query Cache for Dynamic Updates
const queryCache = new Map();

function getCachedUpdateStatement(tableName, fields, idColumn = 'user_id') {
  const keys = Object.keys(fields).sort();
  const cacheKey = `${tableName}:${keys.join(',')}`;
  let stmt = queryCache.get(cacheKey);
  if (!stmt) {
    const sets = keys.map(key => `${key} = ?`).join(', ');
    stmt = db.prepare(`UPDATE ${tableName} SET ${sets} WHERE ${idColumn} = ?`);
    queryCache.set(cacheKey, stmt);
  }
  return stmt;
}

// Prepared Statements for high performance
const queries = {};

export function prepareAllStatements() {
  queryCache.clear();
  queries.getPlayer = db.prepare('SELECT * FROM players WHERE user_id = ?');
  queries.getPlayerByThreadId = db.prepare('SELECT * FROM players WHERE game_thread_id = ?');
  queries.createPlayer = db.prepare(`
    INSERT INTO players (user_id, username, stamina_last_regen)
    VALUES (?, ?, ?)
  `);
  queries.getItems = db.prepare('SELECT * FROM items WHERE user_id = ?');
  queries.getItem = db.prepare('SELECT * FROM items WHERE id = ? AND user_id = ?');
  queries.createItem = db.prepare(`
    INSERT INTO items (id, user_id, item_type, name, rarity, slot, weapon_type, stat_atk_min, stat_atk_max, stat_def, stat_hp, tuning_slots, quantity, special_effect, description)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  queries.updateItemQuantity = db.prepare('UPDATE items SET quantity = ? WHERE id = ?');
  queries.deleteItem = db.prepare('DELETE FROM items WHERE id = ? AND user_id = ?');
  queries.getSkills = db.prepare('SELECT * FROM player_skills WHERE user_id = ?');
  queries.addSkill = db.prepare(`
    INSERT INTO player_skills (user_id, skill_name, category, tier, rank)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, skill_name) DO UPDATE SET tier = excluded.tier, rank = excluded.rank
  `);
  queries.getCooldown = db.prepare('SELECT ends_at FROM cooldowns WHERE user_id = ? AND command_name = ?');
  queries.setCooldown = db.prepare(`
    INSERT INTO cooldowns (user_id, command_name, ends_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, command_name) DO UPDATE SET ends_at = excluded.ends_at
  `);
  queries.getLeaderboardLevel = db.prepare('SELECT user_id, username, level, realm, xp, sect FROM players ORDER BY level DESC, xp DESC LIMIT 10');
  queries.getLeaderboardWealth = db.prepare('SELECT user_id, username, gold, sect FROM players ORDER BY gold DESC LIMIT 10');
  queries.getLeaderboardSlayer = db.prepare('SELECT user_id, username, boss_kills, sect FROM players ORDER BY boss_kills DESC LIMIT 10');
}

// Initial preparation of statements
prepareAllStatements();

// --- Write-Behind Cache (Batch Flusher) ---
const pendingPlayerUpdates = new Map();

function flushPlayerUpdates() {
  if (pendingPlayerUpdates.size === 0) return;
  const updates = Array.from(pendingPlayerUpdates.entries());
  pendingPlayerUpdates.clear();

  db.transaction(() => {
    for (const [userId, fields] of updates) {
      const keys = Object.keys(fields).sort();
      if (keys.length === 0) continue;
      const stmt = getCachedUpdateStatement('players', fields, 'user_id');
      const values = keys.map(key => fields[key]);
      stmt.run(...values, userId);
    }
  })();
}

// Flush every 60 seconds
flushPlayerInterval = setInterval(flushPlayerUpdates, 60 * 1000);
// Signal handlers removed — bot.js handles shutdown and calls flushPlayerUpdates via closeDb
// ------------------------------------------

// Database transaction wrapper
export function transaction(fn) {
  return db.transaction(fn);
}

// Player DB API
export function getPlayer(userId) {
  // Flush pending writes to DB before reading to prevent lost updates
  const pending = pendingPlayerUpdates.get(userId);
  if (pending) {
    const keys = Object.keys(pending).sort();
    if (keys.length > 0) {
      const stmt = getCachedUpdateStatement('players', pending, 'user_id');
      stmt.run(...keys.map(k => pending[k]), userId);
    }
    pendingPlayerUpdates.delete(userId);
  }

  let player = queries.getPlayer.get(userId);
  if (!player) return null;

  const now = Math.floor(Date.now() / 1000);
  if (player.energy_last_regen === 0) {
    updatePlayer(userId, { energy_last_regen: now });
    player.energy_last_regen = now;
  }

  const elapsed = now - player.energy_last_regen;
  if (elapsed >= 10 && player.energy < 200) {
    const pointsToRegen = Math.floor(elapsed / 10);
    const newEnergy = Math.min(200, player.energy + pointsToRegen);
    const leftoverTime = elapsed % 10;
    const newRegenTime = now - leftoverTime;

    updatePlayer(userId, {
      energy: newEnergy,
      energy_last_regen: newRegenTime
    });

    player.energy = newEnergy;
    player.energy_last_regen = newRegenTime;
  }

  return player;
}

export function createPlayer(userId, username) {
  const now = Math.floor(Date.now() / 1000);
  queries.createPlayer.run(userId, username, now);
  return getPlayer(userId);
}

export function getPlayerByThreadId(threadId) {
  const row = queries.getPlayerByThreadId.get(threadId);
  return row || null;
}

export function updatePlayer(userId, fields, instant = false) {
  if (instant) {
    const keys = Object.keys(fields).sort();
    if (keys.length === 0) return;
    const stmt = getCachedUpdateStatement('players', fields, 'user_id');
    const values = keys.map(key => fields[key]);
    stmt.run(...values, userId);
    return;
  }

  // Write-behind cache
  if (!pendingPlayerUpdates.has(userId)) {
    pendingPlayerUpdates.set(userId, {});
  }
  const current = pendingPlayerUpdates.get(userId);
  Object.assign(current, fields);
}

// Atomic gold update — avoids read-then-write race
export function updatePlayerGold(userId, delta) {
  const stmt = db.prepare('UPDATE players SET gold = MAX(0, gold + ?) WHERE user_id = ?');
  stmt.run(delta, userId);
}

// Items DB API
export function getPlayerItems(userId) {
  return queries.getItems.all(userId);
}

export function getItem(itemId, userId) {
  return queries.getItem.get(itemId, userId);
}

export function createItem(userId, item) {
  queries.createItem.run(
    item.id,
    userId,
    item.item_type,
    item.name,
    item.rarity,
    item.slot || null,
    item.weapon_type || null,
    item.stat_atk_min || 0,
    item.stat_atk_max || 0,
    item.stat_def || 0,
    item.stat_hp || 0,
    item.tuning_slots || 3,
    item.quantity || 1,
    item.special_effect || null,
    item.description || ''
  );
}

export function updateItemQuantity(itemId, quantity) {
  queries.updateItemQuantity.run(quantity, itemId);
}

export function deleteItem(itemId, userId) {
  queries.deleteItem.run(itemId, userId);
}

// Skills DB API
export function getPlayerSkills(userId) {
  return queries.getSkills.all(userId);
}

export function addPlayerSkill(userId, skillName, category, tier = 1, rank = 1) {
  queries.addSkill.run(userId, skillName, category, tier, rank);
}

// Cooldown DB API
export function getCooldown(userId, commandName) {
  const row = queries.getCooldown.get(userId, commandName);
  return row ? row.ends_at : 0;
}

export function setCooldown(userId, commandName, durationSeconds) {
  const endsAt = Math.floor(Date.now() / 1000) + durationSeconds;
  queries.setCooldown.run(userId, commandName, endsAt);
}

// Leaderboard DB API
export function getLeaderboard(type) {
  if (type === 'level') return queries.getLeaderboardLevel.all();
  if (type === 'wealth') return queries.getLeaderboardWealth.all();
  if (type === 'slayer') return queries.getLeaderboardSlayer.all();
  return [];
}

// Combat States DB API
export function getCombatState(userId) {
  return db.prepare('SELECT * FROM combat_states WHERE user_id = ?').get(userId);
}

export function createCombatState(userId, fields) {
  const keys = ['user_id', ...Object.keys(fields)];
  const placeHolders = keys.map(() => '?').join(', ');
  const stmt = db.prepare(`INSERT OR REPLACE INTO combat_states (${keys.join(', ')}) VALUES (${placeHolders})`);
  stmt.run(userId, ...Object.values(fields));
}

export function updateCombatState(userId, fields) {
  const keys = Object.keys(fields).sort();
  if (keys.length === 0) return;
  const stmt = getCachedUpdateStatement('combat_states', fields, 'user_id');
  const values = keys.map(key => fields[key]);
  stmt.run(...values, userId);
}

export function deleteCombatState(userId) {
  db.prepare('DELETE FROM combat_states WHERE user_id = ?').run(userId);
}

// Story Nodes DB API
export function getStoryNode(nodeId) {
  return db.prepare('SELECT * FROM story_nodes WHERE node_id = ?').get(nodeId);
}

export function createStoryNode(node) {
  db.prepare(`
    INSERT OR REPLACE INTO story_nodes (node_id, parent_id, action_taken, story_text, image_url, choices, is_canonical, convergence_node_id, depth, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    node.node_id,
    node.parent_id || null,
    node.action_taken,
    node.story_text,
    node.image_url || null,
    node.choices || '[]',
    node.is_canonical || 0,
    node.convergence_node_id || null,
    node.depth || 0,
    node.created_at || Date.now()
  );
  return getStoryNode(node.node_id);
}

export function getChildNodes(parentNodeId) {
  return db.prepare('SELECT * FROM story_nodes WHERE parent_id = ?').all(parentNodeId);
}

// Player Story DB API
export function getPlayerStory(userId) {
  return db.prepare('SELECT * FROM player_story WHERE user_id = ?').get(userId);
}

export function createPlayerStory(userId, initialNodeId) {
  db.prepare(`
    INSERT OR REPLACE INTO player_story (user_id, current_node_id, history_nodes, last_platform, updated_at)
    VALUES (?, ?, '[]', 'discord', ?)
  `).run(userId, initialNodeId, Date.now());
  return getPlayerStory(userId);
}

export function updatePlayerStory(userId, fields) {
  const keys = Object.keys(fields).sort();
  if (keys.length === 0) return;
  const stmt = getCachedUpdateStatement('player_story', fields, 'user_id');
  const values = keys.map(key => fields[key]);
  stmt.run(...values, userId);
}

// Automatic backup functionality (Run asynchronously or on demand)
export function backupDatabase() {
  const backupPath = DB_PATH + '.bak';
  try {
    db.backup(backupPath);
    console.log('✅ SQLite database backup completed successfully.');
  } catch (err) {
    console.error('❌ Failed to backup SQLite database:', err);
  }
}

// Get the active RPG player count
export function getActivePlayerCount() {
  try {
    const row = db.prepare('SELECT COUNT(*) as count FROM players').get();
    return row ? row.count : 0;
  } catch (err) {
    console.error('❌ Failed to query active player count:', err);
    return 0;
  }
}

export function closeDb() {
  // Clear interval handles so process.exit() can terminate immediately
  if (tursoSyncInterval) { clearInterval(tursoSyncInterval); tursoSyncInterval = null; }
  if (flushPlayerInterval) { clearInterval(flushPlayerInterval); flushPlayerInterval = null; }
  try {
    flushPlayerUpdates();
  } catch (e) {}
  try {
    db.close();
    console.log("📁 [Database] game.db connection closed successfully.");
  } catch (err) {
    console.error("❌ [Database] Error closing game.db:", err.message);
  }
}

// ── Memory Pressure Handler ──────────────────────────────────────────────

export function _onMemoryPressure() {
  const before = process.memoryUsage().rss;
  try { flushPlayerUpdates(); } catch (_) {}
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
  const after = process.memoryUsage().rss;
  console.log(`[GameDb] Memory pressure handler freed ${Math.round((before - after) / 1024 / 1024)} MB RSS`);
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

export function reopenRpgDb() {
  try {
    const reopenedDb = new Database(DB_PATH, { timeout: 5000 });
    applyPragmas(reopenedDb);
    registerGameDb(reopenedDb);
    db = reopenedDb;
    initializeGameSchemas();
    prepareAllStatements();
    console.log("📁 [Database] game.db connection reopened successfully.");
  } catch (err) {
    console.error("❌ [Database] Error reopening game.db:", err.message);
  }
}


export function checkpointRpgDb() {
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
    console.log("📁 [Database] game.db checkpointed successfully.");
  } catch (err) {
    console.error("❌ [Database] Error checkpointing game.db:", err.message);
  }
}

