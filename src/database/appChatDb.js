import Database from 'libsql';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { markAppChatDirty } from './appChatGithubSync.js';

export { markAppChatDirty };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_CHAT_DIR = path.join(__dirname, 'app-chat');
export const APP_CHAT_FILE = path.join(APP_CHAT_DIR, 'app-chat.db');

export function getAppChatFile() {
  return process.env.MOONSTOMPER_APP_DB || APP_CHAT_FILE;
}

export const APP_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS app_users (
    discord_user_id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT,
    discord_username TEXT,
    bio TEXT NOT NULL DEFAULT '',
    theme TEXT NOT NULL DEFAULT 'dark',
    last_seen_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_login_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_app_users_username ON app_users (username COLLATE NOCASE);

  CREATE TABLE IF NOT EXISTS otp_verifications (
    id TEXT PRIMARY KEY,
    discord_user_id TEXT NOT NULL,
    otp_hash TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('signup', 'password_reset')),
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    consumed_at INTEGER,
    payload TEXT,
    request_ip TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_otp_user ON otp_verifications (discord_user_id, purpose, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_otp_ip ON otp_verifications (request_ip, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_otp_expiry ON otp_verifications (expires_at);

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('dm', 'group')),
    name TEXT,
    avatar TEXT,
    dm_key TEXT UNIQUE,
    invite_code TEXT UNIQUE,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations (updated_at DESC);

  CREATE TABLE IF NOT EXISTS conversation_members (
    conversation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    joined_at INTEGER NOT NULL,
    last_read_message_id INTEGER NOT NULL DEFAULT 0,
    muted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (conversation_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_members_user ON conversation_members (user_id);
  CREATE INDEX IF NOT EXISTS idx_members_conversation ON conversation_members (conversation_id);

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'text',
    reply_to_id INTEGER,
    forwarded_from TEXT,
    edited_at INTEGER,
    deleted_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages (sender_id);

  CREATE TABLE IF NOT EXISTS message_attachments (
    id TEXT PRIMARY KEY,
    message_id INTEGER NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    width INTEGER,
    height INTEGER,
    duration_ms INTEGER,
    url TEXT NOT NULL,
    storage TEXT NOT NULL DEFAULT 'disk',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_attachments_message ON message_attachments (message_id);

  CREATE TABLE IF NOT EXISTS message_reactions (
    message_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  );

  CREATE TABLE IF NOT EXISTS message_pins (
    conversation_id TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    pinned_by TEXT NOT NULL,
    pinned_at INTEGER NOT NULL,
    PRIMARY KEY (conversation_id, message_id)
  );

  CREATE TABLE IF NOT EXISTS message_hides (
    message_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    hidden_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS message_receipts (
    message_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    delivered_at INTEGER,
    seen_at INTEGER,
    PRIMARY KEY (message_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS chat_uploads (
    id TEXT PRIMARY KEY,
    stored_name TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    width INTEGER,
    height INTEGER,
    duration_ms INTEGER,
    uploader_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_uploads_uploader ON chat_uploads (uploader_id, created_at DESC);
`;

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

function stopPragmaOptimizeInterval() {
  if (pragmaOptimizeInterval) {
    clearInterval(pragmaOptimizeInterval);
    pragmaOptimizeInterval = null;
  }
}

function stripSqlNoise(sql) {
  return String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''")
    .trim();
}

function isDmlSql(sql) {
  const cleaned = stripSqlNoise(sql);
  if (/^(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(cleaned)) return true;
  if (/^WITH\b/i.test(cleaned)) return /\b(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(cleaned);
  return false;
}

function isMutationSql(sql) {
  const cleaned = stripSqlNoise(sql);
  if (isDmlSql(cleaned)) return true;
  return /^(CREATE|ALTER|DROP)\b/i.test(cleaned);
}

export function isAppDbOpen() {
  return Boolean(db);
}

export function ensureAppSchema(handle) {
  handle.exec(APP_SCHEMA_SQL);
  return handle;
}

export function getAppDb() {
  if (!db) {
    const file = getAppChatFile();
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
    try { db.pragma('foreign_keys = ON'); } catch {}
    ensureAppSchema(db);
    runPragmaOptimize(db);
    ensurePragmaOptimizeInterval();
  }
  return db;
}

export function closeAppDb() {
  stopPragmaOptimizeInterval();
  if (!db) return;
  try { runPragmaOptimize(db); } catch {}
  try { db.close(); } catch {}
  db = null;
}

function withRetry(fn) {
  try {
    return fn();
  } catch (e) {
    if (e && /no such table/i.test(String(e.message))) {
      ensureAppSchema(getAppDb());
      return fn();
    }
    throw e;
  }
}

export async function appGet(sql, args = []) {
  return withRetry(() => {
    const stmt = getAppDb().prepare(sql);
    const row = stmt.get(...args) ?? null;
    if (isMutationSql(sql) || stmt.reader === false) {
      markAppChatDirty();
    }
    return row;
  });
}

export async function appAll(sql, args = []) {
  return withRetry(() => {
    const stmt = getAppDb().prepare(sql);
    const rows = stmt.all(...args);
    if (isMutationSql(sql) || stmt.reader === false) {
      markAppChatDirty();
    }
    return rows;
  });
}

export async function appRun(sql, args = []) {
  return withRetry(() => {
    const stmt = getAppDb().prepare(sql);
    const result = stmt.run(...args);
    if (isMutationSql(sql) || stmt.reader === false) {
      if (!isDmlSql(sql) || result?.changes === undefined || result.changes > 0) {
        markAppChatDirty();
      }
    }
    return result;
  });
}

export async function appTransaction(fn) {
  const handle = getAppDb();
  let mutated = false;
  const txHandle = new Proxy(handle, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (sql) => {
          const stmt = target.prepare(sql);
          const writeSql = isMutationSql(sql) || stmt.reader === false;
          if (!writeSql) return stmt;
          const dml = isDmlSql(sql);
          return new Proxy(stmt, {
            get(sTarget, sProp) {
              if (sProp === 'run') {
                return (...args) => {
                  const res = sTarget.run(...args);
                  if (!dml || res?.changes === undefined || res.changes > 0) {
                    mutated = true;
                  }
                  return res;
                };
              }
              const sVal = sTarget[sProp];
              return typeof sVal === 'function' ? sVal.bind(sTarget) : sVal;
            }
          });
        };
      }
      if (prop === 'exec') {
        return (sql) => {
          const res = target.exec(sql);
          if (isMutationSql(sql)) mutated = true;
          return res;
        };
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
  const run = handle.transaction((inner) => fn(inner));
  const result = run(txHandle);
  if (mutated) markAppChatDirty();
  return result;
}

export function resetAppDbForTests() {
  closeAppDb();
}