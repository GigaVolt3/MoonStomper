import fs from 'fs';
import os from 'os';
import path from 'path';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const DURATION_MS = opt('--duration', 120) * 1000;
const SAMPLE_MS = opt('--sample', 10000);

const { startMemoryTelemetry, getMemorySnapshot, summarizeSnapshot } = await import('../src/utils/memoryTelemetry.js');
startMemoryTelemetry(Math.min(SAMPLE_MS, 5000));
try { (await import('../src/utils/memoryPressure.js')).startPressureController(5000); } catch {}

const t0 = Date.now();
const series = [];
console.log(`[stress] duration=${DURATION_MS / 1000}s sample=${SAMPLE_MS}ms`);


async function dbOps() {
  const { default: Database } = await import('libsql');
  const db = new Database(':memory:');
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  const stmt = db.prepare('INSERT INTO t (v) VALUES (?)');
  const tx = db.transaction((n) => { for (let i = 0; i < n; i++) stmt.run('x'.repeat(200)); });
  tx(2000);
  db.exec('SELECT COUNT(*) FROM t');
  db.close();
}
async function streamingRestoreShape() {

  const tmp = path.join(os.tmpdir(), `stress-${Date.now()}.json`);
  const fd = fs.openSync(tmp, 'w');
  fs.writeSync(fd, '[\n');
  for (let i = 0; i < 5000; i++) {
    fs.writeSync(fd, (i ? ',\n' : '') + JSON.stringify({ id: `u${i}`, v: 'y'.repeat(800), n: i }));
  }
  fs.writeSync(fd, '\n]');
  fs.closeSync(fd);
  const { default: Database } = await import('libsql');
  const db = new Database(':memory:');
  db.exec('CREATE TABLE s (id TEXT, v TEXT, n INTEGER)');
  const { streamRestoreTableFile } = await import('../src/database/githubDbSync.js');
  streamRestoreTableFile(db, 's', tmp);
  db.close();
  fs.unlinkSync(tmp);
}

const phases = [
  ['startup-idle', async () => { await new Promise((r) => setTimeout(r, 50)); }],
  ['db-ops', dbOps],
  ['streaming-restore-5MB', streamingRestoreShape],
  ['broadcast-shape', async () => {

    const { pooledMap } = await import('../src/utils/bounded.js');
    await pooledMap(new Array(200).fill(0), async (_, i) => JSON.stringify({ i, t: Date.now() }), 10);
  }],
];

let phaseIdx = 0;
const end = t0 + DURATION_MS;
while (Date.now() < end) {
  const [name, fn] = phases[phaseIdx % phases.length];
  phaseIdx++;
  const s0 = getMemorySnapshot();
  await fn().catch((e) => console.warn('[stress] phase err', name, e.message));
  const s1 = getMemorySnapshot();
  series.push({ t: Math.round((Date.now() - t0) / 1000), phase: name, ...summarizeSnapshot(s1), rssDelta: summarizeSnapshot(s1).rssMb - summarizeSnapshot(s0).rssMb });
  console.log(`[stress] t=${series.at(-1).t}s phase=${name} RSS=${series.at(-1).rssMb}MB heap=${series.at(-1).heapUsedMb}MB ext=${series.at(-1).externalMb}MB`);
  await new Promise((r) => setTimeout(r, SAMPLE_MS));
}

const rssVals = series.map((s) => s.rssMb);
console.log('\n[stress] baseline RSS', rssVals[0], 'peak RSS', Math.max(...rssVals), 'final RSS', rssVals.at(-1));
console.log('[stress] recovery (peak-final)', Math.max(...rssVals) - rssVals.at(-1));
const out = path.join(process.cwd(), 'memory-stress-results.json');
fs.writeFileSync(out, JSON.stringify({ startedAt: new Date(t0).toISOString(), series }, null, 2));
console.log('[stress] wrote', out);
process.exit(0);
