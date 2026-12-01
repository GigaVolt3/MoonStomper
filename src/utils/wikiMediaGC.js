import { db as memoryDb } from '../database/memoryDb.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_DIR = path.join(__dirname, '..', 'dashboard', 'public', 'uploads');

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



    try {
      const orphanChunks = memoryDb.prepare(`
        DELETE FROM media_chunks
        WHERE media_id NOT IN (SELECT id FROM wiki_media)
          AND media_id NOT IN (SELECT id FROM custom_stickers)
      `).run();
      if (orphanChunks.changes > 0) console.log(`[WikiGC] Deleted ${orphanChunks.changes} orphaned chunk rows.`);
    } catch (e) {
      console.error(`[WikiGC] Error sweeping orphan chunks:`, e.message);
    }


    const allMedia = memoryDb.prepare('SELECT id, url, filename, storage FROM wiki_media WHERE created_at < ?').all(cutoffTime);
    if (!allMedia || allMedia.length === 0) {
      console.log('[WikiGC] No old media found to scan. GC complete.');
      return;
    }













    const urlReferenced = (url) => {
      try {
        const r = memoryDb.prepare(`
          SELECT 1 WHERE
            EXISTS (SELECT 1 FROM guide_pages   WHERE instr(COALESCE(content, ''), ?) > 0
                                                OR  instr(COALESCE(content_blocks, ''), ?) > 0)
         OR EXISTS (SELECT 1 FROM guide_changes WHERE instr(COALESCE(old_content, ''), ?) > 0
                                                OR  instr(COALESCE(new_content, ''), ?) > 0
                                                OR  instr(COALESCE(new_content_blocks, ''), ?) > 0)
         OR EXISTS (SELECT 1 FROM guide_versions WHERE instr(COALESCE(snapshot, ''), ?) > 0
                                                 OR  instr(COALESCE(snapshot_blocks, ''), ?) > 0)
          LIMIT 1
        `).get([url, url, url, url, url, url, url]);
        return !!r;
      } catch (e) {


        console.error('[WikiGC] Reference check failed, treating as referenced:', e.message);
        return true;
      }
    };

    let deletedCount = 0;


    for (const media of allMedia) {

      if (!urlReferenced(media.url)) {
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
