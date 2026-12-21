import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import Database from 'libsql';

vi.mock('simple-git', () => {
  const git = {
    clone: async () => ({}),
    init: async () => ({}),
    addRemote: async () => ({}),
    checkoutLocalBranch: async () => ({}),
    remote: async () => ({}),
    fetch: async () => ({}),
    checkout: async () => ({}),
    pull: async () => ({}),
    addConfig: async () => ({}),
    reset: async () => ({}),
    add: async () => { throw new Error('git unavailable in test'); },
    status: async () => ({ files: [] }),
    commit: async () => ({}),
    push: async () => ({}),
    revparse: async () => 'testsha',
    diffSummary: async () => ({ files: [] }),
    raw: async () => ({}),
  };
  return { default: () => git, simpleGit: () => git };
});

import {
  syncTableToGithub,
  pushTablesToGithub,
  saveAllGithubTables,
  restoreFromGithubStructured,
  resetExportGuardState,
  LOCAL_STORE_DIR,
} from './githubDbSync.js';

const jsonRes = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
  text: async () => (typeof data === 'string' ? data : JSON.stringify(data)),
});

const tablesDir = path.join(LOCAL_STORE_DIR, 'tables');
const cleanupTable = (table) => {
  try { fs.rmSync(path.join(tablesDir, `${table}.json`), { force: true }); } catch {}
  try { fs.rmSync(path.join(tablesDir, table), { recursive: true, force: true }); } catch {}
};

describe('githubDbSync — REST fallback hardening regressions', () => {
  const prevShardRows = process.env.GITHUB_DB_SHARD_ROWS;

  beforeEach(() => {
    process.env.GITHUB_DB_REPO = 'owner/repo';
    process.env.GITHUB_DB_TOKEN = 'ghp_mock_token_12345';
    process.env.GITHUB_DB_BRANCH = 'main';
    resetExportGuardState();
    try { fs.rmSync(path.join(LOCAL_STORE_DIR, '.sync_lock'), { force: true }); } catch {}
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (prevShardRows === undefined) delete process.env.GITHUB_DB_SHARD_ROWS;
    else process.env.GITHUB_DB_SHARD_ROWS = prevShardRows;
    try { fs.rmSync(path.join(LOCAL_STORE_DIR, '.sync_lock'), { force: true }); } catch {}
  });

  it('F3: deletes stale remote shard files when a table shrinks to single layout via REST fallback', async () => {
    const table = 'f3_shrink_rest';
    process.env.GITHUB_DB_SHARD_ROWS = '3';
    cleanupTable(table);
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, v TEXT)`);
    db.prepare(`INSERT INTO ${table} (id, v) VALUES (?, ?)`).run(1, 'a');
    db.prepare(`INSERT INTO ${table} (id, v) VALUES (?, ?)`).run(2, 'b');

    const postedTrees = [];
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (url.includes('/git/ref/heads/')) return jsonRes({ object: { sha: 'parent' } });
      if (url.includes('/git/trees/') && method === 'GET') {
        return jsonRes({
          tree: [
            { path: `tables/${table}/part-0000.json`, type: 'blob', sha: 'old0' },
            { path: `tables/${table}/part-0001.json`, type: 'blob', sha: 'old1' },
          ],
        });
      }
      if (url.includes('/git/blobs') && method === 'POST') return jsonRes({ sha: 'newblob' });
      if (url.endsWith('/git/trees') && method === 'POST') {
        postedTrees.push(JSON.parse(opts.body));
        return jsonRes({ sha: 'newtree' });
      }
      if (url.includes('/git/commits') && method === 'POST') return jsonRes({ sha: 'newcommit' });
      if (url.includes('/git/refs/heads/') && method === 'PATCH') return jsonRes({});
      throw new Error(`unexpected fetch ${method} ${url}`);
    }));

    const failingGit = {
      fetch: async () => ({}),
      reset: async () => ({}),
      add: async () => { throw new Error('git broken'); },
      status: async () => ({ files: [] }),
      commit: async () => ({}),
      push: async () => ({}),
    };
    const res = await syncTableToGithub(table, db, { ensureRepo: async () => failingGit });
    db.close();
    cleanupTable(table);

    expect(res.success).toBe(true);
    expect(postedTrees).toHaveLength(1);
    expect(postedTrees[0].tree).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: `tables/${table}.json`, sha: 'newblob' }),
      expect.objectContaining({ path: `tables/${table}/part-0000.json`, sha: null }),
      expect.objectContaining({ path: `tables/${table}/part-0001.json`, sha: null }),
    ]));
  });

  it('F4: pushTablesToGithub REST fallback guards an emptied table against a non-empty remote tree', async () => {
    const table = 'f4_push_emptied';
    cleanupTable(table);
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, v TEXT)`);

    const postedTrees = [];
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (url.includes('/git/ref/heads/')) return jsonRes({ object: { sha: 'parent' } });
      if (url.includes('/git/trees/') && method === 'GET') {
        return jsonRes({ tree: [{ path: `tables/${table}.json`, type: 'blob', sha: 'remoteSha' }] });
      }
      if (url.includes('/git/blobs') && method === 'POST') return jsonRes({ sha: 'newblob' });
      if (url.endsWith('/git/trees') && method === 'POST') {
        postedTrees.push(JSON.parse(opts.body));
        return jsonRes({ sha: 'newtree' });
      }
      if (url.includes('/git/commits') && method === 'POST') return jsonRes({ sha: 'newcommit' });
      if (url.includes('/git/refs/heads/') && method === 'PATCH') return jsonRes({});
      throw new Error(`unexpected fetch ${method} ${url}`);
    }));

    const res = await pushTablesToGithub([table], db);
    db.close();
    cleanupTable(table);

    expect(res.results).toHaveLength(1);
    expect(res.results[0]).toMatchObject({ table, success: false, guarded: true, code: 'emptied' });
    expect(postedTrees).toHaveLength(0);
  });

  it('F4: saveAllGithubTables REST fallback guards an emptied table against a non-empty remote tree', async () => {
    const table = 'f4_saveall_emptied';
    cleanupTable(table);
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, v TEXT)`);

    const postedTrees = [];
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (url.includes('/git/ref/heads/')) return jsonRes({ object: { sha: 'parent' } });
      if (url.includes('/git/trees/') && method === 'GET') {
        return jsonRes({ tree: [{ path: `tables/${table}.json`, type: 'blob', sha: 'remoteSha' }] });
      }
      if (url.includes('/git/blobs') && method === 'POST') return jsonRes({ sha: 'newblob' });
      if (url.endsWith('/git/trees') && method === 'POST') {
        postedTrees.push(JSON.parse(opts.body));
        return jsonRes({ sha: 'newtree' });
      }
      if (url.includes('/git/commits') && method === 'POST') return jsonRes({ sha: 'newcommit' });
      if (url.includes('/git/refs/heads/') && method === 'PATCH') return jsonRes({});
      throw new Error(`unexpected fetch ${method} ${url}`);
    }));

    const res = await saveAllGithubTables(db);
    db.close();
    cleanupTable(table);

    expect(res.success).toBe(false);
    expect(res.reason).toBe('export_guard');
    expect(res.guardedTables).toEqual(expect.arrayContaining([
      expect.objectContaining({ table, code: 'emptied' }),
    ]));
    const postedPaths = postedTrees.flatMap((body) => (body.tree || []).map((item) => item.path));
    expect(postedPaths.some((p) => p.includes(table))).toBe(false);
  });

  it('F6: cleans .restore.tmp files when a REST shard download fails', async () => {
    const table = 'f6_restore_fail';
    const schemaSql = `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, v TEXT);`;
    const b64 = (s) => Buffer.from(s).toString('base64');
    const tempPrefix = `tables_${table}_part-0000_json.`;
    const removeLeakedTemps = () => {
      for (const f of fs.readdirSync(LOCAL_STORE_DIR)) {
        if (f.startsWith(tempPrefix) || (f.includes(table) && f.endsWith('.restore.tmp'))) {
          try { fs.rmSync(path.join(LOCAL_STORE_DIR, f), { force: true }); } catch {}
        }
      }
    };
    removeLeakedTemps();

    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.includes('contents/schema.sql')) return jsonRes({ content: b64(schemaSql) });
      if (url.includes('/contents/tables?ref=')) return jsonRes([{ name: table, type: 'dir' }]);
      if (url.includes(`/contents/tables/${table}?ref=`)) {
        return jsonRes([{ name: 'part-0000.json', type: 'file' }, { name: 'part-0001.json', type: 'file' }]);
      }
      if (url.includes(`/contents/tables/${table}/part-0000.json`)) {
        return jsonRes({ content: b64(JSON.stringify([{ id: 1, v: 'a' }])) });
      }
      if (url.includes(`/contents/tables/${table}/part-0001.json`)) return jsonRes({ message: 'forced failure' }, 500);
      throw new Error(`unexpected fetch ${url}`);
    }));

    const db = new Database(':memory:');
    const res = await restoreFromGithubStructured(db, [], { ensureRepo: async () => { throw new Error('no git cache'); } });
    db.close();

    const leftover = fs.readdirSync(LOCAL_STORE_DIR).filter((f) => f.startsWith(tempPrefix) && f.endsWith('.restore.tmp'));
    removeLeakedTemps();

    expect(res.partial).toBe(true);
    expect(res.failedTables.join(' ')).toContain(table);
    expect(leftover).toEqual([]);
  });
});
