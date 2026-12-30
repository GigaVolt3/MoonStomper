import Database from 'libsql';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BETA_CHAT_DIR = path.join(__dirname, 'beta-chat');
export const BETA_CHAT_FILE = path.join(BETA_CHAT_DIR, 'beta-chat.db');

export function getBetaChatFile() {
  return process.env.MOONSTOMPER_BETA_CHAT_DB || BETA_CHAT_FILE;
}
export const BETA_TABLE = 'beta_discord_messages';

let db = null;
let pragmaOptimizeInterval = null;
const PRAGMA_OPTIMIZE_INTERVAL_MS = 6 * 60 * 60 * 1000;

function runPragmaOptimize(handle = db) {
  try { handle?.pragma('optimize'); } catch {}
}

function ensurePragmaOptimizeInterval() {
  if (pragmaOptimizeInterval) return;
  pragmaOptimizeInterval = setInterval(() => {
    runPragmaOptimize();
  }, PRAGMA_OPTIMIZE_INTERVAL_MS);
  try { pragmaOptimizeInterval.unref?.(); } catch {}
}

export function ensureBetaSchema(d) {
  d.exec(`CREATE TABLE IF NOT EXISTS ${BETA_TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL UNIQUE,
    author_id TEXT NOT NULL,
    username TEXT NOT NULL,
    avatar TEXT,
    color TEXT,
    content TEXT NOT NULL,
    reply_to TEXT,
    created_at INTEGER NOT NULL
  )`);
  d.exec(`CREATE INDEX IF NOT EXISTS idx_beta_discord_chan
    ON ${BETA_TABLE} (guild_id, channel_id, id DESC)`);
  // The chat reads a channel by time; without this every read sorts the channel.
  d.exec(`CREATE INDEX IF NOT EXISTS idx_beta_discord_time
    ON ${BETA_TABLE} (guild_id, channel_id, created_at, message_id)`);
  d.exec(`CREATE INDEX IF NOT EXISTS idx_beta_discord_mid ON ${BETA_TABLE} (message_id)`);
  return d;
}

export function getBetaDb() {
  if (!db) {
    const file = getBetaChatFile();
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    db = new Database(file);
    try { db.pragma('journal_mode = WAL'); } catch {}
    try { db.pragma('synchronous = NORMAL'); } catch {}
    try { db.pragma('cache_size = -2048'); } catch {}
    try { db.pragma('temp_store = FILE'); } catch {}
    try { db.pragma('mmap_size = 0'); } catch {}
    try { db.pragma('busy_timeout = 5000'); } catch {}
    try { db.pragma('wal_autocheckpoint = 1000'); } catch {}
    try { db.pragma('journal_size_limit = 67108864'); } catch {}
    try { db.pragma('soft_heap_limit = 8388608'); } catch {}
    ensureBetaSchema(db);
    runPragmaOptimize(db);
    ensurePragmaOptimizeInterval();
  }
  return db;
}




async function withBetaRetry(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e && /no such table/i.test(String(e.message))) {
      ensureBetaSchema(getBetaDb());
      return await fn();
    }
    throw e;
  }
}

export async function betaGet(sql, args = []) {
  return withBetaRetry(() => getBetaDb().prepare(sql).get(...args) ?? null);
}
export async function betaAll(sql, args = []) {
  return withBetaRetry(() => getBetaDb().prepare(sql).all(...args));
}
// The beta DB has exactly one user table; every mutation marks it dirty for
// the coalesced GitHub flush (lazy import avoids the githubDbSync cycle).
let __ghSyncModPromise = null;
function markBetaDirty() {
  try {
    __ghSyncModPromise ??= import('./githubDbSync.js').catch(() => null);
    __ghSyncModPromise.then(m => { try { m?.markTableDirty(BETA_TABLE); } catch {} }).catch(() => null);
  } catch {}
}

export async function betaRun(sql, args = []) {
  const result = await withBetaRetry(() => getBetaDb().prepare(sql).run(...args));
  if (!result || result.changes === undefined || result.changes > 0) markBetaDirty();
  return result;
}










export function syncBetaTable(rows) {
  if (!Array.isArray(rows)) return 0;
  const d = getBetaDb();
  ensureBetaSchema(d);
  const valid = rows.filter(r => r && r.message_id);
  if (!valid.length) return 0;
  const up = d.prepare(`INSERT INTO ${BETA_TABLE}
    (guild_id, channel_id, message_id, author_id, username, avatar, color, content, reply_to, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(message_id) DO UPDATE SET
      username = excluded.username, avatar = excluded.avatar, color = excluded.color,
      content = excluded.content, reply_to = excluded.reply_to`);
  d.transaction((list) => {
    for (const r of list) {
      up.run(r.guild_id, r.channel_id, String(r.message_id), r.author_id, r.username,
        r.avatar ?? null, r.color ?? null, r.content, r.reply_to ?? null, r.created_at);
    }
  })(valid);
  markBetaDirty();
  return valid.length;
}








export function pruneBetaTable(keepMessageIds) {
  if (!keepMessageIds) return 0;
  const keep = keepMessageIds instanceof Set
    ? keepMessageIds
    : new Set(Array.from(keepMessageIds, String));
  if (keep.size === 0) return 0;
  const d = getBetaDb();
  ensureBetaSchema(d);
  const existing = d.prepare(`SELECT message_id FROM ${BETA_TABLE}`).all();
  const gone = existing
    .map(r => String(r.message_id))
    .filter(id => !keep.has(id));
  if (gone.length) {
    const del = d.prepare(`DELETE FROM ${BETA_TABLE} WHERE message_id = ?`);
    d.transaction((list) => { for (const id of list) del.run(id); })(gone);
    markBetaDirty();
  }
  return gone.length;
}
