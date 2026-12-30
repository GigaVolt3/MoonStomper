// Splits a pool of tournament entries into groups of `size` with the lowest
// total cost. Small pools are searched exhaustively. Larger ones are not: the
// number of possible pairings grows so fast (24 entries already have more than
// 300 billion) that a full search would freeze the bot and the website, so they
// start from a cheapest-partner draw that is improved by swapping entries
// between groups until no swap helps.

const EXHAUSTIVE_LIMIT = { 2: 10, 3: 9 };
const RESTARTS = 4;
const MAX_PASSES = 50;

function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function exhaustive(pool, size, groupCost) {
  let best = null;
  let bestCost = Infinity;

  function place(remaining, groups, cost) {
    if (cost >= bestCost) return;
    if (remaining.length < size) {
      const total = remaining.length ? cost + groupCost(remaining) : cost;
      if (total < bestCost) {
        bestCost = total;
        best = remaining.length ? [...groups, [...remaining]] : [...groups];
      }
      return;
    }
    const [first, ...rest] = remaining;
    const pick = (start, group) => {
      if (group.length === size) {
        const used = new Set(group);
        place(rest.filter((p) => !used.has(p)), [...groups, group], cost + groupCost(group));
        return;
      }
      for (let i = start; i < rest.length && bestCost > 0; i++) pick(i + 1, [...group, rest[i]]);
    };
    pick(0, [first]);
  }

  place(pool, [], 0);
  return best || [];
}

function greedy(pool, size, groupCost) {
  const remaining = [...pool];
  const groups = [];
  while (remaining.length) {
    const group = [remaining.shift()];
    while (group.length < size && remaining.length) {
      let pickIdx = 0;
      let pickCost = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const cost = groupCost([...group, remaining[i]]);
        if (cost < pickCost) { pickCost = cost; pickIdx = i; }
      }
      group.push(remaining.splice(pickIdx, 1)[0]);
    }
    groups.push(group);
  }
  return groups;
}

function improve(groups, groupCost) {
  const costs = groups.map((g) => groupCost(g));
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false;
    for (let a = 0; a < groups.length; a++) {
      for (let b = a + 1; b < groups.length; b++) {
        for (let i = 0; i < groups[a].length; i++) {
          for (let j = 0; j < groups[b].length; j++) {
            if (costs[a] + costs[b] === 0) continue;
            const nextA = [...groups[a]];
            const nextB = [...groups[b]];
            [nextA[i], nextB[j]] = [nextB[j], nextA[i]];
            const costA = groupCost(nextA);
            const costB = groupCost(nextB);
            if (costA + costB < costs[a] + costs[b]) {
              groups[a] = nextA; groups[b] = nextB;
              costs[a] = costA; costs[b] = costB;
              changed = true;
            }
          }
        }
      }
    }
    if (!changed) break;
  }
  return costs.reduce((sum, c) => sum + c, 0);
}

export function pairIntoGroups(pool, size, groupCost) {
  if (!pool?.length) return [];
  if (pool.length < size) return [[...pool]];
  if (pool.length <= (EXHAUSTIVE_LIMIT[size] || size)) return exhaustive(pool, size, groupCost);

  let best = null;
  let bestCost = Infinity;
  for (let attempt = 0; attempt < RESTARTS && bestCost > 0; attempt++) {
    const groups = greedy(attempt === 0 ? pool : shuffle(pool), size, groupCost);
    const cost = improve(groups, groupCost);
    if (cost < bestCost) { bestCost = cost; best = groups; }
  }
  return best;
}
