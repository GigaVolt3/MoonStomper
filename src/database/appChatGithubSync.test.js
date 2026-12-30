import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import Database from 'libsql';
import { resetGithubRateGuardForTests, getGithubRateState } from '../utils/githubRateGuard.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');

function createMockGithubReleasesServer({
  releaseExists = true,
  assets = [],
  failUpload = false,
  uploadDelayMs = 0,
  requireNoAuthOnRedirect = true,
} = {}) {
  let nextAssetId = 1000;
  let release = releaseExists
    ? {
        id: 777,
        tag_name: 'app-chat-snapshot',
        upload_url: 'https://uploads.github.com/repos/test-owner/test-repo/releases/777/assets{?name,label}',
        assets: [...assets],
      }
    : null;
  const calls = [];
  const assetBodies = new Map();
  for (const a of assets) {
    if (a._body) assetBodies.set(a.id, a._body);
  }

  const makeRes = (status, jsonBody, { headers = new Map(), bodyBuf = null, textStr = '' } = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (k) => headers.get(String(k).toLowerCase()) ?? null,
    },
    json: async () => jsonBody,
    text: async () => textStr || (jsonBody ? JSON.stringify(jsonBody) : ''),
    arrayBuffer: async () => {
      const buf = bodyBuf || Buffer.alloc(0);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
  });

  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const signal = init.signal;
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Aborted', 'AbortError');
    }

    calls.push({ method, url, headers: { ...(init.headers || {}) } });

    if (url.startsWith('https://objects.githubusercontent.com/')) {
      if (requireNoAuthOnRedirect && init.headers?.Authorization) {
        return makeRes(400, null, { textStr: 'Authorization header must not be sent on redirect' });
      }
      const id = Number(url.split('/').pop());
      const buf = assetBodies.get(id);
      if (!buf) return makeRes(404, { message: 'Not Found' });
      return makeRes(200, null, { bodyBuf: buf });
    }

    if (method === 'GET' && url.includes('/releases/tags/')) {
      if (!release) return makeRes(404, { message: 'Not Found' });
      return makeRes(200, { ...release, assets: [...release.assets] });
    }

    if (method === 'POST' && /\/releases$/.test(url)) {
      const parsed = JSON.parse(init.body || '{}');
      release = {
        id: 777,
        tag_name: parsed.tag_name || 'app-chat-snapshot',
        upload_url: 'https://uploads.github.com/repos/test-owner/test-repo/releases/777/assets{?name,label}',
        assets: [],
      };
      return makeRes(201, { ...release });
    }

    if (method === 'POST' && url.includes('uploads.github.com/')) {
      if (uploadDelayMs > 0) {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, uploadDelayMs);
          if (signal) {
            signal.addEventListener('abort', () => {
              clearTimeout(t);
              reject(signal.reason || new DOMException('Aborted', 'AbortError'));
            }, { once: true });
          }
        });
      }
      if (failUpload) return makeRes(500, { message: 'Simulated upload error' });

      const parsedUrl = new URL(url);
      const name = parsedUrl.searchParams.get('name');
      const id = ++nextAssetId;
      const bodyBuf = Buffer.isBuffer(init.body) ? Buffer.from(init.body) : Buffer.from(init.body || '');
      assetBodies.set(id, bodyBuf);
      const assetObj = {
        id,
        name,
        url: `https://api.github.com/repos/test-owner/test-repo/releases/assets/${id}`,
        created_at: new Date().toISOString(),
        size: bodyBuf.length,
      };
      release.assets.push(assetObj);
      return makeRes(201, assetObj);
    }

    if (method === 'GET' && /\/releases\/\d+\/assets/.test(url)) {
      if (!release) return makeRes(404, { message: 'Not Found' });
      return makeRes(200, [...release.assets]);
    }

    if (method === 'GET' && /\/releases\/assets\/\d+$/.test(url)) {
      const id = Number(url.split('/').pop());
      const found = release?.assets.find((a) => a.id === id);
      if (!found) return makeRes(404, { message: 'Not Found' });
      const headers = new Map([['location', `https://objects.githubusercontent.com/assets/${id}`]]);
      return makeRes(302, null, { headers });
    }

    if (method === 'PATCH' && /\/releases\/assets\/\d+$/.test(url)) {
      const asset = release?.assets.find((a) => a.id === Number(url.split('/').pop()));
      if (!asset) return makeRes(404, { message: 'Not Found' });
      asset.name = JSON.parse(String(init?.body ?? '{}')).name;
      return makeRes(200, asset);
    }

    if (method === 'DELETE' && /\/releases\/assets\/\d+$/.test(url)) {
      const id = Number(url.split('/').pop());
      if (release) {
        release.assets = release.assets.filter((a) => a.id !== id);
      }
      assetBodies.delete(id);
      return makeRes(204, null);
    }

    return makeRes(404, { message: `Unhandled mock route: ${method} ${url}` });
  };

  return {
    fetchImpl,
    calls,
    getRelease: () => release,
    getAssetBody: (id) => assetBodies.get(id),
    setReleaseAssets: (next) => {
      if (release) release.assets = next;
    },
    putAssetBody: (id, buf) => assetBodies.set(id, buf),
  };
}

describe('pause after failed chat backups', () => {
  it('grows with every failure and never passes half an hour', async () => {
    const { uploadRetryDelayMs } = await import('./appChatGithubSync.js');
    expect(uploadRetryDelayMs(0)).toBe(0);
    const delays = [1, 2, 3, 4].map(uploadRetryDelayMs);
    expect(delays.every((ms, i) => ms > 0 && (i === 0 || ms >= delays[i - 1]))).toBe(true);
    expect(delays[1]).toBeGreaterThan(delays[0]);
    expect(uploadRetryDelayMs(50)).toBe(30 * 60 * 1000);
  });
});

describe('appChatGithubSync — encrypted GitHub Releases backup & restore', () => {
  const origEnv = { ...process.env };
  let tempDir;
  let appChatDb;
  let syncMod;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-appchat-sync-test-'));
    appChatDb = await import('./appChatDb.js');
    syncMod = await import('./appChatGithubSync.js');
  });

  beforeEach(() => {
    appChatDb.closeAppDb();
    syncMod.resetAppChatSyncForTests();
    resetGithubRateGuardForTests();
    process.env.MOONSTOMPER_APP_DB = path.join(tempDir, `app-chat-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
    process.env.GITHUB_DB_REPO = 'test-owner/test-repo';
    process.env.GITHUB_DB_TOKEN = 'ghp_test_token_not_real';
    process.env.APP_CHAT_BACKUP_KEY = '0123456789abcdef'.repeat(4);
    delete process.env.ENCRYPTION_SECRET;
    delete process.env.APP_CHAT_RELEASE_TAG;
  });

  afterEach(() => {
    vi.useRealTimers();
    appChatDb.closeAppDb();
    syncMod.resetAppChatSyncForTests();
  });

  afterAll(() => {
    appChatDb.closeAppDb();
    syncMod.resetAppChatSyncForTests();
    process.env = { ...origEnv };
    try {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {}
  });

  it('backs up plain gzip when APP_CHAT_BACKUP_KEY unset and no ENCRYPTION_SECRET; disables only without GitHub creds', async () => {
    delete process.env.APP_CHAT_BACKUP_KEY;
    delete process.env.ENCRYPTION_SECRET;
    // GitHub token+repo alone are enough — the key only toggles encryption.
    expect(syncMod.isAppChatBackupConfigured()).toBe(true);
    expect(syncMod.getAppChatBackupConfig().encrypted).toBe(false);

    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-plain', 'plainuser', 'Plain User', 'hash', 1, 1)`
    );
    const snap = await syncMod.snapshotAppChatDb();
    const encoded = syncMod.compressSnapshot(snap, null);
    expect(syncMod.decryptAndDecompressSnapshot(encoded, null).equals(snap)).toBe(true);
    // A configured key rejects silent plaintext fallback unless the restore
    // caller explicitly allows the first-migration plaintext path.
    const laterKey = syncMod.resolveBackupKey('later-passphrase');
    expect(() => syncMod.decryptAndDecompressSnapshot(encoded, laterKey)).toThrow(/Plaintext/);
    expect(syncMod.decryptAndDecompressSnapshot(encoded, laterKey, { allowPlaintext: true }).equals(snap)).toBe(true);

    const mock = createMockGithubReleasesServer();
    const up = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl });
    expect(up.success).toBe(true);
    expect(up.assetName).toMatch(/\.db\.gz$/);

    const freshDbPath = path.join(tempDir, `cold-plain-${Date.now()}.db`);
    appChatDb.closeAppDb();
    process.env.MOONSTOMPER_APP_DB = freshDbPath;
    const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: mock.fetchImpl });
    expect(restored).toMatchObject({ restored: true, assetName: up.assetName });
    const row = await appChatDb.appGet('SELECT username FROM app_users WHERE discord_user_id = ?', ['u-plain']);
    expect(row).toMatchObject({ username: 'plainuser' });

    // Without GitHub credentials, backup disables gracefully (no crash).
    delete process.env.GITHUB_DB_TOKEN;
    delete process.env.GITHUB_TOKEN;
    expect(syncMod.isAppChatBackupConfigured()).toBe(false);
    await expect(syncMod.syncAppChatBackupNow()).resolves.toMatchObject({ success: false, reason: 'unconfigured' });
    await expect(syncMod.flushAppChatOnShutdown()).resolves.toMatchObject({ flushed: false, reason: 'unconfigured' });
  });

  it('supports both 64-char hex keys and scryptSync passphrases and rejects tampering', async () => {
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ['u1', 'alice', 'Alice', 'hash', 1, 1]
    );
    const snap = await syncMod.snapshotAppChatDb();
    expect(syncMod.isValidSqliteBuffer(snap)).toBe(true);

    const hexKey = syncMod.resolveBackupKey('a'.repeat(64));
    const passKey = syncMod.resolveBackupKey('human-passphrase-for-backup');
    expect(hexKey).toHaveLength(32);
    expect(passKey).toHaveLength(32);

    const enc = syncMod.compressAndEncryptSnapshot(snap, passKey);
    expect(enc.subarray(0, 15).toString('ascii')).not.toBe('SQLite format 3');
    expect(syncMod.decryptAndDecompressSnapshot(enc, passKey).equals(snap)).toBe(true);
    expect(() => syncMod.decryptAndDecompressSnapshot(enc, hexKey)).toThrow();

    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1] ^= 0x01;
    expect(() => syncMod.decryptAndDecompressSnapshot(tampered, passKey)).toThrow();
  });

  it('snapshots WAL data safely via VACUUM INTO and cleans up tmpdir files in finally', async () => {
    const beforeFiles = new Set(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('app-chat-snapshot-')));

    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ['u-wal', 'waluser', 'WAL User', 'hash', 10, 10]
    );
    await appChatDb.appRun(
      `INSERT INTO conversations (id, type, dm_key, created_by, created_at, updated_at)
       VALUES ('c-wal', 'dm', 'u-wal:u2', 'u-wal', 10, 10)`
    );
    await appChatDb.appRun(
      `INSERT INTO messages (conversation_id, sender_id, content, created_at)
       VALUES ('c-wal', 'u-wal', 'Persisted via WAL', 10)`
    );

    const snap = await syncMod.snapshotAppChatDb();
    expect(syncMod.isValidSqliteBuffer(snap)).toBe(true);

    const afterFiles = new Set(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('app-chat-snapshot-')));
    expect([...afterFiles].filter((f) => !beforeFiles.has(f))).toEqual([]);

    const verifyPath = path.join(tempDir, 'verify-wal.db');
    fs.writeFileSync(verifyPath, snap);
    const checkDb = new Database(verifyPath);
    try {
      const msg = checkDb.prepare('SELECT content FROM messages WHERE conversation_id = ?').get('c-wal');
      expect(msg?.content).toBe('Persisted via WAL');
      const integrity = checkDb.pragma('integrity_check');
      expect(integrity[0].integrity_check).toBe('ok');
    } finally {
      checkDb.close();
    }
  });

  it('creates the release and uploads snapshots on a low-quota (60/h) token instead of pausing after the first response', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: false });
    const resetSec = Math.floor(Date.now() / 1000) + 30 * 60;
    const rateHeaders = new Map([
      ['x-ratelimit-limit', '60'],
      ['x-ratelimit-remaining', '55'],
      ['x-ratelimit-reset', String(resetSec)],
    ]);
    const fetchImpl = async (url, init = {}) => {
      const res = await mock.fetchImpl(url, init);
      const origGet = res.headers && res.headers.get ? res.headers.get.bind(res.headers) : () => null;
      if (res.headers) {
        res.headers.get = (k) => {
          const low = String(k).toLowerCase();
          if (rateHeaders.has(low)) return rateHeaders.get(low);
          return origGet(k);
        };
      }
      return res;
    };
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-lowquota', 'lowquota', 'Low Quota', 'hash', 1, 1)`
    );

    const first = await syncMod.syncAppChatBackupNow({ fetchImpl, force: true });
    expect(first.success).toBe(true);
    expect(mock.getRelease()).toBeTruthy();
    expect(mock.getRelease().assets).toHaveLength(1);
    expect(getGithubRateState().paused).toBe(false);

    await appChatDb.appRun(
      `UPDATE app_users SET display_name = 'Low Quota 2' WHERE discord_user_id = 'u-lowquota'`
    );
    syncMod._setAppChatLastUploadForTests(0);
    const second = await syncMod.syncAppChatBackupNow({ fetchImpl, force: true });
    expect(second.success).toBe(true);
    expect(mock.getRelease().assets).toHaveLength(2);
  });

  it('uploads new snapshot BEFORE deleting older assets and retains latest 2 rollback assets', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: false });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u1', 'one', 'One', 'hash', 1, 1)`
    );

    const r1 = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, keepAssets: 2 });
    await appChatDb.appRun(`UPDATE app_users SET display_name = 'One v2' WHERE discord_user_id = 'u1'`);
    syncMod._setAppChatLastUploadForTests(0);
    const r2 = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, keepAssets: 2 });
    await appChatDb.appRun(`UPDATE app_users SET display_name = 'One v3' WHERE discord_user_id = 'u1'`);
    syncMod._setAppChatLastUploadForTests(0);
    const r3 = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, keepAssets: 2 });

    expect(r1.success && r2.success && r3.success).toBe(true);
    const remaining = mock.getRelease().assets;
    expect(remaining).toHaveLength(2);
    expect(remaining.map((a) => a.name)).toEqual([r2.assetName, r3.assetName]);

    const uploadIdx = mock.calls.findIndex((c) => c.method === 'POST' && c.url.includes('uploads.github.com'));
    const deleteIdx = mock.calls.findIndex((c) => c.method === 'DELETE');
    expect(uploadIdx).toBeGreaterThan(-1);
    expect(deleteIdx).toBeGreaterThan(uploadIdx);
  });

  it('does not delete old assets and preserves isDirty when upload fails', async () => {
    const okMock = createMockGithubReleasesServer({ releaseExists: true });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u1', 'one', 'One', 'hash', 1, 1)`
    );
    const first = await syncMod.syncAppChatBackupNow({ fetchImpl: okMock.fetchImpl });
    expect(first.success).toBe(true);

    await appChatDb.appRun(
      `UPDATE app_users SET display_name = 'Updated' WHERE discord_user_id = 'u1'`
    );
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(true);
    syncMod._setAppChatLastUploadForTests(0);

    const failMock = createMockGithubReleasesServer({
      releaseExists: true,
      failUpload: true,
      assets: [...okMock.getRelease().assets],
    });
    const failed = await syncMod.syncAppChatBackupNow({ fetchImpl: failMock.fetchImpl });
    expect(failed.success).toBe(false);
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(true);
    expect(failMock.calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(failMock.getRelease().assets).toHaveLength(1);
  });

  it('restores newest encrypted asset at boot, skips when local DB exists, and handles first-ever run (404)', async () => {
    const freshMock = createMockGithubReleasesServer({ releaseExists: false });
    const freshRes = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: freshMock.fetchImpl });
    expect(freshRes).toMatchObject({ restored: false, reason: 'no_release' });

    // Create a real DB, back it up via mock server, then wipe local DB and restore
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-restore', 'restored', 'Restored User', 'hash', 100, 100)`
    );
    const uploadMock = createMockGithubReleasesServer({ releaseExists: true });
    const up = await syncMod.syncAppChatBackupNow({ fetchImpl: uploadMock.fetchImpl });
    expect(up.success).toBe(true);

    // Point MOONSTOMPER_APP_DB to a fresh non-existent target path to simulate cold Render boot
    const freshDbPath = path.join(tempDir, `cold-boot-${Date.now()}.db`);
    appChatDb.closeAppDb();
    process.env.MOONSTOMPER_APP_DB = freshDbPath;
    expect(fs.existsSync(freshDbPath)).toBe(false);

    const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: uploadMock.fetchImpl });
    expect(restored).toMatchObject({ restored: true, assetName: up.assetName });
    expect(fs.existsSync(freshDbPath)).toBe(true);

    const userRow = await appChatDb.appGet('SELECT username, display_name FROM app_users WHERE discord_user_id = ?', ['u-restore']);
    expect(userRow).toMatchObject({ username: 'restored', display_name: 'Restored User' });

    // Calling restore again while local DB exists and is non-empty skips restore
    const skipped = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: uploadMock.fetchImpl });
    expect(skipped).toMatchObject({ restored: false, reason: 'already_exists' });
  });

  it('rejects invalid SQLite header during restore and falls back to older safety-net asset', async () => {
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-safe', 'safeuser', 'Safe User', 'hash', 50, 50)`
    );
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    const good = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, keepAssets: 2 });
    expect(good.success).toBe(true);

    // Inject a newer asset that decrypts & gunzips to non-SQLite garbage
    const key = syncMod.resolveBackupKey(process.env.APP_CHAT_BACKUP_KEY);
    const gzGarbage = zlib.gzipSync(Buffer.from('NOT_A_SQLITE_FILE_' + 'x'.repeat(128)));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    const ct = Buffer.concat([cipher.update(gzGarbage), cipher.final()]);
    const badEnc = Buffer.concat([iv, cipher.getAuthTag(), ct]);

    const badAsset = {
      id: 9999,
      name: `app-chat-${Date.now() + 10000}.db.gz.enc`,
      url: 'https://api.github.com/repos/test-owner/test-repo/releases/assets/9999',
      created_at: new Date(Date.now() + 10000).toISOString(),
    };
    mock.getRelease().assets.push(badAsset);
    mock.putAssetBody(9999, badEnc);

    const freshDbPath = path.join(tempDir, `fallback-boot-${Date.now()}.db`);
    appChatDb.closeAppDb();
    process.env.MOONSTOMPER_APP_DB = freshDbPath;

    const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: mock.fetchImpl });
    expect(restored).toMatchObject({ restored: true, assetName: good.assetName });
  });

  it('restores accounts over a schema-only local DB left by a failed boot (no already_exists skip)', async () => {
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-stale', 'staleuser', 'Stale User', 'hash', 7, 7)`
    );
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    const up = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl });
    expect(up.success).toBe(true);

    // Simulate the file a previous boot left behind: tables exist, no rows.
    const staleDbPath = path.join(tempDir, `stale-schema-${Date.now()}.db`);
    const stale = new Database(staleDbPath);
    stale.exec('CREATE TABLE app_users (discord_user_id TEXT PRIMARY KEY, username TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY)');
    stale.close();
    appChatDb.closeAppDb();
    process.env.MOONSTOMPER_APP_DB = staleDbPath;
    expect(fs.statSync(staleDbPath).size).toBeGreaterThan(0);
    expect(syncMod.countAppChatRows(staleDbPath)).toBe(0);

    const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: mock.fetchImpl });
    expect(restored).toMatchObject({ restored: true, assetName: up.assetName });
    const row = await appChatDb.appGet('SELECT username FROM app_users WHERE discord_user_id = ?', ['u-stale']);
    expect(row).toMatchObject({ username: 'staleuser' });
  });

  it('never uploads an empty database, even when no restore happened (protects remote snapshots from pruning)', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    await appChatDb.appAll('SELECT * FROM app_users');
    const res = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(res).toMatchObject({ success: false, reason: 'empty_snapshot_refused' });
    expect(mock.calls.some((c) => c.method === 'POST' || c.method === 'DELETE')).toBe(false);
  });

  it('rejects a snapshot without the app_users table and falls back to an older valid one', async () => {
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-valid', 'validuser', 'Valid User', 'hash', 9, 9)`
    );
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    const good = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, keepAssets: 3 });
    expect(good.success).toBe(true);

    // A newer snapshot that is a real SQLite file but has no accounts table.
    const otherPath = path.join(tempDir, `no-users-${Date.now()}.db`);
    const other = new Database(otherPath);
    other.exec('CREATE TABLE unrelated (x INTEGER)');
    other.close();
    const raw = fs.readFileSync(otherPath);
    const badEnc = syncMod.compressSnapshot(raw, syncMod.resolveBackupKey(process.env.APP_CHAT_BACKUP_KEY));
    mock.getRelease().assets.push({
      id: 8888,
      name: `app-chat-${Date.now() + 10000}.db.gz.enc`,
      url: 'https://api.github.com/repos/test-owner/test-repo/releases/assets/8888',
      created_at: new Date(Date.now() + 10000).toISOString(),
    });
    mock.putAssetBody(8888, badEnc);

    const freshDbPath = path.join(tempDir, `no-users-boot-${Date.now()}.db`);
    appChatDb.closeAppDb();
    process.env.MOONSTOMPER_APP_DB = freshDbPath;
    const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: mock.fetchImpl });
    expect(restored).toMatchObject({ restored: true, assetName: good.assetName });
  });

  it('marks dirty only on real writes and sets priority=true on app_users signup/password mutations', async () => {
    // Select on empty DB should not mark dirty
    await appChatDb.appAll('SELECT * FROM app_users');
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(false);

    // 0-row DELETE/UPDATE should not mark dirty
    await appChatDb.appRun('DELETE FROM app_users WHERE discord_user_id = ?', ['nonexistent']);
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(false);

    // Real INSERT marks dirty (without priority)
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-dml', 'dml', 'DML', 'hash', 1, 1)`
    );
    expect(syncMod.getAppChatBackupStatus()).toMatchObject({ isDirty: true, priorityPending: false });

    // Clear dirty flag and test appAccounts priority mutations
    syncMod.resetAppChatSyncForTests();
    const accounts = await import('../services/appAccounts.js');
    const created = await accounts.createAppUser({
      discordUserId: '100000000000000901',
      username: 'prio_user',
      displayName: 'Priority User',
      passwordHash: 'hash1',
    });
    expect(created.ok).toBe(true);
    expect(syncMod.getAppChatBackupStatus()).toMatchObject({ isDirty: true, priorityPending: true });

    syncMod.resetAppChatSyncForTests();
    const pwUpdated = await accounts.updateAppUserPassword('100000000000000901', 'hash2');
    expect(pwUpdated).toBe(true);
    expect(syncMod.getAppChatBackupStatus()).toMatchObject({ isDirty: true, priorityPending: true });

    // Transaction mutation marks dirty only after commit
    syncMod.resetAppChatSyncForTests();
    await expect(
      appChatDb.appTransaction((tx) => {
        tx.prepare('UPDATE app_users SET bio = ? WHERE discord_user_id = ?').run('rolled back', '100000000000000901');
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(false);

    await appChatDb.appTransaction((tx) => {
      tx.prepare('UPDATE app_users SET bio = ? WHERE discord_user_id = ?').run('committed', '100000000000000901');
    });
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(true);
  });

  it('requestPrioritySyncNow backs up immediately when the scheduler is active, dirty-only before boot', async () => {
    const mock = createMockGithubReleasesServer();
    const prevFetch = globalThis.fetch;
    globalThis.fetch = mock.fetchImpl;
    try {
      await appChatDb.appRun(
        `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
         VALUES ('u-prio-now', 'prionow', 'Prio Now', 'hash', 1, 1)`
      );
      syncMod.resetAppChatSyncForTests();

      // Pre-boot (scheduler inactive): priority dirty only, no upload.
      const early = await syncMod.requestPrioritySyncNow();
      expect(early).toMatchObject({ success: false, reason: 'scheduler_inactive' });
      expect(syncMod.getAppChatBackupStatus()).toMatchObject({ isDirty: true, priorityPending: true });
      expect(mock.calls.some((c) => c.method === 'POST')).toBe(false);

      // Boot scheduler running: immediate forced upload, dirty cleared.
      syncMod.startAppChatBackupScheduler();
      const res = await syncMod.requestPrioritySyncNow();
      expect(res).toMatchObject({ success: true });
      expect(mock.calls.some((c) => c.method === 'POST' && String(c.url).includes('uploads.github.com'))).toBe(true);
      expect(syncMod.getAppChatBackupStatus().isDirty).toBe(false);
    } finally {
      globalThis.fetch = prevFetch;
      syncMod.stopAppChatBackupScheduler();
    }
  });

  it('batches priority signups (60-90s debounce), skips idle cycles, and keeps isDirty=true if written mid-sync', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    syncMod.startAppChatBackupScheduler();
    // Initial recursive timer must be within 15-25 minutes
    const regCall = setTimeoutSpy.mock.calls.find((c) => c[1] >= syncMod.REGULAR_SYNC_MIN_MS && c[1] <= syncMod.REGULAR_SYNC_MAX_MS);
    expect(regCall).toBeTruthy();

    // Priority debounce must be within 60-90s and coalesce rapid signups
    setTimeoutSpy.mockClear();
    syncMod.markAppChatDirty({ priority: true });
    syncMod.markAppChatDirty({ priority: true });
    syncMod.markAppChatDirty({ priority: true });
    const prioCalls = setTimeoutSpy.mock.calls.filter(
      (c) => c[1] >= syncMod.PRIORITY_DEBOUNCE_MIN_MS && c[1] <= syncMod.PRIORITY_DEBOUNCE_MAX_MS
    );
    expect(prioCalls).toHaveLength(1);
    setTimeoutSpy.mockRestore();
    vi.useRealTimers();

    // In-flight lock & mid-sync write retention
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-race', 'race', 'Race User', 'hash', 1, 1)`
    );
    const slowMock = createMockGithubReleasesServer({ releaseExists: true, uploadDelayMs: 60 });
    const firstSync = syncMod.syncAppChatBackupNow({ fetchImpl: slowMock.fetchImpl });

    // Concurrent sync call is blocked by in-flight lock
    const secondSync = await syncMod.syncAppChatBackupNow({ fetchImpl: slowMock.fetchImpl });
    expect(secondSync).toMatchObject({ success: false, reason: 'already_syncing' });

    // Write arriving while upload is in-flight keeps isDirty=true after firstSync finishes
    await appChatDb.appRun(
      `UPDATE app_users SET display_name = 'Race Updated' WHERE discord_user_id = 'u-race'`
    );
    const firstRes = await firstSync;
    expect(firstRes.success).toBe(true);
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(true);
  });

  it('flushes on shutdown when dirty and bounds slow uploads with timeout', async () => {
    // Clean shutdown skips immediately
    const clean = await syncMod.flushAppChatOnShutdown({ timeoutMs: 8000 });
    expect(clean).toMatchObject({ flushed: false, reason: 'clean' });

    // Dirty shutdown uploads snapshot
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-shut', 'shut', 'Shutdown User', 'hash', 1, 1)`
    );
    const fastMock = createMockGithubReleasesServer({ releaseExists: true });
    const flushed = await syncMod.flushAppChatOnShutdown({ timeoutMs: 8000, fetchImpl: fastMock.fetchImpl });
    expect(flushed).toMatchObject({ flushed: true });
    expect(fastMock.getRelease().assets).toHaveLength(1);
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(false);

    // Slow upload aborts cleanly at timeout
    await appChatDb.appRun(
      `UPDATE app_users SET display_name = 'Timeout Test' WHERE discord_user_id = 'u-shut'`
    );
    const hungMock = createMockGithubReleasesServer({ releaseExists: true, uploadDelayMs: 5000 });
    const t0 = Date.now();
    const timedOut = await syncMod.flushAppChatOnShutdown({ timeoutMs: 80, fetchImpl: hungMock.fetchImpl });
    expect(timedOut).toMatchObject({ flushed: false, reason: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('server entrypoints await boot restore before starting HTTP and flush on shutdown', () => {
    const indexSrc = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
    const restorePos = indexSrc.indexOf('restoreAppChatDbIfNeeded()');
    const dashboardPos = indexSrc.indexOf('startDashboardServer()');
    expect(restorePos).toBeGreaterThan(-1);
    expect(dashboardPos).toBeGreaterThan(restorePos);
    expect(indexSrc).toMatch(/flushAppChatOnShutdown/);
    expect(indexSrc).toMatch(/closeAppDb/);

    const webCoreSrc = fs.readFileSync(path.join(ROOT, 'src/web-core.js'), 'utf8');
    const webRestorePos = webCoreSrc.indexOf('restoreAppChatDbIfNeeded()');
    const webDashPos = webCoreSrc.indexOf('startDashboardServer(dummyClient)');
    expect(webRestorePos).toBeGreaterThan(-1);
    expect(webDashPos).toBeGreaterThan(webRestorePos);
    expect(webCoreSrc).toMatch(/flushAppChatOnShutdown/);

    const accountSrc = fs.readFileSync(path.join(ROOT, 'src/services/appAccounts.js'), 'utf8');
    // Password verify must trigger the immediate priority backup path
    // (which internally marks priority dirty) instead of waiting out the
    // 2-3 minute debounce — a restart in that window loses the password.
    expect(accountSrc).toMatch(/requestPrioritySyncNow\(\)/);
  });

  it('account.js /api/account/password/verify route triggers priority:true dirty sync', async () => {
    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { signAuthToken } = await import('../dashboard/authTokens.js');
    const { registerAccountRoutes } = await import('../dashboard/routes/account.js');
    const accounts = await import('../services/appAccounts.js');

    const prevJwt = process.env.JWT_SECRET;
    const prevOtp = process.env.OTP_SECRET;
    process.env.JWT_SECRET = 'test-secret-key-at-least-32-chars-long';
    process.env.OTP_SECRET = 'test-otp-secret-key';

    let server;
    try {
      const otpByUser = new Map();
      const app = express();
      app.use(express.json());
      app.use(cookieParser());
      registerAccountRoutes(app, {
        JWT_SECRET: process.env.JWT_SECRET,
        OWNER_ID: 'owner-1',
        getClientInstance: () => null,
        getApprovedGuildIds: async () => ['900000000000000001'],
        getGuildPermissions: async () => ({ owner: false, admin: false, manageGuild: false }),
        getIp: () => '127.0.0.1',
        resolveUser: async () => ({ ok: false, code: 'UNKNOWN_USER', error: 'unused' }),
        sendOtp: async ({ discordUserId, code, purpose }) => {
          otpByUser.set(`${discordUserId}:${purpose}`, String(code));
          return { ok: true };
        },
      });

      await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', resolve);
      });
      const baseUrl = `http://127.0.0.1:${server.address().port}`;
      const token = signAuthToken(
        { userId: '100000000000000777', username: 'pw_route_user', role: 'user' },
        { expiresIn: '1h', secret: process.env.JWT_SECRET }
      );

      // Provision user via /me then clear dirty state so we isolate /password/verify
      const meRes = await fetch(`${baseUrl}/api/account/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(meRes.status).toBe(200);
      await accounts.createOtpRecord({
        discordUserId: '100000000000000777',
        purpose: 'password_reset',
        flow: 'set',
        payload: { action: 'password_set', passwordHash: await accounts.hashPassword('Starlight9') },
      }).then((rec) => otpByUser.set('100000000000000777:password_reset', rec.otp));

      syncMod.resetAppChatSyncForTests();
      expect(syncMod.getAppChatBackupStatus()).toMatchObject({ isDirty: false, priorityPending: false });

      const verifyRes = await fetch(`${baseUrl}/api/account/password/verify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ otp: otpByUser.get('100000000000000777:password_reset') }),
      });
      expect(verifyRes.status).toBe(200);
      expect(syncMod.getAppChatBackupStatus()).toMatchObject({ isDirty: true, priorityPending: true });
    } finally {
      if (server) await new Promise((resolve) => server.close(resolve));
      if (prevJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwt;
      if (prevOtp === undefined) delete process.env.OTP_SECRET;
      else process.env.OTP_SECRET = prevOtp;
    }
  });

  it('skips unchanged snapshots (including forced) using in-memory and sidecar sha256', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: false });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-hash', 'hashuser', 'Hash User', 'hash', 1, 1)`
    );
    const snap = await syncMod.snapshotAppChatDb();
    const expectedHash = crypto.createHash('sha256').update(snap).digest('hex');

    const first = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(first.success).toBe(true);
    expect(mock.getRelease().assets).toHaveLength(1);

    const dbPath = process.env.MOONSTOMPER_APP_DB;
    const sidecar = fs.readFileSync(`${dbPath}.lastsha256`, 'utf8').trim();
    expect(sidecar).toBe(expectedHash);

    // Forced upload with unchanged DB is skipped and clears dirty.
    syncMod.markAppChatDirty({ priority: true });
    const second = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(second).toMatchObject({ success: true, skipped: true, reason: 'unchanged' });
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(false);
    expect(mock.getRelease().assets).toHaveLength(1);

    // Memory reset (simulated process restart) still skips via the sidecar.
    syncMod.resetAppChatSyncForTests();
    syncMod.markAppChatDirty({ priority: true });
    const third = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(third).toMatchObject({ success: true, skipped: true, reason: 'unchanged' });
    expect(mock.getRelease().assets).toHaveLength(1);
  });

  it('coalesces forced uploads inside the 60s hard floor into one upload resolving all waiters', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-floor', 'flooruser', 'Floor User', 'hash', 1, 1)`
    );
    syncMod._setAppChatLastUploadForTests(Date.now() - (syncMod.APP_CHAT_HARD_MIN_UPLOAD_MS - 120));

    const [a, b] = await Promise.all([
      syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true }),
      syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true }),
    ]);

    expect(a.success).toBe(true);
    expect(b.success).toBe(true);
    expect(a.assetName).toBe(b.assetName);
    const uploads = mock.calls.filter((c) => c.method === 'POST' && c.url.includes('uploads.github.com'));
    expect(uploads).toHaveLength(1);
    expect(mock.getRelease().assets).toHaveLength(1);
  });

  it('shutdown flush during an in-progress floor hash check awaits it and uploads instead of reporting clean', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-gate-shut', 'gateshut', 'Gate Shut User', 'hash', 1, 1)`
    );
    const first = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(first.success).toBe(true);
    await appChatDb.appRun(
      `UPDATE app_users SET display_name = 'Gate Shut Updated' WHERE discord_user_id = 'u-gate-shut'`
    );
    syncMod._setAppChatLastUploadForTests(Date.now());

    let releaseGate;
    const gate = new Promise((resolve) => { releaseGate = resolve; });
    syncMod._setAppChatHashCheckGateForTests(gate);

    const floorSync = syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    await new Promise((resolve) => setImmediate(resolve));

    const flushPromise = syncMod.flushAppChatOnShutdown({ timeoutMs: 8000, fetchImpl: mock.fetchImpl });
    await new Promise((resolve) => setImmediate(resolve));
    releaseGate();

    const flushed = await flushPromise;
    expect(flushed.reason).not.toBe('clean');
    expect(flushed).toMatchObject({ flushed: true });
    expect(mock.getRelease().assets).toHaveLength(2);

    syncMod.resetAppChatSyncForTests();
    await floorSync.catch(() => null);
  });

  it('shutdown flush awaits ALL concurrent in-flight floor hash checks', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-two-gates', 'twogates', 'Two Gates User', 'hash', 1, 1)`
    );
    const first = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(first.success).toBe(true);
    await appChatDb.appRun(
      `UPDATE app_users SET display_name = 'Two Gates Updated' WHERE discord_user_id = 'u-two-gates'`
    );
    syncMod._setAppChatLastUploadForTests(Date.now());

    let releaseGate1;
    let releaseGate2;
    const gate1 = new Promise((resolve) => { releaseGate1 = resolve; });
    const gate2 = new Promise((resolve) => { releaseGate2 = resolve; });

    syncMod._setAppChatHashCheckGateForTests(gate1);
    const floorSync1 = syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    syncMod._setAppChatHashCheckGateForTests(gate2);
    const floorSync2 = syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    syncMod._setAppChatHashCheckGateForTests(null);

    let flushSettled = false;
    const flushPromise = syncMod
      .flushAppChatOnShutdown({ timeoutMs: 8000, fetchImpl: mock.fetchImpl })
      .then((res) => {
        flushSettled = true;
        return res;
      });

    // Resolve the second check first (which previously overwrote _pendingHashCheck);
    // shutdown flush must remain pending until the first check also finishes.
    releaseGate2();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(flushSettled).toBe(false);

    releaseGate1();
    const flushed = await flushPromise;
    expect(flushed).toMatchObject({ flushed: true });
    expect(mock.getRelease().assets).toHaveLength(2);

    const [res1, res2] = await Promise.all([floorSync1, floorSync2]);
    expect(res1).toMatchObject({ success: false, reason: 'scheduler_stopped' });
    expect(res2).toMatchObject({ success: false, reason: 'scheduler_stopped' });
  });

  it('does not arm _floorTimer or stale timer when the floor path is triggered after stopAppChatBackupScheduler', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-stop-floor', 'stopfloor', 'Stop Floor User', 'hash', 1, 1)`
    );
    const first = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(first.success).toBe(true);

    await appChatDb.appRun(
      `UPDATE app_users SET display_name = 'Stop Floor Updated' WHERE discord_user_id = 'u-stop-floor'`
    );
    syncMod._setAppChatLastUploadForTests(Date.now());

    syncMod.startAppChatBackupScheduler();
    syncMod.stopAppChatBackupScheduler();

    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    try {
      expect(vi.getTimerCount()).toBe(0);
      setTimeoutSpy.mockClear();

      const res = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
      expect(res).toMatchObject({ success: false, reason: 'scheduler_stopped' });
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(mock.getRelease().assets).toHaveLength(1);
    } finally {
      setTimeoutSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('markAppChatDirty during the floor snapshot await keeps the state dirty', async () => {
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-gate-dirty', 'gatedirty', 'Gate Dirty User', 'hash', 1, 1)`
    );
    const first = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(first.success).toBe(true);
    syncMod._setAppChatLastUploadForTests(Date.now());
    syncMod.markAppChatDirty({ priority: true });

    let releaseGate;
    const gate = new Promise((resolve) => { releaseGate = resolve; });
    syncMod._setAppChatHashCheckGateForTests(gate);

    const floorSync = syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    await new Promise((resolve) => setImmediate(resolve));
    syncMod.markAppChatDirty({ priority: true });
    releaseGate();

    const res = await floorSync;
    expect(res).toMatchObject({ success: true, skipped: true, reason: 'unchanged' });
    expect(syncMod.getAppChatBackupStatus().isDirty).toBe(true);
  });

  it('schedules a staleness timer no later than 30 minutes for dirty data and uses lean defaults', () => {
    expect(syncMod.APP_CHAT_KEEP_ASSETS).toBe(3);
    expect(syncMod.APP_CHAT_MIN_SYNC_INTERVAL_MS).toBe(600000);
    expect(syncMod.REGULAR_SYNC_MIN_MS).toBe(30 * 60 * 1000);
    expect(syncMod.REGULAR_SYNC_MAX_MS).toBe(45 * 60 * 1000);

    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    try {
      syncMod.startAppChatBackupScheduler();
      setTimeoutSpy.mockClear();
      syncMod.markAppChatDirty();
      const staleCall = setTimeoutSpy.mock.calls.find(
        (c) => c[1] > syncMod.PRIORITY_DEBOUNCE_MAX_MS && c[1] <= syncMod.APP_CHAT_MAX_DIRTY_AGE_MS
      );
      expect(staleCall).toBeTruthy();
    } finally {
      setTimeoutSpy.mockRestore();
      syncMod.stopAppChatBackupScheduler();
      vi.useRealTimers();
    }
  });

  it('logs a loud one-time console.error at scheduler startup when APP_CHAT_BACKUP_KEY and ENCRYPTION_SECRET are missing', () => {
    delete process.env.APP_CHAT_BACKUP_KEY;
    delete process.env.ENCRYPTION_SECRET;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      syncMod.startAppChatBackupScheduler();
      syncMod.stopAppChatBackupScheduler();
      syncMod.startAppChatBackupScheduler();
      const keyWarnings = errSpy.mock.calls.filter((c) => String(c[0]).includes('APP_CHAT_BACKUP_KEY'));
      expect(keyWarnings).toHaveLength(1);
      expect(String(keyWarnings[0][0])).toMatch(/unencrypted/i);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('derives the backup key from ENCRYPTION_SECRET when APP_CHAT_BACKUP_KEY is unset and uses versioned random-salt headers', async () => {
    delete process.env.APP_CHAT_BACKUP_KEY;
    process.env.ENCRYPTION_SECRET = 'encryption-secret-for-backup-tests';
    const config = syncMod.getAppChatBackupConfig();
    expect(config).toMatchObject({ encrypted: true, keySource: 'ENCRYPTION_SECRET' });
    expect(config.key).toHaveLength(32);

    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-derived', 'derived', 'Derived User', 'hash', 1, 1)`
    );
    const snap = await syncMod.snapshotAppChatDb();
    const first = syncMod.compressSnapshot(snap, config.key);
    const second = syncMod.compressSnapshot(snap, config.key);
    expect(first.subarray(0, 8).toString('ascii')).toBe('MOONCHAT');
    expect(first.subarray(9, 25).equals(second.subarray(9, 25))).toBe(false);
    expect(syncMod.decryptAndDecompressSnapshot(first, config.key).equals(snap)).toBe(true);

    const mock = createMockGithubReleasesServer();
    const up = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl });
    expect(up.success).toBe(true);
    expect(up.assetName).toMatch(/\.enc$/);

    const freshDbPath = path.join(tempDir, `derived-secret-${Date.now()}.db`);
    appChatDb.closeAppDb();
    process.env.MOONSTOMPER_APP_DB = freshDbPath;
    const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: mock.fetchImpl });
    expect(restored).toMatchObject({ restored: true, assetName: up.assetName });
    expect(await appChatDb.appGet('SELECT username FROM app_users WHERE discord_user_id = ?', ['u-derived']))
      .toMatchObject({ username: 'derived' });
  });

  it('restores old plain gzip only when no .enc snapshot exists, with a warning, and prefers .enc when both exist', async () => {
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-plain-migrate', 'plainmigrate', 'Plain Migrate', 'hash', 1, 1)`
    );
    const snap = await syncMod.snapshotAppChatDb();
    const plainGz = zlib.gzipSync(snap);
    const plainMock = createMockGithubReleasesServer({ releaseExists: true });
    const plainName = `app-chat-${Date.now()}.db.gz`;
    plainMock.getRelease().assets.push({
      id: 7001,
      name: plainName,
      url: 'https://api.github.com/repos/test-owner/test-repo/releases/assets/7001',
      created_at: new Date().toISOString()
    });
    plainMock.putAssetBody(7001, plainGz);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const freshDbPath = path.join(tempDir, `plain-migrate-${Date.now()}.db`);
      appChatDb.closeAppDb();
      process.env.MOONSTOMPER_APP_DB = freshDbPath;
      const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: plainMock.fetchImpl });
      expect(restored).toMatchObject({ restored: true, assetName: plainName });
      expect(warnSpy.mock.calls.some((call) => String(call[0]).includes('plaintext'))).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }

    // Both plain and encrypted assets: a newer plaintext asset is ignored.
    const encMock = createMockGithubReleasesServer({ releaseExists: true });
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-both', 'bothuser', 'Both User', 'hash', 1, 1)`
    );
    const up = await syncMod.syncAppChatBackupNow({ fetchImpl: encMock.fetchImpl });
    expect(up.success).toBe(true);
    const plainNewer = `app-chat-${Date.now() + 60_000}.db.gz`;
    encMock.getRelease().assets.push({
      id: 7002,
      name: plainNewer,
      url: 'https://api.github.com/repos/test-owner/test-repo/releases/assets/7002',
      created_at: new Date(Date.now() + 60000).toISOString()
    });
    encMock.putAssetBody(7002, plainGz);
    const freshDbPath = path.join(tempDir, `both-assets-${Date.now()}.db`);
    appChatDb.closeAppDb();
    process.env.MOONSTOMPER_APP_DB = freshDbPath;
    const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: encMock.fetchImpl });
    expect(restored).toMatchObject({ restored: true, assetName: up.assetName });
  });

  it('keeps an unseen snapshot of another host aside and still backs up new chats', async () => {
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-cluster', 'clusteruser', 'Cluster User', 'hash', 1, 1)`
    );
    syncMod.resetAppChatSyncForTests();
    const inactiveMock = createMockGithubReleasesServer({ releaseExists: false });
    syncMod._setAppChatActiveNodeForTests(false);
    try {
      const refused = await syncMod.syncAppChatBackupNow({ fetchImpl: inactiveMock.fetchImpl });
      expect(refused).toMatchObject({ success: false, reason: 'not_active_node' });
      expect(inactiveMock.calls).toHaveLength(0);
    } finally {
      syncMod._setAppChatActiveNodeForTests(null);
    }

    const mock = createMockGithubReleasesServer({ releaseExists: true });
    const first = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(first.success).toBe(true);

    const newerName = `app-chat-${Date.now() + 120_000}.db.gz.enc`;
    mock.getRelease().assets.push({
      id: 7100,
      name: newerName,
      url: 'https://api.github.com/repos/test-owner/test-repo/releases/assets/7100',
      created_at: new Date(Date.now() + 120000).toISOString()
    });
    mock.putAssetBody(7100, syncMod.compressSnapshot(await syncMod.snapshotAppChatDb(), syncMod.getAppChatBackupConfig().key));
    await appChatDb.appRun(
      `UPDATE app_users SET display_name = 'Changed Locally' WHERE discord_user_id = 'u-cluster'`
    );
    syncMod._setAppChatLastUploadForTests(0);
    const postsBefore = mock.calls.filter((c) => c.method === 'POST' && c.url.includes('uploads.github.com')).length;
    const deletesBefore = mock.calls.filter((c) => c.method === 'DELETE').length;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const stale = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
      expect(stale.success).toBe(true);
      expect(mock.calls.filter((c) => c.method === 'POST' && c.url.includes('uploads.github.com'))).toHaveLength(postsBefore + 1);
      expect(mock.calls.filter((c) => c.method === 'DELETE')).toHaveLength(deletesBefore);
      const names = mock.getRelease().assets.map((a) => a.name);
      expect(names).toContain(`kept-${newerName}`);
      expect(syncMod.getAppChatBackupStatus()).toMatchObject({ isDirty: false, lastBackupStatus: 'success' });
    } finally {
      errSpy.mockRestore();
    }
  });

  it('restores snapshots written with ENCRYPTION_SECRET after APP_CHAT_BACKUP_KEY is later set', async () => {
    delete process.env.APP_CHAT_BACKUP_KEY;
    process.env.ENCRYPTION_SECRET = 'old-encryption-secret-for-key-rotation-test';
    await appChatDb.appRun(
      `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, created_at, updated_at)
       VALUES ('u-rotate', 'rotateuser', 'Rotate User', 'hash', 1, 1)`
    );
    const mock = createMockGithubReleasesServer({ releaseExists: true });
    const up = await syncMod.syncAppChatBackupNow({ fetchImpl: mock.fetchImpl, force: true });
    expect(up.success).toBe(true);
    expect(up.assetName).toMatch(/\.enc$/);

    process.env.APP_CHAT_BACKUP_KEY = 'b'.repeat(64);
    const config = syncMod.getAppChatBackupConfig();
    expect(config).toMatchObject({ keySource: 'APP_CHAT_BACKUP_KEY', encrypted: true });
    expect(config.key.equals(syncMod.resolveBackupKey('b'.repeat(64)))).toBe(true);
    expect(config.legacyKeys.length).toBeGreaterThan(0);

    const freshDbPath = path.join(tempDir, `key-rotation-${Date.now()}.db`);
    appChatDb.closeAppDb();
    process.env.MOONSTOMPER_APP_DB = freshDbPath;
    const restored = await syncMod.restoreAppChatDbIfNeeded({ fetchImpl: mock.fetchImpl });
    expect(restored).toMatchObject({ restored: true, assetName: up.assetName });
    expect(await appChatDb.appGet('SELECT username FROM app_users WHERE discord_user_id = ?', ['u-rotate']))
      .toMatchObject({ username: 'rotateuser' });
  });
});
