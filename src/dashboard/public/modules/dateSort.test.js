import { describe, it, expect } from 'vitest';
import {
  parseDateMs,
  weekKeyMs,
  firstDateMs,
  campaignTimeMs,
  sortNewestFirst,
  sortSoonestFirst,
  sortUpcomingThenPast,
} from './dateSort.js';

describe('dateSort helpers', () => {
  it('normalises ms, seconds and ISO strings to ms', () => {
    const sec = 1700000000;
    const ms = 1700000000000;
    expect(parseDateMs(sec)).toBe(ms);
    expect(parseDateMs(ms)).toBe(ms);
    expect(parseDateMs('1700000000')).toBe(ms);
    expect(parseDateMs('1700000000000')).toBe(ms);
    expect(parseDateMs('2023-11-14T22:13:20.000Z')).toBe(ms);
    expect(parseDateMs('')).toBeNull();
    expect(parseDateMs('not-a-date')).toBeNull();
  });

  it('parses ISO week keys to Monday UTC and chooses closes date for rewards', () => {
    expect(weekKeyMs('2026-W01')).toBe(Date.UTC(2025, 11, 29));
    expect(weekKeyMs('nope')).toBeNull();
    expect(campaignTimeMs({ closes_at: '2026-12-20T15:00:00Z', week_key: '2026-W50' }))
      .toBe(Date.parse('2026-12-20T15:00:00Z'));
    expect(campaignTimeMs({ closes_at: '', week_key: '2026-W50' })).toBe(weekKeyMs('2026-W50'));
  });

  it('firstDateMs follows the supplied key priority', () => {
    const row = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z' };
    expect(firstDateMs(row, ['updated_at', 'created_at'])).toBe(Date.parse('2026-02-01T00:00:00Z'));
    expect(firstDateMs(row, ['created_at', 'updated_at'])).toBe(Date.parse('2026-01-01T00:00:00Z'));
  });

  it('sorts newest first with stable id tie-break and does not mutate input', () => {
    const input = [
      { id: 'b', created_at: '2026-01-02T00:00:00Z' },
      { id: 'c', created_at: 1767225600 },
      { id: 'a', created_at: '2026-01-02T00:00:00Z' },
    ];
    const out = sortNewestFirst(input, (x) => firstDateMs(x, ['created_at']));
    expect(out.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(input.map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });

  it('sorts soonest first for upcoming dated items', () => {
    const input = [
      { id: 'later', closes_at: 2000 },
      { id: 'sooner', closes_at: 1000 },
    ];
    expect(sortSoonestFirst(input, campaignTimeMs).map((x) => x.id)).toEqual(['sooner', 'later']);
  });

  it('puts upcoming soonest first then past newest first', () => {
    const now = 10000;
    const items = [
      { id: 'past-old', at: 1000 },
      { id: 'future-later', at: 20000 },
      { id: 'past-new', at: 5000 },
      { id: 'future-soon', at: 12000 },
    ];
    const out = sortUpcomingThenPast(items, (x) => x.at < now, (x) => x.at);
    expect(out.map((x) => x.id)).toEqual(['future-soon', 'future-later', 'past-new', 'past-old']);
  });
});
