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
const assert = (cond, code, extra) => { if (!cond) { console.error('assert failed', code, extra || ''); process.exit(code); } };
const hasCode = (fn, code) => { try { fn(); return false; } catch (e) { return e.code === code; } };

const G = 'guild-fix';
for (const [uid, name] of [['u1', 'Volt-Z'], ['u2', 'Mei'], ['u3', 'Newbie']]) {
  db.prepare('INSERT INTO profiles (user_id, username, profile_data, updated_at) VALUES (?, ?, ?, ?)').run(
    uid, 'p-' + uid, JSON.stringify({ game_username: name, game_uid: '001960892' + uid.slice(-1) }), Date.now());
  R.requestGuildMembership(G, uid, name, uid);
  R.reviewGuildMembership(G, uid, { approve: true }, 'admin1', 'admin');
}

// RW-05: rows about other players in a device-read report are stored as hints.
{
  const hash = 'a'.repeat(64);
  const saved = A.saveClientReport({
    guildId: G, weekKey: '2026-W10', submittedBy: 'u1', imageSha256: hash,
    extraction: {
      image_sha256: hash,
      verification: { status: 'verified' },
      rows: [
        { row_index: 0, name_raw: 'Volt-Z', activity_value: 6100, level: 100, flags: [] },
        { row_index: 1, name_raw: 'Mei', activity_value: 9999, level: 100, flags: [] },
      ],
    },
  });
  const data = A.getReportWithRows(saved.reportId, G);
  const own = data.rows.find((r) => String(r.matched_user_id) === 'u1');
  const other = data.rows.find((r) => String(r.matched_user_id) === 'u2');
  assert(own && !own.flags.includes('client_only_source'), 1, JSON.stringify(own));
  assert(other && other.flags.includes('client_only_source'), 2, JSON.stringify(other));
}

// RW-06: a claim resting on a flagged row is a request, not a reservation.
{
  R.saveWeeklyConsensusRows(G, '2026-W01', [
    { user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 6100, verification_status: 'verified', consensus_flags: ['client_only_source', 'level_decreased'] },
    { user_id: 'u2', ign_registered: 'Mei', last_week_activity: 5000, verification_status: 'verified', consensus_flags: [] },
  ], 'admin1');
  R.lockWeeklySnapshot(G, '2026-W01', 'admin1');
  const camp = R.createCampaign(G, {
    title: 'Flagged Pack', weekKey: '2026-W01', status: 'open',
    items: [{ name: 'Chest', quantity: 1, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } }],
  }, 'admin1', 'admin');
  const item = R.listRewardItems(camp.id, G)[0];
  const flagged = R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId: 'u1' });
  assert(flagged.claim.status === 'applied', 3, JSON.stringify(flagged.claim));
  assert(flagged.claim.slot_number == null, 4, JSON.stringify(flagged.claim));
  assert(flagged.claim.eligibility_snapshot.requires_leader_confirmation === true, 5, JSON.stringify(flagged.claim.eligibility_snapshot));
  assert(flagged.claim.eligibility_snapshot.consensus_flags.includes('client_only_source'), 6, JSON.stringify(flagged.claim.eligibility_snapshot));
  // A clean player can still take the slot the flagged request did not reserve.
  const clean = R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId: 'u2' });
  assert(clean.claim.status === 'reserved' && clean.claim.slot_number === 1, 7, JSON.stringify(clean.claim));
  // Leaders confirm through the existing hand-out button.
  assert(R.markDistributed(flagged.claim.id, G, 'admin1', 'admin').status === 'distributed', 8);

  // Failed verification alone also needs leader confirmation, including at lock.
  R.saveWeeklyConsensusRows(G, '2026-W02', [
    { user_id: 'u3', ign_registered: 'Newbie', last_week_activity: 6000, verification_status: 'mismatch', consensus_flags: [] },
  ], 'admin1');
  const camp2 = R.createCampaign(G, {
    title: 'Pre-lock Flagged', weekKey: '2026-W02', status: 'open',
    items: [{ name: 'Crate', quantity: 1, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } }],
  }, 'admin1', 'admin');
  const item2 = R.listRewardItems(camp2.id, G)[0];
  const pre = R.claimReward({ campaignId: camp2.id, itemId: item2.id, guildId: G, userId: 'u3' });
  assert(pre.claim.status === 'applied', 9, JSON.stringify(pre.claim));
  R.lockWeeklySnapshot(G, '2026-W02', 'admin1');
  const afterLock = R.listClaims(camp2.id, G, { userId: 'u3' })[0];
  assert(afterLock.status === 'applied', 10, JSON.stringify(afterLock));
  assert(afterLock.eligibility_snapshot.requires_leader_confirmation === true, 11, JSON.stringify(afterLock.eligibility_snapshot));
}

// RW-15: closing ends waitlists and unanswered pending offers, keeps reserved.
{
  R.saveWeeklyConsensusRows(G, '2026-W03', [
    { user_id: 'u1', ign_registered: 'Volt-Z', last_week_activity: 6100, verification_status: 'verified', consensus_flags: [] },
    { user_id: 'u2', ign_registered: 'Mei', last_week_activity: 5000, verification_status: 'verified', consensus_flags: [] },
    { user_id: 'u3', ign_registered: 'Newbie', last_week_activity: 4000, verification_status: 'verified', consensus_flags: [] },
  ], 'admin1');
  R.lockWeeklySnapshot(G, '2026-W03', 'admin1');
  const camp = R.createCampaign(G, {
    title: 'Closing Pack', weekKey: '2026-W03', status: 'open', allowMultipleRewards: true,
    items: [
      { name: 'Pack A', quantity: 1, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } },
      { name: 'Pack B', quantity: 1, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } },
    ],
  }, 'admin1', 'admin');
  const items = R.listRewardItems(camp.id, G);
  const itemA = items.find((i) => i.name === 'Pack A');
  const itemB = items.find((i) => i.name === 'Pack B');
  const a1 = R.claimReward({ campaignId: camp.id, itemId: itemA.id, guildId: G, userId: 'u1' });
  const a2 = R.claimReward({ campaignId: camp.id, itemId: itemA.id, guildId: G, userId: 'u2' });
  const a3 = R.claimReward({ campaignId: camp.id, itemId: itemA.id, guildId: G, userId: 'u3' });
  assert(a1.claim.status === 'reserved' && a2.claim.status === 'waitlisted' && a3.claim.status === 'waitlisted', 12);
  const rel = R.releaseClaim(a1.claim.id, G, 'admin1', 'admin', { reason: 'promote' });
  assert(rel.promoted && rel.promoted.user_id === 'u2' && rel.promoted.status === 'pending_confirmation', 13, JSON.stringify(rel));
  const reserved = R.claimReward({ campaignId: camp.id, itemId: itemB.id, guildId: G, userId: 'u1' });
  assert(reserved.claim.status === 'reserved', 14, JSON.stringify(reserved.claim));

  const past = Date.now() - 60000;
  R.updateCampaign(camp.id, G, { closesAt: new Date(past).toISOString() }, 'admin1', 'admin');
  const closed = R.closeDueCampaigns({ now: new Date() });
  assert(closed >= 1 && R.getCampaign(camp.id, G).status === 'closed', 15, JSON.stringify(R.getCampaign(camp.id, G)));
  const claims = R.listClaims(camp.id, G);
  const byId = Object.fromEntries(claims.map((c) => [c.id, c]));
  assert(rel.promoted.id === a2.claim.id, 16, JSON.stringify([rel.promoted.id, a2.claim.id]));
  const pendingClaim = byId[rel.promoted.id];
  assert(pendingClaim && pendingClaim.status === 'expired' && !pendingClaim.reserved_expires_at, 17, JSON.stringify(pendingClaim));
  assert(byId[a3.claim.id].status === 'expired', 18, JSON.stringify(byId[a3.claim.id]));
  assert(byId[reserved.claim.id].status === 'reserved', 19, JSON.stringify(byId[reserved.claim.id]));
  const auditRows = db.prepare("SELECT * FROM reward_audit_log WHERE campaign_id = ? AND action = 'claim_expired'").all(camp.id) || [];
  assert(auditRows.length === 2 && auditRows.every((r) => r.reason === 'campaign_closed' && r.after_status === 'expired'), 20, JSON.stringify(auditRows));
  assert(hasCode(() => R.confirmPromotion(pendingClaim.id, G, 'u2'), 'INVALID_STATE'), 21);
  assert(R.markDistributed(reserved.claim.id, G, 'admin1', 'admin').status === 'distributed', 22);
}

const rows = (list) => list.map(([user_id, points]) => ({ user_id, ign_registered: user_id, last_week_activity: points, verification_status: 'verified', consensus_flags: [] }));
const over = (value) => ({ conditions: [{ field: 'last_week_activity', op: '>=', value }] });

// A round that closed before the points were saved: the winner keeps the place,
// everybody else gets an end instead of waiting for a place that never frees.
{
  const camp = R.createCampaign(G, { title: 'Closed early', weekKey: '2026-W04', status: 'open', items: [{ name: 'One', quantity: 1, criteria: over(1000) }] }, 'admin1', 'admin');
  const item = R.listRewardItems(camp.id, G)[0];
  for (const userId of ['u1', 'u2']) R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId });
  R.updateCampaign(camp.id, G, { closesAt: new Date(Date.now() - 60000).toISOString() }, 'admin1', 'admin');
  R.closeDueCampaigns({ now: new Date() });
  R.saveWeeklyConsensusRows(G, '2026-W04', rows([['u1', 6000], ['u2', 5000]]), 'admin1');
  R.lockWeeklySnapshot(G, '2026-W04', 'admin1');
  const states = R.listClaims(camp.id, G).map((c) => c.status).sort();
  assert(JSON.stringify(states) === '["expired","reserved"]', 30, JSON.stringify(states));
}

// One reward per player also counts for a reward they do not qualify for yet.
{
  const camp = R.createCampaign(G, { title: 'One each', weekKey: '2026-W04', status: 'open', items: [
    { name: 'Easy', quantity: 1, criteria: over(1000) }, { name: 'Hard', quantity: 1, criteria: over(9000) },
  ] }, 'admin1', 'admin');
  const items = R.listRewardItems(camp.id, G);
  const pick = (name) => items.find((i) => i.name === name).id;
  R.claimReward({ campaignId: camp.id, itemId: pick('Easy'), guildId: G, userId: 'u1' });
  let second = null;
  try { second = R.claimReward({ campaignId: camp.id, itemId: pick('Hard'), guildId: G, userId: 'u1' }); } catch (e) { second = e.code; }
  assert(typeof second === 'string', 31, JSON.stringify(second));
}

// Handing out more than planned, then freeing one: nobody is promoted into a
// place that does not exist. Taking a hand-out back gives the place an end.
{
  const camp = R.createCampaign(G, { title: 'Overbooked', weekKey: '2026-W05', status: 'open', items: [{ name: 'One', quantity: 1, criteria: over(1000) }] }, 'admin1', 'admin');
  const item = R.listRewardItems(camp.id, G)[0];
  R.saveWeeklyConsensusRows(G, '2026-W05', rows([['u1', 6000], ['u2', 5000], ['u3', 4000]]), 'admin1');
  R.lockWeeklySnapshot(G, '2026-W05', 'admin1');
  const [c1, c2, c3] = ['u1', 'u2', 'u3'].map((userId) => R.claimReward({ campaignId: camp.id, itemId: item.id, guildId: G, userId }).claim);
  assert(c1.status === 'reserved' && c2.status === 'waitlisted' && c3.status === 'waitlisted', 32, JSON.stringify([c1.status, c2.status, c3.status]));
  R.markDistributed(c2.id, G, 'admin1', 'admin');
  const freed = R.releaseClaim(c1.id, G, 'admin1', 'admin', { reason: 'x' });
  assert(!freed.promoted && R.getClaim(c3.id, G).status === 'waitlisted', 33, JSON.stringify(freed));

  const camp2 = R.createCampaign(G, { title: 'Undo', weekKey: '2026-W05', status: 'open', items: [{ name: 'One', quantity: 1, criteria: over(1000) }] }, 'admin1', 'admin');
  const held = R.claimReward({ campaignId: camp2.id, itemId: R.listRewardItems(camp2.id, G)[0].id, guildId: G, userId: 'u1' }).claim;
  R.markDistributed(held.id, G, 'admin1', 'admin');
  R.undoDistributed(held.id, G, 'admin1', 'admin');
  const back = R.getClaim(held.id, G);
  assert(back.status === 'reserved' && back.reserved_expires_at > Date.now(), 34, JSON.stringify(back));
}

// A schedule that opens no round says why.
{
  const reasons = [];
  const s = R.createSchedule(G, { name: 'Later', title: 'Later', recurrence: 'weekly', startAt: new Date(Date.now() + 7 * 86400000).toISOString(), items: [{ name: 'One', quantity: 1, criteria: over(1000) }] }, 'admin1', 'admin');
  R.generateCampaignsForSchedule(s.id, G, { onSkip: (r) => reasons.push(r) });
  R.setScheduleEnabled(s.id, G, false, 'admin1', 'admin');
  R.generateCampaignsForSchedule(s.id, G, { onSkip: (r) => reasons.push(r) });
  assert(JSON.stringify(reasons) === '["not_started","paused"]' && reasons.every((r) => R.NO_ROUND_REASONS[r]), 35, JSON.stringify(reasons));
}
process.exit(0);
`;

describe('reward fixes: client hints, flagged claims, campaign close', () => {
  it('keeps hints and flagged claims for the leader, ends waitlists on close, never overbooks, explains skipped rounds', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-rewardfixes-'));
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
