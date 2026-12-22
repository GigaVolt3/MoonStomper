import { LRUCache } from 'lru-cache';
import { memoryRun, memoryAll } from '../database/turso.js';
import { PRESENCE_SCHEMA_SQL } from '../database/schema/features.js';
import { splitSqlStatements } from '../database/schema/runner.js';

const ACTIVE_STATUSES = new Set(['online', 'idle', 'dnd']);
const DEFAULT_TTL_MS = 60 * 60 * 1000;

let presence = new Map();
// In-memory tombstones for recent offline/inactive transitions so isUserActive
// never falls back to a stale DB row after recordPresence(offline).
let offlineAt = new Map();
// Last status persisted to user_presence per user + timestamp of that write.
// Decision: the in-memory map is the live source of truth (isUserActive checks
// it first). user_presence is only read by isUserActive's cross-process/restart
// fallback, so status changes (especially offline) are persisted immediately,
// while unchanged status refreshes updated_at at most once per 30 min per user.
let persistedPresence = new Map();
const PRESENCE_PERSIST_MIN_INTERVAL_MS = 30 * 60 * 1000;
let mirrorQueues = new Map();
let runOverride = null;
let allOverride = null;
let schemaReady = false;




const PRESENCE_MAX = 5000;
const PRESENCE_TTL_MS = 60 * 60 * 1000;
const OFFLINE_AT_MAX = 10000;
const OFFLINE_AT_TTL_MS = 2 * 60 * 60 * 1000;

function prunePresenceMaps(now = Date.now()) {
  for (const [k, v] of presence) {
    if (now - v.at > PRESENCE_TTL_MS) presence.delete(k);
  }
  while (presence.size > PRESENCE_MAX) {
    const oldest = presence.keys().next().value;
    presence.delete(oldest);
  }
  for (const [k, at] of offlineAt) {
    if (now - at > OFFLINE_AT_TTL_MS) offlineAt.delete(k);
  }
  while (offlineAt.size > OFFLINE_AT_MAX) {
    const oldest = offlineAt.keys().next().value;
    offlineAt.delete(oldest);
  }
  for (const [k, v] of persistedPresence) {
    if (now - v.at > 24 * 60 * 60 * 1000) persistedPresence.delete(k);
  }
  while (persistedPresence.size > PRESENCE_MAX) {
    const oldest = persistedPresence.keys().next().value;
    persistedPresence.delete(oldest);
  }
}

setInterval(() => prunePresenceMaps(), 30 * 60 * 1000).unref?.();


export function setPresenceDb(run, all) {
  runOverride = run || null;
  allOverride = all || null;
  schemaReady = false;
}

function dbRun(sql, params) {
  return (runOverride || memoryRun)(sql, params);
}

function dbAll(sql, params) {
  return (allOverride || memoryAll)(sql, params);
}

async function ensureSchema() {
  if (schemaReady) return;
  for (const statement of splitSqlStatements(PRESENCE_SCHEMA_SQL)) {
    await dbRun(statement);
  }
  schemaReady = true;
}

function isActiveStatus(status) {
  return ACTIVE_STATUSES.has(String(status || '').toLowerCase());
}

function mirror(uid, status) {
  const prev = mirrorQueues.get(uid) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      try {
        const now = Date.now();
        const desired = isActiveStatus(status) ? String(status).toLowerCase() : null;
        const last = persistedPresence.get(uid);
        if (last && last.status === desired && now - last.at < PRESENCE_PERSIST_MIN_INTERVAL_MS) {
          return;
        }
        await ensureSchema();
        if (desired) {
          await dbRun(
            `INSERT INTO user_presence (user_id, status, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
            [uid, desired, now]
          );
        } else {
          await dbRun('DELETE FROM user_presence WHERE user_id = ?', [uid]);
        }
        persistedPresence.set(uid, { status: desired, at: now });
      } catch {}
    })
    .finally(() => {
      if (mirrorQueues.get(uid) === next) {
        mirrorQueues.delete(uid);
      }
    });
  mirrorQueues.set(uid, next);
  return next;
}





// The bot does not cache presences (memory), so it keeps only who plays the game.
const GAME_NAME = 'where winds meet';
const playing = new LRUCache({ max: 5000, ttl: 12 * 60 * 60 * 1000 });

export function recordGameActivity(userId, activities) {
  const uid = String(userId || '');
  if (!uid) return;
  if ((activities || []).some(a => a?.name?.toLowerCase() === GAME_NAME)) playing.set(uid, true);
  else playing.delete(uid);
}

export function playingUserIds() {
  return [...playing.keys()];
}

export function recordPresence(userId, status) {
  const uid = String(userId || '');
  if (!uid) return;
  if (isActiveStatus(status)) {
    presence.set(uid, { status: String(status).toLowerCase(), at: Date.now() });
    offlineAt.delete(uid);
  } else {
    presence.delete(uid);
    offlineAt.delete(uid);
    offlineAt.set(uid, Date.now());
  }
  mirror(uid, status).catch(() => {});
}






export const MESSAGE_ACTIVITY_TTL_MS = 15 * 60 * 1000;
export function recordMessageActivity(userId) {
  const uid = String(userId || '');
  if (!uid) return;
  presence.set(uid, { status: 'online', at: Date.now(), ttlMs: MESSAGE_ACTIVITY_TTL_MS });
  offlineAt.delete(uid);
}






export async function isUserActive(userId, opts = {}) {
  const uid = String(userId || '');
  if (!uid) return false;
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const defaultTtl = typeof opts.ttlMs === 'number' ? opts.ttlMs : DEFAULT_TTL_MS;

  const hit = presence.get(uid);
  if (hit) {


    const entryTtl = typeof hit.ttlMs === 'number' ? hit.ttlMs : defaultTtl;
    if (now - hit.at <= entryTtl) return isActiveStatus(hit.status);
    presence.delete(uid);
  }
  const offAt = offlineAt.get(uid);
  if (offAt !== undefined) {
    if (now - offAt <= defaultTtl) return false;
    offlineAt.delete(uid);
  }

  try {
    await ensureSchema();
    const rows = await dbAll('SELECT status, updated_at FROM user_presence WHERE user_id = ?', [uid]);
    const row = rows && rows[0];
    if (!row) return false;
    const at = Number(row.updated_at) || 0;
    if (now - at > defaultTtl) {
      try {
        await dbRun('DELETE FROM user_presence WHERE user_id = ?', [uid]);
        persistedPresence.delete(uid);
      } catch {}
      return false;
    }
    const active = isActiveStatus(row.status);
    if (active) presence.set(uid, { status: String(row.status).toLowerCase(), at });
    return active;
  } catch {
    return false;
  }
}





export async function primeFromClient(client) {
  try {
    for (const guild of client?.guilds?.cache?.values() || []) {
      for (const p of guild.presences?.cache?.values() || []) {
        const uid = p?.userId ?? p?.member?.id;
        if (!uid) continue;
        if (isActiveStatus(p.status)) {
          presence.set(String(uid), { status: String(p.status).toLowerCase(), at: Date.now() });
        }
      }
    }

    await refreshPushTokenPresences(client);
  } catch (e) {}
}



const PRESENCE_FETCH_CHUNK = 100;
let refreshInFlight = null;








export async function refreshPushTokenPresences(client) {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      await ensureSchema();

      const rows = await dbAll('SELECT DISTINCT user_id FROM user_push_tokens');
      if (!rows || rows.length === 0) return { refreshed: 0 };
      const userIds = [...new Set(rows.map(r => String(r.user_id)).filter(Boolean))];
      if (userIds.length === 0) return { refreshed: 0 };

      let refreshed = 0;
      for (let i = 0; i < userIds.length; i += PRESENCE_FETCH_CHUNK) {
        const chunk = userIds.slice(i, i + PRESENCE_FETCH_CHUNK);
        for (const guild of client?.guilds?.cache?.values() || []) {
          try {
            const members = await guild.members.fetch({ user: chunk, withPresences: true });
            for (const member of members.values()) {
              if (member.presence && isActiveStatus(member.presence.status)) {
                presence.set(String(member.id), { status: String(member.presence.status).toLowerCase(), at: Date.now() });
                mirror(member.id, member.presence.status).catch(() => {});
                refreshed++;
              }
            }
          } catch (guildErr) {

          }
        }
      }




      if (userIds.length > 0 && refreshed === 0) {
        console.warn(`[Presence] refreshed 0/${userIds.length} push-token holders — presence data missing (check privileged presence intent); suppression fails open`);
      } else {
        console.log(`[Presence] refreshed ${refreshed}/${userIds.length} push-token holders`);
      }
      return { refreshed, total: userIds.length };
    } catch (e) {

      return { refreshed: 0 };
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

let presenceRefreshTimer = null;






export function startPresenceRefreshScheduler(client, intervalMs = 10 * 60 * 1000) {
  if (presenceRefreshTimer) return presenceRefreshTimer;
  const tick = async () => {
    try {
      const { default: rm } = await import('../utils/resourceManager.js');
      if (rm.isHigh || rm.isEmergency) {
        console.warn('[Presence] refresh tick skipped under memory pressure — suppression may fail open until next tick');
        return;
      }
    } catch {}
    try { await refreshPushTokenPresences(client); } catch {}
  };
  presenceRefreshTimer = setInterval(tick, intervalMs);
  presenceRefreshTimer.unref?.();
  return presenceRefreshTimer;
}


export function stopPresenceRefreshSchedulerForTests() {
  if (presenceRefreshTimer) clearInterval(presenceRefreshTimer);
  presenceRefreshTimer = null;
  refreshInFlight = null;
}


export function prunePresenceMapsForTests(now) {
  prunePresenceMaps(now);
}


export function resetPresenceForTests() {
  presence = new Map();
  offlineAt = new Map();
  persistedPresence = new Map();
  mirrorQueues = new Map();
  schemaReady = false;
}
