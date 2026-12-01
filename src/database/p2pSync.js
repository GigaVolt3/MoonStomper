import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import Database from 'libsql';
import { promisify } from 'util';
import { getClusterStatus, getSelf } from '../utils/instanceRegistry.js';
import { RENDER_ACCOUNTS, OTHER_NODES } from '../utils/renderLifecycleManager.js';

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

let _clusterSecretWarned = false;






export function getClusterSecret() {
  const secret = process.env.CLUSTER_SYNC_SECRET || process.env.JWT_SECRET || '';
  if (!secret && !_clusterSecretWarned) {
    _clusterSecretWarned = true;
    console.warn('[P2PSync] CLUSTER_SYNC_SECRET/JWT_SECRET is not set — peer snapshot fetch/serve is disabled until configured.');
  }
  return secret;
}












export async function createLocalDbGzipBuffer(dbPath) {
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
    const rawBytes = fs.readFileSync(tmpPath);
    return await gzipAsync(rawBytes);
  } finally {
    try { snapshotDb?.close(); } catch {}
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
  }
}






export async function applyDbGzipBuffer(gzippedBuffer, targetPath) {
  const decompressed = await gunzipAsync(gzippedBuffer);
  const tempPath = targetPath + '.p2p_tmp.' + Date.now();

  fs.writeFileSync(tempPath, decompressed);


  try {
    fs.renameSync(tempPath, targetPath);
  } catch (e) {
    fs.copyFileSync(tempPath, targetPath);
    try { fs.unlinkSync(tempPath); } catch {}
  }




  for (const suffix of ['-wal', '-shm', '-info']) {
    try { fs.rmSync(targetPath + suffix, { force: true }); } catch {}
  }
  return true;
}





export async function fetchPeerDatabaseSnapshot(peerUrl) {
  if (!peerUrl) return null;
  const cleanUrl = peerUrl.replace(/\/+$/, '');
  const secret = getClusterSecret();
  if (!secret) return null;

  try {
    const res = await fetch(`${cleanUrl}/api/cluster/db-snapshot`, {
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
