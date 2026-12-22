import { describe, it, expect } from 'vitest';
import { computeWeeklyConsensus } from './guildActivityConsensus.js';

function item({ reportId, by, at, userId = 'u1', ign = 'Volt-Z', last = 6100, weeklyTable = null, level = 100, pos = 'Army Breaker', card = null, verification = 'verified', trust = 'server_extracted' }) {
  return {
    reportId, submittedBy: by, submittedAt: at, trustLevel: trust,
    verificationStatus: verification, activityKind: 'last_week',
    row: {
      matched_user_id: userId, matched_name: ign, name_raw: ign,
      position: pos, level, online_status: 'Online',
      last_week_activity: last, weekly_activity_table: weeklyTable,
      hero_realm_clears: 2, is_selected: false, card,
    },
  };
}

describe('computeWeeklyConsensus', () => {
  it('static mode wins, per-submitter latest ballot only, progress latest wins', () => {
    const rows = computeWeeklyConsensus([
      item({ reportId: 'r1', by: 's1', at: 1000, card: { weekly_activity_current: 4155, highest_floor: 10 } }),
      item({ reportId: 'r2', by: 's1', at: 2000, card: { weekly_activity_current: 4200, highest_floor: 19 } }),
      item({ reportId: 'r3', by: 's2', at: 3000, card: { weekly_activity_current: 4300, highest_floor: 19 } }),
      item({ reportId: 'r4', by: 's3', at: 2500, last: 6000 }),
      item({ reportId: 'r5', by: 's9', at: 3000, userId: 'u2', ign: 'Newbie', last: 1000, level: 89, pos: 'Apprentice' }),
      item({ reportId: 'r6', by: 's9', at: 3000, userId: null, ign: 'Ghost', last: 9999 }),
    ]);
    expect(rows).toHaveLength(2);
    const u1 = rows.find((r) => r.user_id === 'u1');
    expect(u1.last_week_activity).toBe(6100);
    expect(u1.distinct_submitters).toBe(3);
    expect(u1.agreeing_reports).toBe(2);
    expect(u1.consensus_flags).toContain('last_week_activity_disagreement');
    expect(u1.card.weekly_activity_current).toBe(4300);
    expect(u1.card.highest_floor).toBe(19);
    expect(u1.activity_rank).toBe(1);
    expect(u1.verification_status).toBe('verified');
    expect(rows.find((r) => r.user_id === 'u2').activity_rank).toBe(2);
  });

  it('keeps guild_name and avatar_level from the card detail', () => {
    const rows = computeWeeklyConsensus([
      item({ reportId: 'r1', by: 's1', at: 1000, card: { guild_name: 'Midnight Blades', avatar_level: 100, region: 'Southeast Asia' } }),
    ]);
    expect(rows[0].card.guild_name).toBe('Midnight Blades');
    expect(rows[0].card.avatar_level).toBe(100);
    expect(rows[0].card.region).toBe('Southeast Asia');
  });

  it('progress decrease flags review; card fill from selected screenshots only', () => {
    const rows = computeWeeklyConsensus([
      item({ reportId: 'r1', by: 's1', at: 1000, level: 100, card: { weekly_activity_current: 5000 } }),
      item({ reportId: 'r2', by: 's2', at: 2000, level: 90, card: { weekly_activity_current: 4000 } }),
    ]);
    expect(rows[0].level).toBe(90);
    expect(rows[0].consensus_flags).toContain('level_decreased');
    // Weekly counters keep the highest read; the drop is still flagged.
    expect(rows[0].card.weekly_activity_current).toBe(5000);
    expect(rows[0].consensus_flags).toContain('card_weekly_activity_decreased');
  });

  it('weekly activity keeps the highest read, not the most common or newest', () => {
    const weekly = (o) => ({ ...item({ ...o, last: null }), activityKind: 'weekly_current' });
    // Two Wednesday uploads (3000) must not outvote a Sunday upload (6000),
    // and a Monday read after the in-game reset (200) must not replace it.
    const rows = computeWeeklyConsensus([
      weekly({ reportId: 'w1', by: 's1', at: 1000, weeklyTable: 3000 }),
      weekly({ reportId: 'w2', by: 's2', at: 1100, weeklyTable: 3000 }),
      weekly({ reportId: 'w3', by: 's3', at: 5000, weeklyTable: 6000 }),
      weekly({ reportId: 'w4', by: 's3', at: 6000, weeklyTable: 200 }),
    ]);
    expect(rows[0].weekly_activity_table).toBe(6000);
    expect(rows[0].consensus_flags).toContain('weekly_activity_decreased');
  });

  it('numeric tie: latest reported value wins (no synthetic median), still flagged', () => {
    const rows = computeWeeklyConsensus([
      item({ reportId: 'r1', by: 's1', at: 1000, last: 6100 }),
      item({ reportId: 'r2', by: 's2', at: 2000, last: 9999 }),
    ]);
    expect(rows[0].last_week_activity).toBe(9999);
    expect(rows[0].agreeing_reports).toBe(1);
    expect(rows[0].consensus_flags).toContain('last_week_activity_disagreement');
  });

  it('server ballots outrank client ballots; client-only data is flagged', () => {
    const rows = computeWeeklyConsensus([
      item({ reportId: 's1', by: 'server-user', at: 1000, last: 6100 }),
      item({ reportId: 'c1', by: 'client-a', at: 2000, last: 9999, trust: 'client_extracted' }),
      item({ reportId: 'c2', by: 'client-b', at: 3000, last: 9999, trust: 'client_extracted' }),
    ]);
    expect(rows[0].last_week_activity).toBe(6100);
    expect(rows[0].consensus_flags).not.toContain('client_only_source');

    const clientOnly = computeWeeklyConsensus([
      item({ reportId: 'c1', by: 'client-a', at: 1000, last: 6100, trust: 'client_extracted' }),
      item({ reportId: 'c2', by: 'client-b', at: 2000, last: 9999, trust: 'client_extracted' }),
    ]);
    expect(clientOnly[0].consensus_flags).toContain('client_only_source');
    expect(clientOnly[0].last_week_activity).toBe(9999); // tie -> latest ballot
  });

  it('device-read own row counts directly; other-player rows stay client_only_source hints', () => {
    const rows = computeWeeklyConsensus([
      item({ reportId: 'own', by: 'u1', at: 1000, userId: 'u1', last: 6100, trust: 'client_extracted' }),
      item({ reportId: 'own', by: 'u1', at: 1000, userId: 'u2', ign: 'Mei', last: 9999, trust: 'client_extracted' }),
    ]);
    const own = rows.find((r) => r.user_id === 'u1');
    const other = rows.find((r) => r.user_id === 'u2');
    expect(own.consensus_flags).not.toContain('client_only_source');
    expect(other.consensus_flags).toContain('client_only_source');
  });

  it('no matched users -> empty', () => {
    expect(computeWeeklyConsensus([item({ reportId: 'r', by: 's', at: 1, userId: null })])).toEqual([]);
  });
});
