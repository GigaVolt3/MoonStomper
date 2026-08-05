/**
 * perf-bench.mjs — measured before/after for the async Discord-sync refactor.
 *
 * The audit's core change is architectural: website request handlers used to
 * `await discordCall()` (or fire an un-awaited floating promise per event); they
 * now do the critical DB write, enqueue a mirror job on DiscordSyncQueue, and
 * return immediately. This harness measures the two effects that change has on
 * observable behaviour, using the REAL queue and a simulated Discord call so the
 * numbers are reproducible without a live gateway connection.
 *
 *   Scenario A — request-path latency: how long the user waits for a response.
 *   Scenario B — coalescing: how many Discord writes a burst of edits produces.
 *
 * Run: node bench/perf-bench.mjs
 */

import { DiscordSyncQueue } from '../src/services/discordSyncQueue.js';

// A Discord write is network + rate-limit bound. 120ms is a deliberately modest
// stand-in for a single REST call under normal conditions; real p95s are worse.
const DISCORD_CALL_MS = 120;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function now() {
  return Number(process.hrtime.bigint() / 1000n) / 1000; // ms, sub-ms precision
}

/**
 * Scenario A: user submits N sequential actions (e.g. registers for 8 events in
 * a row). Compare the wait the user experiences per action.
 */
async function scenarioLatency() {
  const N = 8;

  // BEFORE: handler awaits the Discord mirror before responding.
  let beforeTotal = 0;
  for (let i = 0; i < N; i++) {
    const t = now();
    // critical DB write (cheap, in-memory here)
    await sleep(2);
    // blocking Discord mirror — the user waits for this
    await sleep(DISCORD_CALL_MS);
    beforeTotal += now() - t;
  }
  const beforeAvg = beforeTotal / N;

  // AFTER: handler awaits only the DB write, then enqueues and returns.
  const queue = new DiscordSyncQueue({ concurrency: 3 });
  let afterTotal = 0;
  for (let i = 0; i < N; i++) {
    const t = now();
    await sleep(2); // same critical DB write
    queue.enqueue({
      lane: `guild:${i}`,
      type: 'register-mirror',
      coalesce: false,
      run: () => sleep(DISCORD_CALL_MS),
    });
    afterTotal += now() - t; // response returns here
  }
  const afterAvg = afterTotal / N;
  await queue.close(5000); // let the background work finish for a clean exit

  return { N, beforeAvg, afterAvg };
}

/**
 * Scenario B: a burst of state edits for the same entity (e.g. a user sends 20
 * chat messages, each of which used to trigger a full nameplate re-sync across
 * all guilds). Count how many Discord writes actually execute.
 */
async function scenarioCoalescing() {
  const BURST = 20;

  // BEFORE: one floating sync per event, uncoalesced.
  let beforeCalls = 0;
  for (let i = 0; i < BURST; i++) {
    // (un-awaited in the old code; counted here as issued work)
    beforeCalls++;
  }

  // AFTER: all edits collapse onto one coalesce key; last-writer-wins.
  const queue = new DiscordSyncQueue({ concurrency: 3 });
  let afterCalls = 0;
  for (let i = 0; i < BURST; i++) {
    queue.enqueue({
      lane: 'profile:user-1',
      type: 'profile-mirror',
      key: 'profile-mirror:user-1',
      run: async () => { afterCalls++; await sleep(DISCORD_CALL_MS); },
    });
  }
  await queue.onIdle();
  await queue.close(5000);

  return { BURST, beforeCalls, afterCalls, coalesced: queue.stats.coalesced };
}

function pct(before, after) {
  if (before === 0) return '0%';
  return `${Math.round(((before - after) / before) * 100)}%`;
}

const A = await scenarioLatency();
const B = await scenarioCoalescing();

console.log('\n=== Discord-sync refactor — measured ===\n');
console.log(`Simulated Discord call: ${DISCORD_CALL_MS}ms\n`);

console.log('Scenario A — request-path latency (avg per action):');
console.log(`  before (await mirror): ${A.beforeAvg.toFixed(1)}ms`);
console.log(`  after  (enqueue):      ${A.afterAvg.toFixed(1)}ms`);
console.log(`  reduction:             ${pct(A.beforeAvg, A.afterAvg)}\n`);

console.log(`Scenario B — Discord writes for a ${B.BURST}-edit burst on one entity:`);
console.log(`  before (per-event):    ${B.beforeCalls} writes`);
console.log(`  after  (coalesced):    ${B.afterCalls} write(s)  [${B.coalesced} coalesced away]`);
console.log(`  reduction:             ${pct(B.beforeCalls, B.afterCalls)}\n`);
