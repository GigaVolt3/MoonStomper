import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import Database from 'libsql';
import { getGithubDbConfig } from './githubDbSync.js';
import { githubFetchWithRetry, getGithubRateState } from '../utils/githubRateGuard.js';
import { isBotActive, getBotState } from '../utils/syncManager.js';

function parsePositiveIntEnv(name, fallback) {
  const parsed = parseInt(process.env[name] || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const APP_CHAT_RELEASE_TAG = process.env.APP_CHAT_RELEASE_TAG || 'app-chat-snapshot';
export const APP_CHAT_KEEP_ASSETS = Math.min(
  5,
  Math.max(1, parsePositiveIntEnv('APP_CHAT_BACKUP_KEEP_ASSETS', 3))
);

export const REGULAR_SYNC_MIN_MS = 30 * 60 * 1000;
export const REGULAR_SYNC_MAX_MS = 45 * 60 * 1000;
export const PRIORITY_DEBOUNCE_MIN_MS = 120 * 1000;
export const PRIORITY_DEBOUNCE_MAX_MS = 180 * 1000;
// Scheduler-driven cooldown between attempts: 1,000 simultaneous signups
// coalesce into one Release upload per window, not one per user.
export const APP_CHAT_MIN_SYNC_INTERVAL_MS =
  parsePositiveIntEnv('APP_CHAT_MIN_SYNC_INTERVAL_MS', 600 * 1000);
// Hard floor between actual uploads (even forced ones). Waiters inside the
// floor coalesce into one upload started when the floor ends.
export const APP_CHAT_HARD_MIN_UPLOAD_MS = 60 * 1000;
// A dirty app-chat.db is guaranteed an upload attempt within 30 minutes.
export const APP_CHAT_MAX_DIRTY_AGE_MS = 30 * 60 * 1000;
export const SHUTDOWN_FLUSH_TIMEOUT_MS = 18000;
// Max time a credential write (signup/password) waits for its GitHub upload
// before the HTTP response goes out. The upload keeps running past this.
export const PRIORITY_SYNC_WAIT_MS = 12000;

const AES_ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const SALT_LENGTH = 16;
const SCRYPT_SALT = 'moonstomper-app-chat-backup-v1';
const SNAPSHOT_MAGIC = Buffer.from('MOONCHAT', 'ascii');
const SNAPSHOT_VERSION = 2;
const SNAPSHOT_KEY_INFO = 'moonstomper-app-chat-backup-snapshot-v2';
const ENCRYPTION_SECRET_SALT = 'moonstomper-app-chat-backup-salt-v1';
const ENCRYPTION_SECRET_INFO = 'moonstomper-app-chat-backup-key-v1';
const PROCESS_STARTED_AT = Date.now();
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');
const ASSET_NAME_RE = /^app-chat-(\d+)\.db\.gz(\.enc)?$/;
const ASSET_PREFIX_RE = /^app-chat-.*\.db\.gz(\.enc)?$/;
const GITHUB_REQUEST_TIMEOUT_MS = 20000;

let _cachedRawKey = null;
let _cachedDerivedKey = null;
let _cachedEncSecretRaw = null;
let _cachedEncSecretKey = null;
let _warnedPlaintextMigration = false;
let _activeNodeOverrideForTests = null;

let _isDirty = false;
let _dirtyVersion = 0;
const _pendingHashChecks = new Set();
let _hashCheckGateForTests = null;
let _priorityPending = false;
let _isSyncing = false;
let _inFlightSyncPromise = null;
let _schedulerActive = false;
let _stopped = false;
let _schedulerTimings = {};
let _regularTimer = null;
let _priorityTimer = null;
let _floorTimer = null;
let _floorWaiters = [];
let _staleTimer = null;
let _staleTimerTarget = 0;
let _lastAssetTs = 0;
let _warnedUnconfiguredReason = null;
let _warnedMissingBackupKey = false;

let _lastUploadedHash = null;
let _lastUploadedHashPath = null;
let _dirtySince = 0;
let _lastBackupTime = 0;
let _lastUploadStartedAt = 0;
// Failed uploads in a row. GitHub allows 60 requests an hour, so each further
// attempt waits longer.
let _failedUploads = 0;
const MAX_RETRY_DELAY_MS = 30 * 60 * 1000;
export function uploadRetryDelayMs(failures = _failedUploads) {
  return failures > 0 ? Math.min(MAX_RETRY_DELAY_MS, APP_CHAT_HARD_MIN_UPLOAD_MS * 2 ** (failures - 1)) : 0;
}
// Set when boot restore could not recover the remote snapshot. Uploads are
// refused while set so an empty local DB can never evict the last good
// remote snapshot via retention pruning.
let _bootRestoreFailed = false;

export function isAppChatBootRestoreFailed() {
  return _bootRestoreFailed;
}

export function _setAppChatBootRestoreFailedForTests(value) {
  _bootRestoreFailed = Boolean(value);
}

export function _setAppChatLastUploadForTests(ts) {
  _lastUploadStartedAt = Number(ts) || 0;
}

export function _setAppChatActiveNodeForTests(value) {
  _activeNodeOverrideForTests = value === null || value === undefined ? null : Boolean(value);
}

let _lastBackupStatus = 'never';
let _lastBackupError = null;
let _lastBackupAsset = null;
let _lastRestoreResult = null;

function randomIntInclusive(min, max) {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

function nextSnapshotAssetName(encrypted = true) {
  const now = Date.now();
  _lastAssetTs = now > _lastAssetTs ? now : _lastAssetTs + 1;
  return `app-chat-${_lastAssetTs}.db.gz${encrypted ? '.enc' : ''}`;
}

function lastHashSidecarPath(dbPath) {
  return `${dbPath}.lastsha256`;
}

function readLastUploadedHash(dbPath) {
  if (!dbPath) return _lastUploadedHash;
  const resolved = path.resolve(dbPath);
  if (_lastUploadedHash && _lastUploadedHashPath === resolved) return _lastUploadedHash;
  try {
    const raw = fs.readFileSync(lastHashSidecarPath(dbPath), 'utf8').trim().toLowerCase();
    if (/^[0-9a-f]{64}$/.test(raw)) {
      _lastUploadedHash = raw;
      _lastUploadedHashPath = resolved;
      return raw;
    }
  } catch {}
  return _lastUploadedHash && _lastUploadedHashPath === resolved ? _lastUploadedHash : null;
}

function recordUploadedHash(dbPath, hash) {
  _lastUploadedHash = hash;
  _lastUploadedHashPath = dbPath ? path.resolve(dbPath) : null;
  if (!dbPath) return;
  try {
    fs.writeFileSync(lastHashSidecarPath(dbPath), `${hash}\n`);
  } catch (err) {
    console.warn(`[AppChatSync] Could not persist last snapshot hash sidecar: ${err?.message || err}`);
  }
}

async function resolveAppChatDbPath(explicitDbPath) {
  if (explicitDbPath) return explicitDbPath;
  try {
    const appChatDb = await import('./appChatDb.js');
    return appChatDb.getAppChatFile();
  } catch {
    return null;
  }
}

export function _setAppChatHashCheckGateForTests(gate) {
  _hashCheckGateForTests = gate || null;
}

async function trySkipUnchangedSnapshot(opts = {}) {
  try {
    if (_hashCheckGateForTests) await _hashCheckGateForTests;
    const rawSnapshot = await snapshotAppChatDb(opts.dbPath || null);
    if (!rawSnapshot) {
      _lastBackupTime = Date.now();
      _lastBackupStatus = 'skipped';
      _lastBackupError = null;
      return { success: true, skipped: true, reason: 'no_db_file' };
    }
    const dbFilePath = await resolveAppChatDbPath(opts.dbPath || null);
    const snapshotHash = crypto.createHash('sha256').update(rawSnapshot).digest('hex');
    const previousHash = readLastUploadedHash(dbFilePath);
    if (previousHash && previousHash === snapshotHash) {
      if (!_isDirty) {
        _dirtySince = 0;
        clearStaleTimer();
      }
      _lastBackupTime = Date.now();
      _lastBackupStatus = 'skipped';
      _lastBackupError = null;
      return {
        success: true,
        skipped: true,
        reason: 'unchanged',
        hash: snapshotHash,
        rawBytes: rawSnapshot.length,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function clearStaleTimer() {
  if (_staleTimer) {
    clearTimeout(_staleTimer);
    _staleTimer = null;
  }
  _staleTimerTarget = 0;
}

function ensureStaleTimer({ minDelayMs = 0 } = {}) {
  if (_stopped || !_schedulerActive || !_isDirty) {
    clearStaleTimer();
    return;
  }
  if (!_dirtySince) _dirtySince = Date.now();
  const deadline = _dirtySince + APP_CHAT_MAX_DIRTY_AGE_MS;
  if (_staleTimer && _staleTimerTarget <= deadline) return;
  if (_staleTimer) clearStaleTimer();
  const delayMs = Math.max(minDelayMs, deadline - Date.now());
  _staleTimerTarget = Date.now() + delayMs;
  _staleTimer = setTimeout(() => {
    _staleTimer = null;
    _staleTimerTarget = 0;
    if (_stopped || !_schedulerActive || !_isDirty) return;
    syncAppChatBackupNow({ reason: 'stale', force: true }).catch(() => null).finally(() => {
      if (!_stopped && _schedulerActive && _isDirty) {
        ensureStaleTimer({ minDelayMs: Math.max(APP_CHAT_HARD_MIN_UPLOAD_MS, uploadRetryDelayMs()) });
      }
    });
  }, delayMs);
  _staleTimer.unref?.();
}

function markDirtyInternal() {
  if (!_isDirty) _dirtySince = Date.now();
  _isDirty = true;
  _dirtyVersion += 1;
  ensureStaleTimer();
}

function scheduleFloorFlush() {
  if (_stopped || _floorTimer) return;
  const elapsed = _lastUploadStartedAt ? Date.now() - _lastUploadStartedAt : APP_CHAT_HARD_MIN_UPLOAD_MS;
  const delayMs = Math.max(0, APP_CHAT_HARD_MIN_UPLOAD_MS - elapsed);
  _floorTimer = setTimeout(() => {
    _floorTimer = null;
    drainFloorWaiters();
  }, delayMs);
  _floorTimer.unref?.();
}

async function drainFloorWaiters() {
  _floorTimer = null;
  if (_floorWaiters.length === 0) return;
  if (_stopped) {
    releaseFloorWaiters({ success: false, reason: 'scheduler_stopped' });
    return;
  }
  const batch = _floorWaiters.splice(0, _floorWaiters.length);
  const baseOpts = { ...(batch[0].opts || {}) };
  const result = await syncAppChatBackupNow({
    ...baseOpts,
    force: true,
    _floorBypass: true,
  }).catch((err) => ({ success: false, error: err?.message || String(err) }));
  for (const waiter of batch) {
    try { waiter.resolve(result); } catch {}
  }
}

function enqueueFloorWaiter(opts) {
  if (_stopped) {
    return Promise.resolve({ success: false, reason: 'scheduler_stopped' });
  }
  return new Promise((resolve) => {
    _floorWaiters.push({ resolve, opts: { ...opts } });
    scheduleFloorFlush();
  });
}

function releaseFloorWaiters(result) {
  if (_floorTimer) {
    clearTimeout(_floorTimer);
    _floorTimer = null;
  }
  const waiters = _floorWaiters.splice(0, _floorWaiters.length);
  for (const waiter of waiters) {
    try { waiter.resolve(result); } catch {}
  }
}

/**
 * Derive or validate the 32-byte AES-256 key from APP_CHAT_BACKUP_KEY.
 * Accepts either a 64-character hex string or a passphrase derived via scryptSync.
 * This is also the legacy key for snapshots created before the versioned header.
 */
export function resolveBackupKey(rawEnv = process.env.APP_CHAT_BACKUP_KEY) {
  const raw = String(rawEnv ?? '').trim().replace(/^["']|["']$/, '');
  if (!raw) return null;
  if (_cachedRawKey === raw && _cachedDerivedKey) {
    return _cachedDerivedKey;
  }
  const key = /^[0-9a-fA-F]{64}$/.test(raw)
    ? Buffer.from(raw, 'hex')
    : crypto.scryptSync(raw, SCRYPT_SALT, 32);
  _cachedRawKey = raw;
  _cachedDerivedKey = key;
  return key;
}

function deriveKeyFromEncryptionSecret(secret) {
  const raw = String(secret || '').trim();
  if (!raw) return null;
  if (_cachedEncSecretRaw === raw && _cachedEncSecretKey) return _cachedEncSecretKey;
  const key = Buffer.from(crypto.hkdfSync(
    'sha256',
    Buffer.from(raw, 'utf8'),
    Buffer.from(ENCRYPTION_SECRET_SALT, 'utf8'),
    ENCRYPTION_SECRET_INFO,
    32
  ));
  _cachedEncSecretRaw = raw;
  _cachedEncSecretKey = key;
  return key;
}

function resolveEffectiveBackupKey() {
  const backupKey = resolveBackupKey(process.env.APP_CHAT_BACKUP_KEY);
  const secretKey = deriveKeyFromEncryptionSecret(process.env.ENCRYPTION_SECRET);
  const candidates = [];
  for (const candidate of [backupKey, secretKey]) {
    if (candidate && !candidates.some(existing => existing.equals(candidate))) candidates.push(candidate);
  }
  if (backupKey) {
    return {
      key: backupKey,
      source: 'APP_CHAT_BACKUP_KEY',
      legacyKeys: candidates.filter(candidate => !candidate.equals(backupKey))
    };
  }
  if (secretKey) {
    return { key: secretKey, source: 'ENCRYPTION_SECRET', legacyKeys: [] };
  }
  return { key: null, source: null, legacyKeys: [] };
}

export function getAppChatBackupConfig() {
  const gh = getGithubDbConfig();
  const keyInfo = resolveEffectiveBackupKey();
  const tag = (process.env.APP_CHAT_RELEASE_TAG || APP_CHAT_RELEASE_TAG).trim() || 'app-chat-snapshot';

  // Encryption key comes from APP_CHAT_BACKUP_KEY, else derived from
  // ENCRYPTION_SECRET. Only when both are missing are snapshots plain gzip.
  let missingReason = null;
  if (!gh.configured) {
    missingReason = 'GitHub credentials (GITHUB_DB_TOKEN/GITHUB_TOKEN) are not configured';
  }

  return {
    repo: gh.repo,
    token: gh.token,
    branch: gh.branch,
    tag,
    key: keyInfo.key,
    keySource: keyInfo.source,
    legacyKeys: keyInfo.legacyKeys,
    encrypted: Boolean(keyInfo.key),
    configured: Boolean(gh.configured),
    missingReason,
  };
}

export function isAppChatBackupConfigured() {
  return getAppChatBackupConfig().configured;
}

function warnDisabledOnce(reason) {
  if (_warnedUnconfiguredReason === reason) return;
  _warnedUnconfiguredReason = reason;
  console.warn(`[AppChatSync] Backup/restore disabled: ${reason}. Server will continue with local app-chat.db only.`);
}

export function isValidSqliteBuffer(buf) {
  return Buffer.isBuffer(buf)
    && buf.length >= 100
    && buf.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC);
}

/**
 * Gzip-compress a SQLite snapshot buffer and encrypt with AES-256-GCM.
 * Payload format: [12-byte IV][16-byte AuthTag][ciphertext]
 */
export function compressAndEncryptSnapshot(rawSqliteBuffer, key = resolveBackupKey()) {
  if (!key) {
    throw new Error('APP_CHAT_BACKUP_KEY is missing');
  }
  return compressSnapshot(rawSqliteBuffer, key);
}

/**
 * Encode a SQLite snapshot for GitHub storage: gzip, plus AES-256-GCM
 * encryption when a backup key is configured. Plain gzip when key is null.
 */
export function compressSnapshot(rawSqliteBuffer, key = null) {
  if (!isValidSqliteBuffer(rawSqliteBuffer)) {
    throw new Error('Refusing to encode invalid SQLite snapshot buffer');
  }
  const compressed = zlib.gzipSync(rawSqliteBuffer);
  if (!key) return compressed;
  const salt = crypto.randomBytes(SALT_LENGTH);
  const snapshotKey = Buffer.from(crypto.hkdfSync(
    'sha256',
    key,
    salt,
    SNAPSHOT_KEY_INFO,
    32
  ));
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(AES_ALGORITHM, snapshotKey, iv, { authTagLength: AUTH_TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([
    SNAPSHOT_MAGIC,
    Buffer.from([SNAPSHOT_VERSION]),
    salt,
    iv,
    authTag,
    ciphertext
  ]);
}

/**
 * Decrypt an AES-256-GCM payload and gunzip back to the raw SQLite database buffer.
 */
function gunzipSnapshot(payload) {
  const raw = zlib.gunzipSync(payload);
  if (!isValidSqliteBuffer(raw)) {
    throw new Error('Restored payload failed SQLite header check (SQLite format 3\\0)');
  }
  return raw;
}

/**
 * encrypted: true when the file name ends in .enc. New snapshots start with a
 * versioned header and a random salt; old single-form .enc payloads still
 * decrypt with the legacy key. Plain .gz is accepted only when no key is
 * configured, or explicitly allowed for a first-migration restore.
 */
export function decryptAndDecompressSnapshot(encryptedPayload, key = resolveBackupKey(), { encrypted = false, allowPlaintext = false, legacyKeys = [] } = {}) {
  if (!Buffer.isBuffer(encryptedPayload)) {
    throw new Error('Encrypted snapshot payload is missing or truncated');
  }
  const candidateKeys = [];
  for (const candidate of [key, ...(Array.isArray(legacyKeys) ? legacyKeys : [])]) {
    if (candidate && !candidateKeys.some(existing => existing.equals(candidate))) candidateKeys.push(candidate);
  }
  const hasMagic = encryptedPayload.length >= SNAPSHOT_MAGIC.length
    && encryptedPayload.subarray(0, SNAPSHOT_MAGIC.length).equals(SNAPSHOT_MAGIC);
  if (hasMagic) {
    if (candidateKeys.length === 0) throw new Error('Snapshot is encrypted but APP_CHAT_BACKUP_KEY is not set');
    if (encryptedPayload.length < SNAPSHOT_MAGIC.length + 1 + SALT_LENGTH + IV_LENGTH + AUTH_TAG_LENGTH + 1) {
      throw new Error('Encrypted snapshot payload is missing or truncated');
    }
    const version = encryptedPayload[SNAPSHOT_MAGIC.length];
    if (version !== SNAPSHOT_VERSION) {
      throw new Error(`Unsupported snapshot format version ${version}`);
    }
    let offset = SNAPSHOT_MAGIC.length + 1;
    const salt = encryptedPayload.subarray(offset, offset + SALT_LENGTH);
    offset += SALT_LENGTH;
    const iv = encryptedPayload.subarray(offset, offset + IV_LENGTH);
    offset += IV_LENGTH;
    const authTag = encryptedPayload.subarray(offset, offset + AUTH_TAG_LENGTH);
    offset += AUTH_TAG_LENGTH;
    const ciphertext = encryptedPayload.subarray(offset);
    let lastErr = null;
    for (const candidate of candidateKeys) {
      try {
        const snapshotKey = Buffer.from(crypto.hkdfSync(
          'sha256',
          candidate,
          salt,
          SNAPSHOT_KEY_INFO,
          32
        ));
        const decipher = crypto.createDecipheriv(AES_ALGORITHM, snapshotKey, iv, { authTagLength: AUTH_TAG_LENGTH });
        decipher.setAuthTag(authTag);
        const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        return gunzipSnapshot(compressed);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Snapshot decryption failed');
  }

  if (candidateKeys.length === 0) {
    if (encrypted) throw new Error('Snapshot is encrypted but APP_CHAT_BACKUP_KEY is not set');
    return gunzipSnapshot(encryptedPayload);
  }

  if (encrypted) {
    if (encryptedPayload.length < IV_LENGTH + AUTH_TAG_LENGTH + 1) {
      throw new Error('Encrypted snapshot payload is missing or truncated');
    }
    let lastErr = null;
    for (const candidate of candidateKeys) {
      try {
        const iv = encryptedPayload.subarray(0, IV_LENGTH);
        const authTag = encryptedPayload.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
        const ciphertext = encryptedPayload.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
        const decipher = crypto.createDecipheriv(AES_ALGORITHM, candidate, iv, { authTagLength: AUTH_TAG_LENGTH });
        decipher.setAuthTag(authTag);
        const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        return gunzipSnapshot(compressed);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Snapshot decryption failed');
  }

  if (!allowPlaintext) {
    throw new Error('Plaintext snapshot refused while backup encryption is configured');
  }
  return gunzipSnapshot(encryptedPayload);
}

function openBoundedSqlite(filePath) {
  const handle = new Database(filePath, { timeout: 5000 });
  try { handle.pragma('cache_size = -2048'); } catch {}
  try { handle.pragma('temp_store = FILE'); } catch {}
  try { handle.pragma('journal_size_limit = 0'); } catch {}
  try { handle.pragma('mmap_size = 0'); } catch {}
  try { handle.pragma('busy_timeout = 5000'); } catch {}
  return handle;
}

/**
 * Count account + message rows in an app-chat SQLite file without keeping it open.
 * Returns null when the file is unreadable or has no app_users table (not a
 * valid app-chat database), otherwise users + messages.
 */
export function countAppChatRows(filePath) {
  // Inspect a throwaway copy: on Windows a closed libsql handle can keep the
  // file locked for a while, which would make the following restore rename
  // fail with EBUSY. The -wal file is copied too so committed rows that are
  // not yet checkpointed are counted.
  const checkPath = path.join(os.tmpdir(), `app-chat-check-${process.pid}-${crypto.randomBytes(6).toString('hex')}.db`);
  let handle = null;
  try {
    fs.copyFileSync(filePath, checkPath);
    if (fs.existsSync(filePath + '-wal')) fs.copyFileSync(filePath + '-wal', checkPath + '-wal');
    handle = new Database(checkPath, { timeout: 5000 });
    const hasUsers = handle.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_users'").get();
    if (!hasUsers) return null;
    const users = handle.prepare('SELECT COUNT(*) AS c FROM app_users').get()?.c ?? 0;
    const hasMessages = handle.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='messages'").get();
    const messages = hasMessages ? (handle.prepare('SELECT COUNT(*) AS c FROM messages').get()?.c ?? 0) : 0;
    return Number(users) + Number(messages);
  } catch {
    return null;
  } finally {
    try { handle?.close(); } catch {}
    cleanupTempFile(checkPath);
  }
}

function cleanupTempFile(filePath) {
  if (!filePath) return;
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { fs.rmSync(filePath + suffix, { force: true }); } catch {}
  }
}

/**
 * Safely snapshot app-chat.db into os.tmpdir() using SQLite VACUUM INTO
 * so live WAL writes are never read directly off disk.
 */
export async function snapshotAppChatDb(explicitDbPath = null) {
  const appChatDb = await import('./appChatDb.js');
  const defaultPath = appChatDb.getAppChatFile();
  const targetDbPath = explicitDbPath || defaultPath;
  const usingActiveDefault = path.resolve(targetDbPath) === path.resolve(defaultPath);
  const activeOpen = usingActiveDefault && appChatDb.isAppDbOpen();

  if (!activeOpen) {
    try {
      if (!fs.existsSync(targetDbPath) || fs.statSync(targetDbPath).size === 0) {
        return null;
      }
    } catch {
      return null;
    }
  }

  const tmpSnapPath = path.join(
    os.tmpdir(),
    `app-chat-snapshot-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.db`
  );

  let handle = null;
  let ownsHandle = false;
  try {
    if (activeOpen) {
      handle = appChatDb.getAppDb();
    } else {
      handle = openBoundedSqlite(targetDbPath);
      ownsHandle = true;
    }

    cleanupTempFile(tmpSnapPath);
    try { handle.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch {}
    handle.exec(`VACUUM INTO '${tmpSnapPath.replace(/'/g, "''")}'`);

    const snapBuffer = fs.readFileSync(tmpSnapPath);
    if (!isValidSqliteBuffer(snapBuffer)) {
      throw new Error('VACUUM INTO produced an invalid SQLite file');
    }
    return snapBuffer;
  } finally {
    if (ownsHandle && handle) {
      try { handle.close(); } catch {}
    }
    cleanupTempFile(tmpSnapPath);
  }
}

function githubHeaders(token, extra = {}) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'MoonStomper-AppChatBackup/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
}

function combineSignals(userSignal, timeoutMs) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!userSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([userSignal, timeoutSignal]);
  }
  return userSignal;
}

async function githubApiFetch(fetchImpl, repo, token, endpoint, { method = 'GET', body = null, signal = null, timeoutMs = GITHUB_REQUEST_TIMEOUT_MS } = {}) {
  const url = `https://api.github.com/repos/${repo}/${endpoint.replace(/^\/+/, '')}`;
  const headers = githubHeaders(token, body ? { 'Content-Type': 'application/json' } : {});
  return githubFetchWithRetry(fetchImpl, url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: combineSignals(signal, timeoutMs),
  }, { mutating: method !== 'GET' });
}

async function getReleaseByTag(fetchImpl, config, signal = null) {
  const res = await githubApiFetch(
    fetchImpl,
    config.repo,
    config.token,
    `releases/tags/${encodeURIComponent(config.tag)}`,
    { signal }
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to fetch release ${config.tag} (HTTP ${res.status}): ${errText}`);
  }
  return res.json();
}

async function ensureSnapshotRelease(fetchImpl, config, signal = null) {
  const existing = await getReleaseByTag(fetchImpl, config, signal);
  if (existing) return existing;

  const payload = {
    tag_name: config.tag,
    target_commitish: config.branch,
    name: 'App Chat Encrypted Snapshots',
    body: 'Automated SQLite snapshots for app-chat.db (AES-256-GCM encrypted when APP_CHAT_BACKUP_KEY is set, plain gzip otherwise).',
    draft: false,
    prerelease: false,
  };

  let createRes = await githubApiFetch(fetchImpl, config.repo, config.token, 'releases', {
    method: 'POST',
    body: payload,
    signal,
  });

  if (createRes.status === 422) {
    const raced = await getReleaseByTag(fetchImpl, config, signal).catch(() => null);
    if (raced) return raced;
    const withoutBranch = { ...payload };
    delete withoutBranch.target_commitish;
    createRes = await githubApiFetch(fetchImpl, config.repo, config.token, 'releases', {
      method: 'POST',
      body: withoutBranch,
      signal,
    });
  }

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`Failed to create release ${config.tag} (HTTP ${createRes.status}): ${errText}`);
  }
  return createRes.json();
}

function parseAssetTimestamp(asset) {
  const name = String(asset?.name || '');
  const m = ASSET_NAME_RE.exec(name);
  if (m) return Number(m[1]);
  const parsed = Date.parse(asset?.created_at || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sortSnapshotAssetsNewestFirst(assets = []) {
  return [...assets]
    .filter((a) => a && ASSET_PREFIX_RE.test(String(a.name || '')))
    .sort((a, b) => {
      const tsDiff = parseAssetTimestamp(b) - parseAssetTimestamp(a);
      if (tsDiff !== 0) return tsDiff;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });
}

async function listReleaseAssets(fetchImpl, config, release, signal = null) {
  const res = await githubApiFetch(
    fetchImpl,
    config.repo,
    config.token,
    `releases/${release.id}/assets?per_page=100`,
    { signal }
  );
  if (res.ok) {
    const data = await res.json();
    if (Array.isArray(data)) return data;
  }
  return Array.isArray(release.assets) ? release.assets : [];
}

async function uploadReleaseAsset(fetchImpl, config, release, assetName, payloadBuffer, signal = null) {
  const baseUploadUrl = release.upload_url
    ? String(release.upload_url).replace(/\{[^}]*\}/, '')
    : `https://uploads.github.com/repos/${config.repo}/releases/${release.id}/assets`;
  const uploadUrl = `${baseUploadUrl}?name=${encodeURIComponent(assetName)}`;

  const res = await githubFetchWithRetry(fetchImpl, uploadUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'User-Agent': 'MoonStomper-AppChatBackup/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(payloadBuffer.length),
    },
    body: payloadBuffer,
    signal: combineSignals(signal, 45000),
  }, { mutating: true });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to upload asset ${assetName} (HTTP ${res.status}): ${errText}`);
  }
  return res.json();
}

async function downloadReleaseAsset(fetchImpl, config, asset, signal = null) {
  const assetUrl = asset.url || `https://api.github.com/repos/${config.repo}/releases/assets/${asset.id}`;
  const baseHeaders = {
    Accept: 'application/octet-stream',
    Authorization: `Bearer ${config.token}`,
    'User-Agent': 'MoonStomper-AppChatBackup/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  let currentUrl = assetUrl;
  let currentHeaders = baseHeaders;

  for (let redirects = 0; redirects < 5; redirects++) {
    const res = await githubFetchWithRetry(fetchImpl, currentUrl, {
      method: 'GET',
      headers: currentHeaders,
      redirect: 'manual',
      signal: combineSignals(signal, 30000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.('location');
      if (!location) {
        throw new Error(`Redirect (HTTP ${res.status}) missing location header for asset ${asset.name}`);
      }
      const nextUrl = new URL(location, currentUrl);
      const prevUrl = new URL(currentUrl);
      if (nextUrl.origin !== prevUrl.origin) {
        const stripped = { ...currentHeaders };
        delete stripped.Authorization;
        currentHeaders = stripped;
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Asset download failed for ${asset.name} (HTTP ${res.status}): ${errText}`);
    }

    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  }

  throw new Error(`Too many redirects downloading asset ${asset.name}`);
}

// Time in the name of the newest snapshot this process restored or uploaded.
let _knownSnapshotAt = null;
const SET_ASIDE_PREFIX = 'kept-';
const SET_ASIDE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Another host uploaded a snapshot after the one this process started from, so
 * it may hold messages missing here. Our upload would make it "old" and pruning
 * would delete it for good. Renaming keeps it out of pruning and restore for 14
 * days, so that its content can still be recovered by hand.
 */
async function setAsideUnseenSnapshots(fetchImpl, config, release, signal = null) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const rename = async (asset, name) => {
    const res = await githubApiFetch(fetchImpl, config.repo, config.token, `releases/assets/${asset.id}`, { method: 'PATCH', body: { name }, signal });
    if (!res.ok) throw new Error(`Could not set aside snapshot ${asset.name} (HTTP ${res.status})`);
    asset.name = name;
  };
  const seenAt = _knownSnapshotAt ?? PROCESS_STARTED_AT;
  {
    for (const asset of sortSnapshotAssetsNewestFirst(assets)) {
      if (parseAssetTimestamp(asset) <= seenAt) break;
      console.error(`[AppChatSync] ${asset.name} was uploaded by another host after this one started. Keeping it as ${SET_ASIDE_PREFIX}${asset.name}.`);
      await rename(asset, `${SET_ASIDE_PREFIX}${asset.name}`);
    }
  }
  for (const asset of assets) {
    if (!String(asset.name).startsWith(SET_ASIDE_PREFIX)) continue;
    const at = parseAssetTimestamp({ ...asset, name: asset.name.slice(SET_ASIDE_PREFIX.length) });
    if (at && Date.now() - at > SET_ASIDE_MS) {
      await githubApiFetch(fetchImpl, config.repo, config.token, `releases/assets/${asset.id}`, { method: 'DELETE', signal }).catch(() => null);
    }
  }
}

async function pruneOldSnapshotAssets(fetchImpl, config, release, uploadedAsset, keepCount, signal = null, protectAfter = null) {
  // The release object returned by GET /releases/tags/<tag> already includes
  // its assets array (complete while under 30 entries). Reuse it instead of
  // spending an extra rate-limited GET /assets call on every upload.
  const keepLimit = Math.max(1, keepCount);
  const releaseAssets = Array.isArray(release?.assets) ? release.assets : null;
  const knownIncludesUploaded = Boolean(
    releaseAssets?.some((a) => a.id === uploadedAsset.id || a.name === uploadedAsset.name)
  );
  const knownAssets = releaseAssets
    ? (knownIncludesUploaded ? releaseAssets : [...releaseAssets, uploadedAsset])
    : [uploadedAsset];
  const releaseListComplete = Boolean(releaseAssets) && releaseAssets.length < 30;
  if (releaseListComplete && knownAssets.length <= keepLimit) return 0;

  const allAssets = releaseListComplete
    ? knownAssets
    : await listReleaseAssets(fetchImpl, config, release, signal).catch(() => knownAssets);
  const candidates = sortSnapshotAssetsNewestFirst(
    allAssets.some((a) => a.id === uploadedAsset.id || a.name === uploadedAsset.name)
      ? allAssets
      : [...allAssets, uploadedAsset]
  );

  const toDelete = [];
  let kept = 0;
  for (const asset of candidates) {
    if (asset.id === uploadedAsset.id || asset.name === uploadedAsset.name) {
      kept++;
      continue;
    }
    if (protectAfter != null && parseAssetTimestamp(asset) > protectAfter) {
      kept++;
      continue;
    }
    if (kept < keepLimit) {
      kept++;
      continue;
    }
    toDelete.push(asset);
  }

  let deletedCount = 0;
  for (const old of toDelete) {
    try {
      const delRes = await githubApiFetch(
        fetchImpl,
        config.repo,
        config.token,
        `releases/assets/${old.id}`,
        { method: 'DELETE', signal }
      );
      if (delRes.ok || delRes.status === 404) {
        deletedCount++;
      } else {
        console.warn(`[AppChatSync] Failed to delete old asset ${old.name} (HTTP ${delRes.status})`);
      }
    } catch (err) {
      console.warn(`[AppChatSync] Error deleting old asset ${old.name}:`, err.message);
    }
  }
  return deletedCount;
}

/**
 * Restore app-chat.db at boot BEFORE appChatDb opens SQLite and BEFORE HTTP starts listening.
 * Skips when local DB exists and is non-empty, or when release/assets do not exist yet.
 */
export async function restoreAppChatDbIfNeeded(opts = {}) {
  const { getAppChatFile, isAppDbOpen } = await import('./appChatDb.js');
  const targetPath = opts.dbPath || getAppChatFile();
  const fetchImpl = opts.fetchImpl || globalThis.fetch;

  try {
    if (fs.existsSync(targetPath)) {
      const stat = fs.statSync(targetPath);
      if (stat.size > 0) {
        // A non-empty file is not proof of real data: a previous boot whose
        // restore failed leaves a schema-only app-chat.db behind. Skipping the
        // restore for that file served an empty accounts table and later
        // uploaded it over the good GitHub snapshots. Only keep the local file
        // when it actually holds accounts/messages.
        const localRows = countAppChatRows(targetPath);
        // Only an explicit 0 triggers a restore; an unreadable file (null)
        // may still hold WAL data, so it is never overwritten.
        if (localRows !== 0) {
          console.log(`[AppChatSync] Local database exists (${stat.size} bytes, ${localRows ?? 'unknown'} rows) — skipping restore.`);
          _lastRestoreResult = { restored: false, reason: 'already_exists', path: targetPath };
          return _lastRestoreResult;
        }
        console.warn(`[AppChatSync] Local database exists (${stat.size} bytes) but has no accounts/messages — restoring from GitHub.`);
      }
    }
  } catch (err) {
    // Could not inspect the local file: never risk overwriting real data.
    if (err?.code !== 'ENOENT') {
      console.warn(`[AppChatSync] Could not inspect local database (${err?.message}) — skipping restore.`);
      _lastRestoreResult = { restored: false, reason: 'already_exists', path: targetPath };
      return _lastRestoreResult;
    }
  }

  if (isAppDbOpen() && !opts.dbPath) {
    console.warn('[AppChatSync] appChatDb connection was already open before restore — skipping overwrite.');
    _lastRestoreResult = { restored: false, reason: 'already_open', path: targetPath };
    return _lastRestoreResult;
  }

  const config = getAppChatBackupConfig();
  if (!config.configured) {
    warnDisabledOnce(config.missingReason);
    _lastRestoreResult = { restored: false, reason: 'unconfigured', detail: config.missingReason };
    return _lastRestoreResult;
  }

  try {
    const release = await getReleaseByTag(fetchImpl, config, opts.signal || null);
    if (!release) {
      console.log(`[AppChatSync] Release "${config.tag}" not found in ${config.repo} (first-ever run) — starting fresh database.`);
      _lastRestoreResult = { restored: false, reason: 'no_release' };
      return _lastRestoreResult;
    }

    let assets = Array.isArray(release.assets) ? release.assets : [];
    if (assets.length === 0 || assets.length >= 30) {
      assets = await listReleaseAssets(fetchImpl, config, release, opts.signal || null).catch(() => assets);
    }

    const sortedAssets = sortSnapshotAssetsNewestFirst(assets);
    if (sortedAssets.length === 0) {
      console.log(`[AppChatSync] Release "${config.tag}" has no snapshot assets yet — starting fresh database.`);
      _lastRestoreResult = { restored: false, reason: 'no_asset' };
      return _lastRestoreResult;
    }

    let restoredRaw = null;
    let usedAsset = null;
    let lastError = null;
    const hasEncryptedAsset = sortedAssets.some((a) => /\.enc$/.test(String(a.name || '')));
    const allowPlaintextMigration = Boolean(config.key) && !hasEncryptedAsset;

    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${targetPath}.restore.${process.pid}.${Date.now()}.tmp`;

    for (const candidate of sortedAssets.slice(0, 3)) {
      try {
        const isEncryptedAsset = /\.enc$/.test(String(candidate.name || ''));
        if (!isEncryptedAsset && config.key && hasEncryptedAsset) {
          throw new Error('plaintext snapshot ignored because encrypted snapshots exist');
        }
        if (!isEncryptedAsset && allowPlaintextMigration && !_warnedPlaintextMigration) {
          _warnedPlaintextMigration = true;
          console.warn('[AppChatSync] WARNING: restoring a plaintext .gz snapshot because no encrypted .enc snapshot exists yet (first migration).');
        }
        const encryptedBuf = await downloadReleaseAsset(fetchImpl, config, candidate, opts.signal || null);
        const raw = decryptAndDecompressSnapshot(encryptedBuf, config.key, {
          encrypted: isEncryptedAsset,
          allowPlaintext: !isEncryptedAsset && allowPlaintextMigration,
          legacyKeys: config.legacyKeys || []
        });
        // The SQLite header check alone accepted snapshots without the
        // accounts table; open the candidate and require app_users.
        cleanupTempFile(tmpPath);
        fs.writeFileSync(tmpPath, raw);
        if (countAppChatRows(tmpPath) === null) {
          throw new Error('snapshot has no app_users table');
        }
        restoredRaw = raw;
        usedAsset = candidate;
        break;
      } catch (err) {
        lastError = err;
        cleanupTempFile(tmpPath);
        console.warn(`[AppChatSync] Snapshot candidate ${candidate.name} failed validation:`, err.message);
      }
    }

    if (!restoredRaw || !usedAsset) {
      _bootRestoreFailed = true;
      console.warn(`[AppChatSync] Could not restore from any snapshot asset (${lastError?.message || 'unknown error'}) — starting fresh database.`);
      _lastRestoreResult = { restored: false, reason: 'restore_failed', error: lastError?.message || 'unknown error' };
      return _lastRestoreResult;
    }

    try {
      for (const suffix of ['-wal', '-shm', '-journal']) {
        try { fs.rmSync(targetPath + suffix, { force: true }); } catch {}
      }
      try {
        fs.renameSync(tmpPath, targetPath);
      } catch (renameErr) {
        // EXDEV: different filesystem. EPERM/EBUSY: Windows keeps a recently
        // closed SQLite file locked against replacement; overwrite in place.
        if (['EXDEV', 'EPERM', 'EBUSY'].includes(renameErr?.code)) {
          fs.copyFileSync(tmpPath, targetPath);
        } else {
          throw renameErr;
        }
      }
    } finally {
      cleanupTempFile(tmpPath);
    }

    _bootRestoreFailed = false;
    _knownSnapshotAt = parseAssetTimestamp(usedAsset);
    console.log(`✅ [AppChatSync] Restored app-chat.db from ${usedAsset.name} (${restoredRaw.length} bytes).`);
    _lastRestoreResult = {
      restored: true,
      assetName: usedAsset.name,
      bytes: restoredRaw.length,
      path: targetPath,
    };
    return _lastRestoreResult;
  } catch (err) {
    _bootRestoreFailed = true;
    console.warn(`[AppChatSync] Boot restore skipped due to error: ${err.message}`);
    _lastRestoreResult = { restored: false, reason: 'error', error: err.message };
    return _lastRestoreResult;
  }
}

/**
 * Take an encrypted snapshot of app-chat.db, upload to GitHub Releases,
 * and only after upload succeeds, delete older snapshot assets beyond retention.
 */
export async function syncAppChatBackupNow(opts = {}) {
  // A development server reads the live accounts but must never replace them.
  if (process.env.GITHUB_DB_READ_ONLY === 'true') return { success: false, reason: 'read_only' };
  const config = getAppChatBackupConfig();
  if (!config.configured) {
    warnDisabledOnce(config.missingReason);
    return { success: false, reason: 'unconfigured', detail: config.missingReason };
  }
  // A standby has nothing to add. If people did write here, it is saved anyway.
  if (!_isDirty && !isActiveNodeForBackup()) {
    return { success: false, reason: 'not_active_node' };
  }

  if (_isSyncing) {
    // A forced (credential/shutdown) sync must not be dropped just because a
    // scheduled upload is running: that upload snapshotted the DB before this
    // write, so wait for it and upload again if anything is still dirty.
    // Several waiters can queue here; loop until no upload is in flight so a
    // waiter never reports success while another waiter's follow-up upload
    // (which carries its write) is still running. Bounded to avoid spinning.
    if (opts.force && !opts._afterInFlight) {
      for (let i = 0; i < 5 && _inFlightSyncPromise; i++) {
        await _inFlightSyncPromise.catch(() => null);
      }
      if (_isSyncing) return { success: false, reason: 'already_syncing' };
      if (!_isDirty) return { success: true, coalesced: true };
      return syncAppChatBackupNow({
        ...opts,
        _floorBypass: opts.reason === 'shutdown',
        _afterInFlight: true,
      });
    }
    return { success: false, reason: 'already_syncing' };
  }

  // Empty-overwrite hard stop: boot restore failed -> never upload (an empty
  // local DB would evict the last good remote snapshot via pruning).
  if (_bootRestoreFailed) {
    return { success: false, reason: 'boot_restore_failed' };
  }

  // While the shared GitHub rate guard is paused every upload fails at the
  // first API call, after the snapshot and gzip have already been paid for.
  // Retrying in a tight loop kept the free Render instance at its CPU cap.
  // Skip the work and retry once, right after the pause ends.
  const __pausedUntil = getGithubRateState().pausedUntil || 0;
  if (__pausedUntil > Date.now()) {
    if (opts.reason === 'priority') _priorityPending = true;
    if (_schedulerActive) schedulePauseRetry(__pausedUntil);
    return { success: false, reason: 'github_paused', retryAt: __pausedUntil };
  }

  // Coalescing cooldown for scheduler-driven syncs: at most one upload per
  // APP_CHAT_MIN_SYNC_INTERVAL_MS window no matter how many users write.
  // Direct/manual/shutdown calls (opts.force) bypass the regular cooldown.
  const __now = Date.now();
  const __minInterval = opts.minIntervalMs ?? APP_CHAT_MIN_SYNC_INTERVAL_MS;
  if (
    !opts.force &&
    (opts.reason === 'priority' || opts.reason === 'interval') &&
    _lastUploadStartedAt &&
    __now - _lastUploadStartedAt < __minInterval
  ) {
    markDirtyInternal();
    if (opts.reason === 'priority') _priorityPending = true;
    if (_schedulerActive) schedulePriorityDebounce(_schedulerTimings);
    return { success: false, reason: 'cooldown', retryAfterMs: __minInterval - (__now - _lastUploadStartedAt) };
  }

  // Hard floor between uploads (even forced ones), except shutdown flush
  // which must run immediately unless the snapshot hash is unchanged.
  // Waiters inside the floor coalesce and resolve with one upload's result.
  if (
    !opts._floorBypass &&
    opts.reason !== 'shutdown' &&
    _lastUploadStartedAt &&
    __now - _lastUploadStartedAt < APP_CHAT_HARD_MIN_UPLOAD_MS
  ) {
    const prevDirtySince = _dirtySince;
    const hadFloorWaiters = _floorWaiters.length > 0;
    if (!hadFloorWaiters) {
      const versionBeforeCheck = _dirtyVersion;
      const check = trySkipUnchangedSnapshot(opts);
      _pendingHashChecks.add(check);
      let unchanged = null;
      try {
        unchanged = await check;
      } finally {
        _pendingHashChecks.delete(check);
      }
      if (unchanged) {
        // Only clear dirty if no write arrived while the snapshot was hashed.
        if (_dirtyVersion === versionBeforeCheck) {
          _isDirty = false;
          _dirtySince = 0;
          clearStaleTimer();
        }
        return unchanged;
      }
      if (!_isDirty) {
        _isDirty = true;
        _dirtyVersion += 1;
        _dirtySince = prevDirtySince || Date.now();
      } else if (prevDirtySince && (!_dirtySince || prevDirtySince < _dirtySince)) {
        _dirtySince = prevDirtySince;
      }
      ensureStaleTimer();
    }
    return enqueueFloorWaiter(opts);
  }

  if (_priorityTimer) {
    clearTimeout(_priorityTimer);
    _priorityTimer = null;
  }

  const dirtySinceBeforeSync = _dirtySince;
  const dirtyVersionBeforeSync = _dirtyVersion;
  _isSyncing = true;
  const hadPriority = _priorityPending;
  _priorityPending = false;

  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const keepAssets = opts.keepAssets ?? APP_CHAT_KEEP_ASSETS;
  const signal = opts.signal || null;

  const run = (async () => {
    const start = Date.now();
    try {
      // Never upload an empty database. Retention pruning would otherwise
      // delete the real account snapshots, e.g. after a skipped/failed boot
      // restore or on a node whose local disk was wiped. An empty DB has
      // nothing worth backing up, so refusing it loses nothing.
      {
        let __rowTotal = null;
        try {
          const appChatDb = await import('./appChatDb.js');
          if (!opts.dbPath && appChatDb.isAppDbOpen()) {
            const h = appChatDb.getAppDb();
            __rowTotal = h.prepare('SELECT (SELECT COUNT(*) FROM app_users) + (SELECT COUNT(*) FROM messages) AS c').get()?.c ?? 0;
          } else {
            const file = opts.dbPath || appChatDb.getAppChatFile();
            if (fs.existsSync(file)) __rowTotal = countAppChatRows(file);
          }
        } catch {}
        if (__rowTotal === 0) {
          markDirtyInternal();
          console.error('[AppChatSync] Upload refused: local database is empty (empty_snapshot_refused). Remote snapshots untouched.');
          return { success: false, reason: 'empty_snapshot_refused' };
        }
      }
      const rawSnapshot = await snapshotAppChatDb(opts.dbPath || null);
      if (!rawSnapshot) {
        if (_dirtyVersion === dirtyVersionBeforeSync) {
          _isDirty = false;
          _dirtySince = 0;
          clearStaleTimer();
        }
        _lastBackupTime = Date.now();
        _lastBackupStatus = 'skipped';
        _lastBackupError = null;
        return { success: true, skipped: true, reason: 'no_db_file' };
      }

      let dbFilePath = opts.dbPath || null;
      if (!dbFilePath) {
        try {
          const appChatDb = await import('./appChatDb.js');
          dbFilePath = appChatDb.getAppChatFile();
        } catch {}
      }
      const snapshotHash = crypto.createHash('sha256').update(rawSnapshot).digest('hex');
      const previousHash = readLastUploadedHash(dbFilePath);
      if (previousHash && previousHash === snapshotHash) {
        if (_dirtyVersion === dirtyVersionBeforeSync) {
          _isDirty = false;
          _dirtySince = 0;
          clearStaleTimer();
        }
        _lastBackupTime = Date.now();
        _lastBackupStatus = 'skipped';
        _lastBackupError = null;
        return {
          success: true,
          skipped: true,
          reason: 'unchanged',
          hash: snapshotHash,
          rawBytes: rawSnapshot.length,
        };
      }

      const encryptedPayload = compressSnapshot(rawSnapshot, config.key);
      const release = await ensureSnapshotRelease(fetchImpl, config, signal);
      let releaseAssets = Array.isArray(release?.assets) ? release.assets : [];
      if (releaseAssets.length === 0 || releaseAssets.length >= 30) {
        const listed = await listReleaseAssets(fetchImpl, config, release, signal).catch(() => releaseAssets);
        if (Array.isArray(listed)) releaseAssets = listed;
      }
      // Every deploy ends with a last backup of the old process, written after the
      // new one started. Refusing to upload then would leave new chats without any
      // backup, so that snapshot is kept aside and this upload goes on.
      if (release) release.assets = releaseAssets;
      await setAsideUnseenSnapshots(fetchImpl, config, release, signal);
      const assetName = nextSnapshotAssetName(Boolean(config.key));
      _lastUploadStartedAt = Date.now();
      const uploadedAsset = await uploadReleaseAsset(fetchImpl, config, release, assetName, encryptedPayload, signal);
      recordUploadedHash(dbFilePath, snapshotHash);
      _knownSnapshotAt = parseAssetTimestamp({ name: assetName });
      const deletedCount = await pruneOldSnapshotAssets(fetchImpl, config, release, uploadedAsset, keepAssets, signal, _knownSnapshotAt);

      if (_dirtyVersion === dirtyVersionBeforeSync) {
        _isDirty = false;
        _dirtySince = 0;
        clearStaleTimer();
      }
      _lastBackupTime = Date.now();
      _lastBackupStatus = 'success';
      _failedUploads = 0;
      _lastBackupError = null;
      _lastBackupAsset = uploadedAsset.name || assetName;

      console.log(
        `✅ [AppChatSync] Backup uploaded (${_lastBackupAsset}, ${(encryptedPayload.length / 1024).toFixed(1)} KB ${config.key ? 'encrypted' : 'plaintext gzip'}, ` +
        `pruned ${deletedCount} old asset(s), ${Date.now() - start}ms, reason=${opts.reason || 'manual'}).`
      );

      return {
        success: true,
        assetName: _lastBackupAsset,
        assetId: uploadedAsset.id,
        rawBytes: rawSnapshot.length,
        encryptedBytes: encryptedPayload.length,
        deletedCount,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      if (!_isDirty) _dirtySince = dirtySinceBeforeSync || Date.now();
      else if (dirtySinceBeforeSync && dirtySinceBeforeSync < _dirtySince) _dirtySince = dirtySinceBeforeSync;
      _isDirty = true;
      _dirtyVersion += 1;
      if (hadPriority) _priorityPending = true;
      _lastBackupTime = Date.now();
      _lastBackupStatus = 'error';
      _failedUploads += 1;
      _lastBackupError = err?.message || String(err);
      console.warn(`[AppChatSync] Backup upload failed (${opts.reason || 'manual'}): ${_lastBackupError}`);
      return { success: false, error: _lastBackupError };
    } finally {
      _isSyncing = false;
      _inFlightSyncPromise = null;
      if (!_stopped && _schedulerActive && _isDirty) {
        ensureStaleTimer({ minDelayMs: uploadRetryDelayMs() });
        if (_priorityPending && !_priorityTimer) {
          schedulePriorityDebounce(_schedulerTimings);
        }
      }
    }
  })();

  _inFlightSyncPromise = run;
  return run;
}

// One retry timer for the end of a GitHub rate pause. It occupies the
// priority slot so markAppChatDirty() cannot start a tight retry loop.
function schedulePauseRetry(pausedUntil) {
  if (_stopped || !_schedulerActive) return;
  if (_priorityTimer) {
    clearTimeout(_priorityTimer);
    _priorityTimer = null;
  }
  const delayMs = Math.max(1000, pausedUntil - Date.now()) + randomIntInclusive(5000, 30000);
  _priorityTimer = setTimeout(() => {
    _priorityTimer = null;
    if (_stopped || !_schedulerActive || !_isDirty) return;
    syncAppChatBackupNow({ reason: 'priority' }).catch(() => null);
  }, delayMs);
  _priorityTimer.unref?.();
}

function schedulePriorityDebounce(timings = {}) {
  if (_priorityTimer || _stopped || !_schedulerActive) return;
  const minMs = timings.priorityMinMs ?? PRIORITY_DEBOUNCE_MIN_MS;
  const maxMs = timings.priorityMaxMs ?? PRIORITY_DEBOUNCE_MAX_MS;
  const delayMs = Math.max(randomIntInclusive(minMs, maxMs), uploadRetryDelayMs());
  _priorityTimer = setTimeout(() => {
    _priorityTimer = null;
    if (_stopped || !_schedulerActive || !_isDirty) return;
    syncAppChatBackupNow({ reason: 'priority' }).catch(() => null);
  }, delayMs);
  _priorityTimer.unref?.();
}

function scheduleNextRegularSync(timings = {}) {
  if (_stopped || !_schedulerActive) return;
  if (_regularTimer) {
    clearTimeout(_regularTimer);
    _regularTimer = null;
  }
  const minMs = timings.regularMinMs ?? REGULAR_SYNC_MIN_MS;
  const maxMs = timings.regularMaxMs ?? REGULAR_SYNC_MAX_MS;
  const delayMs = randomIntInclusive(minMs, maxMs);

  _regularTimer = setTimeout(async () => {
    _regularTimer = null;
    if (_stopped || !_schedulerActive) return;
    if (_isDirty) {
      await syncAppChatBackupNow({ reason: 'interval', _timings: timings }).catch(() => null);
    }
    scheduleNextRegularSync(timings);
  }, delayMs);
  _regularTimer.unref?.();
}

/**
 * Mark app-chat.db as having unbacked-up writes.
 * When priority=true (account signup/password mutations), schedules an earlier
 * 120-180s debounced sync if the background scheduler is active.
 */
export function markAppChatDirty({ priority = false } = {}) {
  markDirtyInternal();
  if (priority) {
    _priorityPending = true;
  }
  if (!_schedulerActive) return;
  if (!isAppChatBackupConfigured()) return;
  if (priority && !_priorityTimer && !_isSyncing) {
    schedulePriorityDebounce(_schedulerTimings);
  }
}

/**
 * Credential mutations (signup, password set/reset, profile save) must not
 * wait 2-3 minutes for the priority debounce: a Render restart/redeploy in
 * that window (or the 18s shutdown flush missing) loses the write forever
 * because the local app-chat.db is ephemeral. Start a forced upload now;
 * it is coalesced by the in-flight guard, and resolves to an
 * `unconfigured`/`already_syncing` result immediately when backup is off.
 */
export function requestPrioritySyncNow({ waitMs = PRIORITY_SYNC_WAIT_MS } = {}) {
  markAppChatDirty({ priority: true });
  if (!isAppChatBackupConfigured()) {
    return Promise.resolve({ success: false, reason: 'unconfigured' });
  }
  // Only fire immediately once the boot scheduler is running (production
  // entrypoints start it right after binding). Before that, the priority
  // dirty flag above is picked up by startAppChatBackupScheduler's
  // initial debounce in milliseconds, so no write is stranded.
  if (!_schedulerActive) {
    return Promise.resolve({ success: false, reason: 'scheduler_inactive' });
  }
  const upload = syncAppChatBackupNow({ reason: 'priority', force: true }).catch(() => null);
  // Callers await this so the account is on GitHub before the response, but a
  // slow GitHub must not hang signup: give up waiting after waitMs (the upload
  // itself keeps running and the dirty flag keeps it retried).
  if (!(waitMs > 0)) return upload;
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ success: false, reason: 'wait_timeout' }), waitMs);
    timer.unref?.();
  });
  return Promise.race([upload, timeout]).finally(() => clearTimeout(timer));
}

function warnMissingBackupKeyOnce() {
  if (_warnedMissingBackupKey) return;
  _warnedMissingBackupKey = true;
  console.error(
    '[AppChatSync] WARNING: APP_CHAT_BACKUP_KEY and ENCRYPTION_SECRET are not set. app-chat.db backups will be ' +
    'uploaded to GitHub UNENCRYPTED (plain gzip). Set APP_CHAT_BACKUP_KEY to enable AES-256-GCM encryption.'
  );
}

function isActiveNodeForBackup() {
  if (_activeNodeOverrideForTests !== null) return _activeNodeOverrideForTests;
  try {
    if (isBotActive()) return true;
    if (typeof getBotState === 'function' && getBotState() === 'STANDBY') return false;
    if (process.env.BOT_ROLE) return process.env.BOT_ROLE === 'PRIMARY';
    const priority = parseInt(process.env.INSTANCE_PRIORITY || '', 10);
    if (Number.isFinite(priority)) return priority <= 1;
    return true;
  } catch {
    return true;
  }
}

export function startAppChatBackupScheduler(timings = {}) {
  const config = getAppChatBackupConfig();
  if (!config.key) warnMissingBackupKeyOnce();
  if (!config.configured) {
    warnDisabledOnce(config.missingReason);
    return false;
  }
  if (_schedulerActive) return true;

  _stopped = false;
  _schedulerActive = true;
  _schedulerTimings = timings || {};
  console.log(
    `[AppChatSync] Started ${config.key ? 'encrypted' : 'plaintext gzip'} Release backup scheduler ` +
    `(30-45m jitter when dirty, 120-180s priority debounce, repo=${config.repo}, tag=${config.tag}).`
  );
  scheduleNextRegularSync(_schedulerTimings);
  ensureStaleTimer();
  if (_isDirty && _priorityPending && !_priorityTimer && !_isSyncing) {
    schedulePriorityDebounce(_schedulerTimings);
  }
  return true;
}

export function stopAppChatBackupScheduler() {
  _stopped = true;
  _schedulerActive = false;
  _schedulerTimings = {};
  if (_regularTimer) {
    clearTimeout(_regularTimer);
    _regularTimer = null;
  }
  if (_priorityTimer) {
    clearTimeout(_priorityTimer);
    _priorityTimer = null;
  }
  clearStaleTimer();
  releaseFloorWaiters({ success: false, reason: 'scheduler_stopped' });
}

/**
 * Flush one final snapshot on SIGTERM/SIGINT if dirty (or await an in-flight upload),
 * strictly bounded by timeoutMs (18 seconds default) so Render shutdowns complete cleanly.
 */
export async function flushAppChatOnShutdown({ timeoutMs = SHUTDOWN_FLUSH_TIMEOUT_MS, ...syncOpts } = {}) {
  stopAppChatBackupScheduler();

  const config = getAppChatBackupConfig();
  if (!config.configured) {
    return { flushed: false, reason: 'unconfigured' };
  }
  if (!_isDirty && !_inFlightSyncPromise && _pendingHashChecks.size === 0) {
    return { flushed: false, reason: 'clean' };
  }

  const ac = new AbortController();
  let timedOut = false;
  let timer = null;

  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      ac.abort(new Error(`app-chat shutdown flush exceeded ${timeoutMs}ms`));
      resolve({ flushed: false, reason: 'timeout' });
    }, timeoutMs);
    timer.unref?.();
  });

  const flushTask = (async () => {
    if (_pendingHashChecks.size > 0) {
      await Promise.allSettled([..._pendingHashChecks]);
    }
    if (_inFlightSyncPromise) {
      await _inFlightSyncPromise.catch(() => null);
    }
    if (timedOut || ac.signal.aborted) {
      return { flushed: false, reason: 'timeout' };
    }
    if (_isDirty) {
      const res = await syncAppChatBackupNow({
        reason: 'shutdown',
        force: true,
        signal: ac.signal,
        ...syncOpts,
      });
      return { flushed: Boolean(res?.success && !res?.skipped), result: res };
    }
    return { flushed: true, reason: 'inflight_completed' };
  })();

  try {
    const result = await Promise.race([flushTask, timeoutPromise]);
    if (result?.reason === 'timeout') {
      console.warn(`[AppChatSync] Shutdown flush timed out after ${timeoutMs}ms — exiting cleanly.`);
    }
    return result;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function getAppChatBackupStatus() {
  const config = getAppChatBackupConfig();
  return {
    configured: config.configured,
    repo: config.repo,
    tag: config.tag,
    schedulerActive: _schedulerActive,
    isDirty: _isDirty,
    priorityPending: _priorityPending,
    isSyncing: _isSyncing,
    hasRegularTimer: Boolean(_regularTimer),
    hasPriorityTimer: Boolean(_priorityTimer),
    lastBackupTime: _lastBackupTime,
    lastBackupStatus: _lastBackupStatus,
    lastBackupError: _lastBackupError,
    lastBackupAsset: _lastBackupAsset,
    lastRestoreResult: _lastRestoreResult,
  };
}

export function resetAppChatSyncForTests() {
  stopAppChatBackupScheduler();
  _stopped = false;
  _bootRestoreFailed = false;
  _lastUploadStartedAt = 0;
  _lastUploadedHash = null;
  _lastUploadedHashPath = null;
  _dirtySince = 0;
  _isDirty = false;
  _dirtyVersion = 0;
  _pendingHashChecks.clear();
  _hashCheckGateForTests = null;
  _priorityPending = false;
  _isSyncing = false;
  _inFlightSyncPromise = null;
  _cachedRawKey = null;
  _cachedDerivedKey = null;
  _cachedEncSecretRaw = null;
  _cachedEncSecretKey = null;
  _warnedPlaintextMigration = false;
  _activeNodeOverrideForTests = null;
  _warnedUnconfiguredReason = null;
  _warnedMissingBackupKey = false;
  _lastBackupTime = 0;
  _lastBackupStatus = 'never';
  _lastBackupError = null;
  _lastBackupAsset = null;
  _lastRestoreResult = null;
}
