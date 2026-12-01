import fs from 'fs';
import os from 'os';
import path from 'path';

const MB = 1048576;
const TARGET_MB = Number((process.argv.find((a, i) => process.argv[i - 1] === '--mb') && null) || 45);
const rss = () => Math.round(process.memoryUsage().rss / MB);
const heap = () => Math.round(process.memoryUsage().heapUsed / MB);
const ext = () => Math.round(process.memoryUsage().external / MB);
const stage = (s) => console.log(`${s}: RSS ${rss()}MB heap ${heap()}MB ext ${ext()}MB`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-restore-'));
const jsonPath = path.join(tmp, 'user_notifications.json');
const dbPath = path.join(tmp, 'test.db');

stage('baseline');
console.log(`generating ~${TARGET_MB}MB table JSON...`);
{
  const fd = fs.openSync(jsonPath, 'w');
  fs.writeSync(fd, '[\n');
  const msg = 'x'.repeat(700);
  let i = 0, written = 0;
  const targetBytes = TARGET_MB * MB;
  while (written < targetBytes) {
    const row = {
      id: `notif_${Date.now()}_${i}`, user_id: `user_${i % 2000}`,
      category: 'mention', title: `Title number ${i} with some text`,
      message: msg, data_json: JSON.stringify({ priority: 'normal', n: i }),
      is_read: i % 3 === 0 ? 1 : 0, created_at: Date.now() - (i % 30) * 86400000,
      guild_id: `guild_${i % 50}`, channel_id: `chan_${i % 200}`, message_id: `${100000000000000000n + BigInt(i)}`,
    };
    const line = (i ? ',\n' : '') + '  ' + JSON.stringify(row);
    fs.writeSync(fd, line);
    written += Buffer.byteLength(line);
    i++;
  }
  fs.writeSync(fd, '\n]');
  fs.closeSync(fd);
  console.log(`rows=${i} file=${(fs.statSync(jsonPath).size / MB).toFixed(1)}MB`);
  globalThis.__rowCount = i;
}
stage('after-generate');

const { default: Database } = await import('libsql');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('cache_size = -8000');
db.pragma('temp_store = FILE');
db.pragma('mmap_size = 0');
db.exec(`CREATE TABLE user_notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, category TEXT NOT NULL,
  title TEXT NOT NULL, message TEXT NOT NULL, data_json TEXT NOT NULL,
  is_read INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  guild_id TEXT, channel_id TEXT, message_id TEXT)`);
db.exec('CREATE INDEX idx_user_notifications_uid ON user_notifications (user_id, created_at DESC)');
stage('after-db-open');

const { streamRestoreTableFile } = await import('../src/database/githubDbSync.js');
const batchOpt = parseInt(process.env.BATCH_RECORDS || '500', 10);
const before = rss();
const t0 = Date.now();
const r = streamRestoreTableFile(db, 'user_notifications', jsonPath, { maxRecordsPerBatch: batchOpt });
console.log(`batch_records=${batchOpt}`);
const peak = { rss: rss() };
console.log(`restored rows=${r.rows} batches=${r.batches} dur_ms=${Date.now() - t0}`);
stage('after-restore');
console.log(`delta_rss=${rss() - before}MB for ${(fs.statSync(jsonPath).size / MB).toFixed(1)}MB file`);

db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
const cnt = db.prepare('SELECT COUNT(*) AS c FROM user_notifications').get();
console.log(`verify count=${cnt.c} expected=${globalThis.__rowCount} match=${cnt.c === globalThis.__rowCount}`);
stage('after-checkpoint');
const sample = db.prepare('SELECT * FROM user_notifications LIMIT 1').get();
console.log(`sample keys: ${Object.keys(sample).join(',')}`);
db.close();
if (global.gc) global.gc();
await new Promise((r) => setTimeout(r, 500));
stage('after-close-gc');
console.log(`db file=${(fs.statSync(dbPath).size / MB).toFixed(1)}MB`);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('OK');
