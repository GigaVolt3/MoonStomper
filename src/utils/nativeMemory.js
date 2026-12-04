
const envInt = (name, dflt) => {
  const v = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(v) && v > 0 ? v : dflt;
};



export const SQLITE_CACHE_KB = envInt('SQLITE_CACHE_KB', 2048);

let _sharpTuned = false;











export function tuneSharp(sharpLib) {
  if (_sharpTuned || !sharpLib) return sharpLib;
  _sharpTuned = true;
  try {
    const cache = envInt('SHARP_CACHE_MB', 0) * 1024 * 1024;
    if (cache > 0) sharpLib.cache({ memory: cache, items: 20, files: 20 });
    else sharpLib.cache(false);
  } catch {  }
  try { sharpLib.concurrency(envInt('SHARP_CONCURRENCY', 1)); } catch {}
  try { sharpLib.simd(true); } catch {}
  return sharpLib;
}


export async function loadTunedSharp() {
  const mod = await import('sharp');
  return tuneSharp(mod.default ?? mod);
}











export function applySqliteBudgetPragmas(db) {
  if (!db?.pragma) return db;
  const set = (sql) => { try { db.pragma(sql); } catch {  } };
  set('journal_mode = WAL');
  set('synchronous = NORMAL');
  set(`cache_size = -${SQLITE_CACHE_KB}`);
  set('temp_store = FILE');
  set('mmap_size = 0');
  set('busy_timeout = 5000');
  set('wal_autocheckpoint = 200');
  set('journal_size_limit = 0');
  set('threads = 0');
  set('soft_heap_limit = 8388608');
  return db;
}


export function shrinkSqlite(db) {
  try { db?.pragma?.('shrink_memory'); } catch {}
}
