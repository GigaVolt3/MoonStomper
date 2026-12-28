import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const script = `
const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();
const express = (await import('express')).default;
const R = await import('./src/database/rewardDb.js');
const { submissionWeekAt, shiftWeekKey, getSubmissionWindow } = await import('./src/services/rewardEngine.js');
const { registerGuildRewardRoutes } = await import('./src/dashboard/routes/guildRewards.js');
const assert = (cond, code, extra) => { if (!cond) { console.error('assert failed', code, extra || ''); process.exit(code); } };

const G = 'guild-weeks';
db.prepare('INSERT OR REPLACE INTO guild_approval (guild_id, guild_name, status, approved_by, modules, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(G, 'Guild', 'approved', 'a', '{}', Date.now());
db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)').run('u1', 'p1', JSON.stringify({ game_username: 'Volt-Z', game_uid: '0019608921' }), Date.now());
R.requestGuildMembership(G, 'u1', 'Volt-Z', 'u1');
R.reviewGuildMembership(G, 'u1', { approve: true }, 'a', 'admin');

const cur = submissionWeekAt(new Date());
const last = shiftWeekKey(cur, -1);
const old = shiftWeekKey(cur, -2);
// Points exist only for the week before last: nobody uploaded since.
R.saveWeeklyConsensusRows(G, old, [{ user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 6455, consensus_flags: [] }], 'a');
R.lockWeeklySnapshot(G, old, 'a');
const items = [{ name: 'Scene', quantity: 5, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 5000 }] } }];
const openRound = R.createCampaign(G, { title: 'Repeating rewards', weekKey: last, status: 'open', items, closesAt: Date.now() + 86400000 }, 'a', 'admin');
const doneRound = R.createCampaign(G, { title: 'Repeating rewards', weekKey: old, status: 'open', items }, 'a', 'admin');
db.prepare("UPDATE reward_campaigns SET status = 'closed' WHERE id = ?").run(doneRound.id);
const doneItem = R.listRewardItems(doneRound.id, G)[0];
db.prepare("INSERT INTO reward_claims (id, campaign_id, reward_item_id, guild_id, user_id, status, queue_kind, eligibility_snapshot_json, source, claimed_at) VALUES ('c1', ?, ?, ?, 'u1', 'received', 'slot', '{}', 'website', ?)").run(doneRound.id, doneItem.id, G, Date.now());

const app = express(); app.use(express.json());
const auth = (user) => (req, res, next) => { req.user = user; next(); };
registerGuildRewardRoutes(app, {
  requireAuth: auth({ userId: 'u1', role: 'user', sharedGuilds: [G] }),
  optionalAuth: auth({ userId: 'u1', role: 'user', sharedGuilds: [G] }),
  requireGuildAccess: auth({ userId: 'a', role: 'server_admin', managedGuilds: [G] }),
  getClientInstance: () => null,
});
const server = app.listen(0);
const get = async (p) => (await fetch('http://127.0.0.1:' + server.address().port + p)).json();
const api = '/api/guilds/' + G;

// Each round is listed once, under the status it was asked for.
const open = await get(api + '/rewards/campaigns?status=open');
assert(open.campaigns.length === 1 && open.campaigns[0].id === openRound.id, 1, JSON.stringify(open));
assert((await get(api + '/rewards/campaigns?status=distributing')).campaigns.length === 0, 2);
assert((await get(api + '/rewards/campaigns?status=closed')).campaigns.length === 1, 3);
assert((await get(api + '/rewards/campaigns?status=draft')).campaigns.length === 0, 4);
assert((await get(api + '/rewards/campaigns')).campaigns.length === 2, 5);

// A round nobody can win says so.
assert(open.campaigns[0].points.saved === false && open.campaigns[0].points.reports === 0, 6, JSON.stringify(open.campaigns[0].points));
const closed = await get(api + '/rewards/campaigns/' + doneRound.id);
assert(closed.campaign.points.saved === true, 7, JSON.stringify(closed.campaign));

// Old points and old rewards are not reported as this week's.
const mine = await get(api + '/activity/my-status');
assert(mine.current_week === cur && !mine.current && !mine.weekly && mine.saved_weeks.length === 0, 8, JSON.stringify(mine));
assert(mine.claims.length === 1 && mine.claims[0].round_open === false && mine.claims[0].week_key === old, 9, JSON.stringify(mine.claims));

// The roster opens on the running week and offers the newest saved one.
const roster = await get('/api/public/guilds/' + G + '/roster');
assert(roster.week_key === cur && roster.members.length === 0 && roster.latest_week === old, 10, JSON.stringify(roster));
assert((await get('/api/public/guilds/' + G + '/roster?week=' + old)).members.length === 1, 11);
const lead = await get(api + '/activity/roster');
assert(lead.week_key === cur && lead.latest_week === old, 12, JSON.stringify(lead));

// "Last week" is the calendar's last week, not one before the newest data.
const adv = async (q) => get(api + '/activity/roster/advanced?' + q);
assert((await adv('period=weekly')).weeks[0] === cur, 13);
const lw = await adv('period=last_week');
assert(lw.weeks.length === 1 && lw.weeks[0] === last && lw.current_week === cur, 14, JSON.stringify(lw));
assert((await adv('period=weekly&week=' + old)).players.length === 1, 15);
assert((await get(api + '/activity/weeks')).current_week === cur, 16);

// A repeating round stays shut while nobody has points, and opens once they do.
const S = 'guild-repeat';
const day = 86400000;
const now = new Date(getSubmissionWindow(cur, {}).opens_at.getTime() + day);
const schedule = R.createSchedule(S, {
  name: 'Weekly', recurrence_type: 'weekly', timezone: 'UTC', dataset_week_offset_weeks: -1, auto_open: true,
  start_at: new Date(getSubmissionWindow(cur, {}).opens_at).toISOString(), run_time: '00:00', duration_hours: 159,
  items: [{ name: 'Scene', quantity: 1, criteria: items[0].criteria }],
}, 'a', 'admin');
assert(R.generateCampaignsForSchedule(schedule.id, S, { now }).length === 0, 20);
assert(R.getWeekPointsState(S, last, { now }).possible === false, 21);
R.saveWeeklyConsensusRows(S, last, [{ user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 6455, consensus_flags: [] }], 'a');
R.lockWeeklySnapshot(S, last, 'a');
const made = R.generateCampaignsForSchedule(schedule.id, S, { now });
assert(made.length === 1 && made[0].week_key === last, 22, JSON.stringify(made));

server.close();
process.exit(0);
`;

describe('guild reward weeks', () => {
  it('never shows an old week as the current one and lists every round once', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-reward-weeks-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-'], {
        cwd: repoRoot,
        input: script,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DEV_MODE: 'true',
          MEM_DB_PATH: path.join(dir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(dir, 'ghdb'),
        },
        encoding: 'utf8',
        timeout: 120000,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 180000);
});
