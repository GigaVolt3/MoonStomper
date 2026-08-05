/**
 * Uniform shuffling with optional reproducible seeding.
 *
 * `arr.sort(() => 0.5 - Math.random())` is not a shuffle: the comparator is
 * inconsistent, so the permutation distribution depends on the engine's sort
 * implementation and is measurably biased toward the input order. Fisher-Yates
 * is uniform, and pairing it with a seeded PRNG makes a bracket reproducible —
 * the same seed plus the same entrant list always yields the same round 1.
 */

/** Mulberry32 — small, fast, well-distributed 32-bit PRNG. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a — maps an arbitrary seed string to a 32-bit integer. */
export function hashSeed(seedStr) {
  let h = 0x811c9dc5;
  const s = String(seedStr ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Builds a random function. With no seed it defers to Math.random, so callers
 * that do not care about reproducibility need no branching.
 * @param {string|number|null} [seed]
 */
export function makeRng(seed) {
  if (seed === null || seed === undefined || seed === '') return Math.random;
  return mulberry32(typeof seed === 'number' ? (seed >>> 0) : hashSeed(seed));
}

/**
 * Uniform Fisher-Yates shuffle. Returns a new array; the input is untouched.
 * @param {Array} arr
 * @param {string|number|null|(() => number)} [seed] seed, or an rng function
 */
export function seededShuffle(arr, seed = null) {
  const out = [...(arr || [])];
  const rand = typeof seed === 'function' ? seed : makeRng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Snake seeding: distributes a strength-ordered list across `groupCount`
 * groups in serpentine order (1,2,3,3,2,1,...) so the strongest entrants are
 * spread apart rather than colliding early. Returns the flattened order.
 *
 * Unused by the bracket generator today: there is no cross-event rating to
 * order entrants by, so round 1 is a seeded *uniform* draw. This is the piece
 * to call once a persistent per-guild rating exists.
 */
export function snakeOrder(ordered, groupCount) {
  const n = Math.max(1, groupCount | 0);
  const groups = Array.from({ length: n }, () => []);
  (ordered || []).forEach((item, i) => {
    const row = Math.floor(i / n);
    const col = i % n;
    groups[row % 2 === 0 ? col : n - 1 - col].push(item);
  });
  return groups.flat();
}
