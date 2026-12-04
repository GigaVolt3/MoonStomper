import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import {
  androidPatchFilename,
  buildAndroidManifest,
  normalizeAndPruneVelopackFeed,
  sha256File,
  shouldPublishPatch,
  splitAssetsAndManifests,
  validateReleaseAssets,
} from '../../../scripts/release-manifest.mjs';

const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-release-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

describe('release-manifest automation guards', () => {
  it('enforces patch-size ratio threshold and rejects oversized patches', () => {
    expect(shouldPublishPatch(5_000_000, 100_000_000, 0.85)).toBe(true);
    expect(shouldPublishPatch(84_999_999, 100_000_000, 0.85)).toBe(true);
    expect(shouldPublishPatch(85_000_000, 100_000_000, 0.85)).toBe(false);
    expect(shouldPublishPatch(110_000_000, 100_000_000, 0.85)).toBe(false);
    expect(shouldPublishPatch(0, 100_000_000, 0.85)).toBe(false);
  });

  it('prunes oversized Velopack deltas from disk and releases.win.json and computes missing SHA-256', () => {
    const dir = makeTempDir();
    const full1031 = path.join(dir, 'MoonStomper-1.0.31-full.nupkg');
    const delta1031 = path.join(dir, 'MoonStomper-1.0.31-delta.nupkg');
    const full1032 = path.join(dir, 'MoonStomper-1.0.32-full.nupkg');
    const delta1032 = path.join(dir, 'MoonStomper-1.0.32-delta.nupkg');

    fs.writeFileSync(full1031, Buffer.alloc(1000, 1));
    fs.writeFileSync(delta1031, Buffer.alloc(100, 2)); // 10% -> keep
    fs.writeFileSync(full1032, Buffer.alloc(1000, 3));
    fs.writeFileSync(delta1032, Buffer.alloc(920, 4)); // 92% -> prune!

    const { feed, prunedDeltas } = normalizeAndPruneVelopackFeed({
      Assets: [
        { PackageId: 'MoonStomper', Version: '1.0.31', Type: 'Full', FileName: 'MoonStomper-1.0.31-full.nupkg' },
        { PackageId: 'MoonStomper', Version: '1.0.31', Type: 'Delta', FileName: 'MoonStomper-1.0.31-delta.nupkg' },
        { PackageId: 'MoonStomper', Version: '1.0.32', Type: 'Full', FileName: 'MoonStomper-1.0.32-full.nupkg' },
        { PackageId: 'MoonStomper', Version: '1.0.32', Type: 'Delta', FileName: 'MoonStomper-1.0.32-delta.nupkg' },
      ],
    }, dir, 0.85);

    expect(prunedDeltas).toEqual(['MoonStomper-1.0.32-delta.nupkg']);
    expect(fs.existsSync(delta1032)).toBe(false);
    expect(fs.existsSync(delta1031)).toBe(true);
    expect(feed.Assets.map((a) => a.FileName)).toEqual([
      'MoonStomper-1.0.31-full.nupkg',
      'MoonStomper-1.0.31-delta.nupkg',
      'MoonStomper-1.0.32-full.nupkg',
    ]);
    expect(feed.Assets[0].SHA256).toBe(sha256File(full1031));
  });

  it('splits binaries and manifests so manifests publish only after all assets exist', () => {
    const assets = [
      { name: 'MoonStomper-1.0.31.apk' },
      { name: 'MoonStomper-1.0.30-to-1.0.31.bsdiff' },
      { name: 'update-manifest.android.json' },
      { name: 'MoonStomper-1.0.31-full.nupkg' },
      { name: 'releases.win.json' },
    ];
    const { binaries, manifests } = splitAssetsAndManifests(assets);
    expect(binaries.map((a) => a.name)).toEqual([
      'MoonStomper-1.0.31.apk',
      'MoonStomper-1.0.30-to-1.0.31.bsdiff',
      'MoonStomper-1.0.31-full.nupkg',
    ]);
    expect(manifests.map((a) => a.name)).toEqual([
      'update-manifest.android.json',
      'releases.win.json',
    ]);
  });

  it('validates asset SHA-256 and refuses manifests referencing missing patches', () => {
    const dir = makeTempDir();
    const apk = path.join(dir, 'MoonStomper-1.0.31.apk');
    const patch = path.join(dir, androidPatchFilename('1.0.30', '1.0.31'));
    const manifestPath = path.join(dir, 'update-manifest.android.json');

    fs.writeFileSync(apk, 'fake-apk-bytes');
    fs.writeFileSync(patch, 'fake-patch-bytes');

    const manifest = buildAndroidManifest({
      version: '1.0.31',
      versionCode: 10159,
      fullApk: { fileName: 'MoonStomper-1.0.31.apk', size: fs.statSync(apk).size, sha256: sha256File(apk) },
      patches: [
        {
          fromVersion: '1.0.30',
          toVersion: '1.0.31',
          fileName: androidPatchFilename('1.0.30', '1.0.31'),
          size: fs.statSync(patch).size,
          sha256: sha256File(patch),
        },
      ],
    });
    fs.writeFileSync(manifestPath, JSON.stringify(manifest), 'utf8');

    const validBundle = [
      { path: apk, name: 'MoonStomper-1.0.31.apk', size: fs.statSync(apk).size, sha256: sha256File(apk) },
      { path: patch, name: 'MoonStomper-1.0.30-to-1.0.31.bsdiff', size: fs.statSync(patch).size, sha256: sha256File(patch) },
      { path: manifestPath, name: 'update-manifest.android.json', size: fs.statSync(manifestPath).size, sha256: sha256File(manifestPath) },
    ];
    expect(() => validateReleaseAssets(validBundle)).not.toThrow();

    // Remove patch from bundle -> manifest validation must throw
    expect(() => validateReleaseAssets([validBundle[0], validBundle[2]])).toThrow(/missing patch/);
  });
});
