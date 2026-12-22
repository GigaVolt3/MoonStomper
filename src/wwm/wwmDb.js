import { memoryGet, memoryAll, memoryRun } from '../database/turso.js';
import { WWM_SCHEMA_SQL } from '../database/schema/features.js';
import { splitSqlStatements } from '../database/schema/runner.js';

// Where Winds Meet build DPS persistence layer. Uses the shared memory DB
// helpers (memoryGet/memoryAll/memoryRun) by default; tests can inject a
// libsql handle through createWwmDb({ get, all, run }).

const BUILD_UPDATE_FIELDS = new Set([
  'first_seen',
  'last_seen',
  'times_seen',
  'label',
  'pinned',
  'matched_build_override',
  'card_json',
  'detail_json',
  'dps',
  'bundle_sha',
  'engine_ver',
  'graduation_rate',
  'build_name',
  'rotation_name',
  'path',
  'result_json',
  'calculated_at',
]);

function toNumber(value) {
  if (value === null || value === undefined) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

// The GitHub DB pull drops empty local tables that the remote copy lacks, while
// schema_migrations still records the WWM migration as applied, so the tables
// can vanish at runtime. Recreate them on demand and retry the query once.
const MISSING_WWM_TABLE = /no such table:\s*wwm_/i;

function selfHealing(fn, runRaw) {
  let healing = null;
  const heal = () => {
    if (!healing) {
      healing = (async () => {
        for (const stmt of splitSqlStatements(WWM_SCHEMA_SQL)) {
          if (stmt.trim()) await runRaw(stmt, []);
        }
      })().finally(() => { healing = null; });
    }
    return healing;
  };
  return async (sql, params) => {
    try {
      return await fn(sql, params);
    } catch (err) {
      if (!MISSING_WWM_TABLE.test(String(err?.message || err))) throw err;
      console.warn('[WWM] tables missing (likely dropped by DB sync) — recreating.');
      await heal();
      return fn(sql, params);
    }
  };
}

export function createWwmDb(helpers = {}) {
  const rawRun = helpers.run || memoryRun;
  const get = selfHealing(helpers.get || memoryGet, rawRun);
  const all = selfHealing(helpers.all || memoryAll, rawRun);
  const run = selfHealing(rawRun, rawRun);

  async function getLink(userId) {
    return (await get('SELECT * FROM wwm_link WHERE user_id = ?', [userId])) || null;
  }

  let reportersTable = null;
  function ensureReportersTable() {
    reportersTable ||= Promise.resolve(run(
      `CREATE TABLE IF NOT EXISTS wwm_catalogue_reporters (
         type TEXT NOT NULL, name_key TEXT NOT NULL, official_id TEXT NOT NULL DEFAULT '',
         user_id TEXT NOT NULL, reported_at INTEGER NOT NULL,
         PRIMARY KEY (type, name_key, official_id, user_id)
       )`, []
    )).catch((err) => { reportersTable = null; throw err; });
    return reportersTable;
  }

  return {
    // ── wwm_link ────────────────────────────────────────────────────────────
    getLink,

    async saveLink(userId, link = {}) {
      await run(
        `INSERT INTO wwm_link (user_id, role_id, role_name, link_json, linked_at, last_fetch_at, last_fetch_status)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           role_id = excluded.role_id,
           role_name = excluded.role_name,
           link_json = excluded.link_json,
           last_fetch_at = excluded.last_fetch_at,
           last_fetch_status = excluded.last_fetch_status`,
        [
          userId,
          link.roleId ?? null,
          link.roleName ?? null,
          link.linkJson ?? null,
          link.linkedAt ?? Date.now(),
          link.lastFetchAt ?? null,
          link.lastFetchStatus ?? null,
        ]
      );
      return getLink(userId);
    },

    async deleteLink(userId) {
      const res = await run('DELETE FROM wwm_link WHERE user_id = ?', [userId]);
      return toNumber(res?.rowsAffected);
    },

    // ── wwm_snapshot ────────────────────────────────────────────────────────
    async insertSnapshot(userId, snapshot = {}) {
      const res = await run(
        'INSERT INTO wwm_snapshot (user_id, fetched_at, build_fp, raw_json) VALUES (?, ?, ?, ?)',
        [userId, snapshot.fetchedAt ?? Date.now(), snapshot.buildFp ?? null, snapshot.rawJson ?? '{}']
      );
      return toNumber(res?.lastInsertRowid);
    },

    async getLatestSnapshot(userId) {
      return (
        (await get(
          'SELECT * FROM wwm_snapshot WHERE user_id = ? ORDER BY fetched_at DESC, id DESC LIMIT 1',
          [userId]
        )) || null
      );
    },

    async getLatestSnapshotForFp(userId, buildFp) {
      return (
        (await get(
          'SELECT * FROM wwm_snapshot WHERE user_id = ? AND build_fp = ? ORDER BY fetched_at DESC, id DESC LIMIT 1',
          [userId, buildFp]
        )) || null
      );
    },

    async countSnapshots(userId) {
      const row = await get('SELECT COUNT(*) AS c FROM wwm_snapshot WHERE user_id = ?', [userId]);
      return toNumber(row?.c);
    },

    // Deletes snapshots older than cutoff, then trims to the newest `keep`.
    async pruneSnapshots(userId, { cutoff = null, keep = 50 } = {}) {
      let deletedOld = 0;
      let deletedExtra = 0;
      if (cutoff !== null && cutoff !== undefined) {
        const res = await run('DELETE FROM wwm_snapshot WHERE user_id = ? AND fetched_at < ?', [userId, cutoff]);
        deletedOld = toNumber(res?.rowsAffected);
      }
      const keepCount = Math.max(1, Math.floor(toNumber(keep)) || 1);
      const res = await run(
        `DELETE FROM wwm_snapshot
         WHERE user_id = ?
           AND id NOT IN (
             SELECT id FROM wwm_snapshot WHERE user_id = ? ORDER BY fetched_at DESC, id DESC LIMIT ?
           )`,
        [userId, userId, keepCount]
      );
      deletedExtra = toNumber(res?.rowsAffected);
      return { deletedOld, deletedExtra };
    },

    async deleteSnapshotsForUser(userId) {
      const res = await run('DELETE FROM wwm_snapshot WHERE user_id = ?', [userId]);
      return toNumber(res?.rowsAffected);
    },

    // ── wwm_build ───────────────────────────────────────────────────────────
    async listBuilds(userId) {
      const rows = await all('SELECT * FROM wwm_build WHERE user_id = ? ORDER BY first_seen ASC, id ASC', [userId]);
      return Array.isArray(rows) ? rows : [];
    },

    async getBuild(userId, id) {
      return (
        (await get('SELECT * FROM wwm_build WHERE user_id = ? AND id = ?', [userId, id])) || null
      );
    },

    async getBuildByFp(userId, buildFp) {
      return (
        (await get('SELECT * FROM wwm_build WHERE user_id = ? AND build_fp = ?', [userId, buildFp])) || null
      );
    },

    async insertBuild(userId, data = {}) {
      const res = await run(
        `INSERT INTO wwm_build
           (user_id, build_fp, first_seen, last_seen, times_seen, label, pinned, matched_build_override,
            card_json, detail_json, dps, bundle_sha, engine_ver,
            graduation_rate, build_name, rotation_name, path, result_json, calculated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          data.build_fp ?? data.buildFp ?? '',
          data.first_seen ?? data.firstSeen ?? Date.now(),
          data.last_seen ?? data.lastSeen ?? Date.now(),
          data.times_seen ?? data.timesSeen ?? 1,
          data.label ?? null,
          data.pinned ? 1 : 0,
          data.matched_build_override ?? data.matchedBuildOverride ?? null,
          data.card_json ?? data.cardJson ?? null,
          data.detail_json ?? data.detailJson ?? null,
          data.dps ?? null,
          data.bundle_sha ?? null,
          data.engine_ver ?? data.engineVer ?? null,
          data.graduation_rate ?? data.graduationRate ?? null,
          data.build_name ?? data.buildName ?? null,
          data.rotation_name ?? data.rotationName ?? null,
          data.path ?? null,
          data.result_json ?? data.resultJson ?? null,
          data.calculated_at ?? data.calculatedAt ?? null,
        ]
      );
      return toNumber(res?.lastInsertRowid);
    },

    async updateBuild(userId, id, patch = {}) {
      const keys = Object.keys(patch || {}).filter(
        (k) => BUILD_UPDATE_FIELDS.has(k) && patch[k] !== undefined
      );
      if (!keys.length) return 0;
      const sets = keys.map((k) => `${k} = ?`).join(', ');
      const args = keys.map((k) => patch[k]);
      args.push(userId, id);
      const res = await run(`UPDATE wwm_build SET ${sets} WHERE user_id = ? AND id = ?`, args);
      return toNumber(res?.rowsAffected);
    },

    async deleteBuild(userId, id) {
      const res = await run('DELETE FROM wwm_build WHERE user_id = ? AND id = ?', [userId, id]);
      return toNumber(res?.rowsAffected);
    },

    async deleteBuildsForUser(userId) {
      const res = await run('DELETE FROM wwm_build WHERE user_id = ?', [userId]);
      return toNumber(res?.rowsAffected);
    },

    async countBuilds(userId) {
      const row = await get('SELECT COUNT(*) AS c FROM wwm_build WHERE user_id = ?', [userId]);
      return toNumber(row?.c);
    },

    // ── wwm_catalogue ───────────────────────────────────────────────────────
    // Names and ids learned from scans (the official dictionary tables are
    // cached separately by officialDict.js).
    async listCatalogue() {
      await ensureReportersTable();
      // Bounded: scan-sourced rows are capped so a flood cannot grow the
      // shared catalogue (and every rebuild) without limit. Highest
      // seen_count first keeps the most-corroborated names.
      // For scan names the count is the number of accounts that reported this
      // very id and name; older rows counted repeated scans of one person.
      return (await all(
        `SELECT c.type, c.name_key, c.name, c.official_id, c.icon_url, c.source, c.aliases_json, c.first_seen, c.last_seen,
                CASE WHEN c.source = 'scan' THEN (
                  SELECT COUNT(*) FROM wwm_catalogue_reporters r
                  WHERE r.type = c.type AND r.name_key = c.name_key AND r.official_id = COALESCE(c.official_id, '')
                ) ELSE c.seen_count END AS seen_count
         FROM wwm_catalogue c ORDER BY seen_count DESC, c.type, c.name LIMIT 10000`, []
      )) || [];
    },

    async upsertCatalogue(entry = {}) {
      const now = toNumber(entry.seenAt) || Date.now();
      // Distinct reporters: a scan name only becomes public once enough
      // different accounts reported it, so track who reported each name.
      let seenCount = null;
      if (entry.reporterId) {
        try {
          await ensureReportersTable();
          await run(
            `INSERT INTO wwm_catalogue_reporters (type, name_key, official_id, user_id, reported_at)
             VALUES (?, ?, ?, ?, ?) ON CONFLICT(type, name_key, official_id, user_id) DO NOTHING`,
            [entry.type, entry.nameKey, String(entry.officialId ?? ''), String(entry.reporterId), now]
          );
          const row = await get(
            'SELECT COUNT(*) AS c FROM wwm_catalogue_reporters WHERE type = ? AND name_key = ? AND official_id = ?',
            [entry.type, entry.nameKey, String(entry.officialId ?? '')]
          );
          seenCount = toNumber(row?.c) || 1;
        } catch { seenCount = null; }
      }
      await run(
        `INSERT INTO wwm_catalogue (type, name_key, name, official_id, icon_url, source, aliases_json, first_seen, last_seen, seen_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(type, name_key) DO UPDATE SET
           name = excluded.name,
           official_id = COALESCE(excluded.official_id, wwm_catalogue.official_id),
           icon_url = COALESCE(excluded.icon_url, wwm_catalogue.icon_url),
           aliases_json = COALESCE(excluded.aliases_json, wwm_catalogue.aliases_json),
           last_seen = excluded.last_seen,
           seen_count = CASE WHEN ? IS NOT NULL THEN excluded.seen_count
                             ELSE wwm_catalogue.seen_count + 1 END`,
        [
          entry.type, entry.nameKey, entry.name, entry.officialId ?? null, entry.iconUrl ?? null,
          entry.source || 'scan', entry.aliasesJson ?? null, now, now, seenCount ?? 1, seenCount,
        ],
      );
    },
  };
}

export const wwmDb = createWwmDb();

export default wwmDb;
