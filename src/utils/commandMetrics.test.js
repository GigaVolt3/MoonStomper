import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// memoryDb opens its DB at module-evaluation time, so the aggregations run in
// a child process on a throwaway MEM_DB_PATH (the eventsDb.deleteEvent
// pattern). Seeds command_history across two users and two guilds with
// timestamps inside and outside each window, then checks every scope/window.

const script = `
const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();
const { getCommandTotals, getCommandCount, getTopCommands, getTopUsers, getRecentCommands, getCommandDailyActivity, commandHistoryConditions } = await import('./src/utils/commandMetrics.js');

const todayStart = new Date().setHours(0, 0, 0, 0);
const MIN = 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const ins = db.prepare('INSERT INTO command_history (command_name, user_id, username, guild_id, execution_time, success, error_message, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
// u1@g1: help ok today, help fail 3d ago, stats ok 10d ago; u2@g1: ping ok today; u1@g2: help fail today
ins.run('help', 'u1', 'User One', 'g1', 10, 1, null, todayStart + 1 * MIN);
ins.run('help', 'u1', 'User One', 'g1', 20, 0, 'boom', todayStart - 3 * DAY + 1 * MIN);
ins.run('stats', 'u1', 'User One', 'g1', 30, 1, null, todayStart - 10 * DAY + 1 * MIN);
ins.run('ping', 'u2', 'User Two', 'g1', 5, 1, null, todayStart + 2 * MIN);
ins.run('help', 'u1', 'User One', 'g2', 15, 0, 'err', todayStart + 3 * MIN);

const one = (sql, args = []) => db.prepare(sql).get(...args);
const many = (sql, args = []) => db.prepare(sql).all(...args);

// user scope
const u1 = await getCommandTotals(one, { userId: 'u1', window: 'all' });
if (u1.total !== 4 || u1.successCount !== 2 || u1.failCount !== 2) { console.error('u1 all ' + JSON.stringify(u1)); process.exit(1); }
if ((await getCommandCount(one, { userId: 'u1', window: 'today' })) !== 2) { console.error('u1 today'); process.exit(2); }
if ((await getCommandCount(one, { userId: 'u1', window: '7d' })) !== 3) { console.error('u1 7d'); process.exit(3); }

// guild scope
const g1 = await getCommandTotals(one, { guildId: 'g1', window: 'all' });
if (g1.total !== 4 || g1.successCount !== 3 || g1.failCount !== 1) { console.error('g1 all ' + JSON.stringify(g1)); process.exit(4); }

// global scope
const all = await getCommandTotals(one, { window: 'all' });
if (all.total !== 5 || all.successCount !== 3) { console.error('global ' + JSON.stringify(all)); process.exit(5); }

// top commands: count, avg time, success rate
const top = await getTopCommands(many, { guildId: 'g1', window: 'all', limit: 10 });
if (top[0].command_name !== 'help' || top[0].count !== 2) { console.error('top0 ' + JSON.stringify(top[0])); process.exit(6); }
if (top[0].successRate !== 50) { console.error('successRate ' + top[0].successRate); process.exit(7); }

// top users
const users = await getTopUsers(many, { guildId: 'g1', window: 'all', limit: 10 });
if (users.length !== 2 || users[0].user_id !== 'u1' || users[0].count !== 3 || users[1].user_id !== 'u2') { console.error('users ' + JSON.stringify(users)); process.exit(8); }

// recent commands: newest first, scope respected, log columns intact
const recent = await getRecentCommands(many, { userId: 'u2', window: 'all', limit: 10 });
if (recent.length !== 1 || recent[0].command_name !== 'ping' || recent[0].error_message !== null) { console.error('recent ' + JSON.stringify(recent)); process.exit(9); }

// daily activity: 7 buckets oldest-first, today and 3d-ago buckets exact
const daily = await getCommandDailyActivity(one, { guildId: 'g1', days: 7 });
if (daily.length !== 7) { console.error('daily length'); process.exit(10); }
const todayBucket = daily[6];
if (todayBucket.timestampStart !== todayStart || todayBucket.total !== 2 || todayBucket.fails !== 0) { console.error('today bucket ' + JSON.stringify(todayBucket)); process.exit(11); }
const threeDaysAgo = daily[3];
if (threeDaysAgo.total !== 1 || threeDaysAgo.fails !== 1) { console.error('3d bucket ' + JSON.stringify(threeDaysAgo)); process.exit(12); }

// conditions builder feeds the paginated guild log
const cond = commandHistoryConditions({ guildId: 'g1', window: 'all' });
if (cond.conditions.join(',') !== 'guild_id = ?' || cond.args[0] !== 'g1') { console.error('conditions ' + JSON.stringify(cond)); process.exit(13); }

process.exit(0);
`;

describe('commandMetrics scopes and windows over command_history', () => {
  it('aggregates every scope and window correctly on a fresh DB', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-command-metrics-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: repoRoot,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb')
        },
        encoding: 'utf8',
        timeout: 60000
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
