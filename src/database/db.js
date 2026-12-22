import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db, registerMemoryChangeCallback, triggerAsyncTursoSync } from './memoryDb.js';
import { markTableDirty } from './githubDbSync.js';
import { LRUCache } from 'lru-cache';
import resourceManager from '../utils/resourceManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LEGACY_DB_PATH = path.join(__dirname, 'data.json');



const CACHE_OPTIONS = { max: 500, ttl: 1000 * 60 * 10 };
const _profileCache = new LRUCache(CACHE_OPTIONS);
const _guildCache   = new LRUCache(CACHE_OPTIONS);

const WELCOME_DM_CACHE_MAX = 10000;
const WELCOME_DM_CACHE_TTL = 24 * 60 * 60 * 1000;
const _welcomeDmCache = new Map();

let _welcomeDmCacheCleanupInterval = null;


export function startWelcomeDmCacheCleanup() {
  if (_welcomeDmCacheCleanupInterval) return;
  _welcomeDmCacheCleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [userId, timestamp] of _welcomeDmCache) {
      if (now - timestamp > WELCOME_DM_CACHE_TTL) {
        _welcomeDmCache.delete(userId);
      }
    }

    if (_welcomeDmCache.size > WELCOME_DM_CACHE_MAX) {
      const entries = [..._welcomeDmCache.entries()].sort((a, b) => a[1] - b[1]);
      const toDelete = entries.slice(0, entries.length - WELCOME_DM_CACHE_MAX);
      for (const [userId] of toDelete) {
        _welcomeDmCache.delete(userId);
      }
    }
  }, 60 * 60 * 1000);
}

export function stopWelcomeDmCacheCleanup() {
  if (_welcomeDmCacheCleanupInterval) {
    clearInterval(_welcomeDmCacheCleanupInterval);
    _welcomeDmCacheCleanupInterval = null;
  }
}



export function _onMemoryPressure() {
  const before = process.memoryUsage().rss;

  _profileCache.clear();
  _guildCache.clear();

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


export function getDefaultProfile(userId) {
  return {
    user_id: userId,
    username: "",
    game_username: "",
    game_uid: "",
    game_username_dm_sent: false,
    game_username_dm_sent_at: 0,
    bio: "",
    sect: "None",
    partners: [],
    disciples: [],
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
    vacation_history: []
  };
}


function clone(obj) {
  return obj ? JSON.parse(JSON.stringify(obj)) : null;
}


function isProfileDefault(profile) {
  const hasActiveThreadIds = profile.active_member_thread_ids && Object.values(profile.active_member_thread_ids).some(v => v && v.trim() !== '');
  const hasActiveMessageIds = profile.active_member_message_ids && Object.values(profile.active_member_message_ids).some(v => v && v.trim() !== '');
  const hasVacationChannelMsgIds = profile.vacation?.channel_message_ids && Object.values(profile.vacation.channel_message_ids).some(v => v && v.trim() !== '');

  return (!profile.game_username || profile.game_username.trim() === "") &&
    (!profile.game_uid || profile.game_uid.trim() === "") &&
    (!profile.bio || profile.bio.trim() === "") &&
    (!profile.avatar_source || profile.avatar_source === "auto") &&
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


let _initialized = false;
function initDb() {
  if (_initialized) return;
  _initialized = true;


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

        if (data.profiles) {
          for (const [userId, profile] of Object.entries(data.profiles)) {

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

        if (data.guilds) {
          for (const [guildId, config] of Object.entries(data.guilds)) {
            insertGuild.run(guildId, JSON.stringify(config), Date.now());
          }
        }

        if (data.welcome_dm_sent) {
          for (const userId of Object.keys(data.welcome_dm_sent)) {
            insertDm.run(userId, Date.now());
          }
        }
      });

      transaction();
      markTableDirty('profiles');
      markTableDirty('guild_config');
      markTableDirty('welcome_dm_sent');
      triggerAsyncTursoSync();
      console.log("✅ [Migration] Legacy data migrated successfully!");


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


  try {

    const welcomeDms = db.prepare('SELECT user_id, timestamp FROM welcome_dm_sent').all();
    for (const row of welcomeDms) {
      _welcomeDmCache.set(row.user_id, row.timestamp || Date.now());
    }


    const guildConfigs = db.prepare('SELECT guild_id, config_data FROM guild_config').all();
    for (const row of guildConfigs) {
      try {
        _guildCache.set(row.guild_id, JSON.parse(row.config_data));
      } catch {}
    }
  } catch (err) {
    console.error("❌ [Pre-warm Error] Failed to warm cache from SQLite:", err.message);
  }
}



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
      _profileCache.set(row.user_id, profile);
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
    SELECT user_id, username, json_extract(profile_data, '$.game_username') as game_username, json_extract(profile_data, '$.game_uid') as game_uid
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

/**
 * Canonical key for in-game-name uniqueness: NFKC, case-folded, with spaces
 * and common separators removed so "Volt-Z", "volt z" and "ＶＯＬＴ_Ｚ" collide.
 * CJK characters are kept as-is.
 */
export function ignKey(ign) {
  return String(ign ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_\-.·'’`]+/g, '');
}

function listIgnUidRows() {
  initDb();
  return db.prepare(`
    SELECT user_id, json_extract(profile_data, '$.game_username') AS game_username,
           json_extract(profile_data, '$.game_uid') AS game_uid
    FROM profiles
    WHERE (game_username IS NOT NULL AND game_username != '') OR (game_uid IS NOT NULL AND game_uid != '')
  `).all();
}

/** Returns the user_id that already owns this IGN (by canonical key), or null. */
export function findIgnOwner(ign, excludeUserId = null) {
  const key = ignKey(ign);
  if (!key) return null;
  for (const row of listIgnUidRows()) {
    if (excludeUserId && String(row.user_id) === String(excludeUserId)) continue;
    if (row.game_username && ignKey(row.game_username) === key) return row.user_id;
  }
  return null;
}

/** Returns the user_id that already owns this 10-digit game UID, or null. */
export function findUidOwner(uid, excludeUserId = null) {
  const digits = String(uid ?? '').replace(/[^0-9]/g, '');
  if (!digits) return null;
  for (const row of listIgnUidRows()) {
    if (excludeUserId && String(row.user_id) === String(excludeUserId)) continue;
    if (row.game_uid && String(row.game_uid).replace(/[^0-9]/g, '') === digits) return row.user_id;
  }
  return null;
}

export function saveProfile(userId, profileData, username) {
  initDb();
  let upsertPayload = null;
  const result = db.transaction(() => {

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

    // IGN and UID are unique project-wide. Only enforced when the value
    // actually changes, so pre-existing duplicates never block unrelated saves.
    const incomingIgn = (typeof profileData?.game_username === 'string' || typeof profileData?.game_username === 'number')
      ? String(profileData.game_username).trim()
      : '';
    if (incomingIgn
      && ignKey(incomingIgn) !== ignKey(existing.game_username)
      && findIgnOwner(incomingIgn, userId)) {
      throw Object.assign(new Error('That in-game name is already registered by another player.'), { code: 'IGN_TAKEN' });
    }
    const incomingUid = (typeof profileData?.game_uid === 'string' || typeof profileData?.game_uid === 'number')
      ? String(profileData.game_uid).trim()
      : '';
    if (incomingUid
      && incomingUid.replace(/\D/g, '') !== String(existing.game_uid || '').replace(/\D/g, '')
      && findUidOwner(incomingUid, userId)) {
      throw Object.assign(new Error('That in-game UID is already registered by another player.'), { code: 'UID_TAKEN' });
    }

    if (username) {
      base.username = username;
    }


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
      upsertPayload = [userId, base.username || '', base.game_username || '', base.game_uid || ''];
    }

    return base;
  })();
  if (upsertPayload) {
    import('./eventsDb.js').then(({ upsertDiscordUser }) => {
      upsertDiscordUser(...upsertPayload);
    }).catch(() => {});
  }
  markTableDirty('profiles');
  triggerAsyncTursoSync();
  return result;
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
    } catch {}
  }

  const defaultConfig = {
    guild_id: guildId,
    leave_channel_id: ""
  };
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
    markTableDirty('guild_config');
    triggerAsyncTursoSync();
    return base;
  })();
}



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
  const info = stmt.run(userId, Date.now());
  if (info?.changes > 0) markTableDirty('welcome_dm_sent');
  _welcomeDmCache.set(userId, Date.now());
  triggerAsyncTursoSync();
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
      markTableDirty('welcome_dm_sent');
      const now = Date.now();
      for (const id of userIds) {
        _welcomeDmCache.set(id, now);
      }
      triggerAsyncTursoSync();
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



export async function syncPlayerProfilesAndPaths() {
  initDb();
  const profilesDir = path.join(__dirname, 'profiles');
  try {
    await fs.promises.access(profilesDir);
  } catch {
    await fs.promises.mkdir(profilesDir, { recursive: true });
  }


  try {
    const files = await fs.promises.readdir(profilesDir);
    const existsStmt = db.prepare('SELECT 1 FROM profiles WHERE user_id = ?');
    for (const file of files) {
      if (file.endsWith('.json')) {
        const userId = file.replace('.json', '');

        if (!existsStmt.get(userId)) {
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



  const memoriesByUser = new Map();
  try {
    for (const m of db.prepare('SELECT user_id, facts FROM user_memories').all()) {
      memoriesByUser.set(m.user_id, m.facts);
    }
  } catch (memErr) {
    console.warn('[ProfileSync] Batch memory fetch failed, exporting profiles without memory facts:', memErr.message);
  }

  for (const row of rows) {
    try {
      const profile = JSON.parse(row.profile_data);
      if (profile.game_username || (profile.sect && profile.sect !== "None")) {
        const memoryFacts = memoriesByUser.get(row.user_id) || "";
        const fullProfile = {
          ...profile,
          memory_facts: memoryFacts || ""
        };

        const filename = `${row.user_id}.json`;
        const filePath = path.join(profilesDir, filename);


        const newContent = JSON.stringify(fullProfile, null, 2);
        let shouldWrite = true;
        try {
          const existingContent = await fs.promises.readFile(filePath, 'utf-8');
          if (existingContent === newContent) {
            shouldWrite = false;
          }
        } catch (e) {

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

  }

  if (shouldWriteIndex) {
    await fs.promises.writeFile(indexPath, newIndexContent, 'utf-8');
  }
}





registerMemoryChangeCallback((_userId) => {

});








export function removeUserFromRelationships(leavingUserId, { leftGuildId = null, sharedUserIds = null, membershipKnown = undefined } = {}) {
  initDb();
  // Keep relationships whenever guild membership cannot be confirmed.
  if (membershipKnown === false) return 0;

  const hasExplicitShared = sharedUserIds != null;
  const knownShared = new Set(hasExplicitShared ? [...sharedUserIds].map(String) : []);
  let leavingOtherGuilds = null;
  let leavingMembershipKnown = false;
  try {
    const leavingRows = db.prepare(
      "SELECT guild_id FROM guild_memberships WHERE user_id = ? AND status = 'approved'"
    ).all(String(leavingUserId)) || [];
    leavingMembershipKnown = leavingRows.length > 0;
    leavingOtherGuilds = new Set(
      leavingRows
        .map(r => String(r.guild_id))
        .filter(gid => !leftGuildId || gid !== String(leftGuildId))
    );
    if (leavingOtherGuilds.size > 0) {
      const placeholders = [...leavingOtherGuilds].map(() => '?').join(',');
      const peers = db.prepare(
        `SELECT DISTINCT user_id FROM guild_memberships WHERE status = 'approved' AND user_id != ? AND guild_id IN (${placeholders})`
      ).all(String(leavingUserId), ...leavingOtherGuilds) || [];
      for (const peer of peers) knownShared.add(String(peer.user_id));
    }
  } catch {
    if (!hasExplicitShared) return 0;
  }

  if (!hasExplicitShared && !leavingMembershipKnown) return 0;

  const update = db.prepare(`
    UPDATE profiles SET profile_data = ?, updated_at = ? WHERE user_id = ?
  `);

  let removed = 0;
  const transaction = db.transaction(() => {
    const rows = db.prepare(`
      SELECT DISTINCT p.user_id, p.profile_data FROM profiles p
      WHERE EXISTS (SELECT 1 FROM json_each(p.profile_data, '$.partners') WHERE value = ?)
         OR EXISTS (SELECT 1 FROM json_each(p.profile_data, '$.disciples') WHERE value = ?)
    `).all(leavingUserId, leavingUserId);
    for (const row of rows) {
      if (row.user_id === leavingUserId) continue;
      if (knownShared.has(String(row.user_id))) continue;

      if (!hasExplicitShared) {
        // Without a complete client cache, only drop when the other player's guild membership is also known.
        let otherKnown = false;
        try {
          otherKnown = Boolean(db.prepare(
            "SELECT 1 FROM guild_memberships WHERE user_id = ? AND status = 'approved' LIMIT 1"
          ).get(String(row.user_id)));
        } catch {
          continue;
        }
        if (!otherKnown) continue;
      }

      let profile;
      try { profile = JSON.parse(row.profile_data); } catch { continue; }

      const hadPartner   = (profile.partners || []).includes(leavingUserId);
      const hadDisciple  = (profile.disciples || []).includes(leavingUserId);
      if (!hadPartner && !hadDisciple) continue;

      if (hadPartner)  profile.partners  = profile.partners.filter(id => id !== leavingUserId);
      if (hadDisciple) profile.disciples = profile.disciples.filter(id => id !== leavingUserId);

      update.run(JSON.stringify(profile), Date.now(), row.user_id);

      _profileCache.delete(row.user_id);
      removed++;
      console.log(`🔗 Removed ${leavingUserId} from relationships of ${profile.username || row.user_id}`);
    }
  });

  transaction();
  if (removed > 0) {
    markTableDirty('profiles');
    triggerAsyncTursoSync();
  }
  return removed;
}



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
    } catch {}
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
      VALUES (?, ?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        guild_name = excluded.guild_name,
        status = excluded.status,
        approved_by = excluded.approved_by,
        modules = excluded.modules,
        updated_at = excluded.updated_at
    `);
    stmt.run(guildId, guildName, status, approvedBy || null, modulesStr, Date.now());
    markTableDirty('guild_approval');
    triggerAsyncTursoSync();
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
    } catch {}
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
    } catch {}
  }
  return profiles;
}

/** Loadout data for the /stats command, limited to the given users. */
export function getStatsData(userIds = null) {
  initDb();
  const wanted = userIds ? new Set(userIds.map(String)) : null;
  const stmt = db.prepare(`
    SELECT
      user_id,
      json_extract(profile_data, '$.sect') as sect,
      json_extract(profile_data, '$.loadout.primary') as primary_weapon,
      json_extract(profile_data, '$.loadout.secondary') as secondary_weapon
    FROM profiles
  `);
  const rows = stmt.all();
  return wanted ? rows.filter(row => wanted.has(String(row.user_id))) : rows;
}

export function getRegisteredUserIds() {
  initDb();
  return db.prepare('SELECT user_id FROM profiles').all().map(row => String(row.user_id));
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
    } catch {}
  }
  return profiles;
}
