import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import {
  parseTablePath,
  computeShardBucket,
  shardFileName,
  getGithubDbShardRows,
  syncTableToGithub,
  applyIncrementalGitDiff,
  resetExportGuardState,
  restoreFromGithubStructured,
  LOCAL_STORE_DIR,
} from './githubDbSync.js';

describe('githubDbSync — table sharding helpers', () => {
  it('maps single-file and shard repo paths back to the table name', () => {
    expect(parseTablePath('tables/foo.json')).toBe('foo');
    expect(parseTablePath('tables/foo/part-0003.json')).toBe('foo');
    expect(parseTablePath('tables/foo/part-10000.json')).toBe('foo');
    expect(parseTablePath('tables/user_notifications/part-0042.json')).toBe('user_notifications');
  });

  it('returns null for non-table paths', () => {
    expect(parseTablePath('tables/foo/part-3.json')).toBeNull();
    expect(parseTablePath('tables/foo/bar.json')).toBeNull();
    expect(parseTablePath('tables/foo/part-0003.json.tmp')).toBeNull();
    expect(parseTablePath('tables/foo.json.bak')).toBeNull();
    expect(parseTablePath('schema.sql')).toBeNull();
    expect(parseTablePath('')).toBeNull();
    expect(parseTablePath(null)).toBeNull();
    expect(parseTablePath(undefined)).toBeNull();
  });

  it('computes fixed rowid buckets via floor(rowid / shardSize)', () => {
    expect(computeShardBucket(0, 1000)).toBe(0);
    expect(computeShardBucket(999, 1000)).toBe(0);
    expect(computeShardBucket(1000, 1000)).toBe(1);
    expect(computeShardBucket(2500, 1000)).toBe(2);
    expect(computeShardBucket(1, 3)).toBe(0);
    expect(computeShardBucket(2, 3)).toBe(0);
    expect(computeShardBucket(3, 3)).toBe(1);
    expect(computeShardBucket(6, 3)).toBe(2);
    expect(computeShardBucket(5)).toBe(0);
    expect(computeShardBucket(2500, 0)).toBe(2);
    expect(computeShardBucket(-5, 1000)).toBe(0);
  });

  it('formats shard names with at least 4 zero-padded digits', () => {
    expect(shardFileName(0)).toBe('part-0000.json');
    expect(shardFileName(3)).toBe('part-0003.json');
    expect(shardFileName(42)).toBe('part-0042.json');
    expect(shardFileName(12345)).toBe('part-12345.json');
    expect(shardFileName(-1)).toBe('part-0000.json');
  });

  it('parses GITHUB_DB_SHARD_ROWS with safe positive-int fallback', () => {
    const prev = process.env.GITHUB_DB_SHARD_ROWS;
    try {
      delete process.env.GITHUB_DB_SHARD_ROWS;
      expect(getGithubDbShardRows()).toBe(1000);
      process.env.GITHUB_DB_SHARD_ROWS = 'abc';
      expect(getGithubDbShardRows()).toBe(1000);
      process.env.GITHUB_DB_SHARD_ROWS = '0';
      expect(getGithubDbShardRows()).toBe(1000);
      process.env.GITHUB_DB_SHARD_ROWS = '-50';
      expect(getGithubDbShardRows()).toBe(1000);
      process.env.GITHUB_DB_SHARD_ROWS = '250';
      expect(getGithubDbShardRows()).toBe(250);
    } finally {
      if (prev === undefined) delete process.env.GITHUB_DB_SHARD_ROWS;
      else process.env.GITHUB_DB_SHARD_ROWS = prev;
    }
  });
});

describe('githubDbSync — sharded export layout', () => {
  const prevShardRows = process.env.GITHUB_DB_SHARD_ROWS;
  const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
  const tableName = 'shard_items_test';
  const singlePath = path.join(tablesDir, `${tableName}.json`);
  const shardDir = path.join(tablesDir, tableName);

  function makeGit() {
    const added = [];
    return {
      added,
      git: {
        fetch: vi.fn().mockResolvedValue(null),
        reset: vi.fn().mockResolvedValue(null),
        add: vi.fn(async (paths) => { added.push(...(Array.isArray(paths) ? paths : [paths])); }),
        status: vi.fn().mockResolvedValue({ files: [{ path: 'stub' }] }),
        commit: vi.fn().mockResolvedValue(null),
        push: vi.fn().mockResolvedValue(null),
      },
    };
  }

  beforeEach(() => {
    process.env.GITHUB_DB_SHARD_ROWS = '3';
    resetExportGuardState();
    try { fs.rmSync(singlePath, { force: true }); } catch {}
    try { fs.rmSync(shardDir, { recursive: true, force: true }); } catch {}
  });

  afterEach(() => {
    try { fs.rmSync(singlePath, { force: true }); } catch {}
    try { fs.rmSync(shardDir, { recursive: true, force: true }); } catch {}
    if (prevShardRows === undefined) delete process.env.GITHUB_DB_SHARD_ROWS;
    else process.env.GITHUB_DB_SHARD_ROWS = prevShardRows;
  });

  it('shards large tables by rowid bucket, skips unchanged shards, and deletes old layout', async () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${tableName} (id INTEGER PRIMARY KEY, v TEXT)`);
    const insert = db.prepare(`INSERT INTO ${tableName} (id, v) VALUES (?, ?)`);
    for (let i = 1; i <= 5; i++) insert.run(i, `v${i}`);

    const { git, added } = makeGit();
    let res = await syncTableToGithub(tableName, db, { ensureRepo: async () => git });
    expect(res.success).toBe(true);
    expect(res.rows).toBe(5);
    expect(fs.existsSync(singlePath)).toBe(false);
    const part0 = JSON.parse(fs.readFileSync(path.join(shardDir, 'part-0000.json'), 'utf8'));
    const part1 = JSON.parse(fs.readFileSync(path.join(shardDir, 'part-0001.json'), 'utf8'));
    expect(part0.map(r => r.id)).toEqual([1, 2]);
    expect(part1.map(r => r.id)).toEqual([3, 4, 5]);

    added.length = 0;
    insert.run(6, 'v6');
    res = await syncTableToGithub(tableName, db, { ensureRepo: async () => git });
    expect(res.success).toBe(true);
    expect(res.rows).toBe(6);
    expect(fs.existsSync(path.join(shardDir, 'part-0002.json'))).toBe(true);
    // Byte-compare skip: only the new last shard is staged.
    expect(added).toEqual([`tables/${tableName}/part-0002.json`]);

    added.length = 0;
    db.prepare(`DELETE FROM ${tableName} WHERE id > 2`).run();
    res = await syncTableToGithub(tableName, db, { ensureRepo: async () => git });
    expect(res.success).toBe(true);
    expect(res.rows).toBe(2);
    expect(fs.existsSync(singlePath)).toBe(true);
    expect(fs.existsSync(path.join(shardDir, 'part-0000.json'))).toBe(false);
    const singleRows = JSON.parse(fs.readFileSync(singlePath, 'utf8'));
    expect(singleRows.map(r => r.id)).toEqual([1, 2]);
    expect(added).toContain(`tables/${tableName}.json`);
    expect(added).toContain(`tables/${tableName}/part-0000.json`);
    expect(added).toContain(`tables/${tableName}/part-0001.json`);
    expect(added).toContain(`tables/${tableName}/part-0002.json`);
    db.close();
  });

  it('orders WITHOUT ROWID tables by primary key and shards sequentially', async () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${tableName} (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID`);
    const insert = db.prepare(`INSERT INTO ${tableName} (k, v) VALUES (?, ?)`);
    for (const k of ['e', 'a', 'd', 'b', 'c']) insert.run(k, `v-${k}`);
    const { git } = makeGit();
    const res = await syncTableToGithub(tableName, db, { ensureRepo: async () => git });
    expect(res.success).toBe(true);
    expect(res.rows).toBe(5);
    const part0 = JSON.parse(fs.readFileSync(path.join(shardDir, 'part-0000.json'), 'utf8'));
    const part1 = JSON.parse(fs.readFileSync(path.join(shardDir, 'part-0001.json'), 'utf8'));
    expect(part0.map(r => r.k)).toEqual(['a', 'b', 'c']);
    expect(part1.map(r => r.k)).toEqual(['d', 'e']);
    db.close();
  });
});

describe('githubDbSync — incremental shard restore', () => {
  it('reloads the whole table from remaining shards and reconciles deletions', async () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE shard_diff (id INTEGER PRIMARY KEY, v TEXT)');
    const insert = db.prepare('INSERT INTO shard_diff (id, v) VALUES (?, ?)');
    for (let i = 1; i <= 5; i++) insert.run(i, `v${i}`);

    const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghdb-shard-diff-'));
    const dir = path.join(storeDir, 'tables', 'shard_diff');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'part-0000.json'), JSON.stringify([{ id: 1, v: 'v1' }, { id: 2, v: 'v2' }]), 'utf8');
    fs.writeFileSync(path.join(dir, 'part-0001.json'), JSON.stringify([{ id: 3, v: 'v3' }, { id: 4, v: 'v4' }, { id: 5, v: 'v5' }]), 'utf8');

    const mockGit = {
      diffSummary: vi.fn().mockResolvedValue({
        files: [{ file: 'tables/shard_diff/part-0001.json', changes: 1, insertions: 0, deletions: 1 }]
      })
    };

    // Simulate remote deletion of shard 1: reload from all current shards.
    fs.unlinkSync(path.join(dir, 'part-0001.json'));
    let res = await applyIncrementalGitDiff(mockGit, 'sha_a', 'sha_b', db, [], storeDir);
    expect(res.success).toBe(true);
    expect(res.tablesRestored).toBe(1);
    expect(db.prepare('SELECT id FROM shard_diff ORDER BY id').all().map(r => r.id)).toEqual([1, 2]);

    // Missing files must never wipe the local table.
    fs.unlinkSync(path.join(dir, 'part-0000.json'));
    mockGit.diffSummary.mockResolvedValue({
      files: [{ file: 'tables/shard_diff/part-0000.json', changes: 1, insertions: 0, deletions: 1 }]
    });
    res = await applyIncrementalGitDiff(mockGit, 'sha_b', 'sha_c', db, [], storeDir);
    expect(res.success).toBe(true);
    expect(db.prepare('SELECT id FROM shard_diff ORDER BY id').all().map(r => r.id)).toEqual([1, 2]);

    db.close();
    fs.rmSync(storeDir, { recursive: true, force: true });
  });
});

describe('githubDbSync — full restore with both layouts', () => {
  const schemaPath = path.join(LOCAL_STORE_DIR, 'schema.sql');
  const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
  const singlePath = path.join(tablesDir, 'restore_shard.json');
  const shardDir = path.join(tablesDir, 'restore_shard');

  afterEach(() => {
    resetExportGuardState();
    try { fs.rmSync(singlePath, { force: true }); } catch {}
    try { fs.rmSync(shardDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(schemaPath, { force: true }); } catch {}
  });

  it('prefers a non-empty shard dir over a leftover single file and keeps data when a shard is unparseable', async () => {
    fs.mkdirSync(shardDir, { recursive: true });
    fs.writeFileSync(schemaPath, 'CREATE TABLE restore_shard (id INTEGER PRIMARY KEY, v TEXT);', 'utf8');
    fs.writeFileSync(singlePath, JSON.stringify([{ id: 999, v: 'stale-single' }]), 'utf8');
    fs.writeFileSync(path.join(shardDir, 'part-0000.json'), JSON.stringify([{ id: 1, v: 'a' }]), 'utf8');
    fs.writeFileSync(path.join(shardDir, 'part-0001.json'), JSON.stringify([{ id: 2, v: 'b' }]), 'utf8');

    const db = new Database(':memory:');
    let res = await restoreFromGithubStructured(db, [], { ensureRepo: async () => {} });
    expect(res.success).toBe(true);
    expect(res.totalRows).toBe(2);
    expect(db.prepare('SELECT id FROM restore_shard ORDER BY id').all().map(r => r.id)).toEqual([1, 2]);

    // Corrupt one shard: restore must fail that table but never wipe existing rows.
    db.prepare('INSERT INTO restore_shard (id, v) VALUES (?, ?)').run(99, 'local');
    fs.writeFileSync(path.join(shardDir, 'part-0001.json'), 'not json', 'utf8');
    res = await restoreFromGithubStructured(db, [], { ensureRepo: async () => {} });
    expect(res.success).toBe(true);
    expect(res.partial).toBe(true);
    expect(res.failedTables.join(' ')).toContain('restore_shard');
    expect(db.prepare('SELECT id FROM restore_shard ORDER BY id').all().map(r => r.id)).toEqual([1, 2, 99]);
    db.close();
  });
});
