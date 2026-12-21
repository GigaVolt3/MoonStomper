import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import Database from 'libsql';

const mockState = vi.hoisted(() => ({ failSimpleGit: false }));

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
  const makeGit = () => {
    if (mockState.failSimpleGit) throw new Error('git unavailable in test');
    return git;
  };
  return { default: makeGit, simpleGit: makeGit };
});

import {
  pushTablesToGithub,
  saveAllGithubTables,
  flushDirtyTables,
  markTableDirty,
  getDirtyTables,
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

describe('githubDbSync — REST fallback guards and dirty tracking', () => {
  beforeEach(() => {
    process.env.GITHUB_DB_REPO = 'owner/repo';
    process.env.GITHUB_DB_TOKEN = 'ghp_mock_token_12345';
    process.env.GITHUB_DB_BRANCH = 'main';
    mockState.failSimpleGit = false;
    resetExportGuardState();
    try { fs.rmSync(path.join(LOCAL_STORE_DIR, '.sync_lock'), { force: true }); } catch {}
  });

  afterEach(() => {
    mockState.failSimpleGit = false;
    vi.unstubAllGlobals();
    try { fs.rmSync(path.join(LOCAL_STORE_DIR, '.sync_lock'), { force: true }); } catch {}
  });

  it('C: saveAllGithubTables REST fallback refuses an empty local DB without writing', async () => {
    const db = new Database(':memory:');
    mockState.failSimpleGit = true;
    const fetchMock = vi.fn(async () => {
      throw new Error('REST must not be called for an empty local database');
    });
    vi.stubGlobal('fetch', fetchMock);

    let res;
    try {
      res = await saveAllGithubTables(db);
    } finally {
      db.close();
    }

    expect(res).toEqual({ success: false, reason: 'empty_db' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('B: saveAllGithubTables REST fallback aborts when the remote tree cannot be fetched', async () => {
    const table = 'reg_b_saveall_tree_fail';
    cleanupTable(table);
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, v TEXT)`);
    db.prepare(`INSERT INTO ${table} (id, v) VALUES (?, ?)`).run(1, 'a');

    const writes = [];
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (method !== 'GET') writes.push(`${method} ${url}`);
      if (url.includes('/git/ref/heads/')) return jsonRes({ object: { sha: 'parent' } });
      if (url.includes('/git/trees/') && method === 'GET') {
        return jsonRes({ message: 'tree unavailable' }, 404);
      }
      throw new Error(`unexpected fetch ${method} ${url}`);
    }));

    let res;
    try {
      res = await saveAllGithubTables(db);
    } finally {
      db.close();
      cleanupTable(table);
    }

    expect(res.success).toBe(false);
    expect(writes).toEqual([]);
  });

  it('D: partial flush failure only keeps actually failed tables dirty', async () => {
    const allSuccess = async (tables) => ({
      success: true,
      results: tables.map((table) => ({ table, success: true })),
    });
    try {
      await flushDirtyTables({ pushTablesToGithub: allSuccess });
      markTableDirty('reg_d_ok');
      markTableDirty('reg_d_fail');

      let pushCalls = 0;
      const results = await flushDirtyTables({
        pushTablesToGithub: async (tables) => {
          pushCalls++;
          return {
            success: false,
            committed: true,
            results: tables.map((table) => (
              table === 'reg_d_fail'
                ? { table, success: false, error: 'simulated failure' }
                : { table, success: true }
            )),
          };
        },
      });

      expect(pushCalls).toBe(1);
      expect(Array.isArray(results)).toBe(true);
      expect(getDirtyTables()).toContain('reg_d_fail');
      expect(getDirtyTables()).not.toContain('reg_d_ok');
    } finally {
      await flushDirtyTables({ pushTablesToGithub: allSuccess });
    }
  });

  it('B: pushTablesToGithub REST fallback aborts when the remote tree cannot be fetched', async () => {
    const table = 'reg_b_push_tree_fail';
    cleanupTable(table);
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, v TEXT)`);
    db.prepare(`INSERT INTO ${table} (id, v) VALUES (?, ?)`).run(1, 'a');

    const writes = [];
    vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (method !== 'GET') writes.push(`${method} ${url}`);
      if (url.includes('/git/ref/heads/')) return jsonRes({ object: { sha: 'parent' } });
      if (url.includes('/git/trees/') && method === 'GET') {
        return jsonRes({ message: 'tree unavailable' }, 404);
      }
      throw new Error(`unexpected fetch ${method} ${url}`);
    }));

    let res;
    try {
      res = await pushTablesToGithub([table], db);
    } finally {
      db.close();
      cleanupTable(table);
    }

    expect(res.success).toBe(false);
    expect(writes).toEqual([]);
  });
});
