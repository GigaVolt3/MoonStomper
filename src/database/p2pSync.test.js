import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'libsql';
import {
  createLocalDbGzipBuffer,
  applyDbGzipBuffer,
  getClusterSecret,
  fetchPeerDatabaseSnapshot,
  streamLocalDbGzip
} from './p2pSync.js';
import { Writable } from 'stream';

describe('p2pSync — Cross-Render Peer-to-Peer Database Snapshot Sync', () => {


  let dir;
  let testDbPath;
  let targetDbPath;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2p-sync-'));
    testDbPath = path.join(dir, 'test_memory.db');
    targetDbPath = path.join(dir, 'test_target.db');
    const db = new Database(testDbPath);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT)');
    db.prepare('INSERT INTO kv (k, v) VALUES (?, ?)').run('row', 'mock-database-content-bytes');
    db.close();
  });

  afterEach(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  });

  it('compresses local database into a valid gzip buffer', async () => {
    const buffer = await createLocalDbGzipBuffer(testDbPath);
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it('decompresses and applies database snapshot cleanly to disk', async () => {
    const buffer = await createLocalDbGzipBuffer(testDbPath);
    await applyDbGzipBuffer(buffer, targetDbPath);

    expect(fs.existsSync(targetDbPath)).toBe(true);
    const restored = new Database(targetDbPath);
    try {
      expect(restored.prepare('SELECT v FROM kv WHERE k = ?').get('row').v)
        .toBe('mock-database-content-bytes');
    } finally {
      restored.close();
    }
  });

  it('fetchPeerDatabaseSnapshot fetches and returns binary buffer from peer', async () => {
    const mockGzip = await createLocalDbGzipBuffer(testDbPath);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: async () => mockGzip.buffer
    });
    global.fetch = fetchMock;


    const prevSecret = process.env.CLUSTER_SYNC_SECRET;
    process.env.CLUSTER_SYNC_SECRET = 'test-cluster-secret';
    const expectedSecret = getClusterSecret();
    let resultBuffer;
    try {
      resultBuffer = await fetchPeerDatabaseSnapshot('https://moonstomper.onrender.com');
    } finally {
      if (prevSecret === undefined) delete process.env.CLUSTER_SYNC_SECRET;
      else process.env.CLUSTER_SYNC_SECRET = prevSecret;
    }
    expect(resultBuffer).toBeDefined();
    expect(Buffer.isBuffer(resultBuffer)).toBe(true);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://moonstomper.onrender.com/api/cluster/db-snapshot',
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-cluster-secret': expectedSecret
        })
      })
    );
  });

  it('fetchPeerDatabaseSnapshot fails closed without a configured secret', async () => {
    const prevCluster = process.env.CLUSTER_SYNC_SECRET;
    const prevJwt = process.env.JWT_SECRET;
    delete process.env.CLUSTER_SYNC_SECRET;
    delete process.env.JWT_SECRET;
    const failClosedFetchMock = vi.fn();
    global.fetch = failClosedFetchMock;
    try {
      expect(getClusterSecret()).toBe('');
      const result = await fetchPeerDatabaseSnapshot('https://moonstomper.onrender.com');
      expect(result).toBeNull();
      expect(failClosedFetchMock).not.toHaveBeenCalled();
    } finally {
      if (prevCluster !== undefined) process.env.CLUSTER_SYNC_SECRET = prevCluster;
      if (prevJwt !== undefined) process.env.JWT_SECRET = prevJwt;
    }
  });

  it('streams a gzipped snapshot and rejects a concurrent stream (single-flight)', async () => {
    const slow = new Writable({
      write(_chunk, _enc, cb) { setTimeout(cb, 5); }
    });
    const p1 = streamLocalDbGzip(testDbPath, slow);
    const p2 = streamLocalDbGzip(testDbPath, new Writable({ write(_c, _e, cb) { cb(); } }));
    await expect(p2).rejects.toMatchObject({ code: 'SNAPSHOT_IN_FLIGHT' });
    await p1;
  });

  it('shares one in-flight snapshot build for concurrent buffer requests', async () => {
    const [a, b] = await Promise.all([
      createLocalDbGzipBuffer(testDbPath),
      createLocalDbGzipBuffer(testDbPath)
    ]);
    expect(Buffer.isBuffer(a)).toBe(true);
    expect(a.equals(b)).toBe(true);
    const target = path.join(dir, 'concurrent_target.db');
    await applyDbGzipBuffer(a, target);
    const db = new Database(target);
    expect(db.prepare('SELECT v FROM kv WHERE k = ?').get('row').v).toBe('mock-database-content-bytes');
    db.close();
  });
});
