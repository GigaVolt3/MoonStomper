import fs from 'fs';
import os from 'os';
import path from 'path';
import v8 from 'v8';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const MINUTES = opt('--minutes', 30);
const SAMPLE_MS = opt('--sample-ms', 10000);
const MB = (b) => Math.round(b / 1048576);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'soak-'));
const { default: Database } = await import('libsql');
const { streamRestoreTableFile } = await import('../src/database/githubDbSync.js');
const { pooledMap } = await import('../src/utils/bounded.js');

function makeTableJson(rows, prefix) {
  const fp = path.join(tmp, `${prefix}.json`);
  const fd = fs.openSync(fp, 'w');
  fs.writeSync(fd, '[\n');
  for (let i = 0; i < rows; i++) {
    const row = {
      id: `notif_soak_${i}`, user_id: `user_${i % 500}`, category: 'mention',
      title: `Soak title ${i}`, message: 'm'.repeat(500),
      data_json: '{}', is_read: 0, created_at: Date.now(),
      guild_id: 'g1', channel_id: 'c1', message_id: `${i}`,
    };
    fs.writeSync(fd, (i ? ',\n' : '') + '  ' + JSON.stringify(row));
  }
  fs.writeSync(fd, '\n]');
  fs.closeSync(fd);
  return fp;
}

const db = new Database(path.join(tmp, 'soak.db'));
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -8000');
db.pragma('temp_store = FILE');
db.pragma('mmap_size = 0');
db.exec(`CREATE TABLE user_notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  category TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL,
  data_json TEXT NOT NULL, is_read INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  guild_id TEXT, channel_id TEXT, message_id TEXT)`);
db.exec('CREATE INDEX idx_uid ON user_notifications (user_id, created_at DESC)');
db.exec('CREATE TABLE guide_pages (id TEXT PRIMARY KEY, title TEXT, content TEXT)');
{
  const st = db.prepare('INSERT INTO guide_pages VALUES (?, ?, ?)');
  const tx = db.transaction(() => { for (let i = 0; i < 200; i++) st.run(`p${i}`, `Page ${i}`, 'c'.repeat(2000)); });
  tx();
}

const tableFp = makeTableJson(10000, 't');
console.log(`[soak] minutes=${MINUTES} sample=${SAMPLE_MS}ms table=${(fs.statSync(tableFp).size / 1048576).toFixed(1)}MB`);

const series = [];
function sample(label) {
  const m = process.memoryUsage();
  let handles = 0, reqs = 0;
  try { handles = process._getActiveHandles().length; } catch {}
  try { reqs = process._getActiveRequests().length; } catch {}
  const s = { t: Math.round((Date.now() - t0) / 1000), label, rss: MB(m.rss), heap: MB(m.heapUsed), ext: MB(m.external), buf: MB(m.arrayBuffers || 0), handles, reqs };
  series.push(s);
  console.log(`[soak] t=${s.t}s ${label}: RSS ${s.rss} heap ${s.heap} ext ${s.ext} buf ${s.buf} h=${handles}`);
}

const t0 = Date.now();
const end = t0 + MINUTES * 60 * 1000;
let iter = 0;
sample('start');
while (Date.now() < end) {
  iter++;


  db.exec('DELETE FROM user_notifications');
  streamRestoreTableFile(db, 'user_notifications', tableFp, { maxRecordsPerBatch: 500 });

  db.prepare('SELECT COUNT(*) AS c FROM user_notifications WHERE user_id = ? AND is_read = 0').get('user_1');
  db.prepare('SELECT id, category, title FROM user_notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').all('user_1');

  db.prepare('SELECT id, title FROM guide_pages LIMIT 20 OFFSET 0').all();

  await pooledMap(new Array(200).fill(0), async (_, i) => JSON.stringify({ i }), 10);
  if (global.gc) global.gc();
  sample(`iter${iter}`);
  const wait = Math.min(SAMPLE_MS, Math.max(0, end - Date.now()));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

const rssVals = series.map((s) => s.rss);

const half = series.slice(Math.floor(series.length / 2));
const slope = half.length > 1
  ? ((half.at(-1).rss - half[0].rss) / Math.max(1, (half.at(-1).t - half[0].t) / 60))
  : 0;
console.log(`\n[soak] iters=${iter} start=${rssVals[0]} peak=${Math.max(...rssVals)} end=${rssVals.at(-1)} slope(2nd-half)=${slope.toFixed(2)}MB/min`);
const out = path.join(process.cwd(), 'memory-soak-results.json');
fs.writeFileSync(out, JSON.stringify({ minutes: MINUTES, slopeMbPerMin: slope, series }, null, 2));
console.log(`[soak] wrote ${out}`);
try { db.close(); } catch {}
await new Promise((r) => setTimeout(r, 500));
try { fs.rmSync(tmp, { recursive: true, force: true }); }
catch (e) { console.warn(`[soak] tmp cleanup skipped: ${e.message}`); }
process.exit(0);
