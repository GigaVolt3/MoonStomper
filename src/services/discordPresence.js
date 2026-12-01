import { memoryRun, memoryAll } from '../database/turso.js';
import { PRESENCE_SCHEMA_SQL } from '../database/schema/features.js';
import { splitSqlStatements } from '../database/schema/runner.js';

const ACTIVE_STATUSES = new Set(['online', 'idle', 'dnd']);
const DEFAULT_TTL_MS = 60 * 60 * 1000;

let presence = new Map();
let runOverride = null;
let allOverride = null;
let schemaReady = false;




const PRESENCE_MAX = 5000;
const PRESENCE_TTL_MS = 60 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of presence) {
    if (now - v.at > PRESENCE_TTL_MS) presence.delete(k);
  }
  while (presence.size > PRESENCE_MAX) {
    const oldest = presence.keys().next().value;
    presence.delete(oldest);
  }
}, 30 * 60 * 1000).unref?.();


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

async function mirror(uid, status) {
  try {
    await ensureSchema();
    if (isActiveStatus(status)) {
      await dbRun(
        `INSERT INTO user_presence (user_id, status, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
        [uid, String(status).toLowerCase(), Date.now()]
      );
    } else {
      await dbRun('DELETE FROM user_presence WHERE user_id = ?', [uid]);
    }
  } catch {}
}





export function recordPresence(userId, status) {
  const uid = String(userId || '');
  if (!uid) return;
  if (isActiveStatus(status)) {
    presence.set(uid, { status: String(status).toLowerCase(), at: Date.now() });
  } else {
    presence.delete(uid);
  }
  mirror(uid, status).catch(() => {});
}






export const MESSAGE_ACTIVITY_TTL_MS = 15 * 60 * 1000;
export function recordMessageActivity(userId) {
  const uid = String(userId || '');
  if (!uid) return;
  presence.set(uid, { status: 'online', at: Date.now(), ttlMs: MESSAGE_ACTIVITY_TTL_MS });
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

  try {
    await ensureSchema();
    const rows = await dbAll('SELECT status, updated_at FROM user_presence WHERE user_id = ?', [uid]);
    const row = rows && rows[0];
    if (!row) return false;
    const at = Number(row.updated_at) || 0;
    if (now - at > defaultTtl) {
      try { await dbRun('DELETE FROM user_presence WHERE user_id = ?', [uid]); } catch {}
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


export function resetPresenceForTests() {
  presence = new Map();
  schemaReady = false;
}
