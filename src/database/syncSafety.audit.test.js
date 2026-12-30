import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import Database from 'libsql';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-safety-audit-'));
process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpDir, 'store');
process.env.MOONSTOMPER_BETA_CHAT_DB = path.join(tmpDir, 'beta-chat.db');

const gitMock = vi.hoisted(() => ({
  fetch: vi.fn(async () => ({})),
  reset: vi.fn(async () => ({})),
  add: vi.fn(async () => {}),
  status: vi.fn(async () => ({ files: ['tables/a.json'], staged: ['tables/a.json'] })),
  commit: vi.fn(async () => {}),
  push: vi.fn(async () => {}),
  revparse: vi.fn(async () => 'sha-remote-1'),
  diffSummary: vi.fn(async () => ({ files: [] })),
  clone: vi.fn(async () => ({})),
  init: vi.fn(async () => ({})),
  addRemote: vi.fn(async () => ({})),
  checkoutLocalBranch: vi.fn(async () => ({})),
  remote: vi.fn(async () => ({})),
  checkout: vi.fn(async () => ({})),
  pull: vi.fn(async () => ({})),
  rebase: vi.fn(async () => ({})),
  merge: vi.fn(async () => ({})),
  addConfig: vi.fn(async () => ({})),
  raw: vi.fn(async () => ({})),
}));

vi.mock('simple-git', () => ({
  default: () => gitMock,
  simpleGit: () => gitMock,
}));

const memoryDbMock = vi.hoisted(() => ({
  db: null,
  rawDb: null,
  memoryDbHasUserRows: () => true,
  triggerAsyncTursoSync: () => {},
}));

vi.mock('./memoryDb.js', () => memoryDbMock);

const gh = await import('./githubDbSync.js');
const { BETA_TABLE, getBetaDb } = await import('./betaChatDb.js');
const {
  registerMemoryDb,
  registerSyncDbs,
  syncDatabases,
  getSyncStatus,
  memoryGet,
} = await import('./turso.js');
const {
  getClusterSecret,
  fetchPeerDatabaseSnapshot,
  applyDbGzipBuffer,
  createLocalDbGzipBuffer,
} = await import('./p2pSync.js');
const {
  isEncryptionConfigured,
  encryptApiKey,
  decryptApiKey,
  encryptBuffer,
  decryptBuffer,
} = await import('../utils/crypto.js');
const {
  githubFetchWithRetry,
  getGithubRateState,
  resetGithubRateGuardForTests,
} = await import('../utils/githubRateGuard.js');
const registry = await import('../utils/instanceRegistry.js');

const origEnv = { ...process.env };
const tablesDir = path.join(gh.LOCAL_STORE_DIR, 'tables');
const manifestFile = path.join(gh.LOCAL_STORE_DIR, 'export-manifest.json');
const shaFile = path.join(gh.LOCAL_STORE_DIR, '.last_synced_sha');

function resetGitMock() {
  for (const fn of Object.values(gitMock)) {
    if (typeof fn.mockReset === 'function') fn.mockReset();
  }
  gitMock.fetch.mockResolvedValue({});
  gitMock.reset.mockResolvedValue({});
  gitMock.add.mockResolvedValue(undefined);
  gitMock.status.mockResolvedValue({ files: ['tables/a.json'], staged: ['tables/a.json'] });
  gitMock.commit.mockResolvedValue(undefined);
  gitMock.push.mockResolvedValue(undefined);
  gitMock.revparse.mockResolvedValue('sha-remote-1');
  gitMock.diffSummary.mockResolvedValue({ files: [] });
  gitMock.clone.mockResolvedValue({});
  gitMock.init.mockResolvedValue({});
  gitMock.addRemote.mockResolvedValue({});
  gitMock.checkoutLocalBranch.mockResolvedValue({});
  gitMock.remote.mockResolvedValue({});
  gitMock.checkout.mockResolvedValue({});
  gitMock.pull.mockResolvedValue({});
  gitMock.rebase.mockResolvedValue({});
  gitMock.merge.mockResolvedValue({});
  gitMock.addConfig.mockResolvedValue({});
  gitMock.raw.mockResolvedValue({});
}

function makeTempDb(setupSql) {
  const db = new Database(':memory:');
  if (setupSql) db.exec(setupSql);
  return db;
}

async function clearDirtyTables() {
  if (gh.getDirtyTables().length === 0) return;
  gh._setExportBlockedForTests(false);
  await gh.flushDirtyTables({
    pushTablesToGithub: async (tables) => ({
      success: true,
      results: tables.map((table) => ({ table, success: true })),
    }),
  });
}

beforeEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetGitMock();
  resetGithubRateGuardForTests();
  gh.resetExportGuardState();
  gh._setSyncFlagsForTests({
    isFullSyncing: false,
    prioritySyncInProgress: false,
    pullSyncInProgress: false,
    pendingResync: false,
  });
  await clearDirtyTables();
  try { fs.rmSync(gh.LOCAL_STORE_DIR, { recursive: true, force: true }); } catch {}
  fs.mkdirSync(path.join(gh.LOCAL_STORE_DIR, '.git'), { recursive: true });
  fs.mkdirSync(tablesDir, { recursive: true });
  process.env.GITHUB_DB_REPO = 'owner/repo';
  process.env.GITHUB_DB_TOKEN = 'ghp_test_token';
  process.env.GITHUB_DB_BRANCH = 'main';
  delete process.env.CLUSTER_SYNC_SECRET;
  delete process.env.JWT_SECRET;
  delete process.env.ENCRYPTION_SECRET;
  delete process.env.SYNC_ENCRYPTION_KEY;
  memoryDbMock.db = makeTempDb('CREATE TABLE items (id TEXT PRIMARY KEY, v TEXT); INSERT INTO items VALUES (\'1\', \'a\');');
});

afterEach(async () => {
  try { memoryDbMock.db?.close?.(); } catch {}
  memoryDbMock.db = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await clearDirtyTables();
  for (const key of Object.keys(process.env)) {
    if (!(key in origEnv)) delete process.env[key];
  }
  Object.assign(process.env, origEnv);
  registry.resetClusterCache();
  registry.resetProbeCache();
});

describe('bidirectional sync pull gate', () => {
  it('aborts before pushing when pull fails', async () => {
    gitMock.fetch.mockRejectedValueOnce(new Error('network unreachable'));

    const res = await gh.syncGithubDatabaseBidirectional();

    expect(res.success).toBe(false);
    expect(res.pull.success).toBe(false);
    expect(res.push.skipped).toBe(true);
    expect(gitMock.push).not.toHaveBeenCalled();
  });

  it('still pushes when remote is already up_to_date', async () => {
    gh.setPersistedLastCommitSha('sha-remote-1');
    gitMock.revparse.mockResolvedValue('sha-remote-1');

    const res = await gh.syncGithubDatabaseBidirectional();

    expect(res.pull).toMatchObject({ success: true, reason: 'up_to_date' });
    expect(res.push.success).toBe(true);
    expect(gitMock.push).toHaveBeenCalledTimes(1);
  });
});

describe('partial restore persistence and SHA gating', () => {
  it('persists failed tables across reload and does not advance .last_synced_sha until healed', async () => {
    gh.setPersistedLastCommitSha('sha-old');
    fs.writeFileSync(path.join(tablesDir, 'good_tbl.json'), JSON.stringify([{ id: '1', v: 'ok' }]), 'utf8');
    fs.writeFileSync(path.join(tablesDir, 'bad_tbl.json'), '{not valid json', 'utf8');
    memoryDbMock.db.exec('CREATE TABLE good_tbl (id TEXT PRIMARY KEY, v TEXT); CREATE TABLE bad_tbl (id TEXT PRIMARY KEY, v TEXT);');

    gitMock.revparse.mockResolvedValue('sha-new');
    gitMock.diffSummary.mockResolvedValue({
      files: [{ file: 'tables/good_tbl.json' }, { file: 'tables/bad_tbl.json' }],
    });

    const firstPull = await gh.pullFromGithub();
    expect(firstPull.success).toBe(true);
    expect(firstPull.partial).toBe(true);
    expect(gh.getRestoreFailedTables()).toEqual(['bad_tbl']);
    expect(fs.readFileSync(shaFile, 'utf8').trim()).toBe('sha-old');

    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    expect(manifest.restoreFailedTables).toEqual(['bad_tbl']);

    // Simulate parent process reloading manifest from disk after child restore.
    gh.resetExportGuardState();
    expect(gh.getRestoreFailedTables()).toEqual([]);
    gh.reloadExportManifest();
    expect(gh.getRestoreFailedTables()).toEqual(['bad_tbl']);

    // Once bad_tbl restores cleanly, its mark clears and .last_synced_sha advances.
    fs.writeFileSync(path.join(tablesDir, 'bad_tbl.json'), JSON.stringify([{ id: '2', v: 'fixed' }]), 'utf8');
    const secondPull = await gh.pullFromGithub();
    expect(secondPull.success).toBe(true);
    expect(secondPull.partial).toBeUndefined();
    expect(gh.getRestoreFailedTables()).toEqual([]);
    expect(fs.readFileSync(shaFile, 'utf8').trim()).toBe('sha-new');

    const updatedManifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    expect(updatedManifest.restoreFailedTables).toEqual([]);
  });

  it('persists failed tables from a structured restore and clears them when the table restores', async () => {
    memoryDbMock.db.exec('CREATE TABLE good_tbl (id TEXT PRIMARY KEY, v TEXT); CREATE TABLE bad_tbl (id TEXT PRIMARY KEY, v TEXT);');
    fs.writeFileSync(path.join(gh.LOCAL_STORE_DIR, 'schema.sql'), 'CREATE TABLE good_tbl (id TEXT PRIMARY KEY, v TEXT); CREATE TABLE bad_tbl (id TEXT PRIMARY KEY, v TEXT);', 'utf8');
    fs.writeFileSync(path.join(tablesDir, 'good_tbl.json'), JSON.stringify([{ id: '1', v: 'ok' }]), 'utf8');
    fs.writeFileSync(path.join(tablesDir, 'bad_tbl.json'), '{not valid json', 'utf8');

    const res = await gh.restoreFromGithubStructured(memoryDbMock.db, [], { ensureRepo: async () => {} });
    expect(res.success).toBe(true);
    expect(res.partial).toBe(true);
    expect(gh.getRestoreFailedTables()).toEqual(['bad_tbl']);
    expect(gh.evaluateExportGuard('bad_tbl', 5, 100)).toMatchObject({ code: 'partial_restore' });

    gh.resetExportGuardState();
    gh.reloadExportManifest();
    expect(gh.getRestoreFailedTables()).toEqual(['bad_tbl']);

    fs.writeFileSync(path.join(tablesDir, 'bad_tbl.json'), JSON.stringify([{ id: '2', v: 'fixed' }]), 'utf8');
    const healed = await gh.restoreFromGithubStructured(memoryDbMock.db, [], { ensureRepo: async () => {} });
    expect(healed.success).toBe(true);
    expect(healed.partial).toBeUndefined();
    expect(gh.getRestoreFailedTables()).toEqual([]);
    expect(gh.evaluateExportGuard('bad_tbl', 1, 100)).toBeNull();
  });

  it('uploads nothing after a boot restore that crashed or gave up', () => {
    gh.resetExportGuardState();
    expect(gh.blockExportsAfterFailedRestore({ success: true, partial: true })).toBe(false);
    expect(gh.isGithubExportBlocked()).toBe(false);

    // The restore process was killed (no answer) or stopped early.
    for (const answer of [null, { success: false, reason: 'db_locked' }]) {
      gh.resetExportGuardState();
      expect(gh.blockExportsAfterFailedRestore(answer)).toBe(true);
      expect(gh.isGithubExportBlocked()).toBe(true);
      expect(JSON.parse(fs.readFileSync(manifestFile, 'utf8')).bootRestoreOk).toBe(false);
    }
  });

  it('lets the last entries of a small table be deleted, but not a table that never loaded', async () => {
    gh.resetExportGuardState();
    memoryDbMock.db.exec('CREATE TABLE small_tbl (id TEXT PRIMARY KEY, v TEXT);');
    fs.writeFileSync(path.join(gh.LOCAL_STORE_DIR, 'schema.sql'), 'CREATE TABLE small_tbl (id TEXT PRIMARY KEY, v TEXT);', 'utf8');
    fs.writeFileSync(path.join(tablesDir, 'small_tbl.json'), JSON.stringify([{ id: '1', v: 'a' }, { id: '2', v: 'b' }]), 'utf8');
    expect(gh.evaluateExportGuard('small_tbl', 0, 100)).toMatchObject({ code: 'emptied' });

    await gh.restoreFromGithubStructured(memoryDbMock.db, [], { ensureRepo: async () => {} });
    // The restore at startup runs in its own process; the manifest carries it over.
    gh.resetExportGuardState();
    gh.reloadExportManifest();
    expect(gh.evaluateExportGuard('small_tbl', 0, 100)).toBeNull();
    expect(gh.evaluateExportGuard('other_tbl', 0, 100)).toMatchObject({ code: 'emptied' });
    expect(gh.evaluateExportGuard('big_tbl', 0, 9999, 400)).toMatchObject({ code: 'emptied' });
  });

  it('keeps exports guarded across a partial pull and clears the guard only after a full pull succeeds', async () => {
    gh.setPersistedLastCommitSha('sha-old');
    gh._setExportBlockedForTests(true);
    memoryDbMock.db.exec('CREATE TABLE good_tbl (id TEXT PRIMARY KEY, v TEXT); CREATE TABLE bad_tbl (id TEXT PRIMARY KEY, v TEXT);');
    fs.writeFileSync(path.join(tablesDir, 'good_tbl.json'), JSON.stringify([{ id: '1', v: 'ok' }]), 'utf8');
    fs.writeFileSync(path.join(tablesDir, 'bad_tbl.json'), '{not valid json', 'utf8');
    gitMock.revparse.mockResolvedValue('sha-new');
    gitMock.diffSummary.mockResolvedValue({ files: [{ file: 'tables/good_tbl.json' }, { file: 'tables/bad_tbl.json' }] });

    const first = await gh.pullFromGithub();
    expect(first.partial).toBe(true);
    expect(gh.isGithubExportBlocked()).toBe(true);
    expect(JSON.parse(fs.readFileSync(manifestFile, 'utf8')).bootRestoreOk).toBe(false);

    fs.writeFileSync(path.join(tablesDir, 'bad_tbl.json'), JSON.stringify([{ id: '2', v: 'fixed' }]), 'utf8');
    const second = await gh.pullFromGithub();
    expect(second.success).toBe(true);
    expect(second.partial).toBeUndefined();
    expect(gh.isGithubExportBlocked()).toBe(false);
    expect(JSON.parse(fs.readFileSync(manifestFile, 'utf8')).bootRestoreOk).toBe(true);
    expect(fs.readFileSync(shaFile, 'utf8').trim()).toBe('sha-new');
  });

  it('clears a failed table mark when a dirty table merges during incremental pull', async () => {
    gh.setPersistedLastCommitSha('sha-old');
    fs.writeFileSync(path.join(tablesDir, 'items.json'), JSON.stringify([{ id: 'remote', v: 'r' }]), 'utf8');
    gh.markTableDirty('items');
    gh.markTablesRestoreFailed(['items']);
    gitMock.revparse.mockResolvedValue('sha-next');
    gitMock.diffSummary.mockResolvedValue({ files: [{ file: 'tables/items.json' }] });

    const res = await gh.pullFromGithub();

    expect(res.success).toBe(true);
    expect(res.partial).toBeUndefined();
    expect(gh.getRestoreFailedTables()).toEqual([]);
    const rows = memoryDbMock.db.prepare('SELECT id FROM items ORDER BY id').all().map(r => r.id);
    expect(rows).toEqual(['1', 'remote']);
  });

  it('blocks re-push when a dirty table merge fails during incremental pull', async () => {
    gh.setPersistedLastCommitSha('sha-old');
    fs.writeFileSync(path.join(tablesDir, 'items.json'), '{broken json', 'utf8');
    gh.markTableDirty('items');
    gitMock.revparse.mockResolvedValue('sha-next');
    gitMock.diffSummary.mockResolvedValue({ files: [{ file: 'tables/items.json' }] });

    const res = await gh.pullFromGithub();

    expect(res.success).toBe(true);
    expect(res.partial).toBe(true);
    expect(gh.getRestoreFailedTables()).toContain('items');
    expect(gh.evaluateExportGuard('items', 5, 100)).toMatchObject({ code: 'partial_restore' });
    expect(gitMock.push).not.toHaveBeenCalled();
  });
});

describe('dirty table re-push after pull', () => {
  it('re-pushes dirty local tables once pull releases its in-progress flag', async () => {
    gh.setPersistedLastCommitSha('sha-prev');
    gitMock.revparse.mockResolvedValue('sha-next');
    gitMock.diffSummary.mockResolvedValue({ files: [{ file: 'tables/items.json' }] });
    fs.writeFileSync(path.join(tablesDir, 'items.json'), JSON.stringify([{ id: 'remote', v: 'r' }]), 'utf8');

    gh.markTableDirty('items');
    const res = await gh.pullFromGithub();

    expect(res.success).toBe(true);
    expect(gitMock.push).toHaveBeenCalledTimes(1);
    expect(gh.getDirtyTables()).not.toContain('items');
    const localRows = memoryDbMock.db.prepare('SELECT id FROM items ORDER BY id').all().map((r) => r.id);
    expect(localRows).toEqual(['1', 'remote']);
  });
});

describe('push retry guards, schema rewrite, and fetch aborts', () => {
  it('re-checks export guards and records failed tables on pushTablesToGithub retry', async () => {
    const db = makeTempDb('CREATE TABLE retry_tbl (id TEXT PRIMARY KEY, v TEXT); INSERT INTO retry_tbl VALUES (\'1\', \'a\');');
    let pushAttempt = 0;
    gitMock.push.mockImplementation(async () => {
      pushAttempt++;
      if (pushAttempt === 1) {
        // Remote now has data and local table gets emptied before retry.
        db.exec('DELETE FROM retry_tbl');
        throw new Error('non-fast-forward');
      }
    });
    gitMock.reset.mockImplementation(async () => {
      fs.writeFileSync(path.join(tablesDir, 'retry_tbl.json'), JSON.stringify([{ id: '1', v: 'remote' }]), 'utf8');
    });

    const res = await gh.pushTablesToGithub(['retry_tbl'], db);
    db.close();

    expect(pushAttempt).toBe(1);
    expect(res.results[0]).toMatchObject({ table: 'retry_tbl', success: false, guarded: true, code: 'emptied' });
  });

  it('re-writes schema.sql on saveAllGithubTables push retry and keeps beta guarded', async () => {
    const db = makeTempDb('CREATE TABLE main_tbl (id TEXT PRIMARY KEY, v TEXT); INSERT INTO main_tbl VALUES (\'1\', \'a\');');
    const beta = getBetaDb();
    beta.prepare(`DELETE FROM ${BETA_TABLE}`).run();
    fs.writeFileSync(path.join(tablesDir, `${BETA_TABLE}.json`), JSON.stringify([{ message_id: 'm1' }]), 'utf8');

    let pushAttempt = 0;
    gitMock.push.mockImplementation(async () => {
      pushAttempt++;
      if (pushAttempt === 1) throw new Error('non-fast-forward');
    });
    gitMock.reset.mockImplementation(async () => {
      // Simulate reset reverting schema.sql to an older remote schema.
      fs.writeFileSync(path.join(gh.LOCAL_STORE_DIR, 'schema.sql'), 'CREATE TABLE old_schema (id TEXT);', 'utf8');
    });

    const res = await gh.saveAllGithubTables(db);
    db.close();

    expect(pushAttempt).toBe(2);
    expect(res.success).toBe(false);
    expect(res.guardedTables.some((g) => g.table === BETA_TABLE && g.code === 'emptied')).toBe(true);
    const schemaAfter = fs.readFileSync(path.join(gh.LOCAL_STORE_DIR, 'schema.sql'), 'utf8');
    expect(schemaAfter).toContain('CREATE TABLE main_tbl');
    const betaFile = JSON.parse(fs.readFileSync(path.join(tablesDir, `${BETA_TABLE}.json`), 'utf8'));
    expect(betaFile).toEqual([{ message_id: 'm1' }]);
  });

  it('re-streams beta on saveAll push retry even when another table is guarded', async () => {
    const db = makeTempDb('CREATE TABLE main_tbl (id TEXT PRIMARY KEY, v TEXT); INSERT INTO main_tbl VALUES (\'1\', \'a\'); CREATE TABLE guard_tbl (id TEXT PRIMARY KEY, v TEXT);');
    fs.writeFileSync(path.join(tablesDir, 'guard_tbl.json'), JSON.stringify([{ id: 'r', v: 'r' }]), 'utf8');
    const beta = getBetaDb();
    beta.prepare(`DELETE FROM ${BETA_TABLE}`).run();
    beta.prepare(`INSERT INTO ${BETA_TABLE} (guild_id, channel_id, message_id, author_id, username, content, created_at) VALUES (?,?,?,?,?,?,?)`)
      .run('g', 'c', 'm1', 'a', 'u', 'hi', 1);
    const betaPath = path.join(tablesDir, `${BETA_TABLE}.json`);

    let pushAttempt = 0;
    gitMock.push.mockImplementation(async () => {
      pushAttempt++;
      if (pushAttempt === 1) throw new Error('non-fast-forward');
    });
    gitMock.reset.mockImplementation(async () => {
      fs.rmSync(betaPath, { force: true });
      fs.writeFileSync(path.join(tablesDir, 'guard_tbl.json'), JSON.stringify([{ id: 'r', v: 'r' }]), 'utf8');
    });

    try {
      const res = await gh.saveAllGithubTables(db);
      expect(pushAttempt).toBe(2);
      expect(res.guardedTables.some((g) => g.table === 'guard_tbl' && g.code === 'emptied')).toBe(true);
      const betaFile = JSON.parse(fs.readFileSync(betaPath, 'utf8'));
      expect(betaFile.some((r) => r.message_id === 'm1')).toBe(true);
    } finally {
      beta.prepare(`DELETE FROM ${BETA_TABLE}`).run();
      db.close();
    }
  });

  it('does not mask git fetch failure as up_to_date during pull', async () => {
    gh.setPersistedLastCommitSha('sha-same');
    gitMock.revparse.mockResolvedValue('sha-same');
    gitMock.fetch.mockRejectedValue(new Error('offline'));

    const res = await gh.pullFromGithub();

    expect(res.success).toBe(false);
    expect(res.error).toContain('offline');
  });

  it('aborts push retry when git fetch fails', async () => {
    const db = makeTempDb('CREATE TABLE f_tbl (id TEXT PRIMARY KEY, v TEXT); INSERT INTO f_tbl VALUES (\'1\', \'a\');');
    gitMock.push.mockRejectedValueOnce(new Error('non-fast-forward'));
    gitMock.fetch
      .mockResolvedValueOnce({}) // ensureLocalGitRepo fetch
      .mockResolvedValueOnce({}) // initial fetch
      .mockRejectedValueOnce(new Error('fetch failed on retry'));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => 'err' })));

    const res = await gh.pushTablesToGithub(['f_tbl'], db);
    db.close();

    expect(res.success).toBe(false);
    expect(gitMock.push).toHaveBeenCalledTimes(1);
  });

  it('aborts an interrupted rebase before fetching in ensureLocalGitRepo', async () => {
    fs.mkdirSync(path.join(gh.LOCAL_STORE_DIR, '.git', 'rebase-merge'), { recursive: true });
    gitMock.pull.mockRejectedValueOnce(new Error('conflict'));

    await gh.pullFromGithub();

    expect(gitMock.rebase).toHaveBeenCalledWith(['--abort']);
    // The old copy is not read as if it were current: the remote state replaces it.
    expect(gitMock.reset.mock.calls.flat(2).some((arg) => String(arg).includes('origin/'))).toBe(true);
  });
});

describe('conflict recovery and export safety', () => {
  it('never resurrects deleted rows from a stale conflicted worktree file during export', async () => {
    const db = makeTempDb('CREATE TABLE c_tbl (id TEXT PRIMARY KEY, v TEXT); INSERT INTO c_tbl VALUES (\'keep\', \'new\');');
    const conflicted = [
      '<<<<<<< HEAD',
      '[{"id":"keep","v":"old"},{"id":"deleted","v":"stale"}]',
      '||||||| base',
      '[{"id":"keep","v":"base"}]',
      '=======',
      '[{"id":"keep","v":"theirs"},{"id":"deleted","v":"theirs"}]',
      '>>>>>>> remote',
    ].join('\n');
    const fp = path.join(tablesDir, 'c_tbl.json');
    fs.writeFileSync(fp, conflicted, 'utf8');

    const res = await gh.pushTablesToGithub(['c_tbl'], db);

    expect(res.success).toBe(true);
    const dbRows = db.prepare('SELECT id, v FROM c_tbl').all();
    expect(dbRows).toEqual([{ id: 'keep', v: 'new' }]);
    const exported = JSON.parse(fs.readFileSync(fp, 'utf8'));
    expect(exported).toEqual([{ id: 'keep', v: 'new' }]);
    db.close();
  });

  it('parses labeled diff3 markers and deduplicates by primary key', () => {
    const diff3 = [
      '<<<<<<< HEAD',
      '[{"id":"1","v":"ours"},{"id":"2","v":"only-ours"}]',
      '||||||| merged common ancestors',
      '[{"id":"1","v":"ancestor"},{"id":"drop","v":"ancestor"}]',
      '=======',
      '[{"id":"1","v":"theirs"},{"id":"3","v":"only-theirs"}]',
      '>>>>>>> branch',
    ].join('\n');

    const parsed = gh.parseTableJsonWithRecovery(diff3, 't', ['id']);
    const byId = new Map(parsed.rows.map((r) => [r.id, r.v]));
    expect(parsed.rows).toHaveLength(3);
    expect(byId.get('drop')).toBeUndefined();
    expect(byId.get('2')).toBe('only-ours');
    expect(byId.get('3')).toBe('only-theirs');
    expect(byId.get('1')).toBe('theirs');
  });

  it('healWorktreeFileIfConflicted keeps existing local edits and skips PK-less tables', () => {
    const db = makeTempDb('CREATE TABLE pk_t (id TEXT PRIMARY KEY, v TEXT); INSERT INTO pk_t VALUES (\'1\', \'local-new\'); CREATE TABLE nopk_t (v TEXT);');
    const fpPk = path.join(tablesDir, 'pk_t.json');
    fs.writeFileSync(fpPk, '<<<<<<< HEAD\n[{"id":"1","v":"old"}]\n=======\n[{"id":"1","v":"theirs"},{"id":"2","v":"missing"}]\n>>>>>>> r\n', 'utf8');
    const r1 = gh.healWorktreeFileIfConflicted(db, fpPk, 'pk_t');
    expect(r1.healed).toBe(true);
    expect(db.prepare('SELECT id, v FROM pk_t ORDER BY id').all()).toEqual([
      { id: '1', v: 'local-new' },
      { id: '2', v: 'missing' },
    ]);

    const fpNoPk = path.join(tablesDir, 'nopk_t.json');
    fs.writeFileSync(fpNoPk, '<<<<<<< HEAD\n[{"v":"a"}]\n=======\n[{"v":"b"}]\n>>>>>>> r\n', 'utf8');
    const r2 = gh.healWorktreeFileIfConflicted(db, fpNoPk, 'nopk_t');
    expect(r2).toMatchObject({ healed: false, reason: 'no_pk' });
    db.close();
  });

  it('uses wiki_page_locks instead of guide_page_locks in RECONCILE_SKIP_TABLES', () => {
    expect(gh.RECONCILE_SKIP_TABLES.has('wiki_page_locks')).toBe(true);
    expect(gh.RECONCILE_SKIP_TABLES.has('guide_page_locks')).toBe(false);
  });
});

describe('REST request timeout, bypassLocal, and path containment', () => {
  it('uses a fresh AbortSignal on each retry attempt', async () => {
    const signals = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      signals.push(init.signal);
      if (signals.length === 1) return { ok: false, status: 503, headers: { get: () => null }, text: async () => 'busy' };
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ content: Buffer.from('ok').toString('base64') }),
      };
    }));

    const text = await gh.fetchGithubFile('schema.sql', { bypassLocal: true });
    expect(text).toBe('ok');
    expect(signals).toHaveLength(2);
    expect(signals[0]).not.toBe(signals[1]);
    expect(signals[1].aborted).toBe(false);
  });

  it('bypasses stale local files when requested, blocks traversal, and times out download_url', async () => {
    fs.writeFileSync(path.join(gh.LOCAL_STORE_DIR, 'stale.json'), 'LOCAL_STALE', 'utf8');
    const outsidePath = path.join(tmpDir, 'secret.txt');
    fs.writeFileSync(outsidePath, 'OUTSIDE_SECRET', 'utf8');

    const dlSignals = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (String(url).includes('api.github.com')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({ download_url: 'https://raw.example/file' }),
        };
      }
      dlSignals.push(init?.signal);
      return { ok: true, status: 200, text: async () => 'REMOTE_FRESH', arrayBuffer: async () => Buffer.from('BIN') };
    }));

    expect(await gh.fetchGithubFile('stale.json', { bypassLocal: true })).toBe('REMOTE_FRESH');
    expect(await gh.fetchGithubFile('../secret.txt')).toBe('REMOTE_FRESH');
    expect(await gh.fetchGithubBinary('img.bin')).toEqual(Buffer.from('BIN'));
    expect(dlSignals.length).toBeGreaterThanOrEqual(3);
    for (const sig of dlSignals) expect(sig).toBeDefined();
  });
});

describe('cluster peer secret and snapshot validation', () => {
  it('derives an HMAC from JWT_SECRET when CLUSTER_SYNC_SECRET is unset and disables redirects', async () => {
    process.env.JWT_SECRET = 'jwt-test-secret-0123456789abcdef0123456789';
    const derived = getClusterSecret();
    const expected = crypto.createHmac('sha256', process.env.JWT_SECRET)
      .update('moonstomper-cluster-sync-v1')
      .digest('hex');

    expect(derived).toBe(expected);
    expect(derived).not.toBe(process.env.JWT_SECRET);

    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchPeerDatabaseSnapshot('https://peer.example.com');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://peer.example.com/api/cluster/db-snapshot',
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({ 'x-cluster-secret': expected }),
      })
    );
  });

  it('rejects oversized, non-SQLite, and corrupt snapshots without replacing the target DB', async () => {
    const srcPath = path.join(tmpDir, 'src.db');
    const src = new Database(srcPath);
    src.exec('CREATE TABLE t (k TEXT PRIMARY KEY, v TEXT); INSERT INTO t VALUES (\'keep\', \'good\');');
    src.close();
    const targetPath = path.join(tmpDir, 'target.db');
    fs.copyFileSync(srcPath, targetPath);
    const walPath = targetPath + '-wal';
    fs.writeFileSync(walPath, 'keep-wal', 'utf8');

    const badPayload = zlib.gzipSync(Buffer.from('not a sqlite database at all'.repeat(10)));
    await expect(applyDbGzipBuffer(badPayload, targetPath)).rejects.toThrow(/bad header/i);
    expect(fs.existsSync(walPath)).toBe(true);

    const validGz = await createLocalDbGzipBuffer(srcPath);
    await expect(applyDbGzipBuffer(validGz, targetPath, { maxOutputBytes: 512 })).rejects.toThrow(/size limit|maxOutputLength/i);
    expect(fs.existsSync(walPath)).toBe(true);

    const headerOnly = Buffer.alloc(4096, 0xff);
    Buffer.from('SQLite format 3\0', 'ascii').copy(headerOnly, 0);
    await expect(applyDbGzipBuffer(zlib.gzipSync(headerOnly), targetPath)).rejects.toThrow();
    expect(fs.existsSync(walPath)).toBe(true);

    const leftovers = fs.readdirSync(tmpDir).filter((f) => f.includes('.p2p_tmp.'));
    expect(leftovers).toEqual([]);

    const check = new Database(targetPath);
    expect(check.prepare('SELECT v FROM t WHERE k = ?').get('keep').v).toBe('good');
    check.close();
  });
});

describe('turso sync handle and recent-failure status', () => {
  it('does not let registerSyncDbs overwrite an already registered memory handle', async () => {
    const proxied = {
      prepare: () => ({ get: () => ({ origin: 'proxied' }) }),
    };
    const raw = {
      prepare: () => ({ get: () => ({ origin: 'raw' }) }),
    };
    registerMemoryDb(proxied);
    registerSyncDbs(raw, null);
    expect(await memoryGet('SELECT 1')).toEqual({ origin: 'proxied' });
  });

  it('does not report success within 45s after a failed backup', async () => {
    const db = makeTempDb('CREATE TABLE s_tbl (id TEXT PRIMARY KEY); INSERT INTO s_tbl VALUES (\'1\');');
    registerMemoryDb(db);
    gitMock.push.mockRejectedValue(new Error('push boom'));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => 'err' })));

    const failed = await gh.saveAllGithubTables(db);
    expect(failed.success).toBe(false);

    // Pull fails so syncDatabases records an error instead of returning early as success.
    gitMock.fetch.mockRejectedValueOnce(new Error('still offline'));
    await syncDatabases();
    expect(getSyncStatus().memory.status).toBe('error');
    db.close();
  });
});

describe('crypto key validation, rate-guard window reset, and cached cluster status', () => {
  it('rejects non-hex 64-character keys and strips matching surrounding quotes', () => {
    process.env.ENCRYPTION_SECRET = 'z'.repeat(64);
    expect(isEncryptionConfigured()).toBe(false);
    expect(() => encryptApiKey('secret')).toThrow();

    process.env.SYNC_ENCRYPTION_KEY = 'z'.repeat(64);
    expect(() => encryptBuffer(Buffer.from('x'))).toThrow(/64-character hex/);

    const quoted = `"${'a'.repeat(64)}"`;
    process.env.ENCRYPTION_SECRET = quoted;
    expect(isEncryptionConfigured()).toBe(true);
    expect(decryptApiKey(encryptApiKey('val'))).toBe('val');

    process.env.SYNC_ENCRYPTION_KEY = `'${'b'.repeat(64)}'`;
    expect(decryptBuffer(encryptBuffer(Buffer.from('buf')))).toEqual(Buffer.from('buf'));
  });

  it('resets windowRequests after an hour while preserving totalRequests', async () => {
    let fakeNow = Date.now();
    const okFetch = async () => ({ ok: true, status: 200, headers: { get: () => null } });

    await githubFetchWithRetry(okFetch, 'https://api.github.com/a', {}, { nowImpl: () => fakeNow });
    expect(getGithubRateState(fakeNow).windowRequests).toBe(1);
    expect(getGithubRateState(fakeNow).totalRequests).toBe(1);

    fakeNow += 60 * 60 * 1000 + 1;
    expect(getGithubRateState(fakeNow).windowRequests).toBe(0);

    await githubFetchWithRetry(okFetch, 'https://api.github.com/b', {}, { nowImpl: () => fakeNow });
    const st = getGithubRateState(fakeNow);
    expect(st.windowRequests).toBe(1);
    expect(st.totalRequests).toBe(2);
  });

  it('getCachedStatus exposes depleting and selects a non-depleting alive primaryUrl', async () => {
    process.env.INSTANCES = 'n1:1:https://n1.example.com|n2:2:https://n2.example.com';
    process.env.INSTANCE_PRIORITY = '3';
    registry.resetClusterCache();
    registry.resetProbeCache();

    vi.stubGlobal('fetch', vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () => (String(url).includes('n1')
        ? { status: 'ok', isDepleting: true }
        : { status: 'ok', isDepleting: false }),
    })));

    await registry.getClusterStatus(true);
    const cached = registry.getCachedStatus();
    expect(cached.primaryUrl).toBe('https://n2.example.com');
    expect(cached.targets.find((t) => t.id === 'n1').depleting).toBe(true);
    expect(cached.targets.find((t) => t.id === 'n2').depleting).toBe(false);
  });
});
