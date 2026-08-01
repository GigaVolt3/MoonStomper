// Synthetic test harness for the progression-graph bracket logic.
// Extracts the pure functions from tournament.html and validates them
// against the synthetic scenarios from the task spec.

import fs from 'fs';

const html = fs.readFileSync('src/dashboard/public/tournament.html', 'utf8');
const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
if (!scriptMatch) throw new Error('No script tag found');
const script = scriptMatch[1];

// Extract the pure graph functions by wrapping them in an eval context.
const fnNames = ['normalizeMatch', 'sortMatchesDeterministic', 'buildProgressionGraph', 'assignGraphDepth'];
const extracted = {};
for (const name of fnNames) {
  const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n    \\}`); // match up to closing brace at same indent
  const m = script.match(re);
  if (!m) throw new Error(`Could not extract ${name}`);
  extracted[name] = m[0];
}

const combined = `
  ${extracted.normalizeMatch}
  ${extracted.sortMatchesDeterministic}
  ${extracted.buildProgressionGraph}
  ${extracted.assignGraphDepth}
  return { normalizeMatch, sortMatchesDeterministic, buildProgressionGraph, assignGraphDepth };
`;
const factory = new Function(combined);
const { buildProgressionGraph, assignGraphDepth } = factory();

// ── Helpers to build synthetic matches ─────────────────────────────────
const BYE = 'BYE§BYE§BYE (Auto-Advance)';
function mk(num, round, p1, p2, winner, status = 'completed', extra = {}) {
  return {
    id: `m${num}`,
    match_number: num,
    round,
    player_ids: [p1, p2].filter(Boolean),
    winner_id: winner || null,
    status,
    created_at: 1000 + num,
    updated_at: 1000 + num,
    ...extra
  };
}
const P = id => `${id}§${id}Discord§${id}Ign`;

let failures = 0;
function check(name, cond, detail = '') {
  if (cond) {
    console.log(`  ✅ ${name}`);
  } else {
    failures++;
    console.log(`  ❌ ${name} ${detail}`);
  }
}
function edgesSummary(edges) {
  const set = new Set();
  edges.forEach(e => set.add(`#${e.fromMatchId.replace('m','')}->#${e.toMatchId.replace('m','')}(${e.result})`));
  return [...set].join(' ');
}

// ── 1. 8-player 1-life single elimination ──────────────────────────────
console.log('\n=== 8-player 1-life single elimination ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), P('C')),
    mk(3, 1, P('E'), P('F'), P('E')),
    mk(4, 1, P('G'), P('H'), P('G')),
    mk(5, 2, P('A'), P('C'), P('A')),
    mk(6, 2, P('E'), P('G'), P('E')),
    mk(7, 3, P('A'), P('E'), P('A')),
  ];
  const { nodes, edges, errors, histories } = buildProgressionGraph(ms);
  const { depth, columns } = assignGraphDepth(nodes, edges);
  check('no errors', errors.length === 0, JSON.stringify(errors));
  check('A history continuous: M1->M5->M7', JSON.stringify(histories[P('A')].map(h => h.matchNumber)) === JSON.stringify([1, 5, 7]), JSON.stringify(histories[P('A')]?.map(h=>h.matchNumber)));
  check('E history continuous: M3->M6->M7', JSON.stringify(histories[P('E')].map(h => h.matchNumber)) === JSON.stringify([3, 6, 7]), JSON.stringify(histories[P('E')]?.map(h=>h.matchNumber)));
  check('depth(1)=0, depth(5)=1, depth(7)=2', depth['m1']===0 && depth['m5']===1 && depth['m7']===2, JSON.stringify(depth));
  check('winner edges green (result=winner)', edges.every(e => e.result === 'winner'));
  const expected = '#1->#5(winner) #2->#5(winner) #3->#6(winner) #4->#6(winner) #5->#7(winner) #6->#7(winner)';
  check('all 6 edges present & explained', edgesSummary(edges) === expected, edgesSummary(edges));
  check('champion A has 3 matches', histories[P('A')].length === 3);
}

// ── 2. 7-player 1-life with Round-1 BYE ────────────────────────────────
console.log('\n=== 7-player 1-life with Round-1 BYE ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), P('C')),
    mk(3, 1, P('E'), P('F'), P('E')),
    mk(4, 1, P('G'), BYE, P('G')),
    mk(5, 2, P('A'), P('C'), P('A')),
    mk(6, 2, P('E'), P('G'), P('E')),
    mk(7, 3, P('A'), P('E'), P('A')),
  ];
  const { nodes, edges, errors, histories } = buildProgressionGraph(ms);
  const { depth } = assignGraphDepth(nodes, edges);
  check('no errors', errors.length === 0, JSON.stringify(errors));
  check('BYE winner G flows M4->M6 (no fake BYE node)', edges.some(e => e.fromMatchId==='m4' && e.toMatchId==='m6' && e.entityId===P('G')), edgesSummary(edges));
  check('depth(4) = 0 (BYE source is initial)', depth['m4'] === 0, JSON.stringify(depth));
  check('no edges from BYE placeholder (BYE entity excluded)', !edges.some(e => e.entityId.includes('BYE')));
  check('total edges = 6', edges.length === 6, edges.length);
}

// ── 3. 8-player 2-life (double elim) ───────────────────────────────────
console.log('\n=== 8-player 2-life (double elimination-ish) ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), P('C')),
    mk(3, 1, P('E'), P('F'), P('E')),
    mk(4, 1, P('G'), P('H'), P('G')),
    mk(5, 2, P('A'), P('C'), P('A')),
    mk(6, 2, P('E'), P('G'), P('E')),
    mk(7, 2, P('B'), P('D'), P('B')),   // losers: B dropped from M1, D from M2
    mk(8, 2, P('F'), P('H'), P('F')),   // losers: F from M3, H from M4
    mk(9, 3, P('A'), P('E'), P('A')),   // winners final
    mk(10, 3, P('B'), P('F'), P('B')),  // losers continue
    mk(11, 4, P('A'), P('B'), P('A')),  // grand final (A winner keeps 1 loss, B has 1 loss)
  ];
  const { nodes, edges, errors, histories } = buildProgressionGraph(ms);
  const { depth } = assignGraphDepth(nodes, edges);
  check('no errors', errors.length === 0, JSON.stringify(errors));
  check('loser B continues: M1(loser)->M7->M10->M11', histories[P('B')].map(h=>h.matchNumber).join(',') === '1,7,10,11', JSON.stringify(histories[P('B')]?.map(h=>h.matchNumber)));
  check('A undefeated path: M1->M5->M9->M11', histories[P('A')].map(h=>h.matchNumber).join(',') === '1,5,9,11', JSON.stringify(histories[P('A')]?.map(h=>h.matchNumber)));
  check('loser edge B M1->M7 marked result=loser', edges.some(e=>e.fromMatchId==='m1'&&e.toMatchId==='m7'&&e.entityId===P('B')&&e.result==='loser'), edgesSummary(edges));
  check('winner edge A M5->M9 marked winner', edges.some(e=>e.fromMatchId==='m5'&&e.toMatchId==='m9'&&e.entityId===P('A')&&e.result==='winner'), edgesSummary(edges));
  check('M11 depth=3 (grand final furthest)', depth['m11'] === 3, JSON.stringify(depth));
}

// ── 4. Bracket reset ────────────────────────────────────────────────────
console.log('\n=== bracket reset ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), P('C')),
    mk(3, 2, P('A'), P('C'), P('C')),      // C (losers) wins grand final game 1
    mk(4, 3, P('A'), P('C'), P('A')),      // bracket reset: A wins
  ];
  const { nodes, edges, errors, histories } = buildProgressionGraph(ms);
  const { depth } = assignGraphDepth(nodes, edges);
  check('no errors', errors.length === 0, JSON.stringify(errors));
  check('reset M4 follows actual preceding final M3 for C', edges.some(e=>e.fromMatchId==='m3'&&e.toMatchId==='m4'&&e.entityId===P('C')), edgesSummary(edges));
  // A lost the Grand Final (M3) and then plays the reset — so A's source is M3,
  // and M4 extends the SAME championship path rather than branching elsewhere.
  check('reset M4 follows M3 for A too (A lost GF, then reset)', edges.some(e=>e.fromMatchId==='m3'&&e.toMatchId==='m4'&&e.entityId===P('A')&&e.result==='loser'), edgesSummary(edges));
  check('A path M1->M3(lost)->M4 (reset extends GF, no skipped data)', histories[P('A')].map(h=>h.matchNumber).join(',') === '1,3,4', JSON.stringify(histories[P('A')]?.map(h=>h.matchNumber)));
  check('M4 depth after M3 (reset extends championship path)', depth['m4'] > depth['m3'], JSON.stringify(depth));
  check('C path M2->M3->M4 continuous', histories[P('C')].map(h=>h.matchNumber).join(',') === '2,3,4', JSON.stringify(histories[P('C')]?.map(h=>h.matchNumber)));
}

// ── 5. Protected wait / REST (gap rounds, no fake matches) ─────────────
console.log('\n=== protected wait (solo leader waits while losers catch up) ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), P('C')),
    mk(3, 1, P('E'), P('F'), P('E')),
    mk(4, 1, P('G'), P('H'), P('G')),
    mk(5, 2, P('A'), P('C'), P('A')),
    mk(6, 2, P('E'), P('G'), P('E')),
    mk(7, 3, P('B'), P('D'), P('B')),  // losers catch up while A protected-waits
    mk(8, 3, P('F'), P('H'), P('F')),
    mk(9, 4, P('A'), P('E'), P('A')),
    mk(10, 4, P('B'), P('F'), P('B')),
    mk(11, 5, P('A'), P('B'), P('A')),
  ];
  const { nodes, edges, errors, histories } = buildProgressionGraph(ms);
  check('no errors', errors.length === 0, JSON.stringify(errors));
  check('A waits M5->M9 (r3 losers catchup skipped cleanly)', histories[P('A')].map(h=>h.matchNumber).join(',') === '1,5,9,11', JSON.stringify(histories[P('A')]?.map(h=>h.matchNumber)));
  check('no fake wins from waits', !edges.some(e=>e.result==='winner' && e.fromMatchId!=='m' && edges.filter(x=>x.toMatchId===e.toMatchId&&x.result==='winner').length>2), edgesSummary(edges));
}

// ── 6. Placement (Bronze) match stays separate ──────────────────────────
console.log('\n=== bronze placement match separates from championship ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), P('C')),
    mk(3, 2, P('A'), P('C'), P('A')),
    mk(4, 2, P('B'), P('D'), P('B'), 'completed', { is_placement_match: 1 }), // bronze
  ];
  const { nodes, edges, errors, histories } = buildProgressionGraph(ms);
  const { depth } = assignGraphDepth(nodes, edges);
  check('no errors', errors.length === 0, JSON.stringify(errors));
  check('bronze node flagged isPlacement', nodes.find(n=>n.id==='m4').isPlacement === true);
  check('bronze does NOT feed into grand final: no edge m4->m3', !edges.some(e=>e.fromMatchId==='m4'&&e.toMatchId==='m3'), edgesSummary(edges));
  check('bronze edges come from eliminated players only (B loser M1, D loser M2)', edges.some(e=>e.fromMatchId==='m1'&&e.toMatchId==='m4'&&e.entityId===P('B')&&e.result==='loser') && edges.some(e=>e.fromMatchId==='m2'&&e.toMatchId==='m4'&&e.entityId===P('D')&&e.result==='loser'), edgesSummary(edges));
  check('depth(4) = depth(3)+1 (bronze gets its own trailing column, not parallel with final)', depth['m4'] === depth['m3'] + 1, JSON.stringify(depth));
}

// ── 7. Team entity (3v3) ────────────────────────────────────────────────
console.log('\n=== team entity (3v3 composite keys) ===');
{
  const teamA = 'T1USER1|T1USER2|T1USER3';
  const teamB = 'T2USER4|T2USER5|T2USER6';
  const teamC = 'T3USER7|T3USER8|T3USER9';
  const teamD = 'T4USER10|T4USER11|T4USER12';
  const ms = [
    mk(1, 1, teamA, teamB, teamA),
    mk(2, 1, teamC, teamD, teamC),
    mk(3, 2, teamA, teamC, teamA),
  ];
  const { nodes, edges, errors, histories } = buildProgressionGraph(ms);
  check('no errors', errors.length === 0, JSON.stringify(errors));
  check('team composite tracked as single entity: A->M1->M3', histories[teamA].map(h=>h.matchNumber).join(',') === '1,3', JSON.stringify(Object.keys(histories)));
  check('4 team entities tracked independently', Object.keys(histories).length === 4, JSON.stringify(Object.keys(histories)));
  check('edges reference team composite keys', edges.some(e=>e.entityId===teamA && e.fromMatchId==='m1' && e.toMatchId==='m3'), edgesSummary(edges));
}

// ── 8. Determinism (same input → same graph) ────────────────────────────
console.log('\n=== deterministic reconstruction ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), P('C')),
    mk(3, 2, P('A'), P('C'), P('A')),
  ];
  // Shuffle input order to prove sort determinism
  const shuffled = [ms[2], ms[0], ms[1]];
  const g1 = buildProgressionGraph(ms);
  const g2 = buildProgressionGraph(shuffled);
  check('same edges regardless of input order', JSON.stringify(g1.edges) === JSON.stringify(g2.edges));
  check('same node order regardless of input order', JSON.stringify(g1.nodes.map(n=>n.id)) === JSON.stringify(g2.nodes.map(n=>n.id)));
}

// ── 9. Edge case: no valid previous match → initial entry (no error) ───
console.log('\n=== initial entries produce no dangling-edge errors ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), null, 'pending'), // pending match, no winner yet
  ];
  const { nodes, edges, errors } = buildProgressionGraph(ms);
  check('no errors for pending match without previous', errors.length === 0, JSON.stringify(errors));
  check('pending match has no outgoing edges', edges.filter(e=>e.fromMatchId==='m2').length === 0);
}

// ── 10. Cancelled (no-contest) match treated as loss path ───────────────
console.log('\n=== cancelled match (no contest) ===');
{
  const ms = [
    mk(1, 1, P('A'), P('B'), P('A')),
    mk(2, 1, P('C'), P('D'), null, 'cancelled'),
    mk(3, 2, P('A'), P('C'), P('A')), // C advanced despite no-contest (lost a life)
  ];
  const { nodes, edges, errors, histories } = buildProgressionGraph(ms);
  check('no errors', errors.length === 0, JSON.stringify(errors));
  check('C still progresses M2->M3 with no_contest', edges.some(e=>e.fromMatchId==='m2'&&e.toMatchId==='m3'&&e.entityId===P('C')&&e.result==='no_contest'), edgesSummary(edges));
}

console.log(`\n${failures === 0 ? '🎉 ALL TESTS PASSED' : `❌ ${failures} TEST(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);