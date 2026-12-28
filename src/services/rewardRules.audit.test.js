import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const script = `
const { initializeMemorySchemas, db } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();
const A = await import('./src/database/guildActivityDb.js');
const R = await import('./src/database/rewardDb.js');
const ENG = await import('./src/services/rewardEngine.js');
const SCHED = await import('./src/services/rewardScheduler.js');
const crypto = await import('node:crypto');
const sharp = (await import('sharp')).default;
const assert = (cond, code, extra) => { if (!cond) { console.error('assert failed', code, extra || ''); process.exit(code); } };
const G = 'guild-1';
for (const [uid, name, gameUid] of [['u1', 'Volt-Z', '0019608928'], ['u2', 'Mei', '0011223344']]) {
  db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)').run(
    uid, 'p-' + uid, JSON.stringify({ game_username: name, game_uid: gameUid }), Date.now());
}
db.prepare('INSERT OR REPLACE INTO guild_approval (guild_id, guild_name, status, approved_by, modules, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(G, 'Guild One', 'approved', 'admin1', '{}', Date.now());
R.requestGuildMembership(G, 'u1', 'Volt-Z', 'u1'); R.reviewGuildMembership(G, 'u1', { approve: true }, 'admin1', 'admin');
R.requestGuildMembership(G, 'u2', 'Mei', 'u2'); R.reviewGuildMembership(G, 'u2', { approve: true }, 'admin1', 'admin');

// Updating a pending report keeps its original week.
{
  const pendingId = A.createPendingReport({ guildId: G, weekKey: '2026-W10', submittedBy: 'u1', source: 'website', imageSha256: 'h-week-pending' });
  A.saveExtractorReport({ week_key: '2026-W11', image_sha256: 'h-week', rows: [{ row_index: 0, name_raw: 'Volt-Z', matched_user_id: 'u1', activity_value: 10 }] },
    { guildId: G, submittedBy: 'u1', status: 'awaiting_confirm', existingId: pendingId });
  assert(A.getReport(pendingId, G).week_key === '2026-W10', 101, A.getReport(pendingId, G).week_key);
}

// Only verified awaiting reports may be player-confirmed; queued never; admin may take flagged.
{
  const mk = (hash, status, verStatus) => {
    const id = A.createPendingReport({ guildId: G, weekKey: '2026-W10', submittedBy: 'u1', source: 'website', imageSha256: hash });
    if (status !== 'queued') {
      A.saveExtractorReport({ week_key: '2026-W10', image_sha256: hash, verification: { status: verStatus }, rows: [{ row_index: 0, name_raw: 'Volt-Z', matched_user_id: 'u1' }] },
        { guildId: G, submittedBy: 'u1', status, existingId: id });
    }
    return id;
  };
  const flaggedId = mk('h-flag', 'flagged', 'mismatch');
  let threw = false; try { A.acceptReport(flaggedId, G, 'u1', 'player'); } catch { threw = true; }
  assert(threw && A.getReport(flaggedId, G).status === 'flagged', 102);
  const queuedId = mk('h-queued', 'queued', 'pending');
  threw = false; try { A.acceptReport(queuedId, G, 'admin1', 'admin'); } catch { threw = true; }
  assert(threw, 103);
  assert(A.acceptReport(flaggedId, G, 'admin1', 'admin').status === 'accepted', 104);
  const okId = mk('h-ok', 'awaiting_confirm', 'verified');
  assert(A.acceptReport(okId, G, 'u1', 'player').status === 'accepted', 105);
  const unverifiedId = mk('h-unv', 'awaiting_confirm', 'unverifiable');
  threw = false; try { A.acceptReport(unverifiedId, G, 'u1', 'player'); } catch { threw = true; }
  assert(threw, 106);
}

// The same decision twice is a no-op; a changed decision still works.
{
  R.requestGuildMembership(G, 'u9', 'Niner', 'u2');
  const first = R.reviewGuildMembership(G, 'u9', { approve: true }, 'admin1', 'admin');
  assert(first.status === 'approved' && first.transitioned === true, 107, JSON.stringify(first));
  const second = R.reviewGuildMembership(G, 'u9', { approve: true }, 'admin1', 'admin');
  assert(second.status === 'approved' && second.transitioned === false, 108, JSON.stringify(second));
  const removed = R.reviewGuildMembership(G, 'u9', { approve: false }, 'admin1', 'admin');
  assert(removed.status === 'rejected' && removed.transitioned === true, 118, JSON.stringify(removed));
  const back = R.reviewGuildMembership(G, 'u9', { approve: true }, 'admin1', 'admin');
  assert(back.status === 'approved' && back.transitioned === true, 119, JSON.stringify(back));
}

// Draft rebuild deletes absent players, never touches locked rows.
{
  const WK = '2026-W30';
  R.saveWeeklyConsensusRows(G, WK, [
    { user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 6000 },
    { user_id: 'u2', ign_registered: 'Mei', last_week_activity: 5000 },
  ], 'admin1');
  R.saveWeeklyConsensusRows(G, WK, [{ user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 6100 }], 'admin1');
  assert(R.listWeeklyRows(G, WK, { lockedOnly: false }).map((r) => r.user_id).join() === 'u1', 109, JSON.stringify(R.listWeeklyRows(G, WK, {})));
  R.lockWeeklySnapshot(G, WK, 'admin1');
  R.saveWeeklyConsensusRows(G, WK, [{ user_id: 'u2', ign_registered: 'Mei', last_week_activity: 1 }], 'admin1');
  const lockedRows = R.listWeeklyRows(G, WK, { lockedOnly: true });
  assert(lockedRows.length === 1 && lockedRows[0].user_id === 'u1', 110, JSON.stringify(lockedRows));
}

// One activity week can be filled from two submission weeks. Building one of
// them keeps drafts that rest on the other, and clears drafts of withdrawn reports.
{
  const mk = (id, week, user, status) => db.prepare("INSERT INTO guild_activity_reports (id, guild_id, week_key, submitted_by, status, created_at, source, processing_location, trust_level, image_sha256, raw_extraction_json) VALUES (?, ?, ?, ?, ?, ?, 'website', 'server', 'server', ?, '{}')").run(id, G, week, user, status, Date.now(), 'h-' + id);
  mk('rep-own', '2026-W40', 'u1', 'accepted');
  mk('rep-next', '2026-W41', 'u2', 'accepted');
  R.saveWeeklyConsensusRows(G, '2026-W40', [{ user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 10, source_report_ids: ['rep-own'] }], 'admin1', { submissionWeek: '2026-W40' });
  R.saveWeeklyConsensusRows(G, '2026-W40', [{ user_id: 'u2', ign_registered: 'Mei', last_week_activity: 20, source_report_ids: ['rep-next'] }], 'admin1', { submissionWeek: '2026-W41' });
  const users = () => R.listWeeklyRows(G, '2026-W40', { lockedOnly: false }).map((r) => r.user_id).sort().join();
  assert(users() === 'u1,u2', 120, users());
  db.prepare("UPDATE guild_activity_reports SET status = 'withdrawn' WHERE id = 'rep-next'").run();
  A.buildWeeklySnapshot(G, '2026-W41');
  assert(users() === 'u1', 121, users());
}

// Quantity increase promotes the next waitlisted claim.
{
  R.saveWeeklyConsensusRows(G, '2026-W29', [
    { user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 6000 },
    { user_id: 'u2', ign_registered: 'Mei', last_week_activity: 5000 },
  ], 'admin1');
  R.lockWeeklySnapshot(G, '2026-W29', 'admin1');
  const camp = R.createCampaign(G, { title: 'Qty', weekKey: '2026-W29', status: 'open', items: [{ name: 'Pack', quantity: 1, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } }] }, 'admin1', 'admin');
  const item = R.listRewardItems(camp.id, G)[0];
  const c1 = R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId: 'u1' });
  const c2 = R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId: 'u2' });
  assert(c1.claim.status === 'reserved' && c2.claim.status === 'waitlisted', 111, JSON.stringify([c1.claim, c2.claim]));
  R.updateRewardItem(item.id, G, { quantity: 2 }, 'admin1', 'admin');
  const promotedClaim = R.listClaims(camp.id, G, { userId: 'u2' })[0];
  assert(promotedClaim.status === 'pending_confirmation', 112, JSON.stringify(promotedClaim));
}

// A copy added as paused stays paused even in an open campaign.
{
  const camp = R.getCampaign(R.listCampaigns(G, {}).find((c) => c.title === 'Qty').id, G);
  const copy = R.addRewardItem(camp.id, G, { name: 'Pack (copy)', quantity: 1, status: 'paused', criteria: { conditions: [{ field: 'level', op: '>=', value: 1 }] } }, 'admin1', 'admin');
  assert(copy.status === 'paused', 113, JSON.stringify(copy));
}

// Client reports: a wrong hash is refused, server rematch, forced week.
{
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#888888' } }).png().toBuffer();
  const hash = crypto.createHash('sha256').update(png).digest('hex');
  let threw = false;
  try {
    A.saveClientReport({ guildId: G, weekKey: '2026-W31', submittedBy: 'u1', extraction: { image_sha256: 'f'.repeat(64), rows: [{ row_index: 0, name_raw: 'Volt-Z', activity_value: 5 }] }, imageSha256: hash });
  } catch { threw = true; }
  assert(threw, 114, 'a hash of another image must throw');
  const saved = A.saveClientReport({ guildId: G, weekKey: '2026-W31', submittedBy: 'u1', extraction: {
    image_sha256: hash, week_key: '1999-W01', verification: { status: 'verified' },
    rows: [{ row_index: 0, name_raw: 'Volt-Z', matched_user_id: 'u2', activity_value: 5 }],
  }, imageSha256: hash });
  const data = A.getReportWithRows(saved.reportId, G);
  assert(data.report.week_key === '2026-W31', 115, data.report.week_key);
  assert(data.rows[0].matched_user_id === 'u1', 116, JSON.stringify(data.rows[0]));
}

// Overlapping scheduler ticks share one run.
{
  const [a, b] = await Promise.all([SCHED.tickRewardScheduler({ now: new Date() }), SCHED.tickRewardScheduler({ now: new Date() })]);
  assert(a === b, 117, 'concurrent ticks must share the in-flight run');
}

// ---- HTTP routes ----
const express = (await import('express')).default;
const { registerGuildRewardRoutes } = await import('./src/dashboard/routes/guildRewards.js');
let fakeClient = null;
const requireAuth = (req, res, next) => { req.user = JSON.parse(req.headers['x-test-user'] || '{"userId":"u1","role":"user"}'); next(); };
const requireGuildAccess = (req, res, next) => {
  req.user = JSON.parse(req.headers['x-admin-user'] || '{"userId":"u1","role":"user"}');
  if (req.user.role === 'owner') return next();
  if (req.user.role === 'server_admin' && (req.user.managedGuilds || []).includes(req.params.guildId)) return next();
  return res.status(403).json({ error: 'forbidden' });
};
const app = express(); app.use(express.json());
registerGuildRewardRoutes(app, { requireAuth, optionalAuth: requireAuth, requireGuildAccess, getClientInstance: () => fakeClient });
const server = app.listen(0); const port = server.address().port;
const base = 'http://127.0.0.1:' + port + '/api/guilds/' + G;
const asPlayer = (uid) => ({ 'x-test-user': JSON.stringify({ userId: uid, role: 'user', sharedGuilds: [G] }) });
const asAdmin = () => ({ 'x-admin-user': JSON.stringify({ userId: 'admin1', role: 'server_admin', managedGuilds: [G] }) });
const asAdminMember = () => ({ 'x-test-user': JSON.stringify({ userId: 'admin1', role: 'server_admin', managedGuilds: [G] }) });
const j = async (p, opts = {}) => { const res = await fetch(base + p, opts); const t = await res.text(); let d = null; try { d = JSON.parse(t); } catch { d = { raw: t }; } return { status: res.status, data: d }; };
const jpost = (p, h, body = {}) => j(p, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Confirm gate over HTTP: flagged -> clear 409 for submitter; live admin may accept.
let flagReportId = null;
{
  const id = A.createPendingReport({ guildId: G, weekKey: ENG.submissionWeekAt(new Date()), submittedBy: 'u1', source: 'website', imageSha256: 'h-http-flag' });
  flagReportId = id;
  A.saveExtractorReport({ week_key: ENG.submissionWeekAt(new Date()), image_sha256: 'h-http-flag', verification: { status: 'mismatch' }, rows: [{ row_index: 0, name_raw: 'Volt-Z', matched_user_id: 'u1' }] },
    { guildId: G, submittedBy: 'u1', status: 'flagged', existingId: id });
  let r = await jpost('/activity/reports/' + id + '/confirm', asPlayer('u1'));
  assert(r.status === 409 && /admin/i.test(r.data.error || ''), 120, JSON.stringify(r));
  // Admin of this guild, verified live (DEV_MODE is true in this harness).
  r = await jpost('/activity/reports/' + id + '/confirm', asAdminMember());
  assert(r.status === 200 && r.data.report.status === 'accepted', 121, JSON.stringify(r));
}

// Row resolve: non-admin name-only, own unmatched row, before acceptance.
{
  const id = A.createPendingReport({ guildId: G, weekKey: '2026-W32', submittedBy: 'u1', source: 'website', imageSha256: 'h-resolve-pending' });
  A.saveExtractorReport({ week_key: '2026-W32', image_sha256: 'h-resolve', verification: { status: 'verified' }, rows: [{ row_index: 0, name_raw: 'Mei', matched_user_id: null, activity_value: 900 }] },
    { guildId: G, submittedBy: 'u1', status: 'awaiting_confirm', existingId: id });
  let r = await jpost('/activity/reports/' + id + '/rows/0/resolve', asPlayer('u1'), { userId: 'u2' });
  assert(r.status === 400 || r.status === 403, 122, JSON.stringify(r));
  assert(A.getReportWithRows(id, G).rows[0].matched_user_id === null, 123);
  r = await jpost('/activity/reports/' + id + '/rows/0/resolve', asPlayer('u1'), { name: 'Mei' });
  assert(r.status === 200 && r.data.row.matched_user_id === 'u2', 124, JSON.stringify(r));
  r = await jpost('/activity/reports/' + id + '/rows/0/resolve', asPlayer('u1'), { name: 'Mei' });
  assert(r.status === 409, 125, 'already-matched row must not be re-resolved by non-admin: ' + JSON.stringify(r));
}

// Client endpoint: fake image bytes rejected; missing hash rejected.
{
  const fd = new FormData();
  fd.append('screenshot', new Blob([Buffer.from('not an image')], { type: 'image/png' }), 'x.png');
  fd.append('extraction_json', JSON.stringify({ rows: [{ row_index: 0, name_raw: 'Volt-Z', activity_value: 1 }] }));
  let r = await j('/activity/reports/client', { method: 'POST', headers: asPlayer('u1'), body: fd });
  assert(r.status === 400, 126, JSON.stringify(r));
}

// Draft campaigns hidden from members even with ?status=draft.
{
  const camp = R.createCampaign(G, { title: 'Secret Draft', weekKey: '2026-W30', items: [{ name: 'Hidden', quantity: 1, criteria: { conditions: [{ field: 'level', op: '>=', value: 1 }] } }] }, 'admin1', 'admin');
  const r = await j('/rewards/campaigns?status=draft', { headers: asPlayer('u1') });
  assert(r.status === 200 && !r.data.campaigns.some((c) => c.id === camp.id), 127, JSON.stringify(r.data));
  const detail = await j('/rewards/campaigns/' + camp.id, { headers: asPlayer('u1') });
  assert(detail.status === 404, 128, JSON.stringify(detail));
}

// build-lock of a finished week with no draft rows is a 409, not a 500.
{
  const r = await jpost('/activity/weekly/build-lock', asAdmin(), { weekKey: '2025-W01' });
  assert(r.status === 409, 129, JSON.stringify(r));
}

// Clear-all is owner-only on the server.
{
  const r = await jpost('/rewards/clear-all', asAdmin());
  assert(r.status === 403, 130, JSON.stringify(r));
}

// Announcement channel must belong to this guild.
{
  const camp = R.listCampaigns(G, {}).find((c) => c.title === 'Qty');
  const sentTo = [];
  fakeClient = { isDummy: false, channels: { fetch: async () => ({ id: 'chan-other', guildId: 'guild-2', isTextBased: () => true, send: async (p) => { sentTo.push(p); return { id: 'm1' }; } }) } };
  let r = await jpost('/rewards/campaigns/' + camp.id + '/announce', asAdmin(), { channelId: 'chan-other' });
  assert(r.status === 400 && sentTo.length === 0, 131, JSON.stringify(r));
  fakeClient = null;
}

// Live admin check on member routes: removed admin loses proof image.
{
  const oldDev = process.env.DEV_MODE; process.env.DEV_MODE = 'false';
  fakeClient = { isDummy: false, guilds: { cache: new Map([[G, { id: G, members: { fetch: async () => ({ permissions: { has: () => false } }) } }]]) } };
  const r = await fetch(base + '/activity/reports/' + flagReportId + '/image', { headers: asAdminMember() });
  assert(r.status === 403, 132, 'stale admin token must fail live check, got ' + r.status);
  fakeClient = null; process.env.DEV_MODE = oldDev;
}

// Membership review sends the joined DM only on the transition.
{
  R.requestGuildMembership(G, 'u8', 'Eight', 'u2');
  const sent = [];
  fakeClient = { isDummy: false, users: { fetch: async () => ({ send: async (m) => { sent.push(m); } }), cache: new Map() }, guilds: { cache: new Map() } };
  let r = await jpost('/rewards/memberships/u8/review', asAdmin(), { approve: true });
  assert(r.status === 200 && r.data.membership.transitioned === true, 133, JSON.stringify(r));
  r = await jpost('/rewards/memberships/u8/review', asAdmin(), { approve: true });
  assert(r.status === 200 && r.data.membership.transitioned === false && sent.length === 1, 134, JSON.stringify(r) + ' sent=' + sent.length);
  fakeClient = null;
}

server.close();
process.exit(0);
`;

describe('reward audit regressions (fresh schema)', () => {
  it('week stamping, confirm gate, resolve rules, client hash, draft rebuild, promotion, owner clear-all, live admin, scheduler overlap', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-rewardrules-'));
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
          GUILD_ACTIVITY_IMAGE_DIR: path.join(tmpDir, 'images'),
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
