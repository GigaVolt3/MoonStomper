import { describe, it, expect } from 'vitest';
import {
  normalizeRecurrenceDays,
  computeNextSessionStart,
  findMissedSessions,
  deleteTempChannel,
  createSingleFlight,
  pickGiveawayWinners,
} from './eventSyncService.js';

const DAY = 86400000;

const HEAD = Date.UTC(2026, 7, 1, 12, 30, 0);

describe('normalizeRecurrenceDays', () => {
  it('accepts dashboard 3-letter ids and bot modal full names', () => {
    expect(normalizeRecurrenceDays(['Sat', 'Sun'], 6)).toEqual([6, 0]);
    expect(normalizeRecurrenceDays(['saturday', 'Sunday'], 6)).toEqual([6, 0]);
    expect(normalizeRecurrenceDays(['Mon', 'Wed', 'Fri'], 1)).toEqual([1, 3, 5]);
  });

  it('falls back to the anchor weekday for unknown/empty input', () => {
    expect(normalizeRecurrenceDays([], 4)).toEqual([4]);
    expect(normalizeRecurrenceDays(['Nope'], 2)).toEqual([2]);
    expect(normalizeRecurrenceDays(null, 0)).toEqual([0]);
  });
});

describe('computeNextSessionStart', () => {
  it('weekly Sat+Sun: after the Saturday session comes Sunday, then next Saturday', () => {
    const days = normalizeRecurrenceDays(['Sat', 'Sun'], 6);

    expect(computeNextSessionStart(HEAD, HEAD, days, 'weekly', 0)).toBe(HEAD + DAY);

    expect(computeNextSessionStart(HEAD, HEAD + DAY, days, 'weekly', 0)).toBe(HEAD + 7 * DAY);

    expect(computeNextSessionStart(HEAD, HEAD + 7 * DAY, days, 'weekly', 0)).toBe(HEAD + 8 * DAY);
  });

  it('weekly single day keeps the legacy behaviour (+7 days)', () => {
    const days = normalizeRecurrenceDays(['Sat'], 6);
    expect(computeNextSessionStart(HEAD, HEAD, days, 'weekly', 0)).toBe(HEAD + 7 * DAY);
    expect(computeNextSessionStart(HEAD, HEAD + 21 * DAY, days, 'weekly', 0)).toBe(HEAD + 28 * DAY);
  });

  it('biweekly Sat+Sun: pair every two weeks', () => {
    const days = normalizeRecurrenceDays(['Sat', 'Sun'], 6);

    expect(computeNextSessionStart(HEAD, HEAD, days, 'biweekly', 0)).toBe(HEAD + DAY);

    expect(computeNextSessionStart(HEAD, HEAD + DAY, days, 'biweekly', 0)).toBe(HEAD + 14 * DAY);

    expect(computeNextSessionStart(HEAD, HEAD + 14 * DAY, days, 'biweekly', 0)).toBe(HEAD + 15 * DAY);
  });

  it('honours the recurrence_weeks bound', () => {
    const days = normalizeRecurrenceDays(['Sat'], 6);

    expect(computeNextSessionStart(HEAD, HEAD + 7 * DAY, days, 'weekly', 2)).toBeNull();
    expect(computeNextSessionStart(HEAD, HEAD, days, 'weekly', 2)).toBe(HEAD + 7 * DAY);
  });

  it('monthly means the same calendar day each month (31st falls back, then returns)', () => {
    const jan31 = Date.UTC(2026, 0, 31, 18, 0, 0);
    const feb = computeNextSessionStart(jan31, jan31, [6], 'monthly', 0);
    expect(feb).toBe(Date.UTC(2026, 1, 28, 18, 0, 0));
    const mar = computeNextSessionStart(jan31, feb, [6], 'monthly', 0);
    expect(mar).toBe(Date.UTC(2026, 2, 31, 18, 0, 0));
    const apr = computeNextSessionStart(jan31, mar, [6], 'monthly', 0);
    expect(apr).toBe(Date.UTC(2026, 3, 30, 18, 0, 0));
  });

  it('monthly from the 1st stays on the 1st', () => {
    const jan1 = Date.UTC(2026, 0, 1, 9, 0, 0);
    expect(computeNextSessionStart(jan1, jan1, [4], 'monthly', 0)).toBe(Date.UTC(2026, 1, 1, 9, 0, 0));
    expect(computeNextSessionStart(jan1, Date.UTC(2026, 1, 1, 9, 0, 0), [4], 'monthly', 0)).toBe(Date.UTC(2026, 2, 1, 9, 0, 0));
  });

  it('skips past sessions when asked (catch-up after downtime)', () => {
    const days = normalizeRecurrenceDays(['Sat', 'Sun'], 6);


    expect(computeNextSessionStart(HEAD, HEAD + 10 * DAY, days, 'weekly', 0)).toBe(HEAD + 14 * DAY);
  });
});

describe('findMissedSessions', () => {
  const TWO_H = 2 * 3600000;
  const mk = (id, start, end = start + TWO_H, status = 'published') => ({ id, start_time: start, end_time: end, status });

  it('flags ended sessions that are still published while a newer session is upcoming', () => {


    const members = [
      mk('head', HEAD, HEAD + TWO_H, 'completed'),
      mk('yesterday', HEAD + 15 * DAY, HEAD + 15 * DAY + TWO_H, 'published'),
      mk('next', HEAD + 21 * DAY, HEAD + 21 * DAY + TWO_H, 'published')
    ];
    const now = HEAD + 16 * DAY;
    const missed = findMissedSessions(members, now);
    expect(missed.map(m => m.id)).toEqual(['yesterday']);
  });

  it('never touches the latest session (Case 2 owns it)', () => {
    const members = [
      mk('head', HEAD, HEAD + TWO_H, 'completed'),
      mk('old', HEAD + 7 * DAY, HEAD + 7 * DAY + TWO_H, 'published'),
      mk('latest', HEAD + 14 * DAY, HEAD + 14 * DAY + TWO_H, 'published')
    ];
    const now = HEAD + 20 * DAY;
    expect(findMissedSessions(members, now).map(m => m.id)).toEqual(['old']);
  });

  it('skips already-completed, cancelled and deleted sessions', () => {
    const members = [
      mk('head', HEAD, HEAD + TWO_H, 'completed'),
      mk('cancelled', HEAD + 7 * DAY, HEAD + 7 * DAY + TWO_H, 'cancelled'),
      mk('deleted', HEAD + 14 * DAY, HEAD + 14 * DAY + TWO_H, 'deleted'),
      mk('future', HEAD + 21 * DAY, HEAD + 21 * DAY + TWO_H, 'published')
    ];
    const now = HEAD + 15 * DAY;
    expect(findMissedSessions(members, now)).toEqual([]);
  });

  it('returns nothing for a single-member series (head only)', () => {
    expect(findMissedSessions([mk('head', HEAD)], HEAD + 30 * DAY)).toEqual([]);
  });

  it('handles sessions without end_time (default 2h duration)', () => {
    const members = [
      mk('head', HEAD, HEAD + TWO_H, 'completed'),
      { id: 'no-end', start_time: HEAD + 7 * DAY, status: 'published' },
      mk('future', HEAD + 14 * DAY, HEAD + 14 * DAY + TWO_H, 'published')
    ];
    const now = HEAD + 8 * DAY;
    expect(findMissedSessions(members, now).map(m => m.id)).toEqual(['no-end']);
  });
});

describe('deleteTempChannel', () => {
  it('clears the id only after a successful delete', async () => {
    const calls = [];
    const client = {
      channels: {
        fetch: async (id) => ({
          delete: async (reason) => { calls.push([id, reason]); },
        }),
      },
    };
    await expect(deleteTempChannel(client, 'c1', 'ended')).resolves.toBe(true);
    expect(calls).toEqual([['c1', 'ended']]);
  });

  it('keeps the id on a transient fetch failure (outage-safe)', async () => {
    const client = { channels: { fetch: async () => { throw new Error('ECONNRESET'); } } };
    await expect(deleteTempChannel(client, 'c1', 'ended')).resolves.toBe(false);
  });

  it('keeps the id when delete fails', async () => {
    const client = {
      channels: { fetch: async () => ({ delete: async () => { throw new Error('Missing Permissions'); } }) },
    };
    await expect(deleteTempChannel(client, 'c1', 'ended')).resolves.toBe(false);
  });

  it('clears an already-deleted channel (Discord 10003 Unknown Channel)', async () => {
    const client = {
      channels: {
        fetch: async () => {
          const err = new Error('Unknown Channel');
          err.code = 10003;
          throw err;
        },
      },
    };
    await expect(deleteTempChannel(client, 'gone', 'ended')).resolves.toBe(true);
  });

  it('does nothing without a channel id', async () => {
    await expect(deleteTempChannel({}, null, 'ended')).resolves.toBe(false);
  });
});

describe('pickGiveawayWinners', () => {
  const entry = (id, status = 'accepted') => ({ user_id: id, username: `user-${id}`, status });

  it('draws only accepted entries and clamps to the entry count', () => {
    const winners = pickGiveawayWinners(
      [entry('1'), entry('2'), entry('3'), entry('4', 'tentative'), entry('5', 'declined')],
      10
    );
    expect(winners).toHaveLength(3);
    expect(winners.map((w) => w.user_id).sort()).toEqual(['1', '2', '3']);
  });

  it('honours winner_count and returns stable objects', () => {
    const winners = pickGiveawayWinners([entry('a'), entry('b'), entry('c')], 2, () => 0);
    expect(winners).toHaveLength(2);
    for (const winner of winners) {
      expect(Object.keys(winner).sort()).toEqual(['user_id', 'username']);
    }
  });

  it('returns an empty list when nobody entered', () => {
    expect(pickGiveawayWinners([], 1)).toEqual([]);
    expect(pickGiveawayWinners([entry('x', 'waitlist')], 1)).toEqual([]);
  });
});

describe('createSingleFlight', () => {
  it('skips overlapping ticks and recovers after the first finishes', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let runs = 0;
    const run = createSingleFlight(async () => { runs++; await gate; return 'done'; });

    const first = run();
    const overlapping = run();
    await expect(overlapping).resolves.toEqual({ skipped: true });

    release();
    await expect(first).resolves.toEqual({ skipped: false, value: 'done' });
    expect(runs).toBe(1);

    await expect(run()).resolves.toEqual({ skipped: false, value: 'done' });
    expect(runs).toBe(2);
  });
});
