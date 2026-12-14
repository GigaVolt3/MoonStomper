import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const script = `
const { initializeMemorySchemas } = await import('./src/database/memoryDb.js');
initializeMemorySchemas();
const R = await import('./src/database/rewardDb.js');
const assert = (cond, code) => { if (!cond) { console.error('assert failed code', code); process.exit(code); } };
const hasCode = (fn, code) => { try { fn(); return false; } catch (e) { return e.code === code; } };

const G = 'guild-1';
const week = '2026-W01';
R.saveWeeklyConsensusRows(G, week, [
  { user_id: 'u1', ign_registered: 'Volt-Z', position: 'Army Breaker', level: 100, last_week_activity: 6100, hero_realm_clears: 2, activity_rank: 1 },
  { user_id: 'u2', ign_registered: 'Mei', position: 'Guild Steward', level: 100, last_week_activity: 5000, hero_realm_clears: 2, activity_rank: 2 },
  { user_id: 'u3', ign_registered: 'Newbie', position: 'Apprentice', level: 89, last_week_activity: 100, hero_realm_clears: 0, activity_rank: 40 },
], 'admin1');
const locked = R.lockWeeklySnapshot(G, week, 'admin1');
assert(locked.version === 1 && locked.count === 3, 2);

// Weekly schedule: Mondays 10:00 UTC, campaign targets previous ISO week.
const schedule = R.createSchedule(G, {
  name: 'Weekly Rewards', recurrence_type: 'weekly', timezone: 'UTC',
  start_at: '2026-01-05T10:00:00Z', run_time: '10:00',
  dataset_week_offset_weeks: -1, auto_open: true,
  items: [
    { name: 'Pack A', quantity: 1, criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: 5000 }] } },
    { name: 'Pack B', quantity: 1, criteria: { logic: 'AND', conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } },
  ],
}, 'owner1', 'owner');
assert(schedule && schedule.id, 3);
assert(schedule.submission_deadline_weekday === 1 && schedule.submission_deadline_time === '15:00' && schedule.submission_deadline_timezone === 'UTC', 4);
assert(R.listScheduleItems(schedule.id, G).length === 2, 5);

// Generate the Jan 5 occurrence (targets W01, snapshot locked + auto_open -> open).
const generated = R.generateCampaignsForSchedule(schedule.id, G, { now: new Date('2026-01-05T11:00:00Z') });
assert(generated.length === 1, 6);
const campaign = generated[0];
assert(campaign.week_key === '2026-W01', 7);
assert(campaign.status === 'open', 8);
const items = R.listRewardItems(campaign.id, G);
assert(items.length === 2, 9);
const itemA = items.find(i => i.name === 'Pack A');
const itemB = items.find(i => i.name === 'Pack B');
assert(itemA && itemB && itemA.status === 'active', 10);
assert(R.countEligibleForItem(itemA.id, G) === 2, 11);

// Membership gate: u1 cannot claim before leader approval, then can.
assert(hasCode(() => R.claimReward({ campaignId: campaign.id, itemId: itemA.id, guildId: G, userId: 'u1' }), 'NOT_GUILD_MEMBER'), 28);
R.requestGuildMembership(G, 'u1', 'Volt-Z', 'u1');
R.reviewGuildMembership(G, 'u1', { approve: true }, 'admin1', 'admin');
R.requestGuildMembership(G, 'u2', 'Mei', 'u2');
R.reviewGuildMembership(G, 'u2', { approve: true }, 'admin1', 'admin');
assert(R.getGuildMembership(G, 'u1').status === 'approved', 29);

// FCFS: u1 reserves Pack A slot 1; u2 waitlists on A; u3 not eligible anywhere.
const c1 = R.claimReward({ campaignId: campaign.id, itemId: itemA.id, guildId: G, userId: 'u1' });
assert(c1.claim.status === 'reserved' && c1.claim.slot_number === 1, 12);
const c2 = R.claimReward({ campaignId: campaign.id, itemId: itemA.id, guildId: G, userId: 'u2' });
assert(c2.claim.status === 'waitlisted', 13);
assert(hasCode(() => R.claimReward({ campaignId: campaign.id, itemId: itemB.id, guildId: G, userId: 'u3' }), 'NOT_GUILD_MEMBER'), 14);
// Idempotent re-claim returns existing claim.
const c1again = R.claimReward({ campaignId: campaign.id, itemId: itemA.id, guildId: G, userId: 'u1' });
assert(c1again.existing === true && c1again.claim.id === c1.claim.id, 15);

// Release u1 -> u2 promoted to pending_confirmation -> confirm -> reserved.
const rel = R.releaseClaim(c1.claim.id, G, 'admin1', 'admin', { reason: 'test release' });
assert(rel.promoted && rel.promoted.user_id === 'u2' && rel.promoted.status === 'pending_confirmation', 16);
const confirmed = R.confirmPromotion(rel.promoted.id, G, 'u2');
assert(confirmed.status === 'reserved', 17);

// Distribute + player confirms receipt.
const dist = R.markDistributed(confirmed.id, G, 'admin1', 'admin');
assert(dist.status === 'distributed', 18);
const recv = R.confirmReceived(dist.id, G, 'u2');
assert(recv.status === 'received', 19);

// Criteria locked after claims exist on Pack A.
assert(hasCode(() => R.updateRewardItem(itemA.id, G, { criteria: { conditions: [{ field: 'level', op: '>=', value: 1 }] } }, 'admin1'), 'CRITERIA_LOCKED'), 20);

// Cross-guild isolation: nothing visible or claimable from guild-2.
assert(R.getCampaign(campaign.id, 'guild-2') === null, 21);
assert(hasCode(() => R.claimReward({ campaignId: campaign.id, itemId: itemA.id, guildId: 'guild-2', userId: 'u1' }), 'NOT_FOUND'), 22);

// Counters + CSV.
const counters = R.getCampaignCounters(campaign.id, G);
const packA = counters.items.find(i => i.item.id === itemA.id);
assert(packA.counts.received === 1 && packA.remaining === 0 && packA.eligible === 2, 23);
const csv = R.exportClaimsCsv(campaign.id, G);
assert(csv.includes('u2') && csv.includes('received'), 24);

// Next occurrence Jan 12 generates a fresh W02 draft (no locked snapshot -> draft even with auto_open).
const gen2 = R.generateCampaignsForSchedule(schedule.id, G, { now: new Date('2026-01-12T11:00:00Z') });
assert(gen2.length === 1 && gen2[0].week_key === '2026-W02' && gen2[0].status === 'open', 25); // auto_open publishes pre-lock; applications evaluate at lock
// Idempotent: generating again at same instant creates no duplicate.
assert(R.generateCampaignsForSchedule(schedule.id, G, { now: new Date('2026-01-12T11:00:00Z') }).length === 0, 26);

// Pre-lock application: members can apply before the week locks; the lock
// evaluates applications in application-time order.
R.requestGuildMembership(G, 'u3', 'Newbie', 'u3');
R.reviewGuildMembership(G, 'u3', { approve: true }, 'admin1', 'admin');
// A player who does not qualify yet can still tick the reward: they stay on the list as not_eligible.
const c3 = R.claimReward({ campaignId: campaign.id, itemId: itemB.id, guildId: G, userId: 'u3' });
assert(c3.notQualified === true && c3.claim.status === 'not_eligible' && c3.claim.queue_kind === 'applied', 41);
const preCamp = R.createCampaign(G, {
  title: 'Pre-lock Pack', weekKey: '2026-W02', status: 'open',
  items: [{ name: 'Pre Pack', quantity: 1, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 5000 }] } }],
}, 'admin1', 'admin');
const preItem = R.listRewardItems(preCamp.id, G)[0];
const appliedRes = R.claimReward({ campaignId: preCamp.id, itemId: preItem.id, guildId: G, userId: 'u3' });
assert(appliedRes.claim.status === 'applied', 44);
// Leader hands a reward out by hand before the week is judged, then undoes it:
// the campaign stays open and the claim returns to applied.
const manual = R.markDistributed(appliedRes.claim.id, G, 'admin1', 'admin');
assert(manual.status === 'distributed', 60);
assert(R.getCampaign(preCamp.id, G).status === 'open', 61);
const undone = R.undoDistributed(appliedRes.claim.id, G, 'admin1', 'admin');
assert(undone.status === 'applied' && undone.distributed_at == null, 62);
assert(hasCode(() => R.undoDistributed(appliedRes.claim.id, G, 'admin1', 'admin'), 'INVALID_STATE'), 63);
// Undo after a player confirmed receipt goes back to reserved (the status before giving).
assert(R.undoDistributed(recv.id, G, 'admin1', 'admin').status === 'reserved', 64);
R.saveWeeklyConsensusRows(G, '2026-W02', [
  { user_id: 'u3', ign_registered: 'Newbie', position: 'Apprentice', level: 90, last_week_activity: 6000, hero_realm_clears: 1, activity_rank: 1 },
], 'admin1');
R.lockWeeklySnapshot(G, '2026-W02', 'admin1');
const evaluatedClaim = R.listClaims(preCamp.id, G, { userId: 'u3' })[0];
assert(evaluatedClaim && evaluatedClaim.status === 'reserved' && evaluatedClaim.slot_number === 1, 45);
assert(R.getCampaign(preCamp.id, G).snapshot_version === 1, 46);

// Standby: when every slot is taken, players can still apply even with the
// campaign waitlist disabled. They get next priority when a slot frees.
const sbCamp = R.createCampaign(G, {
  title: 'Standby Pack', weekKey: '2026-W01', status: 'open', allowWaitlist: false,
  items: [{ name: 'Standby Chest', quantity: 1, criteria: { conditions: [{ field: 'last_week_activity', op: '>=', value: 1000 }] } }],
}, 'admin1', 'admin');
const sbItem = R.listRewardItems(sbCamp.id, G)[0];
const sb1 = R.claimReward({ campaignId: sbCamp.id, itemId: sbItem.id, guildId: G, userId: 'u1' });
assert(sb1.claim.status === 'reserved' && sb1.claim.slot_number === 1, 47);
const sb2 = R.claimReward({ campaignId: sbCamp.id, itemId: sbItem.id, guildId: G, userId: 'u2' });
assert(sb2.claim.status === 'waitlisted' && sb2.claim.queue_kind === 'standby', 48);
const sbRel = R.releaseClaim(sb1.claim.id, G, 'admin1', 'admin', { reason: 'standby test' });
assert(sbRel.promoted && sbRel.promoted.user_id === 'u2' && sbRel.promoted.status === 'pending_confirmation', 49);
assert(R.confirmPromotion(sbRel.promoted.id, G, 'u2').status === 'reserved', 50);

// Pausing schedule stops further generation.
R.setScheduleEnabled(schedule.id, G, false, 'owner1', 'owner');
assert(R.generateCampaignsForSchedule(schedule.id, G, { now: new Date('2026-01-19T11:00:00Z') }).length === 0, 27);

// Admin can also release an already-distributed claim (e.g., player got reward automatically in-game).
{
  const rc = R.claimReward({ campaignId: campaign.id, itemId: itemB.id, guildId: G, userId: 'u1' });
  R.markDistributed(rc.claim.id, G, 'admin1', 'admin');
  const releasedGiven = R.releaseClaim(rc.claim.id, G, 'admin1', 'admin', { reason: 'auto in-game' });
  assert(releasedGiven.claim.status === 'released', 30);
}

process.exit(0);
`;

describe('rewardDb integration (fresh schema)', () => {
  it('schedule generation, FCFS claim, waitlist promotion, lifecycle, isolation', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-rewarddb-'));
    try {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: repoRoot,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          MEM_DB_PATH: path.join(tmpDir, 'memory.db'),
          GITHUB_DB_LOCAL_DIR: path.join(tmpDir, 'ghdb'),
        },
        encoding: 'utf8',
        timeout: 90000,
      });
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 180000);
});
