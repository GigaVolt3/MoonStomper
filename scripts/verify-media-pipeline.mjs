import 'dotenv/config';
import https from 'node:https';
import crypto from 'node:crypto';
import '../src/database/memoryDb.js';
import { memoryAll, memoryGet, memoryRun } from '../src/database/turso.js';
import {
  initGithubMediaStore,
  uploadMediaAsset,
  deleteMediaAsset,
  getStorageOverview,
  reconcileStorage,
  getMediaConfig
} from '../src/services/githubMediaStore.js';

async function verifyPipeline() {
  console.log('[Pipeline Verification] Starting end-to-end GitHub media pipeline verification...');

  const deps = { memoryAll, memoryGet, memoryRun };
  initGithubMediaStore(deps);
  const config = getMediaConfig();

  console.log(`[Config] Owner: ${config.owner}, Repo: ${config.repo}, Worker Base: ${config.workerBaseUrl}`);
  if (!config.token) {
    throw new Error('GITHUB_MEDIA_TOKEN missing!');
  }


  const samplePngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const testBuffer = Buffer.from(samplePngBase64, 'base64');
  const filename = `test_persistence_${Date.now()}.png`;

  console.log(`[Test 1] Uploading test binary (${testBuffer.length} bytes, name: ${filename})...`);
  const uploadResult = await uploadMediaAsset({
    buffer: testBuffer,
    filename,
    mimeType: 'image/png',
    uploadedBy: 'verification_tester',
    context: 'wiki'
  }, deps);

  console.log(`[Test 1 PASSED] Uploaded mediaId: ${uploadResult.id}, Asset ID: ${uploadResult.assetId}, URL: ${uploadResult.url}`);


  console.log(`[Test 2] Direct GitHub Release Asset API verification for asset ID: ${uploadResult.assetId}...`);
  const assetOnGithub = await new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.github.com',
      path: `/repos/${config.owner}/${config.repo}/releases/assets/${uploadResult.assetId}`,
      method: 'GET',
      headers: {
        'User-Agent': 'MoonStomper-Verification',
        Authorization: `token ${config.token}`
      }
    }, res => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => {
        if (res.statusCode === 200) {
          resolve(JSON.parse(data));
        } else {
          reject(new Error(`GitHub GET asset returned HTTP ${res.statusCode}: ${data}`));
        }
      });
    });
    req.on('error', reject);
    req.end();
  });

  console.log(`[Test 2 PASSED] Confirmed on GitHub! Name: ${assetOnGithub.name}, Size: ${assetOnGithub.size} bytes, State: ${assetOnGithub.state}`);


  const overview = await getStorageOverview(deps);
  console.log(`[Test 3] Storage Overview: Total Files: ${overview.totalFiles}, Quota Used: ${overview.quota.usedBytes} bytes (${overview.quota.percentUsed}%)`);


  console.log(`[Test 4] Deleting test media asset ${uploadResult.id}...`);
  const delResult = await deleteMediaAsset(uploadResult.id, { user: { role: 'owner' } }, deps);
  console.log(`[Test 4 PASSED] Deleted media asset. Reclaimed bytes: ${delResult.reclaimedBytes}`);


  console.log('[Test 5] Reconciling storage with GitHub...');
  const reconcileResult = await reconcileStorage(deps);
  console.log(`[Test 5 PASSED] Reconciliation complete. Scanned: ${reconcileResult.scannedAssets}, Total Synced Bytes: ${reconcileResult.syncedTotalBytes}`);

  console.log('\n======================================================');
  console.log('   ALL GITHUB PERSISTENT MEDIA PIPELINE TESTS PASSED  ');
  console.log('======================================================\n');
}

verifyPipeline().catch(err => {
  console.error('❌ Pipeline verification failed:', err);
  process.exit(1);
});
