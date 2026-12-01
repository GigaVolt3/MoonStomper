import { getGameClient } from './turso.js';

export const MEDIA_CHUNK_BYTES = 2 * 1024 * 1024;


export function mediaStoreAvailable() {
  try { return !!getGameClient(true); } catch { return false; }
}


export async function ensureMediaChunksTable() {
  const client = getGameClient(true);
  if (!client) return false;
  try {
    await client.execute(`CREATE TABLE IF NOT EXISTS media_chunks (
      media_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      chunk_data BLOB NOT NULL,
      PRIMARY KEY (media_id, chunk_index)
    )`);
    return true;
  } catch (e) {
    console.error('[MediaStore] Schema ensure failed:', e.message);
    return false;
  }
}





export async function writeMediaChunks(mediaId, buffer) {
  const client = getGameClient();
  if (!client) throw new Error('Media store not available (Turso not configured).');
  await ensureMediaChunksTable();
  const statements = [];
  for (let i = 0, offset = 0; offset < buffer.length; i++, offset += MEDIA_CHUNK_BYTES) {
    statements.push({
      sql: 'INSERT INTO media_chunks (media_id, chunk_index, chunk_data) VALUES (?, ?, ?)',
      args: [mediaId, i, buffer.subarray(offset, Math.min(offset + MEDIA_CHUNK_BYTES, buffer.length))]
    });
  }
  let attempt = 0;
  while (true) {
    try {
      await client.batch(statements);
      return true;
    } catch (e) {
      if (attempt < 3 && (e.message.includes('connection') || e.code === 'ECONNREFUSED' || e.message.includes('timeout') || e.message.includes('UnexpectedEof'))) {
        attempt++;
        await new Promise(r => setTimeout(r, 1000));
        continue;
      }
      throw e;
    }
  }
}





export async function readMediaChunks(mediaId) {
  const client = getGameClient(true);
  if (!client) return null;
  let attempt = 0;
  while (true) {
    try {
      const res = await client.execute({ sql: 'SELECT chunk_data FROM media_chunks WHERE media_id = ? ORDER BY chunk_index', args: [mediaId] });
      if (!res.rows || res.rows.length === 0) return null;
      return Buffer.concat(res.rows.map(r => Buffer.from(r.chunk_data)));
    } catch (e) {
      if (attempt < 3 && (e.message.includes('connection') || e.code === 'ECONNREFUSED' || e.message.includes('timeout') || e.message.includes('UnexpectedEof'))) {
        attempt++;
        await new Promise(r => setTimeout(r, 1000));
        continue;
      }
      throw e;
    }
  }
}


export async function deleteMediaChunks(mediaId) {
  const client = getGameClient();
  if (!client) return;
  try {
    await client.execute({ sql: 'DELETE FROM media_chunks WHERE media_id = ?', args: [mediaId] });
  } catch (e) {
    console.error('[MediaStore] Chunk delete failed:', e.message);
  }
}







export async function sweepOrphanChunks(validIds) {
  const client = getGameClient(true);
  if (!client) return 0;
  let cleaned = 0;
  try {
    const res = await client.execute('SELECT DISTINCT media_id FROM media_chunks');
    for (const row of res.rows || []) {
      const id = String(row.media_id);
      if (!validIds.has(id)) {
        try {
          await client.execute({ sql: 'DELETE FROM media_chunks WHERE media_id = ?', args: [id] });
          cleaned++;
        } catch {  }
      }
    }
  } catch (e) {
    console.error('[MediaStore] Orphan sweep failed:', e.message);
  }
  return cleaned;
}
