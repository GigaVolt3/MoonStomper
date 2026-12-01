import Database from 'libsql';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CACHE_DIR = path.join(__dirname, '..', 'cache', 'media');
const INDEX_PATH = path.join(CACHE_DIR, 'index.db');

const mb = (name, fallback) => {
  const raw = parseInt(process.env[name], 10);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
};

export const CACHE_BUDGETS = {
  hot: mb('MOONSTOMPER_CACHE_HOT_MB', 100) * 1024 * 1024,
  warm: mb('MOONSTOMPER_CACHE_WARM_MB', 75) * 1024 * 1024,
  prefetch: mb('MOONSTOMPER_CACHE_PREFETCH_MB', 50) * 1024 * 1024,
  reserve: mb('MOONSTOMPER_CACHE_RESERVE_MB', 25) * 1024 * 1024
};


const USABLE_CAP = CACHE_BUDGETS.hot + CACHE_BUDGETS.warm + CACHE_BUDGETS.prefetch;

if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

let index = null;
try {
  index = new Database(INDEX_PATH, { timeout: 5000 });



  index.pragma('journal_mode = WAL');
  index.pragma('synchronous = NORMAL');
  index.pragma('cache_size = -2048');
  index.pragma('temp_store = FILE');
  index.pragma('mmap_size = 0');
  index.pragma('wal_autocheckpoint = 200');
  index.pragma('journal_size_limit = 0');
  index.prepare(`CREATE TABLE IF NOT EXISTS cache_index (
    media_id TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    tier TEXT NOT NULL DEFAULT 'warm',
    last_access INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`).run();
} catch (e) {
  console.error('[MediaCache] Index init failed — cache disabled:', e.message);
  index = null;
}

const filePath = id => path.join(CACHE_DIR, String(id).replace(/[^a-zA-Z0-9_.-]/g, '_'));

function totalUsed() {
  if (!index) return Infinity;
  try {
    const row = index.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM cache_index').get();
    return Number(row.n) || 0;
  } catch { return Infinity; }
}

function hotUsed() {
  if (!index) return Infinity;
  try {
    const row = index.prepare("SELECT COALESCE(SUM(size), 0) AS n FROM cache_index WHERE tier = 'hot'").get();
    return Number(row.n) || 0;
  } catch { return Infinity; }
}


function evictIfNeeded() {
  if (!index) return;
  while (totalUsed() > USABLE_CAP) {
    const victim = index.prepare("SELECT media_id, tier FROM cache_index ORDER BY CASE WHEN tier = 'warm' THEN 0 ELSE 1 END, last_access ASC LIMIT 1").get();
    if (!victim) return;
    try { fs.unlinkSync(filePath(victim.media_id)); } catch {  }
    index.prepare('DELETE FROM cache_index WHERE media_id = ?').run(victim.media_id);
  }
}


export function get(mediaId) {
  if (!index) return null;
  try {
    const row = index.prepare('SELECT * FROM cache_index WHERE media_id = ?').get(String(mediaId));
    if (!row) return null;
    const fp = filePath(mediaId);
    if (!fs.existsSync(fp)) {
      index.prepare('DELETE FROM cache_index WHERE media_id = ?').run(String(mediaId));
      return null;
    }
    const now = Date.now();
    if (row.tier === 'warm' && hotUsed() < CACHE_BUDGETS.hot) {
      index.prepare("UPDATE cache_index SET tier = 'hot', last_access = ? WHERE media_id = ?").run(now, String(mediaId));
    } else {
      index.prepare('UPDATE cache_index SET last_access = ? WHERE media_id = ?').run(now, String(mediaId));
    }
    return fs.readFileSync(fp);
  } catch {
    return null;
  }
}





export function put(mediaId, bytes, { tier = 'warm', prefetch = false } = {}) {
  if (!index) return;
  const id = String(mediaId);
  const size = bytes.length;
  if (size > USABLE_CAP) return;
  try {
    const fp = filePath(id);
    const tmp = fp + '.tmp';
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, fp);
    const now = Date.now();
    index.prepare(`INSERT INTO cache_index (media_id, size, tier, last_access, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(media_id) DO UPDATE SET size = excluded.size, tier = excluded.tier, last_access = excluded.last_access`)
      .run(id, size, tier, prefetch ? now - 1 : now, now);
    evictIfNeeded();
  } catch (e) {
    console.error('[MediaCache] put failed:', e.message);
  }
}


export function remove(mediaId) {
  if (!index) return;
  const id = String(mediaId);
  try {
    index.prepare('DELETE FROM cache_index WHERE media_id = ?').run(id);
    try { fs.unlinkSync(filePath(id)); } catch {  }
  } catch {  }
}






export function prefetch(ids, fetcher) {
  if (!index || !ids || !ids.length) return;
  const missing = ids.filter(id => !getMeta(id));
  if (!missing.length) return;
  if (totalUsed() >= CACHE_BUDGETS.hot + CACHE_BUDGETS.warm) return;
  setImmediate(async () => {
    for (const id of missing.slice(0, 20)) {
      if (totalUsed() >= CACHE_BUDGETS.hot + CACHE_BUDGETS.warm) return;
      try {
        const bytes = await fetcher(id);
        if (bytes && bytes.length) put(id, bytes, { tier: 'warm', prefetch: true });
      } catch {  }
    }
  });
}

function getMeta(mediaId) {
  if (!index) return null;
  try {
    return index.prepare('SELECT media_id FROM cache_index WHERE media_id = ?').get(String(mediaId)) || null;
  } catch { return null; }
}





export function bootReconcile() {
  if (!index) return;
  try {
    const rows = index.prepare('SELECT media_id FROM cache_index').all();
    const seen = new Set();
    for (const r of rows) {
      seen.add(r.media_id);
      if (!fs.existsSync(filePath(r.media_id))) {
        index.prepare('DELETE FROM cache_index WHERE media_id = ?').run(r.media_id);
      }
    }
    for (const f of fs.readdirSync(CACHE_DIR)) {
      if (f === 'index.db' || f.endsWith('.tmp') || f.endsWith('-wal') || f.endsWith('-shm') || f.endsWith('-info')) continue;
      if (!seen.has(f)) {
        try { fs.unlinkSync(path.join(CACHE_DIR, f)); } catch {  }
      }
    }
  } catch (e) {
    console.error('[MediaCache] Boot reconcile failed:', e.message);
  }
}

export function stats() {
  return {
    usedBytes: totalUsed(),
    capBytes: USABLE_CAP,
    budgets: {
      hotMB: CACHE_BUDGETS.hot / 1024 / 1024,
      warmMB: CACHE_BUDGETS.warm / 1024 / 1024,
      prefetchMB: CACHE_BUDGETS.prefetch / 1024 / 1024,
      reserveMB: CACHE_BUDGETS.reserve / 1024 / 1024
    }
  };
}

bootReconcile();
