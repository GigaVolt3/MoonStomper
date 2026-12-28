import { describe, it, expect } from 'vitest';
import {
  weekRangeText, weekText, rowForWeek, earlierRow, uploadedThisWeek, hasOpenRoundClaim, roundInfo, leaderRoundNote, pastClaimText,
} from './reward-week.js';

const now = new Date('2026-12-28T10:00:00Z');

describe('reward weeks', () => {
  it('writes a week as dates', () => {
    expect(weekRangeText('2026-W50', now)).toBe('7–13 Dec');
    expect(weekRangeText('2026-W53', now)).toBe('28 Dec – 3 Jan');
    expect(weekRangeText('2025-W10', now)).toBe('3–9 Mar 2025');
    expect(weekRangeText('soon', now)).toBe('soon');
  });

  it('names this week and last week, also over New Year', () => {
    expect(weekText('2026-W52', '2026-W52', now)).toBe('This week (21–27 Dec)');
    expect(weekText('2026-W51', '2026-W52', now)).toBe('Last week (14–20 Dec)');
    expect(weekText('2026-W50', '2026-W52', now)).toBe('7–13 Dec');
    expect(weekText('2026-W53', '2027-W01', now)).toBe('Last week (28 Dec – 3 Jan)');
  });

  it('never shows an old score as this week', () => {
    const status = {
      current_week: '2026-W52', current: null,
      weekly: { week_key: '2026-W51', last_week_activity: 6455 },
      reports: [{ week_key: '2026-W50', status: 'accepted' }],
    };
    expect(rowForWeek(status, '2026-W52')).toBe(null);
    expect(earlierRow(status).last_week_activity).toBe(6455);
    expect(uploadedThisWeek(status)).toBe(false);
    status.reports.unshift({ week_key: '2026-W52', status: 'flagged' });
    expect(uploadedThisWeek(status)).toBe(true);
    status.reports[0].status = 'rejected';
    expect(uploadedThisWeek(status)).toBe(false);
  });

  it('takes the row of the week a reward is judged on', () => {
    const status = {
      current_week: '2026-W52',
      current: { week_key: '2026-W52', weekly_activity_table: 100 },
      saved_weeks: [{ week_key: '2026-W51', last_week_activity: 5000 }],
    };
    expect(rowForWeek(status, '2026-W51').last_week_activity).toBe(5000);
    expect(rowForWeek(status, '2026-W52').weekly_activity_table).toBe(100);
    expect(rowForWeek(status, '2026-W50')).toBe(null);
  });

  it('counts only choices of open rounds as done', () => {
    expect(hasOpenRoundClaim([{ status: 'received', round_open: false }])).toBe(false);
    expect(hasOpenRoundClaim([{ status: 'applied', round_open: true }])).toBe(true);
    expect(hasOpenRoundClaim([{ status: 'released', round_open: true }])).toBe(false);
  });

  it('says when nobody can get a reward', () => {
    const c = (points) => ({ week_key: '2026-W51', points });
    expect(roundInfo(c({ saved: true }), { last_week_activity: 1 })).toMatchObject({ state: 'judged', canPick: true, note: '' });
    expect(roundInfo(c({ saved: true }), null).note).toContain('You have no saved points');
    expect(roundInfo(c({ saved: false, upload_open: true, reports: 0 }), null).state).toBe('collecting');
    expect(roundInfo(c({ saved: false, upload_open: false, reports: 2 }), null).state).toBe('checking');
    const empty = roundInfo(c({ saved: false, upload_open: false, reports: 0 }), null);
    expect(empty).toMatchObject({ state: 'empty', canPick: false });
    expect(empty.note).toContain('14–20 Dec');
  });

  it('tells the leader what to do', () => {
    const c = (points) => ({ week_key: '2026-W51', points });
    expect(leaderRoundNote(c({ saved: true }))).toBe('Judged on the points of 14–20 Dec.');
    expect(leaderRoundNote(c({ saved: false, upload_open: false, reports: 1 }))).toContain('1 screenshot for 14–20 Dec still needs your check');
    expect(leaderRoundNote(c({ saved: false, upload_open: false, reports: 0 }))).toContain('nobody can get these rewards');
  });

  it('never leaves a finished round "waiting"', () => {
    expect(pastClaimText('applied')).toBe('Not given in this round.');
    expect(pastClaimText('received')).toBe('You received it.');
  });
});
