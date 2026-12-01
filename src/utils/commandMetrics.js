// The single definition of command_history telemetry aggregation.
//
// Five call sites used to hand-roll their own SQL over command_history with
// three different implicit windows (all-time, since-local-midnight, and the
// last 7 days). Every aggregate now flows through here with an explicit
// scope - { userId } for a user, { guildId } for a guild, neither for global
// - and an explicit window: 'all' | 'today' | '7d'.
//
// Row accessors are injected (`one`/`many`), so the module serves both the
// dashboard's async memoryGet/memoryAll and the bot process's synchronous
// db.prepare handles, and it touches no database at import time.

export function commandWindowStart(window) {
  if (window === 'today') return new Date().setHours(0, 0, 0, 0);
  if (window === '7d') return Date.now() - 7 * 24 * 60 * 60 * 1000;
  return null;
}

export function commandHistoryConditions({ userId, guildId, window } = {}) {
  const conditions = [];
  const args = [];
  if (userId) { conditions.push('user_id = ?'); args.push(userId); }
  if (guildId) { conditions.push('guild_id = ?'); args.push(guildId); }
  const since = commandWindowStart(window);
  if (since != null) { conditions.push('timestamp >= ?'); args.push(since); }
  return { conditions, args };
}

export function commandHistoryWhere(scope = {}) {
  const { conditions, args } = commandHistoryConditions(scope);
  return { clause: conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '', args };
}

export async function getCommandTotals(one, { userId, guildId, window } = {}) {
  const { clause, args } = commandHistoryWhere({ userId, guildId, window });
  const row = await one(`
    SELECT COUNT(*) as total,
           COALESCE(SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END), 0) as successCount,
           COALESCE(SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END), 0) as failCount
    FROM command_history${clause}
  `, args);
  return { total: row?.total || 0, successCount: row?.successCount || 0, failCount: row?.failCount || 0 };
}

export async function getCommandCount(one, { userId, guildId, window } = {}) {
  const { clause, args } = commandHistoryWhere({ userId, guildId, window });
  const row = await one(`SELECT COUNT(*) as cnt FROM command_history${clause}`, args);
  return row?.cnt || 0;
}

export async function getTopCommands(many, { userId, guildId, window, limit = 10 } = {}) {
  const { clause, args } = commandHistoryWhere({ userId, guildId, window });
  return many(`
    SELECT command_name, COUNT(*) as count, AVG(execution_time) as avgTime,
           SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) * 100.0 / COUNT(*) as successRate
    FROM command_history${clause}
    GROUP BY command_name ORDER BY count DESC LIMIT ?
  `, [...args, limit]);
}

export async function getTopUsers(many, { userId, guildId, window, limit = 10 } = {}) {
  const { clause, args } = commandHistoryWhere({ userId, guildId, window });
  return many(`
    SELECT username, user_id, COUNT(*) as count, MAX(timestamp) as lastUsed
    FROM command_history${clause}
    GROUP BY user_id ORDER BY count DESC LIMIT ?
  `, [...args, limit]);
}

export async function getRecentCommands(many, { userId, guildId, window, limit = 50 } = {}) {
  const { clause, args } = commandHistoryWhere({ userId, guildId, window });
  return many(`
    SELECT command_name, execution_time, success, error_message, timestamp
    FROM command_history${clause}
    ORDER BY timestamp DESC LIMIT ?
  `, [...args, limit]);
}

// Day buckets, oldest first. Labels are presentation, so they stay at the
// call sites (guild analytics and bot analytics render different styles).
export async function getCommandDailyActivity(one, { userId, guildId, days = 7 } = {}) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date();
    day.setDate(day.getDate() - i);
    day.setHours(0, 0, 0, 0);
    const timestampStart = day.getTime();
    const timestampEnd = timestampStart + 86400000;
    const { clause, args } = commandHistoryWhere({ userId, guildId });
    const windowFilter = 'timestamp >= ? AND timestamp < ?';
    const sql = clause
      ? `SELECT COUNT(*) as total, COALESCE(SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END), 0) as fails FROM command_history${clause} AND ${windowFilter}`
      : `SELECT COUNT(*) as total, COALESCE(SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END), 0) as fails FROM command_history WHERE ${windowFilter}`;
    const row = await one(sql, [...args, timestampStart, timestampEnd]);
    out.push({ timestampStart, timestampEnd, total: row?.total || 0, fails: row?.fails || 0 });
  }
  return out;
}
