// Synthetic test harness for the tournament engine placement/finals logic.
// Extracts the pure functions from eventSyncService.js and validates the
// Grand Final series + deadlock placement behavior against stub DB functions.

import fs from 'fs';

const src = fs.readFileSync('src/services/eventSyncService.js', 'utf8');

// Brace-depth-aware function extraction (handles nested braces).
function extractFunctions(source, names) {
  const out = {};
  for (const name of names) {
    const startMatch = source.match(new RegExp(`function ${name}\\([^{]*\\{`));
    if (!startMatch) throw new Error(`Cannot find function ${name}`);
    const start = startMatch.index;
    let depth = 0;
    let i = source.indexOf('{', start);
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    out[name] = source.slice(start, i + 1);
  }
  return out;
}

const fns = extractFunctions(src, [
  'extractUserIdFromKey',
  'parsePlacementPosition',
  'placementKey',
  'writeParticipantPlacement',
  'computeEliminatedRanking',
  'resolvePlacementMatch',
  'advanceTournamentRoundCore'
]);

const combined = `
  ${fns.extractUserIdFromKey}
  ${fns.parsePlacementPosition}
  ${fns.placementKey}
  ${fns.writeParticipantPlacement}
  ${fns.computeEliminatedRanking}
  ${fns.resolvePlacementMatch}
  ${fns.advanceTournamentRoundCore}
  return {
    extractUserIdFromKey, parsePlacementPosition, placementKey,
    writeParticipantPlacement, computeEliminatedRanking,
    resolvePlacementMatch, advanceTournamentRoundCore
  };
`;

const factory = new Function(
  'getEvent', 'updateEvent', 'createTournamentMatch', 'getTournamentMatches',
  'updateParticipantPlacement', combined
);

let failures = 0;
function check(name, cond, detail = '') {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.log(`  ❌ ${name} ${detail}`);
  }
}

const BYE = 'BYE§BYE§BYE (Auto-Advance)';

function createEngine() {
  const matches = [];
  const event = {
    id: 'e1',
    tournament_format: '1v1',
    placement_mode: 'podium_only',
    max_lives: 1,
    podium_json: '{}',
    winners_json: '[]',
    status: 'active'
  };
  const placements = [];

  const getEvent = () => event;
  const getTournamentMatches = () => matches;
  const updateEvent = (eventId, updates) => Object.assign(event, updates);
  const createTournamentMatch = md => {
    const existing = matches.find(m => m.id === md.id);
    if (existing) Object.assign(existing, md);
    else matches.push({ ...md });
  };
  const updateParticipantPlacement = (eventId, userId, rank) => {
    placements.push({ eventId, userId, rank });
  };

  const engine = factory(getEvent, updateEvent, createTournamentMatch, getTournamentMatches, updateParticipantPlacement);

  function mkMatch(num, round, p1, p2, extra = {}) {
    createTournamentMatch({
      id: `m${num}`,
      event_id: 'e1',
      match_number: num,
      round,
      player_ids: [p1, p2].filter(Boolean),
      winner_id: null,
      status: 'pending',
      ...extra
    });
  }

  // Mirrors setAndAdvanceMatchWinner: placement matches resolve and stop;
  // other matches advance the round when their round is fully done.
  function declareWinner(matchId, winnerId) {
    const m = matches.find(x => x.id === matchId);
    if (!m) throw new Error(`No match ${matchId}`);
    m.status = 'completed';
    m.winner_id = winnerId;
    if (m.is_placement_match === 1) {
      engine.resolvePlacementMatch('e1', m, winnerId);
      return;
    }
    const round = m.round || 1;
    const roundDone = matches.filter(x => (x.round || 1) === round)
      .every(x => x.status === 'completed' || x.status === 'cancelled');
    if (!roundDone) return;
    if (matches.some(x => (x.round || 1) === round + 1)) return;
    engine.advanceTournamentRoundCore('e1', round, winnerId);
  }

  function cancelMatch(matchId) {
    const m = matches.find(x => x.id === matchId);
    m.status = 'cancelled';
    m.winner_id = null;
    if (m.is_placement_match === 1) {
      engine.resolvePlacementMatch('e1', m, null);
      return;
    }
    const round = m.round || 1;
    const roundDone = matches.filter(x => (x.round || 1) === round)
      .every(x => x.status === 'completed' || x.status === 'cancelled');
    if (!roundDone) return;
    if (matches.some(x => (x.round || 1) === round + 1)) return;
    engine.advanceTournamentRoundCore('e1', round, null);
  }

  // Completes every pending match of a round with a caller-picked winner,
  // letting the engine spawn the next round as the round finishes.
  function completeRound(round, pickWinner) {
    const pending = matches
      .filter(m => m.round === round && m.status === 'pending' && m.is_placement_match !== 1)
      .sort((a, b) => a.match_number - b.match_number);
    for (const m of pending) {
      const winner = pickWinner(m) || m.player_ids[0];
      declareWinner(m.id, winner);
    }
  }

  return { event, matches, placements, mkMatch, declareWinner, cancelMatch, completeRound };
}

const P = id => `${id}§${id}Discord§${id}Ign`;

// ── 1. 2-player 1-life: no deadlock, no placement match ─────────────────
console.log('\n=== 2 players / 1 life: clean champion, no placement ===');
{
  const t = createEngine();
  t.mkMatch(1, 1, P('A'), P('B'));
  t.completeRound(1, () => P('A'));
  check('event completed', t.event.status === 'completed', t.event.status);
  const podium = JSON.parse(t.event.podium_json);
  check('champion A / runner-up B', podium['1st'] === P('A') && podium['2nd'] === P('B'), JSON.stringify(podium));
  check('no placement matches', !t.matches.some(m => m.is_placement_match === 1));
}

// ── 2. 4 players / 1 life: deadlock for 3rd → placement, then resolve ──
console.log('\n=== 4 players / 1 life: deadlock for #3 spawns placement ===');
{
  const t = createEngine();
  t.mkMatch(1, 1, P('A'), P('B'));
  t.mkMatch(2, 1, P('C'), P('D'));
  t.completeRound(1, m => m.player_ids.includes(P('A')) ? P('A') : P('C'));

  const r2 = t.matches.filter(m => m.round === 2 && m.is_placement_match !== 1);
  check('grand final round spawned (A vs C)', r2.length === 1 &&
    r2[0].player_ids.includes(P('A')) && r2[0].player_ids.includes(P('C')), JSON.stringify(r2));
  t.completeRound(2, () => P('A'));

  const placements = t.matches.filter(m => m.is_placement_match === 1);
  check('exactly one placement match (B vs D for #3)', placements.length === 1 &&
    placements[0].player_ids.includes(P('B')) && placements[0].player_ids.includes(P('D')), JSON.stringify(placements));
  check('placement match encodes position 3', /_place3$/.test(placements[0].id), placements[0].id);
  check('event NOT completed while deadlock pending', t.event.status !== 'completed', t.event.status);
  const podiumLocked = JSON.parse(t.event.podium_json);
  check('1st & 2nd locked immediately', podiumLocked['1st'] === P('A') && podiumLocked['2nd'] === P('C'), JSON.stringify(podiumLocked));
  check('no 3rd before resolution', !podiumLocked['3rd']);

  const beforeCount = t.matches.length;
  t.declareWinner(placements[0].id, P('B'));
  const podium = JSON.parse(t.event.podium_json);
  check('3rd = B, 4th = D', podium['3rd'] === P('B') && podium['4th'] === P('D'), JSON.stringify(podium));
  check('participant placements written (B=3, D=4)', t.placements.some(x => x.userId === 'B' && x.rank === 3) && t.placements.some(x => x.userId === 'D' && x.rank === 4), JSON.stringify(t.placements));
  check('placement match never generates another match', t.matches.length === beforeCount, t.matches.length);
  check('event completed after last placement', t.event.status === 'completed', t.event.status);
}

// ── 3. 4 players / 1 life: cancelled placement resolves deterministically ──
console.log('\n=== 4 players / 1 life: cancelled placement resolves deterministically ===');
{
  const t = createEngine();
  t.mkMatch(1, 1, P('A'), P('B'));
  t.mkMatch(2, 1, P('C'), P('D'));
  t.completeRound(1, m => m.player_ids.includes(P('A')) ? P('A') : P('C'));
  t.completeRound(2, () => P('A'));
  const placement = t.matches.find(m => m.is_placement_match === 1);
  const beforeCount = t.matches.length;

  t.cancelMatch(placement.id);
  const podium = JSON.parse(t.event.podium_json);
  // D lost later (higher last-loss match number) → D ranks above B for 3rd.
  check('3rd = D (deterministic), 4th = B', podium['3rd'] === P('D') && podium['4th'] === P('B'), JSON.stringify(podium));
  check('no new match generated by cancellation', t.matches.length === beforeCount, t.matches.length);
  check('event completed after cancellation', t.event.status === 'completed', t.event.status);
}

// ── 4. 2 players / 3 lives: same finalists replay until 0 lives ─────────
console.log('\n=== 2 players / 3 lives: Grand Final series replays ===');
{
  const t = createEngine();
  t.event.max_lives = 3;
  t.mkMatch(1, 1, P('A'), P('B'));
  t.completeRound(1, () => P('A'));     // B: 1 → game 2
  t.completeRound(2, () => P('B'));     // A: 1, B: 1 → game 3
  t.completeRound(3, () => P('B'));     // A: 2, B: 1 → game 4
  t.completeRound(4, () => P('A'));     // A: 2, B: 2 → game 5
  t.completeRound(5, () => P('A'));     // B: 3 → eliminated → champion A

  const gfRounds = t.matches
    .filter(m => m.is_placement_match !== 1 && m.status === 'completed')
    .sort((a, b) => a.round - b.round);
  check('five consecutive GF games, same two finalists, no reset/placement node',
    gfRounds.length === 5 &&
    gfRounds.every(m => m.player_ids.includes(P('A')) && m.player_ids.includes(P('B'))),
    JSON.stringify(gfRounds.map(m => ({ r: m.round, p: m.player_ids }))));
  check('rounds are strictly consecutive (1..5)', gfRounds.every((m, i) => m.round === i + 1), gfRounds.map(m => m.round).join(','));
  check('no placement match generated between final games', !t.matches.some(m => m.is_placement_match === 1));
  const podium = JSON.parse(t.event.podium_json);
  check('champion A, runner-up B', podium['1st'] === P('A') && podium['2nd'] === P('B'), JSON.stringify(podium));
  check('event completed', t.event.status === 'completed', t.event.status);
}

// ── 5. H2H resolves deadlock: no placement when players faced off ────────
console.log('\n=== no placement when head-to-head settles the tie ===');
{
  const t = createEngine();
  t.event.max_lives = 2;
  t.mkMatch(1, 1, P('A'), P('B'));
  t.mkMatch(2, 1, P('C'), P('D'));
  t.completeRound(1, m => m.player_ids.includes(P('A')) ? P('A') : P('C'));
  // r2: winners A vs C, losers B vs D (B beats D → h2h settles their tie)
  t.completeRound(2, m => m.player_ids.includes(P('B')) ? P('B') : P('A'));
  t.completeRound(3, () => P('B'));     // r3: losers B vs C
  t.completeRound(4, () => P('A'));     // r4: finals A vs B → champion A

  check('no placement match (B beat D head-to-head)', !t.matches.some(m => m.is_placement_match === 1));
  const podium = JSON.parse(t.event.podium_json);
  check('champion A, runner-up B, 3rd C (furthest round)', podium['1st'] === P('A') && podium['2nd'] === P('B') && podium['3rd'] === P('C'), JSON.stringify(podium));
  check('event completed', t.event.status === 'completed', t.event.status);
}

// ── 6. placement_mode = none: deadlock resolved by tiebreaker, no match ──
console.log('\n=== placement_mode=none: no placement match ever created ===');
{
  const t = createEngine();
  t.event.placement_mode = 'none';
  t.mkMatch(1, 1, P('A'), P('B'));
  t.mkMatch(2, 1, P('C'), P('D'));
  t.completeRound(1, m => m.player_ids.includes(P('A')) ? P('A') : P('C'));
  t.completeRound(2, () => P('A'));

  check('no placement matches', !t.matches.some(m => m.is_placement_match === 1));
  const podium = JSON.parse(t.event.podium_json);
  check('3rd chosen deterministically', podium['3rd'] === P('D') || podium['3rd'] === P('B'), JSON.stringify(podium));
  check('event completed via tiebreaker', t.event.status === 'completed', t.event.status);
}

console.log(`\n${failures === 0 ? '🎉 ALL TESTS PASSED' : `❌ ${failures} TEST(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
