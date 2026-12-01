import fs from 'fs';
import path from 'path';
import v8 from 'v8';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DB = path.resolve(opt('--db', 'src/database/memory.db'));
const TABLES_DIR = path.resolve(opt('--tables', 'src/database/.github_db_store/tables'));

const MB = (b) => (b / 1048576).toFixed(1);
const rss = () => process.memoryUsage();

function memLine(label) {
  const m = rss();
  const h = v8.getHeapStatistics();
  let handles = 0, requests = 0;
  try { handles = process._getActiveHandles().length; } catch {}
  try { requests = process._getActiveRequests().length; } catch {}
  console.log(`${label}: RSS ${MB(m.rss)}MB heap ${MB(m.heapUsed)}MB (total ${MB(m.heapTotal)}MB) ` +
    `ext ${MB(m.external)}MB buffers ${MB(m.arrayBuffers || 0)}MB ` +
    `heapLimit ${MB(h.heap_size_limit || 0)}MB handles ${handles} reqs ${requests}`);
}

memLine('forensics:start');

const { default: Database } = await import('libsql');
const exists = fs.existsSync(DB);
console.log(`db: ${DB} ${exists ? `${MB(fs.statSync(DB).size)}MB` : 'MISSING'}`);
for (const suf of ['-wal', '-shm', '-journal']) {
  const p = DB + suf;
  if (fs.existsSync(p)) console.log(`db${suf}: ${MB(fs.statSync(p).size)}MB`);
}

if (exists) {
  const db = new Database(DB, { timeout: 5000 });
  const pragma = (s) => { try { return db.prepare(`PRAGMA ${s}`).get(); } catch (e) { return { error: e.message }; } };
  console.log('pragmas:', JSON.stringify({
    journal_mode: pragma('journal_mode'),
    synchronous: pragma('synchronous'),
    cache_size: pragma('cache_size'),
    temp_store: pragma('temp_store'),
    mmap_size: pragma('mmap_size'),
    page_size: pragma('page_size'),
    page_count: pragma('page_count'),
    freelist_count: pragma('freelist_count'),
  }));
  memLine('forensics:after-pragma');

  let tables = [];
  try { tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all(); } catch (e) { console.log('tables err', e.message); }
  const inv = [];
  for (const t of tables) {
    try {
      const c = db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}"`).get();
      inv.push({ table: t.name, rows: Number(c?.c ?? 0) });
    } catch (e) { inv.push({ table: t.name, rows: `ERR ${e.message.slice(0, 60)}` }); }
  }
  inv.sort((a, b) => (b.rows || 0) - (a.rows || 0));
  console.log('tables by rows (top 15):');
  for (const r of inv.slice(0, 15)) console.log(`  ${r.table}: ${r.rows}`);
  console.log(`tables total: ${inv.length}`);
  try { db.close(); } catch {}
}
memLine('forensics:after-db-close');

if (fs.existsSync(TABLES_DIR)) {
  const files = fs.readdirSync(TABLES_DIR).filter((f) => f.endsWith('.json'))
    .map((f) => ({ f, bytes: fs.statSync(path.join(TABLES_DIR, f)).size }))
    .sort((a, b) => b.bytes - a.bytes);
  console.log('github table JSON top 15:');
  for (const r of files.slice(0, 15)) console.log(`  ${r.f}: ${MB(r.bytes)}MB`);
  console.log(`github tables total bytes: ${MB(files.reduce((s, r) => s + r.bytes, 0))}MB`);
} else {
  console.log('github tables dir: MISSING (no local clone)');
}

console.log(`esm modules loaded: (static script — import graph not instantiated)`);
memLine('forensics:end');
