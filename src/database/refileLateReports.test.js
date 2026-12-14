import { describe, it, expect, vi } from 'vitest';

// A fake db: records updates, returns canned reports.
function makeDb(reports) {
  const updates = [];
  return {
    updates,
    prepare(sql) {
      if (/SELECT id, guild_id, week_key/.test(sql)) return { all: () => reports };
      if (/SELECT id FROM guild_activity_reports/.test(sql)) return { get: () => null };
      if (/UPDATE guild_activity_reports/.test(sql)) return { run: (wk, id) => updates.push(['report', wk, id]) };
      if (/UPDATE guild_activity_report_rows/.test(sql)) return { run: (wk, id) => updates.push(['rows', wk, id]) };
      return { all: () => [], get: () => null, run: () => {} };
    },
    transaction: (fn) => fn,
  };
}

describe('refileLateReports', () => {
  it('moves a post-deadline report into the new week only after the Tuesday window opens', async () => {
    vi.resetModules();
    const reports = [
      // Tuesday 01:00 UTC: W51 has opened (Tuesday 00:00), belongs to W51
      { id: 'late', guild_id: 'g', week_key: '2026-W50', created_at: Date.parse('2026-12-15T01:00:00Z'), image_sha256: 'a' },
      // 12:00 UTC Sunday: still inside the W50 window
      { id: 'ontime', guild_id: 'g', week_key: '2026-W50', created_at: Date.parse('2026-12-13T12:00:00Z'), image_sha256: 'b' },
      // Monday 21:00 UTC: after the deadline but before the Tuesday window: stays
      { id: 'gap', guild_id: 'g', week_key: '2026-W50', created_at: Date.parse('2026-12-14T21:00:00Z'), image_sha256: 'c' },
    ];
    const fake = makeDb(reports);
    vi.doMock('./memoryDb.js', () => ({ db: fake }));
    vi.doMock('./githubDbSync.js', () => ({ markTableDirty: () => {} }));
    vi.doMock('./rewardDb.js', () => ({ saveWeeklyConsensusRows: () => 0, lockWeeklySnapshot: () => ({}), hasLockedSnapshot: () => false }));
    vi.doMock('./db.js', () => ({ getBasicMetadataList: () => [] }));
    const { refileLateReports } = await import('./guildActivityDb.js');
    expect(refileLateReports()).toBe(1);
    expect(fake.updates).toEqual([['report', '2026-W51', 'late'], ['rows', '2026-W51', 'late']]);
    // idempotent: the moved report now says W51, whose next window has not opened
    reports[0].week_key = '2026-W51';
    fake.updates.length = 0;
    expect(refileLateReports()).toBe(0);
    vi.doUnmock('./memoryDb.js');
  });
});
