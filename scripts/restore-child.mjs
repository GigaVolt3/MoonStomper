const s = () => `rss=${Math.round(process.memoryUsage().rss / 1048576)}MB heap=${Math.round(process.memoryUsage().heapUsed / 1048576)}MB`;
console.log('[restore-child] start', s());

const dbPath = process.env.MEM_DB_PATH;
const { default: Database } = await import('libsql');
const db = new Database(dbPath);
for (const p of [
  'journal_mode = WAL',
  'synchronous = NORMAL',
  'cache_size = -8000',
  'temp_store = FILE',
  'mmap_size = 0',
]) {
  try { db.exec(`PRAGMA ${p}`); } catch {}
}

let result = { success: false, reason: 'child_error' };
try {
  const { restoreFromGithubStructured } = await import('../src/database/githubDbSync.js');
  result = await restoreFromGithubStructured(db) ?? result;
} catch (err) {
  result = { success: false, reason: err.message };
}
console.log('RESULT:' + JSON.stringify(result));
try { db.close(); } catch {}
console.log('[restore-child] done', s());
process.exit(0);
