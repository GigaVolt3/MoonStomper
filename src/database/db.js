import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db, getUserMemory, registerMemoryChangeCallback } from './memoryDb.js';
import { LRUCache } from 'lru-cache';
import resourceManager from '../utils/resourceManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LEGACY_DB_PATH = path.join(__dirname, 'data.json');

// Caching layer — LRU eviction prevents unbounded memory growth
// Max 500 entries, TTL 10 minutes (entries re-fetched from SQLite after expiry)
const CACHE_OPTIONS = { max: 500, ttl: 1000 * 60 * 10 };
const _profileCache = new LRUCache(CACHE_OPTIONS);
const _guildCache   = new LRUCache(CACHE_OPTIONS);
// LRU cache with TTL to prevent unbounded memory growth
const WELCOME_DM_CACHE_MAX = 10000;
const WELCOME_DM_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours
const _welcomeDmCache = new Map(); // userId -> timestamp

let _welcomeDmCacheCleanupInterval = null;

// Periodic cleanup of expired welcome DM cache entries
export function startWelcomeDmCacheCleanup() {
  if (_welcomeDmCacheCleanupInterval) return;
  _welcomeDmCacheCleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [userId, timestamp] of _welcomeDmCache) {
      if (now - timestamp > WELCOME_DM_CACHE_TTL) {
        _welcomeDmCache.delete(userId);
      }
    }
    // Enforce max size
    if (_welcomeDmCache.size > WELCOME_DM_CACHE_MAX) {
      const entries = [..._welcomeDmCache.entries()].sort((a, b) => a[1] - b[1]);
      const toDelete = entries.slice(0, entries.length - WELCOME_DM_CACHE_MAX);
      for (const [userId] of toDelete) {
        _welcomeDmCache.delete(userId);
      }
    }
  }, 60 * 60 * 1000); // hourly cleanup
}

export function stopWelcomeDmCacheCleanup() {
  if (_welcomeDmCacheCleanupInterval) {
    clearInterval(_welcomeDmCacheCleanupInterval);
    _welcomeDmCacheCleanupInterval = null;
  }
}

// ── Memory Pressure Handler ──────────────────────────────────────────────

export function _onMemoryPressure() {
  const before = process.memoryUsage().rss;
  // Clear LRU caches — entries will be re-fetched from SQLite on next access
  _profileCache.clear();
  _guildCache.clear();
  // Trim welcome DM cache to half max
  if (_welcomeDmCache.size > WELCOME_DM_CACHE_MAX / 2) {
    const entries = [..._welcomeDmCache.entries()].sort((a, b) => a[1] - b[1]);
    const toDelete = entries.slice(0, entries.length - WELCOME_DM_CACHE_MAX / 2);
    for (const [userId] of toDelete) _welcomeDmCache.delete(userId);
  }
  const after = process.memoryUsage().rss;
  const freedMB = Math.round((before - after) / 1024 / 1024);
  if (freedMB > 0) {
    console.log(`[ProfileDb] Memory pressure handler cleared caches, freed ${freedMB} MB RSS`);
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

let _welcomeDmCacheStarted = false;
if (!_welcomeDmCacheStarted) {
  _welcomeDmCacheStarted = true;
  startWelcomeDmCacheCleanup();
}

// Default Database Profile Structure
export function getDefaultProfile(userId) {
  return {
    user_id: userId,
    username: "",
    game_username: "",
    game_username_dm_sent: false,
    game_username_dm_sent_at: 0,
    bio: "",                // Short personal quote shown on nameplate
    sect: "None",
    partners: [],           // Array of user IDs
    disciples: [],          // Array of user IDs
    loadout: {
      primary: "Strategic Sword",
      secondary: "None"
    },
    inner_ways: {
      slot_1: { name: "None", tier: "T0", type: "Universal" },
      slot_2: { name: "None", tier: "T0", type: "Universal" },
      slot_3: { name: "None", tier: "T0", type: "Universal" },
      slot_4: { name: "None", tier: "T0", type: "Universal" }
    },
    leave_status: {
      on_leave: false,
      return_date: "",
      reason: ""
    },
    active_member_thread_id: "",
    active_member_message_id: "",
    active_member_thread_ids: {},
    active_member_message_ids: {},
    vacation: {
      on_vacation: false,
      start_date: "",
      end_date: "",
      duration_raw: "",
      reason: "",
      is_private: false,
      dm_stage: 0,
      next_dm_time: "",
      last_prompt_message_id: "",
      channel_message_id: "",
      channel_message_ids: {}
    },
    vacation_history: []    // Last 3 vacation records
  };
}

// Deep clone helper to prevent direct cache modification side-effects
function clone(obj) {
  return obj ? JSON.parse(JSON.stringify(obj)) : null;
}

// Shared default-profile check used by both saveProfile and migration
function isProfileDefault(profile) {
  const hasActiveThreadIds = profile.active_member_thread_ids && Object.values(profile.active_member_thread_ids).some(v => v && v.trim() !== '');
  const hasActiveMessageIds = profile.active_member_message_ids && Object.values(profile.active_member_message_ids).some(v => v && v.trim() !== '');
  const hasVacationChannelMsgIds = profile.vacation?.channel_message_ids && Object.values(profile.vacation.channel_message_ids).some(v => v && v.trim() !== '');

  return (!profile.game_username || profile.game_username.trim() === "") &&
    (!profile.bio || profile.bio.trim() === "") &&
    profile.sect === "None" &&
    (!profile.partners || profile.partners.length === 0) &&
    (!profile.disciples || profile.disciples.length === 0) &&
    profile.loadout?.primary === "Strategic Sword" &&
    profile.loadout?.secondary === "None" &&
    (!profile.inner_ways || (
      (profile.inner_ways.slot_1?.name === "None" || !profile.inner_ways.slot_1) &&
      (profile.inner_ways.slot_2?.name === "None" || !profile.inner_ways.slot_2) &&
      (profile.inner_ways.slot_3?.name === "None" || !profile.inner_ways.slot_3) &&
      (profile.inner_ways.slot_4?.name === "None" || !profile.inner_ways.slot_4)
    )) &&
    profile.leave_status?.on_leave === false &&
    (!profile.last_message_id || profile.last_message_id.trim() === "") &&
    (!profile.last_channel_id || profile.last_channel_id.trim() === "") &&
    profile.game_username_dm_sent === false &&
    (!profile.game_username_dm_sent_at || profile.game_username_dm_sent_at === 0) &&
    (!profile.active_member_thread_id || profile.active_member_thread_id.trim() === "") &&
    (!profile.active_member_message_id || profile.active_member_message_id.trim() === "") &&
    !hasActiveThreadIds &&
    !hasActiveMessageIds &&
    profile.vacation?.on_vacation === false &&
    (!profile.vacation?.channel_message_id || profile.vacation.channel_message_id.trim() === "") &&
    !hasVacationChannelMsgIds &&
    (!profile.vacation_history || profile.vacation_history.length === 0);
}

// One-time transactional JSON-to-SQLite database migration
let _initialized = false;
function initDb() {
  if (_initialized) return;
  _initialized = true;

  // Run migration if legacy file exists
  if (fs.existsSync(LEGACY_DB_PATH)) {
    console.log("📦 [Migration] Legacy data.json found. Migrating to SQLite...");
    try {
      const data = JSON.parse(fs.readFileSync(LEGACY_DB_PATH, 'utf-8'));

      const insertProfile = db.prepare(`
        INSERT OR REPLACE INTO profiles (user_id, username, profile_data, updated_at)
        VALUES (?, ?, ?, ?)
      `);
      const insertGuild = db.prepare(`
        INSERT OR REPLACE INTO guild_config (guild_id, config_data, updated_at)
        VALUES (?, ?, ?)
      `);
      const insertDm = db.prepare(`
        INSERT OR REPLACE INTO welcome_dm_sent (user_id, timestamp)
        VALUES (?, ?)
      `);

      const transaction = db.transaction(() => {
        // Migrate profiles
        if (data.profiles) {
          for (const [userId, profile] of Object.entries(data.profiles)) {
            // Clean up default profiles during migration as well
            const isDefault = (!profile.game_username || profile.game_username.trim() === "") &&
              (!profile.bio || profile.bio.trim() === "") &&
              profile.sect === "None" &&
              (!profile.partners || profile.partners.length === 0) &&
              (!profile.disciples || profile.disciples.length === 0) &&
              profile.loadout?.primary === "Strategic Sword" &&
              profile.loadout?.secondary === "None" &&
              (!profile.inner_ways || (
                (profile.inner_ways.slot_1?.name === "None" || !profile.inner_ways.slot_1) &&
                (profile.inner_ways.slot_2?.name === "None" || !profile.inner_ways.slot_2) &&
                (profile.inner_ways.slot_3?.name === "None" || !profile.inner_ways.slot_3) &&
                (profile.inner_ways.slot_4?.name === "None" || !profile.inner_ways.slot_4)
              )) &&
              profile.leave_status?.on_leave === false;

            if (!isDefault) {
              insertProfile.run(userId, profile.username || 'unknown', JSON.stringify(profile), Date.now());
            }
          }
        }
        // Migrate guilds
        if (data.guilds) {
          for (const [guildId, config] of Object.entries(data.guilds)) {
            insertGuild.run(guildId, JSON.stringify(config), Date.now());
          }
        }
        // Migrate welcome DMs
        if (data.welcome_dm_sent) {
          for (const userId of Object.keys(data.welcome_dm_sent)) {
            insertDm.run(userId, Date.now());
          }
        }
      });

      transaction();
      console.log("✅ [Migration] Legacy data migrated successfully!");

      // Rename legacy files to preserve backups safely
      const timestamp = Date.now();
      fs.renameSync(LEGACY_DB_PATH, LEGACY_DB_PATH + `.migrated.${timestamp}`);
      const legacyBak = LEGACY_DB_PATH + '.bak';
      if (fs.existsSync(legacyBak)) {
        fs.renameSync(legacyBak, legacyBak + `.migrated.${timestamp}`);
      }
      console.log(`✅ [Migration] Legacy files renamed to preserve backups (*.migrated.${timestamp}).`);
    } catch (err) {
      console.error("❌ [Migration Error] Failed to migrate JSON database:", err.message);
    }
  }

  // Pre-warm the caches to reduce SQLite reads for frequent flags/configs
  try {
    // 1. Pre-warm Welcome DM sent Set
    const welcomeDms = db.prepare('SELECT user_id FROM welcome_dm_sent').all();
    for (const row of welcomeDms) {
      _welcomeDmCache.set(row.user_id, row.timestamp);
    }

    // 2. Pre-warm Guild configurations Map
    const guildConfigs = db.prepare('SELECT guild_id, config_data FROM guild_config').all();
    for (const row of guildConfigs) {
      try {
        _guildCache.set(row.guild_id, JSON.parse(row.config_data));
      } catch (e) {}
    }
  } catch (err) {
    console.error("❌ [Pre-warm Error] Failed to warm cache from SQLite:", err.message);
  }
}

// ── Profile Operations ───────────────────────────────────────────────────────

export function getProfile(userId) {
  initDb();
  if (_profileCache.has(userId)) {
    return clone(_profileCache.get(userId));
  }

  const stmt = db.prepare('SELECT profile_data FROM profiles WHERE user_id = ?');
  const row = stmt.get(userId);
  if (row) {
    try {
      const profile = JSON.parse(row.profile_data);
      _profileCache.set(userId, profile);
      return clone(profile);
    } catch (e) {
      console.error(`Failed to parse profile data for user ${userId}:`, e.message);
    }
  }

  return getDefaultProfile(userId);
}

export function hasProfile(userId) {
  initDb();
  if (_profileCache.has(userId)) {
    const cached = _profileCache.get(userId);
    return !!(cached && cached.game_username && cached.game_username.trim() !== '');
  }
  const stmt = db.prepare(`
    SELECT json_extract(profile_data, '$.game_username') as game_username 
    FROM profiles 
    WHERE user_id = ?
  `);
  const row = stmt.get(userId);
  return !!(row && row.game_username && row.game_username.trim() !== '');
}

export function getAllProfiles() {
  initDb();
  const stmt = db.prepare('SELECT user_id, profile_data FROM profiles');
  const rows = stmt.all();
  const profiles = {};

  for (const row of rows) {
    try {
      const profile = JSON.parse(row.profile_data);
      profiles[row.user_id] = profile;
      _profileCache.set(row.user_id, profile); // keep cache warm
    } catch (e) {
      console.warn(`[DB] Failed to parse profile for user ${row.user_id}:`, e.message);
    }
  }
  return profiles;
}

export function getAllIgns() {
  initDb();
  const stmt = db.prepare(`
    SELECT user_id, json_extract(profile_data, '$.game_username') as game_username 
    FROM profiles 
    WHERE game_username IS NOT NULL AND game_username != ''
  `);
  return stmt.all();
}

export function getBasicMetadataList() {
  initDb();
  const stmt = db.prepare(`
    SELECT user_id, username, json_extract(profile_data, '$.game_username') as game_username 
    FROM profiles 
    WHERE game_username IS NOT NULL AND game_username != ''
  `);
  return stmt.all();
}

export function getIgnsByQuery(queryStr, limit = 25) {
  initDb();
  const cleanQuery = queryStr.replace(/\s+/g, '').toLowerCase();
  
  if (!cleanQuery) {
    const stmt = db.prepare(`
      SELECT user_id, json_extract(profile_data, '$.game_username') as game_username 
      FROM profiles 
      WHERE game_username IS NOT NULL AND game_username != ''
      LIMIT ?
    `);
    return stmt.all(limit);
  }

  const stmt = db.prepare(`
    SELECT user_id, json_extract(profile_data, '$.game_username') as game_username 
    FROM profiles 
    WHERE game_username IS NOT NULL AND game_username != ''
      AND lower(replace(json_extract(profile_data, '$.game_username'), ' ', '')) LIKE ?
    LIMIT ?
  `);
  return stmt.all(`%${cleanQuery}%`, limit);
}

const PROTO_BLOCKLIST = new Set(['__proto__', 'constructor', 'prototype']);

function deepMerge(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (PROTO_BLOCKLIST.has(key)) continue;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) {
        target[key] = {};
      }
      deepMerge(target[key], value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

export function saveProfile(userId, profileData, username) {
  initDb();
  return db.transaction(() => {
    // Fetch directly from the SQLite database, bypassing the in-memory LRU cache to prevent stale cache merges in multi-instance setups
    let existing = null;
    const row = db.prepare('SELECT profile_data FROM profiles WHERE user_id = ?').get(userId);
    if (row) {
      try {
        existing = JSON.parse(row.profile_data);
      } catch (e) {
        console.error(`Failed to parse profile data during save for user ${userId}:`, e.message);
      }
    }
    if (!existing) {
      existing = getDefaultProfile(userId);
    }
    const defaults = getDefaultProfile(userId);

    const base = deepMerge(deepMerge(defaults, existing), profileData);

    if (username) {
      base.username = username;
    }

    // Check if profile is default. If it becomes default, delete it to keep database clean.
    const isDefault = isProfileDefault(base);

    if (isDefault) {
      const stmt = db.prepare('DELETE FROM profiles WHERE user_id = ?');
      stmt.run(userId);
      _profileCache.delete(userId);
    } else {
      const stmt = db.prepare(`
        INSERT INTO profiles (user_id, username, profile_data, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          username = excluded.username,
          profile_data = excluded.profile_data,
          updated_at = excluded.updated_at
      `);
      stmt.run(userId, base.username || 'unknown', JSON.stringify(base), Date.now());
      _profileCache.set(userId, base);

      // Keep flat discord_users cache in sync
      import('./eventsDb.js').then(({ upsertDiscordUser }) => {
        upsertDiscordUser(userId, base.username || '', base.game_username || '');
      }).catch(() => {});
    }

    return base;
  })();
}

export function buildVacationHistoryEntry(profile) {
  const v = profile.vacation || {};
  const entry = {
    start: v.start_date || new Date().toISOString(),
    end: new Date().toISOString(),
    duration_raw: v.duration_raw || 'Unknown',
    reason: v.reason || ''
  };
  const existing = Array.isArray(profile.vacation_history) ? profile.vacation_history : [];
  return [entry, ...existing].slice(0, 3);
}

export function clearVacationStatus(userId, username, isAdminCleared = false) {
  const profile = getProfile(userId);
  const v = profile.vacation || {};
  const entry = {
    start: v.start_date || new Date().toISOString(),
    end: new Date().toISOString(),
    duration_raw: v.duration_raw || 'Unknown',
    reason: v.reason || '',
    ...(isAdminCleared ? { cleared_by_admin: true } : {})
  };
  const existing = Array.isArray(profile.vacation_history) ? profile.vacation_history : [];
  const updatedHistory = [entry, ...existing].slice(0, 3);

  return saveProfile(userId, {
    leave_status: {
      on_leave: false,
      return_date: '',
      reason: ''
    },
    vacation: {
      on_vacation: false,
      start_date: '',
      end_date: '',
      duration_raw: '',
      reason: '',
      is_private: false,
      dm_stage: 0,
      next_dm_time: '',
      last_prompt_message_id: '',
      channel_message_id: v.channel_message_id || '',
      channel_message_ids: v.channel_message_ids || {}
    },
    vacation_history: updatedHistory
  }, username);
}

// ── Guild Config Operations ──────────────────────────────────────────────────

export function getGuildConfig(guildId) {
  initDb();
  if (_guildCache.has(guildId)) {
    return clone(_guildCache.get(guildId));
  }

  const stmt = db.prepare('SELECT config_data FROM guild_config WHERE guild_id = ?');
  const row = stmt.get(guildId);
  if (row) {
    try {
      const config = JSON.parse(row.config_data);
      _guildCache.set(guildId, config);
      return clone(config);
    } catch (e) {}
  }

  const defaultConfig = {
    guild_id: guildId,
    leave_channel_id: ""
  };
  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO guild_config (guild_id, config_data, updated_at)
    VALUES (?, ?, ?)
  `);
  insertStmt.run(guildId, JSON.stringify(defaultConfig), Date.now());
  _guildCache.set(guildId, defaultConfig);
  return clone(defaultConfig);
}

export function saveGuildConfig(guildId, configData) {
  initDb();
  return db.transaction(() => {
    const existing = getGuildConfig(guildId);
    const base = { ...existing, ...configData };

    const stmt = db.prepare(`
      INSERT INTO guild_config (guild_id, config_data, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        config_data = excluded.config_data,
        updated_at = excluded.updated_at
    `);
    stmt.run(guildId, JSON.stringify(base), Date.now());
    _guildCache.set(guildId, base);
    return base;
  })();
}

// ── Welcome DM Tracking Operations ───────────────────────────────────────────

export function hasDmBeenSent(userId) {
  initDb();
  if (_welcomeDmCache.has(userId)) return true;
  
  const stmt = db.prepare('SELECT 1 FROM welcome_dm_sent WHERE user_id = ?');
  if (stmt.get(userId)) {
    _welcomeDmCache.set(userId, Date.now());
    return true;
  }
  return false;
}

export function markDmSent(userId) {
  initDb();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO welcome_dm_sent (user_id, timestamp)
    VALUES (?, ?)
  `);
  stmt.run(userId, Date.now());
  _welcomeDmCache.set(userId, Date.now());
}

export function markMembersAsSentBulk(userIds) {
  initDb();

  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO welcome_dm_sent (user_id, timestamp)
        VALUES (?, ?)
      `);

      const transaction = db.transaction((ids) => {
        const now = Date.now();
        for (const id of ids) {
          stmt.run(id, now);
        }
      });

      transaction(userIds);
      const now = Date.now();
      for (const id of userIds) {
        _welcomeDmCache.set(id, now);
      }
      return;
    } catch (err) {
      lastError = err;
      if (err.message.includes('InvalidParserState')) {
        console.warn(`[DB] markMembersAsSentBulk parser not ready (attempt ${attempt + 1}/3), retrying...`);
        continue;
      }
      throw err;
    }
  }
  console.error('[DB] markMembersAsSentBulk failed after 3 attempts:', lastError.message);
}

export function getPendingDmUserIds(allMemberIds) {
  initDb();
  const pending = [];
  const stmt = db.prepare('SELECT 1 FROM welcome_dm_sent WHERE user_id = ?');
  for (const id of allMemberIds) {
    if (!_welcomeDmCache.has(id)) {
      if (stmt.get(id)) {
        _welcomeDmCache.set(id, Date.now());
      } else {
        pending.push(id);
      }
    }
  }
  return pending;
}

// ── Synchronize Player Profiles & Paths ──────────────────────────────────────

export async function syncPlayerProfilesAndPaths() {
  initDb();
  const profilesDir = path.join(__dirname, 'profiles');
  try {
    await fs.promises.access(profilesDir);
  } catch {
    await fs.promises.mkdir(profilesDir, { recursive: true });
  }

  // Clean old profile files in profiles directory first to keep it fully in sync
  try {
    const files = await fs.promises.readdir(profilesDir);
    for (const file of files) {
      if (file.endsWith('.json')) {
        const userId = file.replace('.json', '');
        // Check if profile exists in SQLite, if not delete the file
        const stmt = db.prepare('SELECT 1 FROM profiles WHERE user_id = ?');
        if (!stmt.get(userId)) {
          await fs.promises.unlink(path.join(profilesDir, file));
          console.log(`🧹 Deleted orphaned profile file: ${file}`);
        }
      }
    }
  } catch (err) {
    console.warn("Failed to cleanup orphaned profiles:", err.message);
  }

  const pathsIndex = { players: {} };
  const stmt = db.prepare('SELECT user_id, profile_data FROM profiles');
  const rows = stmt.all();

  for (const row of rows) {
    try {
      const profile = JSON.parse(row.profile_data);
      if (profile.game_username || (profile.sect && profile.sect !== "None")) {
        const memoryFacts = getUserMemory(row.user_id);
        const fullProfile = {
          ...profile,
          memory_facts: memoryFacts || ""
        };

        const filename = `${row.user_id}.json`;
        const filePath = path.join(profilesDir, filename);
        
        // Optimize: Only write if file doesn't exist or content has changed
        const newContent = JSON.stringify(fullProfile, null, 2);
        let shouldWrite = true;
        try {
          const existingContent = await fs.promises.readFile(filePath, 'utf-8');
          if (existingContent === newContent) {
            shouldWrite = false;
          }
        } catch (e) {
          // File does not exist or cannot be read, so write it
        }
        
        if (shouldWrite) {
          await fs.promises.writeFile(filePath, newContent, 'utf-8');
        }

        pathsIndex.players[row.user_id] = {
          username: profile.username || "unknown",
          game_username: profile.game_username || "None",
          sect: profile.sect || "None",
          path: `src/database/profiles/${filename}`
        };
      }
    } catch (e) {
      console.error(`Error syncing player profile ${row.user_id}:`, e.message);
    }
  }

  const indexPath = path.join(__dirname, 'player_paths.json');
  const newIndexContent = JSON.stringify(pathsIndex, null, 2);
  let shouldWriteIndex = true;
  try {
    const existingIndexContent = await fs.promises.readFile(indexPath, 'utf-8');
    if (existingIndexContent === newIndexContent) {
      shouldWriteIndex = false;
    }
  } catch (e) {
    // File does not exist, so write it
  }
  
  if (shouldWriteIndex) {
    await fs.promises.writeFile(indexPath, newIndexContent, 'utf-8');
  }
}

// ── Event Hook: Keep profiles fully in sync with user memory changes ─────────
// NOTE: Automatic filesystem sync on every memory update has been removed to prevent
// O(N) disk I/O blocking the event loop. Use syncPlayerProfilesAndPaths() manually
// for admin/diagnostic purposes if needed.
registerMemoryChangeCallback((_userId) => {
  // no-op: filesystem sync disabled; SQLite is the single source of truth
});

// ── Relationship Cleanup ──────────────────────────────────────────────────────

/**
 * Removes a leaving user ID from the `partners` and `disciples` arrays of all
 * other profiles in a single SQL pass, replacing the O(N) JavaScript loop.
 * Only rows that actually contain the ID are updated.
 */
export function removeUserFromRelationships(leavingUserId) {
  initDb();
  const rows = db.prepare(`
    SELECT DISTINCT p.user_id, p.profile_data FROM profiles p
    WHERE EXISTS (SELECT 1 FROM json_each(p.profile_data, '$.partners') WHERE value = ?)
       OR EXISTS (SELECT 1 FROM json_each(p.profile_data, '$.disciples') WHERE value = ?)
  `).all(leavingUserId, leavingUserId);
  const update = db.prepare(`
    UPDATE profiles SET profile_data = ?, updated_at = ? WHERE user_id = ?
  `);

  const transaction = db.transaction(() => {
    for (const row of rows) {
      if (row.user_id === leavingUserId) continue;
      let profile;
      try { profile = JSON.parse(row.profile_data); } catch { continue; }

      const hadPartner   = (profile.partners || []).includes(leavingUserId);
      const hadDisciple  = (profile.disciples || []).includes(leavingUserId);
      if (!hadPartner && !hadDisciple) continue;

      if (hadPartner)  profile.partners  = profile.partners.filter(id => id !== leavingUserId);
      if (hadDisciple) profile.disciples = profile.disciples.filter(id => id !== leavingUserId);

      update.run(JSON.stringify(profile), Date.now(), row.user_id);
      // Invalidate cache so next read gets the updated version
      _profileCache.delete(row.user_id);
      console.log(`🔗 Removed ${leavingUserId} from relationships of ${profile.username || row.user_id}`);
    }
  });

  transaction();
}

// ── Guild Approval Operations ───────────────────────────────────────────────

export function getGuildApproval(guildId) {
  initDb();
  const stmt = db.prepare('SELECT guild_name, status, approved_by, modules, updated_at FROM guild_approval WHERE guild_id = ?');
  const row = stmt.get(guildId);
  if (row) {
    try {
      return {
        guild_id: guildId,
        guild_name: row.guild_name,
        status: row.status,
        approved_by: row.approved_by,
        modules: JSON.parse(row.modules),
        updated_at: row.updated_at
      };
    } catch (e) {}
  }
  return {
    guild_id: guildId,
    guild_name: 'Unknown Server',
    status: 'unknown',
    approved_by: null,
    modules: { game: true, nameplate: true, ai: true },
    updated_at: 0
  };
}

export function saveGuildApproval(guildId, guildName, status, approvedBy, modules) {
  initDb();
  return db.transaction(() => {
    const modulesStr = JSON.stringify(modules || { game: true, nameplate: true, ai: true });
    const stmt = db.prepare(`
      INSERT INTO guild_approval (guild_id, guild_name, status, approved_by, modules, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        guild_name = excluded.guild_name,
        status = excluded.status,
        approved_by = excluded.approved_by,
        modules = excluded.modules,
        updated_at = excluded.updated_at
    `);
    stmt.run(guildId, guildName, status, approvedBy || null, modulesStr, Date.now());
    return { guild_id: guildId, guild_name: guildName, status, approved_by: approvedBy, modules };
  })();
}

export function getAllGuildApprovals() {
  initDb();
  const stmt = db.prepare('SELECT guild_id, guild_name, status, approved_by, modules, updated_at FROM guild_approval');
  const rows = stmt.all();
  return rows.map(row => {
    try {
      return {
        guild_id: row.guild_id,
        guild_name: row.guild_name,
        status: row.status,
        approved_by: row.approved_by,
        modules: JSON.parse(row.modules),
        updated_at: row.updated_at
      };
    } catch (e) {
      return null;
    }
  }).filter(Boolean);
}

export function getGuildApprovalStats() {
  initDb();
  const rows = getAllGuildApprovals();
  let total = rows.length;
  let approved = 0;
  let pending = 0;
  let blocked = 0;
  for (const r of rows) {
    if (r.status === 'approved') approved++;
    else if (r.status === 'pending') pending++;
    else if (r.status === 'blocked') blocked++;
  }
  return { total, approved, pending, blocked };
}

export { getLastKeyPromptTime, markKeyPromptSent, getLastGuildKeyPromptTime, markGuildKeyPromptSent } from './memoryDb.js';

export function clearDbCaches() {
  _profileCache.clear();
  _guildCache.clear();
  _welcomeDmCache.clear();
  console.log("🧹 [Database Cache] In-memory caches cleared successfully.");
}

export function getSectMemberCount(memberIds, sectName) {
  if (!memberIds || memberIds.length === 0 || !sectName || sectName === 'None') return 0;
  initDb();
  const placeholders = memberIds.map(() => '?').join(',');
  const stmt = db.prepare(`
    SELECT COUNT(*) as count 
    FROM profiles 
    WHERE json_extract(profile_data, '$.sect') = ? 
      AND user_id IN (${placeholders})
  `);
  const row = stmt.get(sectName, ...memberIds);
  return row ? row.count : 0;
}

export function getProfilesForUsers(userIds) {
  if (!userIds || userIds.length === 0) return {};
  initDb();
  const placeholders = userIds.map(() => '?').join(',');
  const stmt = db.prepare(`SELECT user_id, profile_data FROM profiles WHERE user_id IN (${placeholders})`);
  const rows = stmt.all(...userIds);
  const profiles = {};
  for (const row of rows) {
    try {
      profiles[row.user_id] = JSON.parse(row.profile_data);
    } catch (e) {}
  }
  return profiles;
}

export function getVacationProfiles() {
  initDb();
  const stmt = db.prepare(`
    SELECT user_id, profile_data FROM profiles 
    WHERE json_extract(profile_data, '$.vacation.on_vacation') = 1
       OR json_extract(profile_data, '$.vacation.channel_message_id') IS NOT NULL
       OR json_extract(profile_data, '$.vacation.channel_message_ids') IS NOT NULL
  `);
  const rows = stmt.all();
  const profiles = {};
  for (const row of rows) {
    try {
      profiles[row.user_id] = JSON.parse(row.profile_data);
    } catch (e) {}
  }
  return profiles;
}

export function getStatsData() {
  initDb();
  const stmt = db.prepare(`
    SELECT 
      json_extract(profile_data, '$.sect') as sect,
      json_extract(profile_data, '$.loadout.primary') as primary_weapon,
      json_extract(profile_data, '$.loadout.secondary') as secondary_weapon
    FROM profiles
  `);
  return stmt.all();
}

export function getProfilesWithoutIgn() {
  initDb();
  const stmt = db.prepare(`
    SELECT user_id, profile_data FROM profiles
    WHERE json_extract(profile_data, '$.game_username') IS NULL
       OR json_extract(profile_data, '$.game_username') = ''
  `);
  const rows = stmt.all();
  const profiles = {};
  for (const row of rows) {
    try {
      profiles[row.user_id] = JSON.parse(row.profile_data);
    } catch (e) {}
  }
  return profiles;
}

