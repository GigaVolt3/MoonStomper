import { describe, it, expect } from 'vitest';
import { weekdaysToUtc, weekdaysToLocal } from './weekdays.js';

const INDIA = -330;
const NEW_YORK = 300;

describe('repeat days', () => {
  it('stay the same when local and UTC share the day', () => {
    const start = Date.parse('2027-01-02T12:30:00Z'); // 6 PM Saturday in India
    expect(weekdaysToUtc(['Sat', 'Sun'], start, INDIA)).toEqual(['Sat', 'Sun']);
  });

  it('move a day when the start is past midnight on one side only', () => {
    const india = Date.parse('2027-01-02T20:30:00Z'); // 2 AM Sunday in India
    expect(weekdaysToUtc(['Sun'], india, INDIA)).toEqual(['Sat']);
    expect(weekdaysToLocal(['Sat'], india, INDIA)).toEqual(['Sun']);
    const newYork = Date.parse('2027-01-03T01:00:00Z'); // 8 PM Saturday in New York
    expect(weekdaysToUtc(['Sat'], newYork, NEW_YORK)).toEqual(['Sun']);
    expect(weekdaysToLocal(['Sun'], newYork, NEW_YORK)).toEqual(['Sat']);
  });

  it('accept full names and ignore anything else', () => {
    expect(weekdaysToUtc(['Saturday', 'x', null], 0, INDIA)).toEqual(['Sat']);
    expect(weekdaysToUtc(undefined, 0, INDIA)).toEqual([]);
    expect(weekdaysToLocal('["Sat","Sun"]', 0, INDIA)).toEqual(['Sat', 'Sun']);
  });
});
