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
    // 1. Get all media older than 24 hours
    const allMedia = memoryDb.prepare('SELECT id, url, filename FROM wiki_media WHERE created_at < ?').all(cutoffTime);
    if (!allMedia || allMedia.length === 0) {
      console.log('[WikiGC] No old media found to scan. GC complete.');
      return;
    }

    // 2. Load all possible locations where media URLs might be stored
    const pages = memoryDb.prepare('SELECT id, content, content_blocks FROM guide_pages').all();
    const changes = memoryDb.prepare("SELECT id, old_content, new_content, new_content_blocks FROM guide_changes WHERE status = 'PENDING'").all();
    const versions = memoryDb.prepare('SELECT id, snapshot, snapshot_blocks FROM guide_versions').all();
    
    // Convert DB content into a giant searchable string/array for easy scanning
    const activeText = [];
    pages.forEach(p => activeText.push(p.content, p.content_blocks));
    changes.forEach(c => activeText.push(c.old_content, c.new_content, c.new_content_blocks));
    versions.forEach(v => activeText.push(v.snapshot, v.snapshot_blocks));
    
    const giantCorpus = activeText.filter(Boolean).join('\n');

    let deletedCount = 0;
    
    // 3. Scan and delete
    for (const media of allMedia) {
      // Very simple string matching to see if the URL exists anywhere in the JSON or Markdown
      if (!giantCorpus.includes(media.url)) {
        console.log(`[WikiGC] Deleting orphaned media: ${media.filename} (${media.url})`);
        
        // Delete from filesystem
        const safeFilename = path.basename(media.url);
        const filePath = path.join(UPLOADS_DIR, safeFilename);
        if (fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
          } catch(e) {
            console.error(`[WikiGC] Error deleting file ${filePath}:`, e);
          }
        }
        
        // Delete from DB with retry for WalConflict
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
