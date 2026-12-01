import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';





const h = vi.hoisted(() => {
  const state = {
    instances: [],
    syncCalls: [],
    failConstructs: 0
  };
  return state;
});



const fsMocks = vi.hoisted(() => ({
  existsSync: vi.fn(() => false),
  renameSync: vi.fn(),
  unlinkSync: vi.fn(),
  copyFileSync: vi.fn()
}));

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal();
  const base = (actual && actual.default) || actual;
  const mocked = { ...base, ...fsMocks };
  return { ...actual, ...mocked, default: mocked };
});

vi.mock('libsql', () => {
  class FakeDatabase {
    constructor(path, opts) {
      this.path = path;
      this.opts = opts;
      if (h.failConstructs > 0) {
        h.failConstructs -= 1;
        throw new Error('FakeDatabase open failed');
      }
      h.instances.push(this);
    }
    prepare() { throw new Error('prepare not configured for this fake'); }
    pragma() {}
    exec() {}
    transaction(fn) { return (...args) => fn(...args); }
    sync() { h.syncCalls.push(this); }
    close() {}
  }
  return { default: FakeDatabase };
});

vi.mock('./turso.js', () => ({
  getDbMode: () => 'turso',
  getMonthlyWriteCount: () => 0,
  registerMemoryDb: vi.fn(),
  registerSyncDbs: vi.fn(),
  recordMemorySync: vi.fn()
}));


vi.mock('../utils/resourceManager.js', () => ({
  default: { on: vi.fn(), removeAllListeners: vi.fn() }
}));

let mod;
let exitSpy;

async function loadModule() {
  vi.resetModules();
  h.instances.length = 0;
  h.syncCalls.length = 0;
  h.failConstructs = 0;
  fsMocks.existsSync.mockReset().mockReturnValue(false);
  fsMocks.renameSync.mockClear();
  fsMocks.unlinkSync.mockClear();
  fsMocks.copyFileSync.mockClear();
  process.env.TURSO_MEMORY_DATABASE_URL = 'libsql://test-db.turso.io';
  process.env.TURSO_MEMORY_AUTH_TOKEN = 'test-token';
  process.env.MOONSTOMPER_DISABLE_AUTO_SYNC = 'true';
  delete process.env.IS_WEB;
  mod = await import('./memoryDb.js');
  return mod;
}

function corruptionError() {
  return { code: 'SQLITE_CORRUPT', message: 'database disk image is malformed' };
}



function configureDb({ syncThrows = false, verifyThrows = false } = {}) {
  const dbInst = h.instances[0];
  dbInst.sync = vi.fn(() => { if (syncThrows) throw new Error('database disk image is malformed'); });
  const stmt = {
    get: vi.fn(() => {
      if (verifyThrows) throw new Error('database disk image is malformed');
      return { stat_value: null };
    })
  };
  dbInst.prepare = vi.fn(() => stmt);
  return { dbInst, stmt };
}

beforeEach(() => {
  exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit called');
  });
});

afterEach(() => {
  exitSpy.mockRestore();
  delete process.env.TURSO_MEMORY_DATABASE_URL;
  delete process.env.TURSO_MEMORY_AUTH_TOKEN;
  delete process.env.MOONSTOMPER_DISABLE_AUTO_SYNC;
});

afterAll(async () => {

  if (mod && typeof mod.closeDb === 'function') {
    try { await mod.closeDb(); } catch {  }
  }
});



describe('isRetryableDbError / isHardCorruptionError', () => {
  beforeEach(async () => { await loadModule(); });

  it('classifies hard corruption as NON-retryable so it escalates to rebuild', () => {
    const t = mod._test;
    expect(t.isRetryableDbError(corruptionError())).toBe(false);
    expect(t.isRetryableDbError({ message: 'database disk image is malformed' })).toBe(false);
    expect(t.isRetryableDbError({ message: 'disk image is malformed' })).toBe(false);
    expect(t.isRetryableDbError({ message: 'malformed database schema' })).toBe(false);
    expect(t.isRetryableDbError({ code: 'SQLITE_CORRUPT', message: 'SQL logic error' })).toBe(false);

    expect(t.isHardCorruptionError('database disk image is malformed')).toBe(true);
    expect(t.isHardCorruptionError('malformed database schema')).toBe(true);
    expect(t.isHardCorruptionError('WalConflict: local replica diverged')).toBe(false);
  });

  it('still retries transient errors (busy / locked / WalConflict)', () => {
    const t = mod._test;
    expect(t.isRetryableDbError({ code: 'SQLITE_BUSY', message: 'database is locked' })).toBe(true);
    expect(t.isRetryableDbError({ code: 'SQLITE_BUSY_RECOVERY' })).toBe(true);
    expect(t.isRetryableDbError({ code: 'SQLITE_LOCKED' })).toBe(true);
    expect(t.isRetryableDbError({ message: 'database is locked' })).toBe(true);
    expect(t.isRetryableDbError({ message: 'WalConflict: frame sequence diverged' })).toBe(true);
    expect(t.isRetryableDbError({ message: 'wal_insert_begin failed' })).toBe(true);
  });

  it('does not classify missing or unrelated errors as retryable', () => {
    const t = mod._test;
    expect(t.isRetryableDbError(null)).toBe(false);
    expect(t.isRetryableDbError(undefined)).toBe(false);
    expect(t.isRetryableDbError({ message: 'no such table: system_stats' })).toBe(false);
    expect(t.isRetryableDbError({ message: 'duplicate column name' })).toBe(false);
  });
});



describe('handleRuntimeDbError emergency resync verification', () => {
  beforeEach(async () => { await loadModule(); });

  it('declares recovery only after the verification read succeeds', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { dbInst } = configureDb({ syncThrows: false, verifyThrows: false });

    mod._test.handleRuntimeDbError(corruptionError());


    expect(dbInst.prepare).toHaveBeenCalledWith('SELECT stat_value FROM system_stats WHERE stat_key = ?');
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Recovered without restart'));
    expect(exitSpy).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it('escalates to move+restart when the verification read still fails after resync', () => {
    fsMocks.existsSync.mockReturnValue(true);
    configureDb({ syncThrows: false, verifyThrows: true });

    expect(() => mod._test.handleRuntimeDbError(corruptionError())).toThrow('process.exit called');
    expect(exitSpy).toHaveBeenCalledWith(1);

    expect(fsMocks.renameSync).toHaveBeenCalledTimes(4);
    for (const dest of fsMocks.renameSync.mock.calls.map(c => c[1])) {
      expect(dest).toMatch(/\.corrupt\.\d+$/);
    }
  });

  it('escalates immediately when the emergency resync itself fails', () => {
    fsMocks.existsSync.mockReturnValue(true);
    configureDb({ syncThrows: true, verifyThrows: false });

    expect(() => mod._test.handleRuntimeDbError(corruptionError())).toThrow('process.exit called');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});



describe('attemptWalConflictRecovery / rebuildEmbeddedReplica', () => {
  beforeEach(async () => { await loadModule(); });

  it('recovers in place with a plain sync when the replica is healthy', () => {
    const dbInst = h.instances[0];
    dbInst.sync = vi.fn();

    expect(mod._test.attemptWalConflictRecovery()).toBe(true);
    expect(dbInst.sync).toHaveBeenCalledTimes(1);
    expect(h.instances.length).toBe(1);
  });

  it('rebuilds the replica from scratch when plain sync hits a WalConflict', () => {
    const dbInst = h.instances[0];
    dbInst.sync = vi.fn(() => { throw new Error('WalConflict: frame sequence diverged'); });

    expect(mod._test.attemptWalConflictRecovery()).toBe(true);


    expect(h.instances.length).toBe(2);
    expect(h.syncCalls).toContain(h.instances[1]);

    expect(mod.db).toBeDefined();
    expect(dbInst.sync).toHaveBeenCalledTimes(1);
  });

  it('moves every local replica file aside during the rebuild', () => {
    fsMocks.existsSync.mockReturnValue(true);
    const dbInst = h.instances[0];
    dbInst.sync = vi.fn(() => { throw new Error('WalConflict'); });

    expect(mod._test.attemptWalConflictRecovery()).toBe(true);
    expect(fsMocks.renameSync).toHaveBeenCalledTimes(4);
    for (const dest of fsMocks.renameSync.mock.calls.map(c => c[1])) {
      expect(dest).toMatch(/\.corrupt\.\d+$/);
    }
  });

  it('returns false when the rebuild cannot open any handle', () => {
    const dbInst = h.instances[0];
    dbInst.sync = vi.fn(() => { throw new Error('WalConflict'); });
    h.failConstructs = 2;

    expect(mod._test.attemptWalConflictRecovery()).toBe(false);
    expect(h.instances.length).toBe(1);
  });

  it('falls back to a plain local handle when the fresh replica open fails once', () => {
    const dbInst = h.instances[0];
    dbInst.sync = vi.fn(() => { throw new Error('WalConflict'); });
    h.failConstructs = 1;

    expect(mod._test.attemptWalConflictRecovery()).toBe(true);
    expect(h.instances.length).toBe(2);
    expect(h.instances[1].opts.syncUrl).toBeUndefined();
  });

  it('refuses to rebuild when sync is not configured (local-only mode)', async () => {


    process.env.TURSO_MEMORY_DATABASE_URL = '';
    process.env.TURSO_MEMORY_AUTH_TOKEN = '';
    vi.resetModules();
    const localMod = await import('./memoryDb.js');

    expect(localMod._test.rebuildEmbeddedReplica()).toBe(false);
    expect(localMod._test.attemptWalConflictRecovery()).toBe(false);
  });
});



describe('executeWithRetry corruption escalation (integration)', () => {
  beforeEach(async () => { await loadModule(); });

  it('does not retry SQLITE_CORRUPT — one attempt, then verify, then rebuild', () => {
    fsMocks.existsSync.mockReturnValue(true);
    const dbInst = h.instances[0];

    const stmt = { get: vi.fn(() => { throw corruptionError(); }) };
    dbInst.prepare = vi.fn(() => stmt);
    dbInst.sync = vi.fn();


    expect(() => mod.db.prepare('SELECT 1 FROM system_stats').get('x')).toThrow('process.exit called');
    expect(exitSpy).toHaveBeenCalledWith(1);


    expect(dbInst.prepare).toHaveBeenCalledTimes(3);
    expect(fsMocks.renameSync).toHaveBeenCalledTimes(4);
  });
});
