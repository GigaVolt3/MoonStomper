import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../src/database/memoryDb.js';
import { memoryAll, memoryGet, memoryRun } from '../src/database/turso.js';
import {
  initGithubMediaStore,
  uploadMediaAsset,
  ensureMediaSchema,
  getMediaConfig
} from '../src/services/githubMediaStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

async function runMigration() {
  console.log('[Migration] Starting media migration to GitHub Release Assets...');

  const deps = {
    memoryAll,
    memoryGet,
    memoryRun
  };

  initGithubMediaStore(deps);
  await ensureMediaSchema(deps);

  const report = {
    discovered: 0,
    migrated: 0,
    skipped: 0,
    failed: 0,
    reclaimedBytes: 0,
    errors: []
  };

  try {
    const rows = await deps.memoryAll('SELECT * FROM wiki_media');
    report.discovered = rows.length;
    console.log(`[Migration] Discovered ${rows.length} existing wiki_media rows.`);

    for (const row of rows) {
      if (row.storage === 'github_release') {
        report.skipped++;
        continue;
      }

      let buffer = null;


      if (row.storage === 'embedded' && row.data) {
        buffer = Buffer.from(row.data, 'base64');
      }


      if (!buffer && row.storage === 'chunked') {
        try {
          const chunks = await deps.memoryAll(
            'SELECT chunk_data FROM media_chunks WHERE media_id = ? ORDER BY chunk_index',
            [row.id]
          );
          if (chunks.length > 0) {
            buffer = Buffer.concat(chunks.map(c => Buffer.from(c.chunk_data, 'base64')));
          }
        } catch {}
      }


      if (!buffer) {
        const diskPath = path.join(ROOT, 'src/dashboard/public', row.url || '');
        if (fs.existsSync(diskPath) && fs.statSync(diskPath).isFile()) {
          buffer = fs.readFileSync(diskPath);
        }
      }

      if (!buffer || buffer.length === 0) {
        console.warn(`[Migration] Warning: Could not locate binary for media ${row.id} (${row.filename})`);
        report.skipped++;
        continue;
      }

      try {
        console.log(`[Migration] Uploading ${row.filename || row.id} (${buffer.length} bytes) to GitHub Releases...`);
        const result = await uploadMediaAsset({
          buffer,
          filename: row.filename || `migrated_${row.id}`,
          mimeType: row.mime_type || 'image/png',
          uploadedBy: row.uploaded_by || 'migration_script',
          context: 'wiki'
        }, deps);


        await deps.memoryRun(`
          UPDATE wiki_media
          SET url = ?, storage = 'github_release', data = NULL
          WHERE id = ?
        `, [result.url, row.id]);


        await deps.memoryRun('DELETE FROM media_chunks WHERE media_id = ?', [row.id]).catch(() => null);

        report.migrated++;
        report.reclaimedBytes += buffer.length;
        console.log(`[Migration] Successfully migrated ${row.id} -> Asset ID ${result.assetId}`);
      } catch (err) {
        report.failed++;
        report.errors.push({ id: row.id, error: err.message });
        console.error(`[Migration] Failed migrating ${row.id}:`, err.message);
      }
    }

    console.log('\n=============================================');
    console.log('       MEDIA MIGRATION SUMMARY REPORT        ');
    console.log('=============================================');
    console.log(`Discovered:      ${report.discovered}`);
    console.log(`Migrated:        ${report.migrated}`);
    console.log(`Skipped:         ${report.skipped}`);
    console.log(`Failed:          ${report.failed}`);
    console.log(`Bytes Reclaimed: ${(report.reclaimedBytes / 1024 / 1024).toFixed(2)} MB`);
    console.log('=============================================\n');
  } catch (err) {
    console.error('[Migration] Unexpected error during migration:', err);
  }
}

runMigration();
