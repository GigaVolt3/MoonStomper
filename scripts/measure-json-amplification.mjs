import fs from 'fs';
import Database from 'libsql';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/measure-json-amplification.mjs <table.json> [table]'); process.exit(2); }
const table = process.argv[3] || 'measure_tmp';
const rss = () => Math.round(process.memoryUsage().rss / 1048576);
const heap = () => Math.round(process.memoryUsage().heapUsed / 1048576);
const ext = () => Math.round(process.memoryUsage().external / 1048576);
const buf = () => Math.round((process.memoryUsage().arrayBuffers ?? 0) / 1048576);
const log = (stage, extra = '') => console.log(`${stage}: RSS ${rss()}MB heap ${heap()}MB ext ${ext()}MB buffers ${buf()}MB ${extra}`);

const stat = fs.statSync(file);
console.log(`file: ${file} ${(stat.size / 1048576).toFixed(2)}MB`);
log('A.disk (baseline)');


let buffer = fs.readFileSync(file);
log('B.buffer-loaded', `bytes=${buffer.length}`);
const bufferBytes = buffer.length;


let str = buffer.toString('utf8');
log('C.string (buffer+string coexist)', `len=${str.length}`);
buffer = null;
if (global.gc) global.gc();
log('C.string (buffer released)');
const strBytes = str.length;


let rows = JSON.parse(str);
const n = Array.isArray(rows) ? rows.length : 1;
log(`D.parsed rows=${n}`);
str = null;
if (global.gc) global.gc();
log('D.parsed (string released)');


let transformed = rows.map((r) => ({ ...r }));
log('E.transformed (rows+transformed coexist)');
rows = null;
if (global.gc) global.gc();
log('E.transformed (original released)');


const db = new Database(':memory:');
const sample = transformed[0] || {};
const cols = Object.keys(sample);
if (cols.length) {
  db.exec(`CREATE TABLE "${table}" (${cols.map((c) => `"${c}" TEXT`).join(', ')})`);
  const stmt = db.prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  const BS = 500;
  const ins = db.transaction((slice) => { for (const r of slice) stmt.run(...cols.map((c) => (typeof r[c] === 'object' ? JSON.stringify(r[c]) : r[c]))); });
  for (let i = 0; i < transformed.length; i += BS) ins(transformed.slice(i, i + BS));
}
log('F.after-sqlite-insert');
transformed = null;
if (global.gc) global.gc();
log('G.released (post-GC if --expose-gc)');

console.log(`\nAmplification vs ${(stat.size / 1048576).toFixed(2)}MB file: see RSS deltas above (B..F).`);
console.log(`buffer=${(bufferBytes / 1048576).toFixed(1)}MB stringChars=${(strBytes / 1048576).toFixed(1)}M rows=${n}`);
