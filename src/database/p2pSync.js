import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { Transform, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import Database from 'libsql';
import { getClusterStatus, getSelf } from '../utils/instanceRegistry.js';
import { RENDER_ACCOUNTS, OTHER_NODES } from '../utils/renderLifecycleManager.js';
import { getClusterSecret } from '../utils/clusterHosts.js';

export { getClusterSecret };

const MAX_P2P_DB_BYTES = Math.max(1024, parseInt(process.env.P2P_MAX_DB_BYTES || String(256 * 1024 * 1024), 10) || (256 * 1024 * 1024));
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');
const SQLITE_MIN_HEADER_BYTES = 100;

let _snapshotGzipPromise = null;
let _snapshotServeInFlight = false;

async function createSnapshotFile(dbPath) {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database file not found: ${dbPath}`);
  }
  const tmpPath = `${dbPath}.snapshot.${process.pid}.${Date.now()}.db`;
  let snapshotDb = null;
  try {
    snapshotDb = new Database(dbPath, { timeout: 5000 });
    try { snapshotDb.pragma('busy_timeout = 5000'); } catch {}
    try { snapshotDb.pragma('cache_size = -2048'); } catch {}
    try { snapshotDb.pragma('temp_store = FILE'); } catch {}
    try { snapshotDb.pragma('journal_size_limit = 0'); } catch {}

    if (!fs.existsSync(dbPath + '-info')) {
      try { snapshotDb.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
    }
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    snapshotDb.exec(`VACUUM INTO '${tmpPath.replace(/'/g, "''")}'`);
    return tmpPath;
  } catch (err) {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw err;
  } finally {
    try { snapshotDb?.close(); } catch {}
  }
}

export async function createLocalDbGzipBuffer(dbPath) {
  if (_snapshotGzipPromise) return _snapshotGzipPromise;
  const build = (async () => {
    const tmpPath = await createSnapshotFile(dbPath);
    try {
      const chunks = [];
      const collect = new Writable({
        write(chunk, _enc, cb) {
          chunks.push(chunk);
          cb();
        }
      });
      await pipeline(fs.createReadStream(tmpPath), zlib.createGzip(), collect);
      return Buffer.concat(chunks);
    } finally {
      try { fs.rmSync(tmpPath, { force: true }); } catch {}
    }
  })();
  _snapshotGzipPromise = build;
  try {
    return await build;
  } finally {
    if (_snapshotGzipPromise === build) _snapshotGzipPromise = null;
  }
}

// Stream a gzipped point-in-time snapshot directly to an HTTP response.
// Single-flight: only one snapshot stream is generated at a time per process.
export async function streamLocalDbGzip(dbPath, writable) {
  if (_snapshotServeInFlight) {
    const err = new Error('Cluster database snapshot already in progress');
    err.code = 'SNAPSHOT_IN_FLIGHT';
    throw err;
  }
  _snapshotServeInFlight = true;
  let tmpPath = null;
  try {
    tmpPath = await createSnapshotFile(dbPath);
    await pipeline(fs.createReadStream(tmpPath), zlib.createGzip(), writable);
  } finally {
    if (tmpPath) { try { fs.rmSync(tmpPath, { force: true }); } catch {} }
    _snapshotServeInFlight = false;
  }
}

export async function applyDbGzipBuffer(gzippedBuffer, targetPath, opts = {}) {
  const maxOutputBytes = Number.isFinite(Number(opts.maxOutputBytes)) && Number(opts.maxOutputBytes) > 0
    ? Math.floor(Number(opts.maxOutputBytes))
    : MAX_P2P_DB_BYTES;
  const tempPath = `${targetPath}.p2p_tmp.${process.pid}.${Date.now()}`;
  let replaced = false;
  try {
    let written = 0;
    const limiter = new Transform({
      transform(chunk, _enc, cb) {
        written += chunk.length;
        if (written > maxOutputBytes) {
          cb(new Error(`Peer database snapshot exceeds size limit (${maxOutputBytes} bytes)`));
          return;
        }
        cb(null, chunk);
      }
    });
    async function* bufferSource() {
      yield gzippedBuffer;
    }
    await pipeline(
      bufferSource(),
      zlib.createGunzip({ maxOutputLength: maxOutputBytes }),
      limiter,
      fs.createWriteStream(tempPath)
    );

    const stat = fs.statSync(tempPath);
    if (stat.size < SQLITE_MIN_HEADER_BYTES) {
      throw new Error('Peer database snapshot is too small to be a valid SQLite database');
    }
    const header = Buffer.alloc(SQLITE_MAGIC.length);
    const fd = fs.openSync(tempPath, 'r');
    try {
      const n = fs.readSync(fd, header, 0, header.length, 0);
      if (n !== header.length || !header.equals(SQLITE_MAGIC)) {
        throw new Error('Peer database snapshot is not a valid SQLite database (bad header)');
      }
    } finally {
      fs.closeSync(fd);
    }

    let checkDb = null;
    try {
      checkDb = new Database(tempPath, { readonly: true, timeout: 5000 });
      const row = checkDb.prepare('PRAGMA quick_check').get();
      if (!row || row.quick_check !== 'ok') {
        throw new Error(`Peer database snapshot failed quick_check (${row?.quick_check ?? 'no result'})`);
      }
    } finally {
      try { checkDb?.close(); } catch {}
    }

    try {
      fs.renameSync(tempPath, targetPath);
    } catch (e) {
      fs.copyFileSync(tempPath, targetPath);
      try { fs.unlinkSync(tempPath); } catch {}
    }
    replaced = true;

    for (const suffix of ['-wal', '-shm', '-info']) {
      try { fs.rmSync(targetPath + suffix, { force: true }); } catch {}
    }
    return true;
  } finally {
    if (!replaced) {
      try { fs.rmSync(tempPath, { force: true }); } catch {}
    }
  }
}

export async function fetchPeerDatabaseSnapshot(peerUrl) {
  if (!peerUrl) return null;
  const cleanUrl = peerUrl.replace(/\/+$/, '');
  const secret = getClusterSecret();
  if (!secret) return null;

  try {
    const res = await fetch(`${cleanUrl}/api/cluster/db-snapshot`, {
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: {
        'x-cluster-secret': secret,
        'User-Agent': 'MoonStomper-P2P-Sync/1.0'
      }
    });

    if (!res.ok) {
      console.warn(`[P2PSync] Peer ${cleanUrl} snapshot request failed: HTTP ${res.status}`);
      return null;
    }

    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  } catch (err) {
    console.warn(`[P2PSync] Error fetching snapshot from peer ${cleanUrl}:`, err.message);
    return null;
  }
}

export async function restoreFromClusterPeerIfOffline(targetPath) {
  const allNodes = [...RENDER_ACCOUNTS, ...OTHER_NODES];
  const self = getSelf() || { id: 'self', priority: 99 };

  const peerCandidates = allNodes
    .filter(n => n.url && n.id !== self.id)
    .sort((a, b) => a.priority - b.priority);

  console.log(`[P2PSync] Attempting peer-to-peer database restore from ${peerCandidates.length} candidate nodes...`);

  for (const peer of peerCandidates) {
    console.log(`[P2PSync] Checking peer ${peer.name} (${peer.url})...`);
    const snapshotBuffer = await fetchPeerDatabaseSnapshot(peer.url);
    if (snapshotBuffer && snapshotBuffer.length > 0) {
      try {
        await applyDbGzipBuffer(snapshotBuffer, targetPath);
        console.log(`✅ [P2PSync] Successfully restored database snapshot from peer ${peer.name} (${snapshotBuffer.length} bytes gzipped).`);
        return { success: true, peer: peer.name, bytes: snapshotBuffer.length };
      } catch (applyErr) {
        console.error(`[P2PSync] Failed to apply snapshot from ${peer.name}:`, applyErr.message);
      }
    }
  }

  console.warn('[P2PSync] No responsive cluster peers provided a database snapshot.');
  return { success: false, reason: 'no_peer_available' };
}
