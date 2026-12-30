import { describe, it, expect } from 'vitest';
import { pairIntoGroups } from './tournamentPairing.js';

const names = (n) => Array.from({ length: n }, (_, i) => `p${i + 1}`);

describe('pairIntoGroups', () => {
  it('uses every entry once', () => {
    for (const [n, size] of [[2, 2], [8, 2], [40, 2], [9, 3], [33, 3]]) {
      const groups = pairIntoGroups(names(n), size, () => 1);
      expect(groups).toHaveLength(n / size);
      expect(groups.flat().sort()).toEqual(names(n).sort());
      expect(groups.every((g) => g.length === size)).toBe(true);
    }
  });

  it('finds the cheapest draw for a small pool', () => {
    // Only p1-p4 and p2-p3 have not met yet.
    const fresh = new Set(['p1|p4', 'p2|p3']);
    const groups = pairIntoGroups(names(4), 2, (g) => (fresh.has([...g].sort().join('|')) ? 0 : 1000));
    expect(groups.map((g) => [...g].sort().join('|')).sort()).toEqual(['p1|p4', 'p2|p3']);
  });

  it('draws a large pool quickly and still avoids rematches', () => {
    // Everybody has met their four neighbours, and no pairing is free.
    const cost = ([a, b]) => {
      const gap = Math.abs(Number(a.slice(1)) - Number(b.slice(1)));
      return (gap <= 2 ? 1000 : 0) + gap;
    };
    const started = performance.now();
    const groups = pairIntoGroups(names(128), 2, cost);
    expect(performance.now() - started).toBeLessThan(3000);
    expect(groups.some((g) => cost(g) >= 1000)).toBe(false);
  });
});
