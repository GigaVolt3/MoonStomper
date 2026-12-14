import { describe, it, expect } from 'vitest';
import {
  REASON_FIXES,
  rewardProblems,
  unresolvedOwnRows,
  canConfirmReport,
  pointsLabelForRow,
  rewardStepperStates,
} from './rewardsFlow.js';

const mine = { name_raw: 'Lin', matched_name: 'Lin', matched_user_id: 'u1', weekly_activity_table: 1180, flags: [] };

describe('rewardsFlow reason map (R3 parity fixtures)', () => {
  it('maps wrong tab, duplicate and name-not-found to fixes', () => {
    const codes = (r) => rewardProblems(r, [], 'Lin').map((p) => p.code);
    expect(codes({ verification: { status: 'rejected', reasons: ['wrong_week_tab'] } })).toContain('wrong_week_tab');
    expect(codes({ verification: { status: 'rejected', reasons: ['wrong_week_tab_monday'] } })).toContain('wrong_week_tab_monday');
    expect(codes({ verification: { status: 'rejected', reasons: ['duplicate_content'] } })).toContain('duplicate_content');
    expect(codes({ verification: { status: 'flagged', reasons: ['claimed_ign_not_in_screenshot'] } })).toContain('claimed_ign_not_in_screenshot');
    for (const c of ['wrong_week_tab', 'wrong_week_tab_monday', 'duplicate_content', 'claimed_ign_not_in_screenshot']) {
      expect(REASON_FIXES[c].title).toBeTruthy();
      expect(REASON_FIXES[c].fix).toBeTruthy();
    }
  });

  it('flags cropped/unreadable own rows and a missing own row', () => {
    const unreadable = rewardProblems(
      { verification: { status: 'partial' } },
      [{ ...mine, flags: ['activity_missing'] }],
      'Lin',
    );
    expect(unreadable.map((p) => p.code)).toContain('cropped_unreadable');
    const missing = rewardProblems({ verification: { status: 'verified' } }, [], 'Lin');
    expect(missing.map((p) => p.code)).toContain('name_not_found');
  });

  it('ok result has no problems', () => {
    expect(rewardProblems({ verification: { status: 'verified' } }, [mine], 'Lin')).toEqual([]);
  });

  it('allows confirmation when bottom UID is unreadable in a cropped or resized image', () => {
    const partialCrop = { status: 'flagged', verification: { status: 'partial', reasons: ['uid_not_readable_in_screenshot'] } };
    expect(rewardProblems(partialCrop, [mine], 'Lin')).toEqual([]);
    expect(canConfirmReport(partialCrop, [mine], 'Lin')).toBe(true);
  });
});

describe('rewardsFlow confirm gate (G6)', () => {
  const ok = { status: 'awaiting_confirm', verification: { status: 'verified' } };
  it('allows confirm only when clean', () => {
    expect(canConfirmReport(ok, [mine], 'Lin')).toBe(true);
    expect(canConfirmReport({ ...ok, verification: { status: 'rejected', reasons: ['wrong_week_tab'] } }, [mine], 'Lin')).toBe(false);
    expect(canConfirmReport(ok, [], 'Lin')).toBe(false);
    expect(canConfirmReport({ ...ok, status: 'accepted' }, [mine], 'Lin')).toBe(false);
  });

  it('unmatched own row blocks confirm and is resolvable by row_index', () => {
    const unmatched = { ...mine, matched_user_id: null, flags: ['name_unmatched'], row_index: 6 };
    expect(canConfirmReport(ok, [unmatched], 'Lin')).toBe(false);
    expect(unresolvedOwnRows([unmatched], 'Lin')).toEqual([{ row: unmatched, rowIndex: 6 }]);
    expect(unresolvedOwnRows([mine], 'Lin')).toEqual([]);
  });
});

describe('rewardsFlow points label (G7)', () => {
  it('uses activity_kind first, then field heuristic', () => {
    expect(pointsLabelForRow({ activity_kind: 'last_week', weekly_activity_table: 5 })).toBe('last week');
    expect(pointsLabelForRow({ activity_kind: 'weekly_current', last_week_activity: 5 })).toBe('this week');
    expect(pointsLabelForRow({ last_week_activity: 5 })).toBe('last week');
    expect(pointsLabelForRow({ weekly_activity_table: 5 })).toBe('this week');
  });
});

describe('standalone guild-rewards.html redirect (R1)', () => {
  it('maps /guild-rewards.html to the SPA route', async () => {
    const { SERVER_PAGE_REDIRECTS } = await import('../js/route-redirects.js');
    expect(SERVER_PAGE_REDIRECTS).toContainEqual({ from: '/guild-rewards.html', to: '/guild-rewards', status: 301 });
  });
});

describe('rewardsFlow stepper (G8)', () => {
  it('join states: current, pending current, rejected blocked', () => {
    expect(rewardStepperStates({})[0]).toBe('cur');
    expect(rewardStepperStates({ pending: true })[0]).toBe('cur');
    expect(rewardStepperStates({ rejected: true })[0]).toBe('blocked');
  });

  it('approved flow advances one current step at a time', () => {
    expect(rewardStepperStates({ approved: true })).toEqual(['done', 'cur', 'todo', 'todo']);
    expect(rewardStepperStates({ approved: true, tipsSeen: true })).toEqual(['done', 'done', 'cur', 'todo']);
    expect(rewardStepperStates({ approved: true, tipsSeen: true, hasScore: true })).toEqual(['done', 'done', 'done', 'cur']);
    expect(rewardStepperStates({ approved: true, hasScore: true, hasClaim: true })).toEqual(['done', 'done', 'done', 'done']);
  });
});

describe('week rollover (mirrors the server submissionWeekAt)', () => {
  it('Monday stays last week all day; Tuesday starts the new week', async () => {
    const { submissionWeekKeyAt, isoWeekKeyOf } = await import('./rewardsFlow.js');
    expect(isoWeekKeyOf(new Date('2026-12-13T21:00:00Z'))).toBe('2026-W50');
    expect(submissionWeekKeyAt(new Date('2026-12-13T18:59:59Z'))).toBe('2026-W50');
    expect(submissionWeekKeyAt(new Date('2026-12-14T14:00:00Z'))).toBe('2026-W50');
    expect(submissionWeekKeyAt(new Date('2026-12-14T15:00:00Z'))).toBe('2026-W50');
    expect(submissionWeekKeyAt(new Date('2026-12-14T21:00:00Z'))).toBe('2026-W50');
    expect(submissionWeekKeyAt(new Date('2026-12-15T00:00:00Z'))).toBe('2026-W51');
    expect(submissionWeekKeyAt(new Date('2026-12-15T12:00:00Z'))).toBe('2026-W51');
    expect(submissionWeekKeyAt(new Date('2026-12-15T12:00:00Z'), -1)).toBe('2026-W50');
  });
});
