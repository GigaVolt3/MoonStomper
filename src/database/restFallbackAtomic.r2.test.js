import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-restbatch-'));
process.env.GITHUB_DB_LOCAL_DIR = path.join(tmpDir, 'store');
process.env.GITHUB_DB_REPO = 'owner/repo';
process.env.GITHUB_DB_TOKEN = 'ghp_test_token';
process.env.GITHUB_DB_BRANCH = 'main';
process.env.MOONSTOMPER_BETA_CHAT_DB = path.join(tmpDir, 'beta.db');
process.env.GHDB_REST_BATCH = '1';

const gitMock = vi.hoisted(() => ({
  clone: async () => ({}),
  fetch: async () => ({}),
  reset: async () => ({}),
  add: async () => { throw new Error('git add broken -> REST fallback'); },
  status: async () => ({ files: [], staged: [] }),
  commit: async () => ({}),
  push: async () => ({}),
  revparse: async () => 'sha',
  remote: async () => ({}),
  addConfig: async () => ({}),
}));
vi.mock('simple-git', () => ({ simpleGit: () => gitMock, default: () => gitMock }));

const gh = await import('./githubDbSync.js');

function jsonRes(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => data, text: async () => JSON.stringify(data) };
}

const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; delete process.env.GITHUB_DB_SHARD_ROWS; });

describe('SYNC-34 REST fallback keeps one table in one commit and updates baseline counts', () => {
  it('commits all shards of a table together even when GHDB_REST_BATCH=1', async () => {
    process.env.GITHUB_DB_SHARD_ROWS = '1';
    const table = 'r2_rest_atomic';
    try { fs.rmSync(path.join(gh.LOCAL_STORE_DIR, 'tables', table), { recursive: true, force: true }); } catch {}
    try { fs.mkdirSync(path.join(gh.LOCAL_STORE_DIR, '.git'), { recursive: true }); } catch {}
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY, v TEXT)`);
    db.prepare(`INSERT INTO ${table} (id, v) VALUES (?, ?)`).run(1, 'a');
    db.prepare(`INSERT INTO ${table} (id, v) VALUES (?, ?)`).run(2, 'b');

    const postedTrees = [];
    globalThis.fetch = vi.fn(async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (url.includes('/git/ref/heads/')) return jsonRes({ object: { sha: 'parent' } });
      if (url.includes('/git/trees/') && method === 'GET') return jsonRes({ tree: [] });
      if (url.includes('/git/blobs') && method === 'POST') return jsonRes({ sha: 'blobsha' });
      if (url.endsWith('/git/trees') && method === 'POST') {
        postedTrees.push(JSON.parse(opts.body));
        return jsonRes({ sha: 'newtree' });
      }
      if (url.includes('/git/commits') && method === 'POST') return jsonRes({ sha: 'newcommit' });
      if (url.includes('/git/refs/heads/') && method === 'PATCH') return jsonRes({});
      throw new Error(`unexpected fetch ${method} ${url}`);
    });

    const res = await gh.pushTablesToGithub([table], db);
    db.close();
    try { fs.rmSync(path.join(gh.LOCAL_STORE_DIR, 'tables', table), { recursive: true, force: true }); } catch {}

    expect(res.success).toBe(true);
    expect(postedTrees).toHaveLength(1);
    const paths = postedTrees[0].tree.map(i => i.path);
    expect(paths.filter(p => p.startsWith(`tables/${table}/`))).toHaveLength(2);
    expect(gh.getLastExportRowCount(table)).toBe(2);
  });
});
