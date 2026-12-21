import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import Database from 'libsql';
import {
  markTableDirty,
  getDirtyTables,
  flushDirtyTables,
  isParkedGuardResult,
  evaluateExportGuard,
  restoreFromGithubStructured,
  saveAllGithubTables,
  resetExportGuardState,
  isGithubExportBlocked,
  waitForSyncIdle,
  _setSyncFlagsForTests,
  LOCAL_STORE_DIR,
  EXCLUDED_TABLES,
} from './githubDbSync.js';
import {
  githubFetchWithRetry,
  resetGithubRateGuardForTests,
  getGithubRateState,
  GithubRatePausedError,
  recordRateLimitHeaders,
} from '../utils/githubRateGuard.js';
import {
  syncAppChatBackupNow,
  resetAppChatSyncForTests,
  _setAppChatBootRestoreFailedForTests,
  _setAppChatLastUploadForTests,
  getAppChatBackupStatus,
  APP_CHAT_KEEP_ASSETS,
  APP_CHAT_MIN_SYNC_INTERVAL_MS,
} from './appChatGithubSync.js';
import { flushAllBeforeExit, _resetExitFlushForTests } from '../utils/shutdown.js';
import { parseMutatedTable, registerLocalDbs, memoryRun } from './turso.js';
import { initializeMemorySchemas, saveUserMemory, saveServerMemory, parseMutatedTableForDirty } from './memoryDb.js';
import { betaRun, BETA_TABLE } from './betaChatDb.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  resetExportGuardState();
  resetGithubRateGuardForTests();
  resetAppChatSyncForTests();
  _resetExitFlushForTests();
  _setSyncFlagsForTests({ isFullSyncing: false, prioritySyncInProgress: false, pullSyncInProgress: false, pendingResync: false });
});

afterEach(() => {
  vi.restoreAllMocks();
  _setSyncFlagsForTests({ isFullSyncing: false, prioritySyncInProgress: false, pullSyncInProgress: false, pendingResync: false });
});

describe('1,000-user burst coalescing (main DB)', () => {
  it('coalesces 1,000 dirty marks into <=2 batched pushes with zero drops', async () => {
    let pushCalls = 0;
    const pushed = [];
    const fakePush = async (tables) => {
      pushCalls++;
      pushed.push([...tables]);
      await sleep(60);
      return { success: true, results: tables.map((t) => ({ table: t, success: true })) };
    };

    // 1,000 concurrent users dirtying tables (50 distinct tables).
    for (let i = 0; i < 1000; i++) markTableDirty(`burst_t${i % 50}`);

    const first = flushDirtyTables({ pushTablesToGithub: fakePush });
    await sleep(10); // first pass now in flight
    markTableDirty('late_table');
    const queued = await flushDirtyTables({ pushTablesToGithub: fakePush });
    expect(queued).toMatchObject({ queued: true, reason: 'already_syncing' });

    const firstResult = await first;
    expect(Array.isArray(firstResult)).toBe(true);
    expect(pushCalls).toBeLessThanOrEqual(2);
    expect(pushCalls).toBeGreaterThanOrEqual(1);
    expect(pushed.flat()).toContain('late_table');
    expect(getDirtyTables()).toHaveLength(0);
  });

  it('queues pendingResync instead of dropping while a full sync runs', async () => {
    markTableDirty('events');
    _setSyncFlagsForTests({ isFullSyncing: true });
    const res = await flushDirtyTables();
    expect(res).toMatchObject({ queued: true, reason: 'already_syncing' });
    _setSyncFlagsForTests({ isFullSyncing: false });
    await flushDirtyTables({
      pushTablesToGithub: async (tables) => ({ success: true, results: tables.map((t) => ({ table: t, success: true })) }),
    });
    expect(getDirtyTables()).not.toContain('events');
  });
});

describe('turso memoryRun dirty-marking under burst', () => {
  it('parses mutated tables and writes 200 concurrent rows with no SQLITE_BUSY', async () => {
    expect(parseMutatedTable("INSERT INTO user_notifications (id) VALUES (?)")).toBe('user_notifications');
    expect(parseMutatedTable("UPDATE `profiles` SET x = ?")).toBe('profiles');
    expect(parseMutatedTable("DELETE FROM events WHERE id = ?")).toBe('events');
    expect(parseMutatedTable('SELECT * FROM events')).toBeNull();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'burst-db-'));
    const dbPath = path.join(tmpDir, 'burst.db');
    const db = new Database(dbPath);
    db.exec('CREATE TABLE burst_t (id INTEGER PRIMARY KEY, v TEXT)');
    db.pragma('journal_mode = WAL');
    registerLocalDbs(db, null);
    try {
      await Promise.all(
        Array.from({ length: 200 }, (_, i) => memoryRun('INSERT INTO burst_t (v) VALUES (?)', [`row-${i}`])),
      );
      const count = db.prepare('SELECT COUNT(*) AS c FROM burst_t').get().c;
      expect(count).toBe(200);
    } finally {
      try { db.close(); } catch {}
      // Leave a usable handle registered for any later tests in this worker.
      registerLocalDbs(new Database(':memory:'), null);
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* Windows file-lock lag; OS temp cleanup handles it */ }
    }
  });
});

describe('GitHub rate-limit guard', () => {
  it('retries 429 with Retry-After and then succeeds', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      if (calls === 1) {
        return { status: 429, ok: false, headers: { get: (n) => (n.toLowerCase() === 'retry-after' ? '0' : null) } };
      }
      return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ ok: true }) };
    };
    const res = await githubFetchWithRetry(fetchImpl, 'https://api.github.com/x', {}, { mutating: true });
    expect(res.status).toBe(200);
    expect(calls).toBe(2);
    expect(getGithubRateState().retriedRequests).toBeGreaterThanOrEqual(1);
  });

  it('pauses when X-RateLimit-Remaining hits 0 until reset, preserving dirty.json', async () => {
    markTableDirty('events');
    // Wait for the 1s debounced dirty.json persist.
    await sleep(1150);
    const dirtyRaw = fs.readFileSync(path.join(LOCAL_STORE_DIR, 'dirty.json'), 'utf8');
    expect(JSON.parse(dirtyRaw)).toContain('events');

    const resetSec = Math.floor(Date.now() / 1000) + 60;
    const exhausted = async () => ({
      status: 403,
      ok: false,
      headers: {
        get: (n) => {
          const k = n.toLowerCase();
          if (k === 'x-ratelimit-remaining') return '0';
          if (k === 'x-ratelimit-reset') return String(resetSec);
          return null;
        },
      },
    });
    const res = await githubFetchWithRetry(exhausted, 'https://api.github.com/x', {}, { mutating: true, attempts: 1 });
    expect(res.status).toBe(403);
    expect(getGithubRateState().paused).toBe(true);

    const okFetch = async () => ({ status: 200, ok: true, headers: { get: () => null } });
    await expect(
      githubFetchWithRetry(okFetch, 'https://api.github.com/x', {}, { mutating: true }),
    ).rejects.toBeInstanceOf(GithubRatePausedError);

    // Dirty queue survives the pause untouched.
    expect(JSON.parse(fs.readFileSync(path.join(LOCAL_STORE_DIR, 'dirty.json'), 'utf8'))).toContain('events');
  });

  it('scales the pause threshold to low-quota tokens so 60/h tokens do not pause after every response', async () => {
    const resetSec = Math.floor(Date.now() / 1000) + 30 * 60;
    recordRateLimitHeaders({
      'x-ratelimit-limit': '60',
      'x-ratelimit-remaining': '55',
      'x-ratelimit-reset': String(resetSec),
    });
    expect(getGithubRateState()).toMatchObject({ limit: 60, remaining: 55, paused: false, safetyThreshold: 6 });

    // Next API call must be allowed to run (the old fixed 200 threshold
    // paused forever and blocked every app-chat release upload).
    let called = 0;
    const okFetch = async () => {
      called++;
      return { status: 200, ok: true, headers: { get: () => null } };
    };
    const res = await githubFetchWithRetry(okFetch, 'https://api.github.com/x', {}, { mutating: true });
    expect(res.status).toBe(200);
    expect(called).toBe(1);

    // Still pauses once the low-quota token really runs down.
    recordRateLimitHeaders({
      'x-ratelimit-limit': '60',
      'x-ratelimit-remaining': '5',
      'x-ratelimit-reset': String(resetSec),
    });
    expect(getGithubRateState().paused).toBe(true);
  });

  it('keeps the 200-request reserve when the token advertises a high quota', () => {
    const resetSec = Math.floor(Date.now() / 1000) + 30 * 60;
    recordRateLimitHeaders({
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '150',
      'x-ratelimit-reset': String(resetSec),
    });
    expect(getGithubRateState()).toMatchObject({ limit: 5000, paused: true, safetyThreshold: 200 });
  });

  it('serializes mutating calls through the mutex', async () => {
    let active = 0;
    let maxActive = 0;
    const slow = async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await sleep(30);
      active--;
      return { status: 200, ok: true, headers: { get: () => null } };
    };
    await Promise.all([
      githubFetchWithRetry(slow, 'https://api.github.com/x', {}, { mutating: true }),
      githubFetchWithRetry(slow, 'https://api.github.com/x', {}, { mutating: true }),
      githubFetchWithRetry(slow, 'https://api.github.com/x', {}, { mutating: true }),
    ]);
    expect(maxActive).toBe(1);
  });
});

describe('empty-overwrite protection', () => {
  it('evaluateExportGuard blocks emptied and >50% shrunk tables', () => {
    expect(evaluateExportGuard('t', 0, 100, null)).toMatchObject({ code: 'emptied' });
    expect(evaluateExportGuard('t', 5, 100, 100)).toMatchObject({ code: 'shrunk' });
    expect(evaluateExportGuard('t', 60, 100, 100)).toBeNull();
    expect(evaluateExportGuard('t', 100, 100, 100)).toBeNull();
  });

  it('failed boot restore blocks main-DB pushes (fresh store)', async () => {
    resetExportGuardState();
    // Simulate a fresh boot store: no cached schema/tables to fall back on.
    try { fs.rmSync(path.join(LOCAL_STORE_DIR, 'schema.sql'), { force: true }); } catch {}
    try { fs.rmSync(path.join(LOCAL_STORE_DIR, 'tables'), { recursive: true, force: true }); } catch {}
    const mockDb = {
      exec: vi.fn(),
      transaction: vi.fn((cb) => () => cb()),
      prepare: vi.fn().mockReturnValue({ run: vi.fn(), all: vi.fn().mockReturnValue([]), get: vi.fn() }),
    };
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 404,
      headers: { get: () => null },
      json: async () => ({}),
      text: async () => '',
    }));
    const res = await restoreFromGithubStructured(mockDb, [], {
      ensureRepo: async () => { throw new Error('no git cache in test'); },
    });
    expect(res.success).toBe(false);
    expect(isGithubExportBlocked()).toBe(true);

    const push = await saveAllGithubTables(mockDb);
    expect(push).toMatchObject({ success: false, reason: 'boot_restore_failed' });

    const flush = await flushDirtyTables();
    expect(flush).toMatchObject({ success: false, reason: 'boot_restore_failed' });

    // Remote untouched: no mutating GitHub call was made.
    const fetchMock = globalThis.fetch;
    expect(fetchMock.mock.calls.some((c) => String(c[1]?.method || 'GET') !== 'GET')).toBe(false);
  });

  it('appChat refuses uploads after failed boot restore and keeps 3 assets by default', async () => {
    process.env.APP_CHAT_BACKUP_KEY = 'a'.repeat(64);
    _setAppChatBootRestoreFailedForTests(true);
    const fetchImpl = vi.fn();
    const res = await syncAppChatBackupNow({ fetchImpl });
    expect(res).toMatchObject({ success: false, reason: 'boot_restore_failed' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(APP_CHAT_KEEP_ASSETS).toBe(3);
  });

  it('appChat scheduler syncs coalesce under the minimum-interval cooldown', async () => {
    _setAppChatLastUploadForTests(Date.now());
    const fetchImpl = vi.fn();
    const res = await syncAppChatBackupNow({ reason: 'priority', fetchImpl });
    expect(res).toMatchObject({ success: false, reason: 'cooldown' });
    expect(res.retryAfterMs).toBeGreaterThan(0);
    expect(res.retryAfterMs).toBeLessThanOrEqual(APP_CHAT_MIN_SYNC_INTERVAL_MS);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(getAppChatBackupStatus().isDirty).toBe(true);
  });

  it('appChat skips the snapshot while the GitHub rate guard is paused', async () => {
    const resetSec = Math.floor((Date.now() + 30 * 60 * 1000) / 1000);
    recordRateLimitHeaders({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetSec) });
    expect(getGithubRateState().pausedUntil).toBeGreaterThan(Date.now());
    const fetchImpl = vi.fn();
    const res = await syncAppChatBackupNow({ reason: 'priority', fetchImpl });
    expect(res).toMatchObject({ success: false, reason: 'github_paused' });
    expect(res.retryAt).toBe(resetSec * 1000);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('priority sync does not loop on export-guard refusals', () => {
  it('parks guarded tables instead of re-queueing them every pass', async () => {
    markTableDirty('pending_conversations');
    markTableDirty('user_presence');
    await flushDirtyTables({
      pushTablesToGithub: async (tables) => ({
        success: true,
        results: tables.map((t) => (t === 'pending_conversations'
          ? { table: t, success: false, guarded: true, code: 'emptied', error: 'local table is empty' }
          : { table: t, success: true })),
      }),
    });
    expect(getDirtyTables()).not.toContain('pending_conversations');
    expect(getDirtyTables()).not.toContain('user_presence');
  });

  it('still retries transient failures', async () => {
    markTableDirty('events');
    markTableDirty('profiles');
    await flushDirtyTables({
      pushTablesToGithub: async (tables) => ({
        success: true,
        results: tables.map((t) => (t === 'events'
          ? { table: t, success: false, guarded: true, code: 'rest_backoff', error: 'REST API in backoff' }
          : { table: t, success: false, error: 'network' })),
      }),
    });
    expect(getDirtyTables()).toEqual(expect.arrayContaining(['events', 'profiles']));
  });

  it('classifies parked guard codes', () => {
    for (const code of ['emptied', 'shrunk', 'partial_restore', 'too_large', 'empty_file']) {
      expect(isParkedGuardResult({ guarded: true, code })).toBe(true);
    }
    expect(isParkedGuardResult({ guarded: true, code: 'rest_backoff' })).toBe(false);
    expect(isParkedGuardResult({ guarded: true, code: 'boot_restore_failed' })).toBe(false);
    expect(isParkedGuardResult({ success: false, error: 'x' })).toBe(false);
  });
});

describe('shutdown race hardening', () => {
  it('waitForSyncIdle resolves once in-flight sync flags clear', async () => {
    _setSyncFlagsForTests({ isFullSyncing: true });
    const p = waitForSyncIdle(2000);
    await sleep(50);
    _setSyncFlagsForTests({ isFullSyncing: false });
    await expect(p).resolves.toBe(true);
  });

  it('flushAllBeforeExit is idempotent and flushes main + appChat exactly once', async () => {
    const flushMain = vi.fn(async () => {});
    const flushAppChat = vi.fn(async () => {});
    const deps = { flushMain, flushAppChat, budgetMs: 1000 };
    const p1 = flushAllBeforeExit('test-shutdown', deps);
    const p2 = flushAllBeforeExit('test-shutdown-again', deps);
    expect(p1).toBe(p2);
    await p1;
    expect(flushMain).toHaveBeenCalledTimes(1);
    expect(flushAppChat).toHaveBeenCalledTimes(1);
  });

  it('embedded dashboard never owns process.exit (static contract)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../dashboard/server.js'), 'utf8');
    expect(src).toMatch(/__embeddedDashboard/);
    const start = src.indexOf('const gracefulShutdown');
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, start + 2600);
    expect(body).toMatch(/if \(embedded\) \{[\s\S]{0,220}return;/);
    expect(body).toMatch(/embedded \? \(\(\) => \{\}\) : armHardExit/);
  });

  it('index.js marks dashboard embedded, budgets 25s, and flushes on uncaughtException', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../index.js'), 'utf8');
    expect(src).toMatch(/globalThis\.__embeddedDashboard = true;/);
    expect(src).toMatch(/SHUTDOWN_BACKUP_BUDGET_MS \|\| '25000'/);
    expect(src).toMatch(/flushAllBeforeExit\('uncaughtException'/);
    expect(src).toMatch(/flushAllBeforeExit\('oom-guard'/);
  });
});

describe('complete-database dirty coverage (no table left behind)', () => {
  async function waitForDirty(table, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (getDirtyTables().includes(table)) return true;
      await sleep(50);
    }
    return getDirtyTables().includes(table);
  }

  it('export excludes only derived SQLite internals — app_link_codes included', () => {
    expect(EXCLUDED_TABLES.has('app_link_codes')).toBe(false);
    expect(EXCLUDED_TABLES.has('sqlite_sequence')).toBe(true);
    expect(EXCLUDED_TABLES.has('sqlite_stat1')).toBe(true);
    expect(EXCLUDED_TABLES.size).toBe(2);
  });

  it('memoryDb proxy marks every internal write path dirty (memories, counters, profiles)', async () => {
    expect(parseMutatedTableForDirty("INSERT OR REPLACE INTO user_memories (user_id) VALUES (?)")).toBe('user_memories');
    expect(parseMutatedTableForDirty("UPDATE system_stats SET stat_value = ?")).toBe('system_stats');
    expect(parseMutatedTableForDirty("DELETE FROM chat_history WHERE id = ?")).toBe('chat_history');
    expect(parseMutatedTableForDirty('SELECT * FROM profiles')).toBeNull();

    // Internal memoryDb writes bypass turso.memoryRun — they go through the
    // db proxy, which must mark their tables dirty for the coalesced flush.
    initializeMemorySchemas();
    saveUserMemory('burst-user-1', 'likes tea');
    expect(await waitForDirty('user_memories')).toBe(true);

    saveServerMemory('burst-guild-1', 'server fact');
    expect(await waitForDirty('server_memories')).toBe(true);
  });

  it('beta sidecar writes mark beta_discord_messages dirty', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-db-'));
    const prevEnv = process.env.MOONSTOMPER_BETA_CHAT_DB;
    process.env.MOONSTOMPER_BETA_CHAT_DB = path.join(tmpDir, 'beta-chat.db');
    try {
      await betaRun(
        `INSERT INTO ${BETA_TABLE} (guild_id, channel_id, message_id, author_id, username, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['g1', 'c1', 'm1', 'u1', 'someone', 'hello', Date.now()],
      );
      expect(await waitForDirty(BETA_TABLE)).toBe(true);
    } finally {
      if (prevEnv === undefined) delete process.env.MOONSTOMPER_BETA_CHAT_DB;
      else process.env.MOONSTOMPER_BETA_CHAT_DB = prevEnv;
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch {}
    }
  });
});
