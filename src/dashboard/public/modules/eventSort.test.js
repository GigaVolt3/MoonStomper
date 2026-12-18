import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseDateMs,
  getItemTimeMs,
  participantTimeMs,
  sortNewestFirst,
  sortSoonestFirst,
  sortUpcomingThenPast,
} from './eventSort.js';

const base = Date.parse('2026-06-01T12:00:00Z');
const iso = (offsetMs) => new Date(base + offsetMs).toISOString();

describe('eventSort date normalisation', () => {
  it('parses ms numbers, second numbers and ISO strings to the same scale', () => {
    expect(parseDateMs(1750000000000)).toBe(1750000000000);
    expect(parseDateMs(1750000000)).toBe(1750000000000);
    expect(parseDateMs('1750000000000')).toBe(1750000000000);
    expect(parseDateMs('1750000000')).toBe(1750000000000);
    expect(parseDateMs('2025-06-15T12:00:00.000Z')).toBe(Date.parse('2025-06-15T12:00:00.000Z'));
    expect(parseDateMs('')).toBeNull();
    expect(parseDateMs(null)).toBeNull();
    expect(parseDateMs('not a date')).toBeNull();
  });

  it('uses start_time then falls back to timestamp/created_at', () => {
    expect(getItemTimeMs({ start_time: iso(0), timestamp: iso(-9999) })).toBe(base);
    expect(getItemTimeMs({ start_time: null, timestamp: base / 1000 })).toBe(base);
    expect(getItemTimeMs({ created_at: iso(1000) })).toBe(base + 1000);
    expect(getItemTimeMs({})).toBe(0);
  });

  it('sorts participant timestamps newest first', () => {
    expect(participantTimeMs({ timestamp: '1750000000' })).toBe(1750000000000);
  });
});

describe('eventSort ordering rules', () => {
  it('past/history lists are newest first, mixed formats handled numerically', () => {
    const older = { id: 'giveaway', start_time: iso(-86400000 * 5) };
    const newer = { id: '3v3', start_time: iso(-3600000) };
    const middle = { id: 'mid', start_time: Math.floor((base - 86400000) / 1000) };
    const out = sortNewestFirst([older, middle, newer]);
    expect(out.map((e) => e.id)).toEqual(['3v3', 'mid', 'giveaway']);
  });

  it('upcoming lists are soonest first', () => {
    const far = { id: 'far', start_time: iso(86400000 * 4) };
    const soon = { id: 'soon', start_time: iso(1000) };
    const mid = { id: 'mid', start_time: iso(86400000) };
    const out = sortSoonestFirst([far, soon, mid]);
    expect(out.map((e) => e.id)).toEqual(['soon', 'mid', 'far']);
  });

  it('breaks ties stably by id', () => {
    const a = { id: 'b', start_time: iso(0) };
    const b = { id: 'a', start_time: iso(0) };
    expect(sortNewestFirst([a, b]).map((e) => e.id)).toEqual(['a', 'b']);
    expect(sortSoonestFirst([a, b]).map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('mixed lists put upcoming first (soonest) then past (newest)', () => {
    const pastOld = { id: 'past-old', created_at: iso(-86400000 * 10) };
    const pastNew = { id: 'past-new', created_at: iso(-86400000 * 2) };
    const futureFar = { id: 'future-far', created_at: iso(86400000 * 5) };
    const futureSoon = { id: 'future-soon', created_at: iso(3600000) };
    const now = base;
    const out = sortUpcomingThenPast(
      [pastOld, futureFar, pastNew, futureSoon],
      (item) => getItemTimeMs(item) < now,
    );
    expect(out.map((e) => e.id)).toEqual(['future-soon', 'future-far', 'past-new', 'past-old']);
  });

  it('does not mutate input arrays', () => {
    const list = [{ id: '1', start_time: iso(1000) }, { id: '2', start_time: iso(0) }];
    const copy = list.slice();
    sortSoonestFirst(list);
    expect(list).toEqual(copy);
  });
});

describe('event/tournament surfaces use the shared ordering helper', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  const read = (rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

  it('userEvents uses newest for history, soonest for upcoming and mixed for signups', () => {
    const src = read('./userEvents.js');
    expect(src).toContain('sortNewestFirst(filtered)');
    expect(src).toContain("sortUpcomingThenPast(filtered, (e) => isHistoricalEvent(e, now), getItemTimeMs)");
    expect(src).toContain('sortSoonestFirst(filtered)');
  });

  it('guildEvents orders history newest first and active soonest first', () => {
    const src = read('./guildEvents.js');
    expect(src).toContain("filterMode === 'history'\n    ? sortNewestFirst(events)\n    : sortSoonestFirst(events)");
  });

  it('tournaments sorts completed newest, active soonest and All mixed', () => {
    const src = read('./tournaments.js');
    expect(src).toContain('sortNewestFirst(filtered)');
    expect(src).toContain('sortSoonestFirst(filtered)');
    expect(src).toContain('sortUpcomingThenPast(filtered');
  });
});
