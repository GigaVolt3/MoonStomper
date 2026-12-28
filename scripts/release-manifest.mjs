import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_MAX_PATCH_RATIO = 0.85;
export const MANIFEST_FILENAMES = new Set([
  'update-manifest.android.json',
  'releases.win.json',
]);

export function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

export function sha1File(filePath) {
  const hash = crypto.createHash('sha1');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

export function shouldPublishPatch(patchSize, fullSize, maxRatio = DEFAULT_MAX_PATCH_RATIO) {
  if (!Number.isFinite(patchSize) || patchSize <= 0) return false;
  if (!Number.isFinite(fullSize) || fullSize <= 0) return true;
  return patchSize < Math.floor(fullSize * maxRatio);
}

export function androidPatchFilename(fromVersion, toVersion) {
  return `MoonStomper-${fromVersion}-to-${toVersion}.bsdiff`;
}

export function buildAndroidManifest({
  version,
  versionCode,
  packageId = 'com.moonstomper.chat',
  signingCertSha256 = null,
  minSupportedVersion = '0.1.0',
  isMandatory = false,
  fullApk,
  patches = [],
}) {
  return {
    schemaVersion: 2,
    platform: 'android',
    packageId,
    latestVersion: version,
    versionCode: versionCode ?? null,
    minSupportedVersion,
    isMandatory: Boolean(isMandatory),
    signingCertSha256: signingCertSha256 ? signingCertSha256.toLowerCase() : null,
    generatedAt: new Date().toISOString(),
    full: {
      version,
      versionCode: versionCode ?? null,
      fileName: fullApk.fileName,
      size: fullApk.size,
      sha256: fullApk.sha256.toLowerCase(),
    },
    patches: patches.map((p) => ({
      fromVersion: p.fromVersion,
      toVersion: p.toVersion,
      fromVersionCode: p.fromVersionCode ?? null,
      toVersionCode: p.toVersionCode ?? null,
      algorithm: p.algorithm || 'bsdiff4',
      fileName: p.fileName,
      size: p.size,
      sha256: p.sha256.toLowerCase(),
      targetSha256: p.targetSha256 ? p.targetSha256.toLowerCase() : fullApk.sha256.toLowerCase(),
      sourceSha256: p.sourceSha256 ? p.sourceSha256.toLowerCase() : null,
    })),
  };
}

/**
 * Validates Velopack `releases.win.json` entries, populates missing SHA-256 digests
 * from files on disk, and prunes any Delta package that fails the size-efficiency ratio.
 */
export function normalizeAndPruneVelopackFeed(feedJson, outDir, maxRatio = DEFAULT_MAX_PATCH_RATIO) {
  const assets = Array.isArray(feedJson?.Assets) ? feedJson.Assets : [];
  const fullByVersion = new Map();

  for (const entry of assets) {
    if (!entry || !entry.FileName) continue;
    const fullPath = path.join(outDir, entry.FileName);
    if (fs.existsSync(fullPath)) {
      entry.Size = fs.statSync(fullPath).size;
      if (!entry.SHA256) entry.SHA256 = sha256File(fullPath);
      if (!entry.SHA1) entry.SHA1 = sha1File(fullPath);
    }
    if (String(entry.Type).toLowerCase() === 'full') {
      fullByVersion.set(String(entry.Version), entry);
    }
  }

  const kept = [];
  const prunedDeltas = [];

  for (const entry of assets) {
    if (!entry || !entry.FileName) continue;
    if (String(entry.Type).toLowerCase() === 'delta') {
      const fullEntry = fullByVersion.get(String(entry.Version));
      const fullSize = fullEntry ? Number(fullEntry.Size || 0) : 0;
      const deltaSize = Number(entry.Size || 0);
      if (!shouldPublishPatch(deltaSize, fullSize, maxRatio)) {
        prunedDeltas.push(entry.FileName);
        const deltaFile = path.join(outDir, entry.FileName);
        try {
          if (fs.existsSync(deltaFile)) fs.unlinkSync(deltaFile);
        } catch {}
        continue;
      }
    }
    kept.push(entry);
  }

  return {
    feed: { ...feedJson, Assets: kept },
    prunedDeltas,
  };
}

export function splitAssetsAndManifests(assets) {
  const binaries = [];
  const manifests = [];
  for (const asset of assets) {
    if (MANIFEST_FILENAMES.has(asset.name)) {
      manifests.push(asset);
    } else {
      binaries.push(asset);
    }
  }
  return { binaries, manifests };
}

export function validateReleaseAssets(assets) {
  const names = new Set();
  for (const asset of assets) {
    if (!asset.path || !fs.existsSync(asset.path)) {
      throw new Error(`Missing release asset file: ${asset.path || asset.name}`);
    }
    const stat = fs.statSync(asset.path);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error(`Release asset is empty or not a file: ${asset.name}`);
    }
    if (asset.size != null && Number(asset.size) !== stat.size) {
      throw new Error(`Asset size mismatch for ${asset.name}: expected ${asset.size}, got ${stat.size}`);
    }
    if (asset.sha256) {
      const actual = sha256File(asset.path);
      if (actual !== String(asset.sha256).toLowerCase()) {
        throw new Error(`Asset SHA-256 mismatch for ${asset.name}: expected ${asset.sha256}, got ${actual}`);
      }
    }
    if (names.has(asset.name)) {
      throw new Error(`Duplicate asset name in release plan: ${asset.name}`);
    }
    names.add(asset.name);
  }

  const byName = new Map(assets.map((a) => [a.name, a]));
  // Installed apps check their download against these numbers, so a wrong one
  // would make every update fail.
  const checkDigest = (manifestName, fileName, stated) => {
    if (!stated) throw new Error(`${manifestName} has no SHA-256 for ${fileName}`);
    const actual = byName.get(fileName).sha256 || sha256File(byName.get(fileName).path);
    if (String(stated).toLowerCase() !== String(actual).toLowerCase()) {
      throw new Error(`${manifestName} has the wrong SHA-256 for ${fileName}`);
    }
  };

  const androidManifest = byName.get('update-manifest.android.json');
  if (androidManifest) {
    const parsed = JSON.parse(fs.readFileSync(androidManifest.path, 'utf8'));
    if (!parsed.full?.fileName || !byName.has(parsed.full.fileName)) {
      throw new Error('update-manifest.android.json references a full APK missing from upload assets');
    }
    checkDigest('update-manifest.android.json', parsed.full.fileName, parsed.full.sha256);
    for (const p of parsed.patches || []) {
      if (!byName.has(p.fileName)) {
        throw new Error(`update-manifest.android.json references missing patch ${p.fileName}`);
      }
      checkDigest('update-manifest.android.json', p.fileName, p.sha256);
    }
  }

  const winFeed = byName.get('releases.win.json');
  if (winFeed) {
    const parsed = JSON.parse(fs.readFileSync(winFeed.path, 'utf8'));
    const latestVer = parsed.latestVersion;
    for (const entry of parsed.Assets || []) {
      if (latestVer && entry.Version === latestVer && !byName.has(entry.FileName)) {
        throw new Error(`releases.win.json references missing latest asset ${entry.FileName}`);
      }
      if (latestVer && entry.Version === latestVer) checkDigest('releases.win.json', entry.FileName, entry.SHA256);
    }
  }
}
