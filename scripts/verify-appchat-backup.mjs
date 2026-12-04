#!/usr/bin/env node
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'libsql';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-appchat-backup-'));
const sourceDbPath = path.join(tmpDir, 'app-chat.db');
const restoredDbPath = path.join(tmpDir, 'app-chat-restored.db');

const prevAppDbEnv = process.env.MOONSTOMPER_APP_DB;
const prevBackupKey = process.env.APP_CHAT_BACKUP_KEY;

process.env.MOONSTOMPER_APP_DB = sourceDbPath;

try {
  const appChatDb = await import('../src/database/appChatDb.js');
  const syncMod = await import('../src/database/appChatGithubSync.js');

  console.log('[1/6] Populating temporary app-chat.db (WAL mode)...');
  const now = Date.now();
  await appChatDb.appRun(
    `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, bio, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['100000000000000001', 'alice', 'Alice', '$2b$12$examplehashalice', 'Moon walker', now, now]
  );
  await appChatDb.appRun(
    `INSERT INTO app_users (discord_user_id, username, display_name, password_hash, bio, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ['100000000000000002', 'bob', 'Bob', '$2b$12$examplehashbob', 'Star gazer', now, now]
  );
  await appChatDb.appRun(
    `INSERT INTO conversations (id, type, dm_key, created_by, created_at, updated_at)
     VALUES (?, 'dm', ?, ?, ?, ?)`,
    ['conv-verify-1', '100000000000000001:100000000000000002', '100000000000000001', now, now]
  );
  await appChatDb.appRun(
    `INSERT INTO conversation_members (conversation_id, user_id, role, joined_at)
     VALUES (?, ?, 'member', ?), (?, ?, 'member', ?)`,
    ['conv-verify-1', '100000000000000001', now, 'conv-verify-1', '100000000000000002', now]
  );
  await appChatDb.appRun(
    `INSERT INTO messages (conversation_id, sender_id, content, kind, created_at)
     VALUES (?, ?, ?, 'text', ?)`,
    ['conv-verify-1', '100000000000000001', 'Encrypted Release backup round-trip test message', now]
  );

  const statusAfterWrite = syncMod.getAppChatBackupStatus();
  assert.equal(statusAfterWrite.isDirty, true, 'expected markAppChatDirty to flag dirty state on writes');

  console.log('[2/6] Taking safe VACUUM INTO snapshot in os.tmpdir()...');
  const rawSnapshot = await syncMod.snapshotAppChatDb();
  assert.ok(rawSnapshot && rawSnapshot.length >= 4096, 'snapshot buffer must be non-empty');
  assert.equal(syncMod.isValidSqliteBuffer(rawSnapshot), true, 'snapshot must begin with SQLite format 3\\0');

  const keyVariants = [
    { label: '64-char hex key', secret: crypto.randomBytes(32).toString('hex') },
    { label: 'passphrase via scryptSync', secret: 'moonstomper-passphrase-backup-verify-2026' },
  ];

  let lastDecrypted = null;
  for (const variant of keyVariants) {
    console.log(`[3/6] Testing gzip + AES-256-GCM round-trip (${variant.label})...`);
    const derivedKey = syncMod.resolveBackupKey(variant.secret);
    assert.ok(derivedKey && derivedKey.length === 32, 'derived key must be 32 bytes');

    const encrypted = syncMod.compressAndEncryptSnapshot(rawSnapshot, derivedKey);
    assert.ok(encrypted.length > 28, 'encrypted payload must include IV + authTag + ciphertext');
    assert.equal(encrypted.subarray(0, 15).toString('ascii') === 'SQLite format 3', false, 'ciphertext must not leak SQLite magic header');

    const wrongKey = syncMod.resolveBackupKey(crypto.randomBytes(32).toString('hex'));
    assert.throws(
      () => syncMod.decryptAndDecompressSnapshot(encrypted, wrongKey),
      'decrypting with wrong key must fail'
    );

    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(
      () => syncMod.decryptAndDecompressSnapshot(tampered, derivedKey),
      'tampered ciphertext must fail GCM auth tag check'
    );

    const decrypted = syncMod.decryptAndDecompressSnapshot(encrypted, derivedKey);
    assert.equal(Buffer.compare(decrypted, rawSnapshot), 0, 'decrypted snapshot bytes must exactly match source snapshot');
    lastDecrypted = decrypted;
  }

  console.log('[4/6] Writing restored DB atomically (.tmp -> renameSync)...');
  const restoreTmp = `${restoredDbPath}.tmp`;
  fs.writeFileSync(restoreTmp, lastDecrypted);
  fs.renameSync(restoreTmp, restoredDbPath);

  console.log('[5/6] Running PRAGMA integrity_check and verifying restored data...');
  const checkDb = new Database(restoredDbPath, { timeout: 5000 });
  try {
    checkDb.pragma('cache_size = -2048');
    checkDb.pragma('temp_store = FILE');
    checkDb.pragma('journal_size_limit = 0');
    const integrityRows = checkDb.pragma('integrity_check');
    const integrityVal = integrityRows?.[0]?.integrity_check ?? Object.values(integrityRows?.[0] || {})[0];
    assert.equal(integrityVal, 'ok', `expected PRAGMA integrity_check === 'ok', got ${JSON.stringify(integrityRows)}`);

    const usersCount = checkDb.prepare('SELECT COUNT(*) AS c FROM app_users').get();
    const msgRow = checkDb.prepare('SELECT content FROM messages WHERE conversation_id = ?').get('conv-verify-1');
    assert.equal(Number(usersCount.c), 2, 'restored DB must contain both app_users');
    assert.equal(msgRow?.content, 'Encrypted Release backup round-trip test message', 'restored message content mismatch');
  } finally {
    checkDb.close();
  }

  console.log('[6/6] Closing DB handles and cleaning up temp files...');
  appChatDb.closeAppDb();
  syncMod.resetAppChatSyncForTests();

  console.log('✅ App-chat encrypted backup & restore verification PASSED!');
} finally {
  if (prevAppDbEnv === undefined) delete process.env.MOONSTOMPER_APP_DB;
  else process.env.MOONSTOMPER_APP_DB = prevAppDbEnv;

  if (prevBackupKey === undefined) delete process.env.APP_CHAT_BACKUP_KEY;
  else process.env.APP_CHAT_BACKUP_KEY = prevBackupKey;

  try {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
}
