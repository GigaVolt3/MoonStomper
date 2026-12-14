import { describe, it, expect } from 'vitest';
import {
  validateCriteria,
  evaluateCriteria,
  countEligible,
  normalizeSchedule,
  computeOccurrences,
  getSubmissionDeadline,
  getSubmissionWindow,
  submissionWeekAt,
  isSubmissionOpenAt,
  isLastWeekGraceAt,
  activityTargetWeek,
  buildCampaignFromSchedule,
} from './rewardEngine.js';

const voltz = {
  last_week_activity: 6100, hero_realm_clears: 2, level: 100,
  activity_rank: 3, position: 'Army Breaker', ign_registered: 'Volt-Z',
  card: { highest_floor: 19, weekly_activity_current: 4155 },
};
const low = {
  last_week_activity: 100, hero_realm_clears: 0, level: 89,
  activity_rank: 40, position: 'Apprentice', ign_registered: 'Newbie', card: null,
};

describe('criteria validation + evaluation', () => {
  it('AND numeric + position, OR logic, missing card field fails', () => {
    const and = { logic: 'AND', conditions: [
      { field: 'last_week_activity', op: '>=', value: 5000 },
      { field: 'position', op: 'in', value: ['Army Breaker', 'Guild Steward'] },
    ] };
    expect(evaluateCriteria(and, voltz).eligible).toBe(true);
    expect(evaluateCriteria(and, low).eligible).toBe(false);
    expect(countEligible(and, [voltz, low])).toBe(1);

    const or = { logic: 'OR', conditions: [
      { field: 'last_week_activity', op: '>=', value: 9000 },
      { field: 'highest_floor', op: '>=', value: 19 },
    ] };
    expect(evaluateCriteria(or, voltz).eligible).toBe(true);
    expect(evaluateCriteria(or, low).eligible).toBe(false);

    const cardOnly = { logic: 'AND', conditions: [{ field: 'highest_floor', op: '>=', value: 10 }] };
    const missing = evaluateCriteria(cardOnly, low);
    expect(missing.eligible).toBe(false);
    expect(missing.results[0].missing).toBe(true);
  });

  it('rejects unknown fields and bad ops/values', () => {
    expect(validateCriteria({ conditions: [{ field: 'password', op: '>=', value: 1 }] }).valid).toBe(false);
    expect(validateCriteria({ conditions: [{ field: 'position', op: '>=', value: 'x' }] }).valid).toBe(false);
    expect(validateCriteria({ conditions: [{ field: 'level', op: '>=', value: 'abc' }] }).valid).toBe(false);
    expect(validateCriteria({ conditions: [] }).valid).toBe(false);
    expect(evaluateCriteria({ conditions: [{ field: 'nope', op: '=', value: 1 }] }, voltz).eligible).toBe(false);
  });
});

describe('recurrence computation', () => {
  it('weekly in Asia/Kolkata: wall time preserved, week offset -1', () => {
    const occ = computeOccurrences({
      name: 'Weekly', recurrence_type: 'weekly', timezone: 'Asia/Kolkata',
      start_at: '2026-01-05T10:00:00+05:30', run_time: '10:00',
      dataset_week_offset_weeks: -1, duration_hours: 48,
    }, { from: new Date('2026-01-01T00:00:00Z'), count: 3 });
    expect(occ.map((o) => o.opens_at.toISOString())).toEqual([
      '2026-01-05T04:30:00.000Z',
      '2026-01-12T04:30:00.000Z',
      '2026-01-19T04:30:00.000Z',
    ]);
    expect(occ[0].week_key).toBe('2026-W01');
    expect(occ[0].closes_at.toISOString()).toBe('2026-01-07T04:30:00.000Z');
  });

  it('until stops the walk at occurrences that have opened, matching a full walk', () => {
    const schedule = {
      recurrence_type: 'weekly', timezone: 'Asia/Kolkata',
      start_at: '2025-01-05T10:00:00+05:30', run_time: '10:00',
    };
    const now = new Date('2026-12-13T21:00:00Z');
    const t0 = Date.now();
    const bounded = computeOccurrences(schedule, { from: new Date(schedule.start_at), until: now, count: 10000 });
    const boundedMs = Date.now() - t0;
    const full = computeOccurrences(schedule, { from: new Date(schedule.start_at), count: 200 })
      .filter((o) => o.opens_at.getTime() <= now.getTime());
    expect(bounded.map((o) => o.occurrence_index)).toEqual(full.map((o) => o.occurrence_index));
    expect(bounded.length).toBeGreaterThan(100);
    expect(bounded.length).toBeLessThan(110);
    expect(boundedMs).toBeLessThan(1000);
  });

  it('an open-ended 10,000-occurrence walk stays fast (formatter cache)', () => {
    const t0 = Date.now();
    const occ = computeOccurrences({
      recurrence_type: 'weekly', timezone: 'Europe/London', start_at: '2026-12-20T18:00:00Z', run_time: '18:00',
    }, { from: new Date('2026-12-01T00:00:00Z'), count: 10000 });
    expect(occ.length).toBe(10000);
    // Uncached this took several seconds locally and ~1 min on 0.15 CPU.
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('biweekly weekly skips alternate weeks', () => {
    const occ = computeOccurrences({
      recurrence_type: 'weekly', recurrence_interval: 2, timezone: 'UTC',
      start_at: '2026-01-05T10:00:00Z',
    }, { from: new Date('2026-01-01T00:00:00Z'), count: 3 });
    expect(occ.map((o) => o.opens_at.toISOString().slice(0, 10))).toEqual(['2026-01-05', '2026-01-19', '2026-02-02']);
  });

  it('custom weekdays Mon/Wed/Fri', () => {
    const occ = computeOccurrences({
      recurrence_type: 'custom_weekdays', recurrence_weekdays: [1, 3, 5],
      timezone: 'UTC', start_at: '2026-01-07T09:00:00Z',
    }, { from: new Date('2026-01-01T00:00:00Z'), count: 4 });
    expect(occ.map((o) => o.opens_at.toISOString().slice(0, 10))).toEqual([
      '2026-01-07', '2026-01-09', '2026-01-12', '2026-01-14',
    ]);
  });

  it('daily every 3 days and monthly day clamping (Jan 31 -> Feb 28)', () => {
    const daily = computeOccurrences({
      recurrence_type: 'daily', recurrence_interval: 3, timezone: 'UTC', start_at: '2026-01-01T08:00:00Z',
    }, { count: 3 });
    expect(daily.map((o) => o.opens_at.toISOString().slice(0, 10))).toEqual(['2026-01-01', '2026-01-04', '2026-01-07']);

    const monthly = computeOccurrences({
      recurrence_type: 'monthly_day', monthly_day_of_month: 31, timezone: 'UTC', start_at: '2026-01-31T10:00:00Z',
    }, { count: 3 });
    expect(monthly.map((o) => o.opens_at.toISOString().slice(0, 10))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });

  it('monthly second Monday', () => {
    const occ = computeOccurrences({
      recurrence_type: 'monthly_weekday', monthly_ordinal: 2, monthly_weekday: 1,
      timezone: 'UTC', start_at: '2026-01-12T10:00:00Z',
    }, { count: 2 });
    expect(occ.map((o) => o.opens_at.toISOString().slice(0, 10))).toEqual(['2026-01-12', '2026-02-09']);
  });

  it('max_occurrences and end_at cutoffs', () => {
    const capped = computeOccurrences({
      recurrence_type: 'weekly', timezone: 'UTC', start_at: '2026-01-05T10:00:00Z', max_occurrences: 2,
    }, { count: 10 });
    expect(capped).toHaveLength(2);
    const ended = computeOccurrences({
      recurrence_type: 'weekly', timezone: 'UTC', start_at: '2026-01-05T10:00:00Z', end_at: '2026-01-15T00:00:00Z',
    }, { count: 10 });
    expect(ended.map((o) => o.opens_at.toISOString().slice(0, 10))).toEqual(['2026-01-05', '2026-01-12']);
  });

  it('DST: America/New_York weekly 10:00 shifts UTC offset in March', () => {
    const occ = computeOccurrences({
      recurrence_type: 'weekly', timezone: 'America/New_York',
      start_at: '2026-03-02T15:00:00Z', run_time: '10:00',
    }, { count: 2 });
    expect(occ.map((o) => o.opens_at.toISOString())).toEqual([
      '2026-03-02T15:00:00.000Z', // EST
      '2026-03-09T14:00:00.000Z', // EDT after Mar 8 spring-forward
    ]);
  });

  it('buildCampaignFromSchedule copies items deeply and applies templates', () => {
    const schedule = {
      id: 'sched1', name: 'Weekly Rewards', recurrence_type: 'weekly', timezone: 'UTC',
      start_at: '2026-01-05T10:00:00Z', auto_open: true,
      title_template: '{guild} - {week} - #{count}',
    };
    const items = [{ name: 'Pack', quantity: 2, criteria: { logic: 'AND', conditions: [{ field: 'level', op: '>=', value: 100 }] } }];
    const occurrence = {
      occurrence_at: new Date('2026-01-05T10:00:00Z'),
      opens_at: new Date('2026-01-05T10:00:00Z'),
      closes_at: new Date('2026-01-07T10:00:00Z'),
      week_key: '2026-W01', occurrence_index: 3,
    };
    const built = buildCampaignFromSchedule(schedule, occurrence, items, { snapshotLocked: true, guildName: 'Midnight Blades' });
    expect(built.campaign.title).toBe('Midnight Blades - 2026-W01 - #3');
    expect(built.campaign.status).toBe('open');
    const builtUnlocked = buildCampaignFromSchedule(schedule, occurrence, items, { snapshotLocked: false, guildName: 'Midnight Blades' });
    expect(builtUnlocked.campaign.status).toBe('open');
    expect(built.campaign.occurrence_key).toBe('sched1:1767607200000');
    built.items[0].criteria.conditions[0].value = 1;
    expect(items[0].criteria.conditions[0].value).toBe(100);
  });
});

describe('submission deadline (default Monday 15:00 UTC, customizable)', () => {
  it('defaults and window boundaries', () => {
    const deadline = getSubmissionDeadline('2026-W50');
    expect(deadline.toISOString()).toBe('2026-12-14T15:00:00.000Z');
    const win = getSubmissionWindow('2026-W50');
    expect(win.opens_at.toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(isSubmissionOpenAt('2026-12-14T14:59:59Z', '2026-W50')).toBe(true);
    expect(isSubmissionOpenAt('2026-12-14T15:00:00Z', '2026-W50')).toBe(false);
    expect(isSubmissionOpenAt('2026-12-07T23:59:59Z', '2026-W50')).toBe(false);
    expect(isSubmissionOpenAt('2026-12-08T00:00:00Z', '2026-W50')).toBe(true);
    // Monday before 15:00 still belongs to last week; after the deadline the
    // closed week stays current until the next week opens on Tuesday.
    expect(isSubmissionOpenAt('2026-12-14T21:30:00Z', '2026-W51')).toBe(false);
    expect(submissionWeekAt('2026-12-13T18:59:59Z')).toBe('2026-W50');
    expect(submissionWeekAt('2026-12-14T14:59:59Z')).toBe('2026-W50');
    expect(submissionWeekAt('2026-12-14T15:00:00Z')).toBe('2026-W50');
    expect(submissionWeekAt('2026-12-14T21:00:00Z')).toBe('2026-W50');
    expect(submissionWeekAt('2026-12-15T00:00:00Z')).toBe('2026-W51');
    expect(submissionWeekAt('2026-12-15T00:30:00Z')).toBe('2026-W51');
    // Last Week's Activity screenshots: Monday only, before the deadline.
    expect(isLastWeekGraceAt('2026-12-14T14:00:00Z')).toBe(true);
    expect(isLastWeekGraceAt('2026-12-14T15:00:00Z')).toBe(false);
    expect(isLastWeekGraceAt('2026-12-14T21:00:00Z')).toBe(false);
    expect(isLastWeekGraceAt('2026-12-13T19:00:00Z')).toBe(false);
    expect(isLastWeekGraceAt('2026-12-15T10:00:00Z')).toBe(false);
    expect(activityTargetWeek('2026-W50', 'last_week', '2026-12-14T14:00:00Z')).toBe('2026-W50');
    expect(activityTargetWeek('2026-W51', 'last_week', '2026-12-15T10:00:00Z')).toBe('2026-W50');
  });

  it('custom weekday/time/timezone', () => {
    const cfg = { submission_deadline_weekday: 5, submission_deadline_time: '18:30', submission_deadline_timezone: 'Asia/Kolkata' };
    // Friday of ISO W50 2026 is Dec 11; 18:30 IST = 13:00 UTC.
    expect(getSubmissionDeadline('2026-W50', cfg).toISOString()).toBe('2026-12-11T13:00:00.000Z');
  });

  it('normalizeSchedule defaults deadline to Monday 15:00 UTC', () => {
    const s = normalizeSchedule({ name: 'X', start_at: '2026-01-05T10:00:00Z' });
    expect(s.submission_deadline_weekday).toBe(1);
    expect(s.submission_deadline_time).toBe('15:00');
    expect(s.submission_deadline_timezone).toBe('UTC');
    expect(s.dataset_week_offset_weeks).toBe(-1);
  });
});

describe('points field aliasing', () => {
  it('a last_week_activity rule matches rows that only have weekly_activity_table (and vice versa)', () => {
    const rule = (field) => ({ logic: 'AND', conditions: [{ field, op: '>=', value: 3000 }] });
    expect(evaluateCriteria(rule('last_week_activity'), { weekly_activity_table: 4155 }).eligible).toBe(true);
    expect(evaluateCriteria(rule('weekly_activity_table'), { last_week_activity: 4155 }).eligible).toBe(true);
    expect(evaluateCriteria(rule('last_week_activity'), { weekly_activity_table: 2000 }).eligible).toBe(false);
  });
});
