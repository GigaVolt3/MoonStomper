import { LRUCache } from 'lru-cache';
import { db as memoryDb } from '../database/memoryDb.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_DIR = path.join(__dirname, '..', 'dashboard', 'public', 'uploads');

const ORPHAN_CHUNK_AGE_MS = 60 * 60 * 1000;
const orphanChunksSeen = new LRUCache({ max: 5000 });

const REFERENCING_COLUMNS = [
  ['guide_pages', ['content', 'content_blocks', 'metadata']],
  ['guide_changes', ['old_content', 'new_content', 'new_content_blocks']],
  ['guide_versions', ['snapshot', 'snapshot_blocks']],
  ['wiki_comments', ['content']],
  ['wiki_templates', ['layout']],
  ['wiki_page_relations', ['metadata']],
  ['wiki_knowledge_entities', ['attributes_json']],
  ['wiki_knowledge_observations', ['evidence_ref']],
  ['wiki_knowledge_proposals', ['evidence_payload']],
  ['events', ['banner_url', 'description']],
  ['event_templates', ['layout_config']],
];

let isRunning = false;

export async function runWikiMediaGC() {
  if (isRunning) {
    console.log('[WikiGC] Already running, skipping.');
    return;
  }
  isRunning = true;
  console.log('[WikiGC] Starting Wiki Media Garbage Collection...');
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const cutoffTime = Date.now() - ONE_DAY_MS;

  try {



    // Chunks are written before their media row, so an upload in progress looks
    // orphaned. Only chunks that were already orphaned an hour ago are removed.
    try {
      const orphans = new Set(memoryDb.prepare(`
        SELECT DISTINCT media_id FROM media_chunks
        WHERE media_id NOT IN (SELECT id FROM wiki_media)
          AND media_id NOT IN (SELECT id FROM custom_stickers)
      `).all().map(row => row.media_id));
      for (const id of [...orphanChunksSeen.keys()]) if (!orphans.has(id)) orphanChunksSeen.delete(id);
      for (const id of orphans) {
        const seenAt = orphanChunksSeen.get(id);
        if (!seenAt) {
          orphanChunksSeen.set(id, Date.now());
        } else if (Date.now() - seenAt >= ORPHAN_CHUNK_AGE_MS) {
          memoryDb.prepare('DELETE FROM media_chunks WHERE media_id = ?').run(id);
          orphanChunksSeen.delete(id);
          console.log(`[WikiGC] Deleted orphaned chunks of ${id}.`);
        }
      }
    } catch (e) {
      console.error(`[WikiGC] Error sweeping orphan chunks:`, e.message);
    }


    const allMedia = memoryDb.prepare('SELECT id, url, filename, storage FROM wiki_media WHERE created_at < ?').all(cutoffTime);
    if (!allMedia || allMedia.length === 0) {
      console.log('[WikiGC] No old media found to scan. GC complete.');
      return;
    }













    // Pages keep the address of a file, and that address depends on settings
    // such as MEDIA_WORKER_BASE_URL. The ID or file name in it does not change.
    const isReferenced = (media) => {
      const needles = [...new Set([media.id, path.basename(String(media.url || ''))])].filter(n => n && n !== 'file');
      try {
        return REFERENCING_COLUMNS.some(([table, columns]) => {
          const where = columns.flatMap(c => needles.map(() => `instr(COALESCE(${c}, ''), ?) > 0`)).join(' OR ');
          return Boolean(memoryDb.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`).get(...columns.flatMap(() => needles)));
        });
      } catch (e) {
        console.error('[WikiGC] Reference check failed, treating as referenced:', e.message);
        return true;
      }
    };

    let deletedCount = 0;


    for (const media of allMedia) {

      // GitHub files have their own records and quota and are deleted through githubMediaStore.
      if (String(media.storage || '').startsWith('github')) continue;
      if (!isReferenced(media)) {
        console.log(`[WikiGC] Deleting orphaned media: ${media.filename} (${media.url})`);


        if (media.storage !== 'embedded' && media.storage !== 'chunked') {
          const safeFilename = path.basename(media.url);
          const filePath = path.join(UPLOADS_DIR, safeFilename);
          if (fs.existsSync(filePath)) {
            try {
              fs.unlinkSync(filePath);
            } catch(e) {
              console.error(`[WikiGC] Error deleting file ${filePath}:`, e);
            }
          }
        }


        if (media.storage === 'chunked') {
          try {
            memoryDb.prepare('DELETE FROM media_chunks WHERE media_id = ?').run(media.id);
          } catch(e) {
            console.error(`[WikiGC] Error deleting chunks for ${media.id}:`, e.message);
          }
        }


        let retries = 3;
        while (retries > 0) {
          try {
            memoryDb.prepare('DELETE FROM wiki_media WHERE id = ?').run(media.id);
            deletedCount++;
            break;
          } catch(dbErr) {
            if (dbErr.message.includes('WalConflict') || dbErr.message.includes('database is locked') || dbErr.code === 'SQLITE_BUSY' || dbErr.message.includes('atomic rename') || dbErr.message.includes('PermissionDenied')) {
              retries--;
              if (retries === 0) console.error(`[WikiGC] Failed to delete media DB record ${media.id} after retries:`, dbErr.message);
              else await new Promise(r => setTimeout(r, 1000));
            } else {
              console.error(`[WikiGC] Database error deleting media ${media.id}:`, dbErr.message);
              break;
            }
          }
        }
      }
    }

    console.log(`[WikiGC] Garbage Collection complete. Deleted ${deletedCount} orphaned files.`);
  } catch(e) {
    console.error('[WikiGC] Fatal error during Garbage Collection:', e);
  } finally {
    isRunning = false;
  }
}
