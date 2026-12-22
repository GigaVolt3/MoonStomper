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
const { registerGuildRewardRoutes } = await import('./src/dashboard/routes/guildRewards.js');
const assert = (cond, code, extra) => { if (!cond) { console.error('assert failed', code, extra || ''); process.exit(code); } };

const G = 'guild-admin-manual';
db.prepare('INSERT OR REPLACE INTO guild_approval (guild_id, guild_name, status, approved_by, modules, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
  G, 'Guild One', 'approved', 'admin1', '{}', Date.now(),
);
for (const [uid, ign, gu] of [['u1', 'Volt-Z', '0019608921'], ['u2', 'Mei', '0019608922'], ['admin1', 'Boss', '0019608923']]) {
  db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)').run(
    uid, 'p-' + uid, JSON.stringify({ game_username: ign, game_uid: gu }), Date.now());
}
R.requestGuildMembership(G, 'u1', 'Volt-Z', 'u1');
R.reviewGuildMembership(G, 'u1', { approve: true }, 'admin1', 'admin');
R.saveWeeklyConsensusRows(G, '2026-W01', [
  { user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 6100, verification_status: 'verified', consensus_flags: [] },
  { user_id: 'u2', ign_registered: 'Mei', last_week_activity: 5000, verification_status: 'verified', consensus_flags: [] },
  { user_id: 'admin1', ign_registered: 'Boss', last_week_activity: 6000, verification_status: 'verified', consensus_flags: [] },
], 'admin1');
R.lockWeeklySnapshot(G, '2026-W01', 'admin1');
const camp = R.createCampaign(G, {
  title: 'Admin Pack', weekKey: '2026-W01', status: 'open', allowMultipleRewards: true,
  items: [1, 2, 3].map((n) => ({ name: 'Pack ' + n, quantity: 2, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } })),
}, 'admin1', 'admin');
const items = R.listRewardItems(camp.id, G);

let fakeClient = null;
const requireAuth = (req, res, next) => { req.user = JSON.parse(req.headers['x-test-user'] || '{"userId":"u3","role":"user"}'); next(); };
const requireGuildAccess = (req, res, next) => {
  req.user = JSON.parse(req.headers['x-admin-user'] || '{"userId":"admin1","role":"server_admin","managedGuilds":["' + G + '"]}');
  next();
};
const app = express(); app.use(express.json());
registerGuildRewardRoutes(app, { requireAuth, optionalAuth: requireAuth, requireGuildAccess, getClientInstance: () => fakeClient });
const server = app.listen(0);
const port = server.address().port;
const base = 'http://127.0.0.1:' + port + '/api/guilds/' + G;
const asPlayer = (uid) => ({ 'x-test-user': JSON.stringify({ userId: uid, role: 'user', sharedGuilds: [G] }) });
const asAdminMember = () => ({ 'x-test-user': JSON.stringify({ userId: 'admin1', role: 'server_admin', managedGuilds: [G] }) });
const asAdmin = () => ({ 'x-admin-user': JSON.stringify({ userId: 'admin1', role: 'server_admin', managedGuilds: [G] }) });
const j = async (p, opts = {}) => { const res = await fetch(base + p, opts); const t = await res.text(); let d = null; try { d = JSON.parse(t); } catch { d = { raw: t }; } return { status: res.status, data: d }; };
const jpost = (p, h, body = {}) => j(p, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Old admin client without a reason: manual override stored and audited.
let res = await jpost('/rewards/claims', asAdminMember(), { campaignId: camp.id, itemId: items[0].id });
assert(res.status === 201 && res.data.claim.status === 'reserved', 1, JSON.stringify(res));
assert(res.data.claim.source === 'admin_claim', 2, JSON.stringify(res.data.claim));
assert(res.data.claim.eligibility_snapshot.manual_override_reason === 'no reason given', 3, JSON.stringify(res.data.claim.eligibility_snapshot));
let auditRow = db.prepare("SELECT * FROM reward_audit_log WHERE claim_id = ? AND action = 'claim_reserved' ORDER BY created_at DESC LIMIT 1").get(res.data.claim.id);
assert(auditRow && auditRow.reason === 'no reason given', 4, JSON.stringify(auditRow));
// With an explicit reason, that reason is stored and audited.
res = await jpost('/rewards/claims', asAdminMember(), { campaignId: camp.id, itemId: items[1].id, reason: 'guild event prize' });
assert(res.status === 201 && res.data.claim.eligibility_snapshot.manual_override_reason === 'guild event prize', 5, JSON.stringify(res.data));
auditRow = db.prepare("SELECT * FROM reward_audit_log WHERE claim_id = ? AND action = 'claim_reserved' ORDER BY created_at DESC LIMIT 1").get(res.data.claim.id);
assert(auditRow && auditRow.reason === 'guild event prize', 6, JSON.stringify(auditRow));

// Non-approved players still cannot self-claim.
res = await jpost('/rewards/claims', asPlayer('u2'), { campaignId: camp.id, itemId: items[2].id });
assert(res.status === 403 && res.data.code === 'NOT_GUILD_MEMBER', 7, JSON.stringify(res.data));

// Stale server_admin token must be checked live for the self-claim override.
const oldDev = process.env.DEV_MODE;
process.env.DEV_MODE = 'false';
fakeClient = { isDummy: false, guilds: { cache: new Map([[G, { members: { fetch: async () => ({ permissions: { has: () => false } }) } }]]) } };
res = await jpost('/rewards/claims', asAdminMember(), { campaignId: camp.id, itemId: items[2].id });
assert(res.status === 403, 14, JSON.stringify(res.data));
const staleClaims = db.prepare('SELECT * FROM reward_claims WHERE campaign_id = ? AND user_id = ? AND reward_item_id = ?').all(camp.id, 'admin1', items[2].id) || [];
assert(staleClaims.length === 0, 15);
fakeClient = null;
process.env.DEV_MODE = 'true';

// Dedicated manual endpoint for another player requires a reason.
res = await jpost('/rewards/claims/manual', asAdmin(), { campaignId: camp.id, itemId: items[2].id, userId: 'u2' });
assert(res.status === 400, 8, JSON.stringify(res.data));
res = await jpost('/rewards/claims/manual', asAdmin(), { campaignId: camp.id, itemId: items[2].id, userId: 'u2', reason: 'leader correction' });
assert(res.status === 201 && res.data.claim.user_id === 'u2' && res.data.claim.status === 'reserved', 9, JSON.stringify(res.data));
assert(res.data.claim.eligibility_snapshot.manual_override_reason === 'leader correction', 10, JSON.stringify(res.data.claim.eligibility_snapshot));
auditRow = db.prepare("SELECT * FROM reward_audit_log WHERE claim_id = ? AND action = 'claim_reserved' ORDER BY created_at DESC LIMIT 1").get(res.data.claim.id);
assert(auditRow && auditRow.reason === 'leader correction', 11, JSON.stringify(auditRow));

// Manual endpoint checks the admin right live: a removed admin is refused.
process.env.DEV_MODE = 'false';
fakeClient = { isDummy: false, guilds: { cache: new Map([[G, { members: { fetch: async () => ({ permissions: { has: () => false } }) } }]]) } };
res = await jpost('/rewards/claims/manual', asAdmin(), { campaignId: camp.id, itemId: items[2].id, userId: 'u1', reason: 'stale token' });
assert(res.status === 403, 12, JSON.stringify(res.data));
fakeClient = null;
process.env.DEV_MODE = oldDev;

// RW-08: GET deadline and upload/current-week helper use the same schedule config.
const G2 = 'guild-deadline-route';
db.prepare('INSERT OR REPLACE INTO guild_approval (guild_id, guild_name, status, approved_by, modules, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
  G2, 'Guild Two', 'approved', 'admin1', '{}', Date.now(),
);
R.createSchedule(G2, {
  name: 'Friday', recurrence_type: 'weekly', timezone: 'UTC',
  start_at: '2026-01-05T10:00:00Z', run_time: '10:00',
  submission_deadline_weekday: 5, submission_deadline_time: '09:30', submission_deadline_timezone: 'Asia/Kolkata',
}, 'admin1', 'admin');
const dlRes = await fetch('http://127.0.0.1:' + port + '/api/guilds/' + G2 + '/activity/deadline', { headers: asPlayer('u1') });
const dl = await dlRes.json();
assert(dlRes.status === 200 && dl.source === 'schedule' && dl.weekday === 5 && dl.time === '09:30' && dl.timezone === 'Asia/Kolkata', 13, JSON.stringify(dl));

server.closeAllConnections?.();
await new Promise((resolve) => server.close(resolve));
await new Promise((resolve) => setTimeout(resolve, 50));
process.exit(0);
`;

describe('guild reward route fixes: admin manual claims + schedule deadline', () => {
  it('requires reason and audit for admin overrides, checks admin live, shows schedule deadline', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-grroutes-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-'], {
        cwd: repoRoot,
        input: script,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DEV_MODE: 'true',
          MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb'),
        },
        encoding: 'utf8',
        timeout: 120000,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 180000);
});
