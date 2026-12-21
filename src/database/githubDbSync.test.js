import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getGithubDbConfig,
  isGithubDbConfigured,
  commitGithubTree,
  syncTableToGithub,
  restoreFromGithubStructured
} from './githubDbSync.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);




const LOCAL_STORE_DIR = process.env.GITHUB_DB_LOCAL_DIR
  ? path.resolve(process.env.GITHUB_DB_LOCAL_DIR)
  : path.resolve(__dirname, '.github_db_store');

describe('githubDbSync — Structured GitHub Repository Database Engine', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.GITHUB_DB_REPO = 'sujoykar0308-sys/MoonStomper-Database';
    process.env.GITHUB_DB_TOKEN = 'ghp_mock_token_12345';
    process.env.GITHUB_DB_BRANCH = 'main';



    if (process.env.GITHUB_DB_LOCAL_DIR && fs.existsSync(LOCAL_STORE_DIR)) {
      try {
        fs.rmSync(LOCAL_STORE_DIR, { recursive: true, force: true });
      } catch {}
    }
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('correctly parses repo, token, and branch config', () => {
    const config = getGithubDbConfig();
    expect(config.repo).toBe('sujoykar0308-sys/MoonStomper-Database');
    expect(config.token).toBe('ghp_mock_token_12345');
    expect(config.branch).toBe('main');
    expect(isGithubDbConfigured()).toBe(true);
  });

  it('commits files atomically via Git Tree API', async () => {

    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ object: { sha: 'parent_commit_sha_123' } })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ sha: 'blob_sha_1' })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ sha: 'blob_sha_2' })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ sha: 'tree_sha_456' })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ sha: 'new_commit_sha_789' })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ object: { sha: 'new_commit_sha_789' } })
      });
    global.fetch = fetchMock;

    const files = [
      { path: 'schema.sql', content: 'CREATE TABLE test (id INT);' },
      { path: 'tables/test.json', content: JSON.stringify([{ id: 1 }, { id: 2 }]) }
    ];

    const res = await commitGithubTree(files, 'test atomic commit');
    expect(res.success).toBe(true);
    expect(res.sha).toBe('new_commit_sha_789');
  });

  it('syncs a single table to GitHub JSON file via REST fallback', async () => {
    const jsonRes = (data, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => data,
      text: async () => JSON.stringify(data)
    });
    const fetchMock = vi.fn(async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (url.includes('/git/ref/heads/')) return jsonRes({ object: { sha: 'parent_sha_123' } });
      if (url.includes('/git/trees/') && method === 'GET') return jsonRes({ tree: [] });
      if (url.includes('/git/blobs') && method === 'POST') return jsonRes({ sha: 'blob_sha_1' });
      if (url.endsWith('/git/trees') && method === 'POST') return jsonRes({ sha: 'tree_sha_1' });
      if (url.includes('/git/commits') && method === 'POST') return jsonRes({ sha: 'new_sha_456' });
      if (url.includes('/git/refs/heads/') && method === 'PATCH') return jsonRes({});
      throw new Error(`unexpected fetch ${method} ${url}`);
    });
    global.fetch = fetchMock;

    const mockDb = {
      prepare: vi.fn().mockReturnValue({
        iterate: function* () { yield { user_id: '123', name: 'Player1' }; },
        all: vi.fn().mockReturnValue([{ user_id: '123', name: 'Player1' }])
      })
    };

    const res = await syncTableToGithub('profiles', mockDb, { ensureRepo: async () => { throw new Error('no git cache in test'); } });
    expect(res.success).toBe(true);
    expect(res.table).toBe('profiles');
    expect(res.rows).toBe(1);
  }, 10000);

  it('restores structured tables into SQLite database via REST fallback', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ content: Buffer.from('CREATE TABLE profiles (id TEXT);').toString('base64') })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ([{ name: 'profiles.json' }])
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ content: Buffer.from(JSON.stringify([{ id: 'player_1' }])).toString('base64') })
      });
    global.fetch = fetchMock;

    const mockDb = {
      exec: vi.fn(),
      transaction: vi.fn(cb => () => cb()),
      prepare: vi.fn().mockReturnValue({
        run: vi.fn()
      })
    };

    const res = await restoreFromGithubStructured(mockDb, [], { ensureRepo: async () => { throw new Error('no git cache in test'); } });
    expect(res.success).toBe(true);
    expect(res.tablesRestored).toBe(1);
    expect(res.totalRows).toBe(1);
  });

  it('prepares once per table, not once per row (2026-09-28 OOM: 35k prepares)', async () => {
    const b64 = (s) => Buffer.from(s).toString('base64');
    const rows = Array.from({ length: 25 }, (_, i) => ({ id: `u${i}`, v: i }));
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64('CREATE TABLE t (id TEXT);') }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ([{ name: 't.json' }]) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64(JSON.stringify(rows)) }) });

    const prepareMock = vi.fn().mockReturnValue({ run: vi.fn() });
    const mockDb = { exec: vi.fn(), transaction: vi.fn((cb) => () => cb()), prepare: prepareMock };

    const res = await restoreFromGithubStructured(mockDb, [], { ensureRepo: async () => { throw new Error('no git cache in test'); } });
    expect(res.success).toBe(true);
    expect(res.totalRows).toBe(25);



    const insertPreps = prepareMock.mock.calls.filter((c) => String(c[0]).includes('INSERT OR REPLACE INTO "t"'));
    expect(insertPreps).toHaveLength(1);
    // +1: one PRAGMA table_info per table to add columns a stale schema lacks.
    expect(prepareMock.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('reports partial (not full success) when a table is missing (user_presence 2026-09-28)', async () => {
    const b64 = (s) => Buffer.from(s).toString('base64');
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64('CREATE TABLE ok_table (id TEXT);') }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ([{ name: 'ok_table.json' }, { name: 'user_presence.json' }]) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64(JSON.stringify([{ id: 'a' }])) }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64(JSON.stringify([{ user_id: 'u1', status: 'online', updated_at: 1 }])) }) });

    const mockDb = {
      exec: vi.fn(),
      transaction: vi.fn((cb) => () => cb()),
      prepare: vi.fn((sql) => {
        if (sql.includes('"user_presence"')) throw new Error('no such table: user_presence');
        return { run: vi.fn() };
      })
    };

    const res = await restoreFromGithubStructured(mockDb, [], { ensureRepo: async () => { throw new Error('no git cache in test'); } });

    expect(res.success).toBe(true);
    expect(res.partial).toBe(true);
    expect(res.tablesRestored).toBe(1);
    expect(res.failedTables.join(' ')).toContain('user_presence');
  });

  it('records (not swallows) non-already-exists DDL errors in statement fallback', async () => {
    const b64 = (s) => Buffer.from(s).toString('base64');
    const schemaSql = 'CREATE TABLE ok_table (id TEXT);\n\nCREATE TABLE broken (id TEXT REFERENCES nope(id));';
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64(schemaSql) }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ([{ name: 'ok_table.json' }]) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ content: b64(JSON.stringify([{ id: 'a' }])) }) });

    const mockDb = {
      exec: vi.fn((sql) => {
        if (sql === schemaSql) throw new Error('near "(": syntax-adjacent failure');
        if (sql.includes('broken')) throw new Error('no such table: main.nope');
      }),
      transaction: vi.fn((cb) => () => cb()),
      prepare: vi.fn().mockReturnValue({ run: vi.fn() })
    };

    const res = await restoreFromGithubStructured(mockDb, [], { ensureRepo: async () => { throw new Error('no git cache in test'); } });
    expect(res.success).toBe(true);
    expect(res.partial).toBe(true);
    expect(res.failedTables.join(' ')).toContain('broken');

    expect(res.tablesRestored).toBe(1);
  });

  it('restores into an existing database without failing on already-present tables', async () => {


    const schemaSql = 'CREATE TABLE profiles (id TEXT);\n\nCREATE TABLE guild_config (id TEXT);';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ content: Buffer.from(schemaSql).toString('base64') })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ([{ name: 'profiles.json' }])
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ content: Buffer.from(JSON.stringify([{ id: 'player_1' }])).toString('base64') })
      });
    global.fetch = fetchMock;

    const execCalls = [];
    const mockDb = {
      exec: vi.fn(sql => {
        execCalls.push(sql);
        if (execCalls.length === 1) throw new Error('table profiles already exists');
      }),
      transaction: vi.fn(cb => () => cb()),
      prepare: vi.fn().mockReturnValue({ run: vi.fn() })
    };

    const res = await restoreFromGithubStructured(mockDb, [], { ensureRepo: async () => { throw new Error('no git cache in test'); } });
    expect(res.success).toBe(true);
    expect(res.tablesRestored).toBe(1);

    expect(execCalls.length).toBeGreaterThanOrEqual(3);
  });
});
