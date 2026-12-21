import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import {
  filesEqualStreaming,
  hashFileStreaming,
  syncTableToGithub,
} from './githubDbSync.js';

const __tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ghdb-mem-'));

describe('githubDbSync — bounded-memory file compare (2026-09-28 OOM)', () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.GITHUB_DB_REPO = 'owner/repo';
    process.env.GITHUB_DB_TOKEN = 'ghp_mock_token_12345';
    process.env.GITHUB_DB_BRANCH = 'main';
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('filesEqualStreaming: identical files are equal without full reads', () => {
    const a = path.join(__tmpRoot, 'a.json');
    const b = path.join(__tmpRoot, 'b.json');
    fs.writeFileSync(a, '[{"id":1},{"id":2}]');
    fs.writeFileSync(b, '[{"id":1},{"id":2}]');
    expect(filesEqualStreaming(a, b)).toBe(true);
  });

  it('filesEqualStreaming: same-size different content is detected (hash, not size)', () => {
    const a = path.join(__tmpRoot, 'c.json');
    const b = path.join(__tmpRoot, 'd.json');
    fs.writeFileSync(a, '[{"id":1}]');
    fs.writeFileSync(b, '[{"id":2}]');
    expect(filesEqualStreaming(a, b)).toBe(false);
  });

  it('filesEqualStreaming: different sizes and missing files report changed', () => {
    const a = path.join(__tmpRoot, 'e.json');
    fs.writeFileSync(a, '[1,2,3]');
    const missing = path.join(__tmpRoot, 'does-not-exist.json');
    expect(filesEqualStreaming(a, missing)).toBe(false);
    expect(filesEqualStreaming(missing, a)).toBe(false);
    const short = path.join(__tmpRoot, 'f.json');
    fs.writeFileSync(short, '[1]');
    expect(filesEqualStreaming(a, short)).toBe(false);
  });

  it('hashFileStreaming: stable across chunk boundaries (>1MB buffer)', () => {
    const big = path.join(__tmpRoot, 'big.json');
    const payload = 'x'.repeat(2.5 * 1024 * 1024);
    fs.writeFileSync(big, payload);
    const h1 = hashFileStreaming(big);
    const h2 = hashFileStreaming(big);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{40}$/);
    fs.writeFileSync(big, payload + 'y');
    expect(hashFileStreaming(big)).not.toBe(h1);
  });

  it('syncTableToGithub streams rows (no .all materialization) via git path', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: `u${i}`, v: i }));
    const mockDb = {
      prepare: vi.fn().mockReturnValue({
        iterate: function* () { yield* rows; },
        all: vi.fn(() => { throw new Error('.all() must not be called on the streaming path'); }),
      }),
    };
    const added = [];
    const gitMock = {
      fetch: vi.fn().mockResolvedValue(null),
      reset: vi.fn().mockResolvedValue(null),
      add: vi.fn(async (p) => { added.push(p); }),
      status: vi.fn().mockResolvedValue({ files: [{ path: 'tables/t.json' }] }),
      raw: vi.fn().mockResolvedValue(null),
      commit: vi.fn().mockResolvedValue(null),
      push: vi.fn().mockResolvedValue(null),
    };



    const storeTables = path.join(
      process.env.GITHUB_DB_LOCAL_DIR || path.resolve(__dirname, '.github_db_store'),
      'tables'
    );
    try { fs.rmSync(path.join(storeTables, 't.json'), { force: true }); } catch {}
    try { fs.rmSync(path.join(storeTables, 't.json.tmp'), { force: true }); } catch {}

    const res = await syncTableToGithub('t', mockDb, { ensureRepo: async () => gitMock });
    expect(res.success).toBe(true);
    expect(res.rows).toBe(50);
    expect(gitMock.push).toHaveBeenCalled();

    const written = JSON.parse(fs.readFileSync(path.join(storeTables, 't.json'), 'utf8'));
    expect(written).toHaveLength(50);
    expect(written[0]).toEqual({ id: 'u0', v: 0 });
  });

  it('syncTableToGithub falls back to REST with a single file read when git fails', async () => {
    const rows = [{ id: 'a' }, { id: 'b' }];
    const mockDb = {
      prepare: vi.fn().mockReturnValue({
        iterate: function* () { yield* rows; },
        all: vi.fn(() => { throw new Error('.all() must not be called on the streaming path'); }),
      }),
    };
    const jsonRes = (data, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => data,
      text: async () => JSON.stringify(data)
    });
    global.fetch = vi.fn(async (url, opts = {}) => {
      const method = opts.method || 'GET';
      if (url.includes('/git/ref/heads/')) return jsonRes({ object: { sha: 'parent' } });
      if (url.includes('/git/trees/') && method === 'GET') return jsonRes({ tree: [] });
      if (url.includes('/git/blobs') && method === 'POST') return jsonRes({ sha: 'blob_sha' });
      if (url.endsWith('/git/trees') && method === 'POST') return jsonRes({ sha: 'tree_sha' });
      if (url.includes('/git/commits') && method === 'POST') return jsonRes({ sha: 'new_commit' });
      if (url.includes('/git/refs/heads/') && method === 'PATCH') return jsonRes({});
      throw new Error(`unexpected fetch ${method} ${url}`);
    });

    const res = await syncTableToGithub('t2', mockDb, { ensureRepo: async () => { throw new Error('no git'); } });
    expect(res.success).toBe(true);
    expect(res.rows).toBe(2);
  });
});
