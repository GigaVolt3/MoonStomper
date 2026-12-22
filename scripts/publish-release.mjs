#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  sha256File,
  splitAssetsAndManifests,
  validateReleaseAssets,
} from './release-manifest.mjs';
// Retention pruning is opt-in (--prune). The per-platform plan lives here so
// publishing never deletes old assets by itself and keeps 10 per platform.
export function releasePlatforms(tag) {
  const t = String(tag || '');
  if (/^pc-v\d/.test(t)) return ['pc'];
  if (/^mobile-v\d/.test(t)) return ['mobile'];
  if (/^v\d/.test(t)) return ['pc', 'mobile'];
  return [];
}

export function selectPerPlatformPrunePlan(releases, { keepPerPlatform = 10, pins = [] } = {}) {
  const sorted = [...(releases || [])]
    .filter((r) => !r.draft)
    .sort((a, b) => {
      const ta = Date.parse(a.published_at || a.created_at || 0) || 0;
      const tb = Date.parse(b.published_at || b.created_at || 0) || 0;
      return tb - ta;
    });
  const keep = Math.max(0, Number(keepPerPlatform) || 0);
  const keepTags = new Set();
  for (const platform of ['pc', 'mobile']) {
    const ofPlatform = sorted.filter((r) => releasePlatforms(r.tag_name).includes(platform));
    for (const r of ofPlatform.slice(0, keep)) keepTags.add(r.tag_name);
  }
  for (const pin of pins || []) {
    if (pin && sorted.some((r) => r.tag_name === pin)) keepTags.add(pin);
  }
  const shell = sorted.find((r) => {
    const names = (r.assets || []).map((a) => a.name);
    return names.some((n) => /webpage\.based.*\.exe$/i.test(n)) && names.some((n) => /webpage\.based.*\.apk$/i.test(n));
  });
  if (shell) keepTags.add(shell.tag_name);
  const prune = [];
  for (const release of sorted) {
    if (keepTags.has(release.tag_name)) continue;
    const assets = release.assets || [];
    if (!assets.length) continue;
    const mb = assets.reduce((sum, a) => sum + (Number(a.size) || 0), 0) / 1048576;
    prune.push({ tag: release.tag_name, assets, mb });
  }
  return { keepTags, prune, newestShellTag: shell?.tag_name || null };
}

function fetchAllReleases(repo) {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const raw = execFileSync('gh', ['api', `repos/${repo}/releases?per_page=100&page=${page}`], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    });
    const batch = JSON.parse(raw);
    if (!Array.isArray(batch) || !batch.length) break;
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

export function prunePerPlatform({ repo = GITHUB_REPO, keepPerPlatform = 10, apply = false, log = console.log } = {}) {
  const plan = selectPerPlatformPrunePlan(fetchAllReleases(repo), { keepPerPlatform });
  if (!plan.prune.length) {
    log('[Retention] Nothing to prune.');
    return { ...plan, deletedAssets: 0, applied: apply };
  }
  let deletedAssets = 0;
  for (const entry of plan.prune) {
    log(`[Retention] ${apply ? 'Deleting' : 'Would delete'} ${entry.assets.length} asset(s) from ${entry.tag} (${entry.mb.toFixed(1)} MB)`);
    if (apply) {
      for (const asset of entry.assets) {
        try {
          execFileSync('gh', ['api', '-X', 'DELETE', `repos/${repo}/releases/assets/${asset.id}`], { stdio: 'pipe' });
          deletedAssets++;
        } catch (err) {
          log(`[Retention] WARN could not delete ${entry.tag}/${asset.name}: ${err.message}`);
        }
      }
    }
  }
  return { ...plan, deletedAssets, applied: apply };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const GITHUB_REPO = 'GigaVolt3/MoonStomper';

export function selectReleases({ pcVersion, mobileVersion, scope }) {
  const pc = String(pcVersion);
  const mobile = String(mobileVersion);

  if (!/^\d+\.\d+\.\d+$/.test(pc)) throw new Error(`PC version "${pc}" is not X.Y.Z`);
  if (!/^\d+\.\d+\.\d+$/.test(mobile)) throw new Error(`mobile version "${mobile}" is not X.Y.Z`);

  if (scope === 'pc') {
    return [{
      key: 'pc',
      tag: `pc-v${pc}`,
      title: `MoonStomper Desktop v${pc}`,
      platforms: ['pc'],
      version: pc,
    }];
  }
  if (scope === 'mobile') {
    return [{
      key: 'mobile',
      tag: `mobile-v${mobile}`,
      title: `MoonStomper Mobile v${mobile}`,
      platforms: ['mobile'],
      version: mobile,
    }];
  }
  if (scope !== 'all') throw new Error(`Unknown scope "${scope}". Expected pc, mobile or all.`);

  if (pc === mobile) {
    return [{
      key: 'all',
      tag: `v${pc}`,
      title: `MoonStomper v${pc} (Desktop + Mobile)`,
      platforms: ['mobile', 'pc'],
      version: pc,
    }];
  }
  return [
    {
      key: 'mobile',
      tag: `mobile-v${mobile}`,
      title: `MoonStomper Mobile v${mobile}`,
      platforms: ['mobile'],
      version: mobile,
    },
    {
      key: 'pc',
      tag: `pc-v${pc}`,
      title: `MoonStomper Desktop v${pc}`,
      platforms: ['pc'],
      version: pc,
    },
  ];
}

export function platformLabel(platforms) {
  if (platforms.length > 1) return 'Desktop (Windows) + Mobile (Android)';
  return platforms[0] === 'pc' ? 'Desktop (Windows)' : 'Mobile (Android)';
}

export function artifactName(platform, version) {
  const v = String(version || '');
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(v)) {
    throw new Error(`Cannot derive an asset name from version "${v}"`);
  }
  if (platform === 'pc') return `MoonStomper-Setup-${v}.exe`;
  if (platform === 'mobile') return `MoonStomper-${v}.apk`;
  throw new Error(`Unknown platform "${platform}"`);
}

function fail(message, hint) {
  console.error(`\n[Release] REFUSED: ${message}`);
  if (hint) console.error(`[Release] ${hint}`);
  process.exit(1);
}

function warn(message) {
  console.warn(`[Release] WARNING: ${message}`);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function sha256(file) {
  return sha256File(file);
}

function humanSize(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function resolvePcAsset() {
  const candidates = [
    path.join(ROOT, 'beta/pc/MoonStomper-Setup.exe'),
    path.join(ROOT, 'moonstomper_app/dist/MoonStomper-Setup.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function verifyPcArtifact(version, headSha) {
  const installer = resolvePcAsset();
  if (!installer) {
    fail('no Windows installer found', 'Build it with: npm run build:pc (or build_installer.bat)');
  }
  const manifestPath = path.join(ROOT, 'beta/pc/build-manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail(
      'beta/pc/build-manifest.json is missing, so the installer version cannot be verified',
      'Rebuild with: npm run build:pc (the manifest is written by that build)',
    );
  }
  const manifest = readJson(manifestPath);
  if (manifest.platform !== 'pc') fail(`build manifest platform is "${manifest.platform}", expected "pc"`);

  if (String(manifest.version) !== String(version)) {
    fail(
      `tag version ${version} does not match the built installer version ${manifest.version}`,
      'Rebuild the installer for the version you intend to tag; do not bump version files from this script.',
    );
  }

  const stat = fs.statSync(installer);
  if (stat.size <= 0) fail(`${path.relative(ROOT, installer)} is empty`);
  if (Number(manifest.bytes) !== stat.size) {
    fail(
      `${path.relative(ROOT, installer)} is ${stat.size} bytes but the manifest says ${manifest.bytes}: the artifact on disk is not the one that was built`,
      'Rebuild with: npm run build:pc',
    );
  }

  const digest = sha256(installer);
  if (manifest.sha256 && manifest.sha256 !== digest) {
    fail(`${path.relative(ROOT, installer)} sha256 does not match the build manifest`);
  }
  if (manifest.gitSha && manifest.gitSha !== headSha) {
    warn(`installer was built from ${manifest.gitSha.slice(0, 7)}, HEAD is ${headSha.slice(0, 7)}; rebuilding after the last commit is safer`);
  }

  return installer;
}

function collectPcVelopackAssets(version) {
  const veloDir = path.join(ROOT, 'beta/pc/velopack');
  const feedPath = path.join(veloDir, 'releases.win.json');
  if (!fs.existsSync(feedPath)) return [];

  const feed = readJson(feedPath);
  const assets = [];
  const candidateNames = new Set([
    `MoonStomper-${version}-full.nupkg`,
    `MoonStomper-${version}-delta.nupkg`,
    'MoonStomper-win-Setup.exe',
    'MoonStomper-win-Portable.zip',
  ]);

  for (const name of candidateNames) {
    const filePath = path.join(veloDir, name);
    if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
      assets.push({
        path: filePath,
        name,
        size: fs.statSync(filePath).size,
        sha256: sha256(filePath),
      });
    }
  }

  if (Array.isArray(feed.Assets)) {
    assets.push({
      path: feedPath,
      name: 'releases.win.json',
      size: fs.statSync(feedPath).size,
      sha256: sha256(feedPath),
      isManifest: true,
    });
  }

  return assets;
}

function verifyMobileArtifact(version) {
  const candidates = [
    path.join(ROOT, 'beta/mobile/patches', `MoonStomper-${version}.apk`),
    path.join(ROOT, 'beta/mobile/MoonStomper.apk'),
    path.join(ROOT, 'moonstomper_app/build/app/outputs/flutter-apk/app-release.apk'),
  ];
  const apk = candidates.find((p) => fs.existsSync(p)) || null;
  if (!apk) {
    fail('no native Android APK found', 'Build it with: flutter build apk --release (in moonstomper_app)');
  }
  if (fs.statSync(apk).size <= 0) fail(`${path.relative(ROOT, apk)} is empty`);

  const pubspecPath = path.join(ROOT, 'moonstomper_app/pubspec.yaml');
  if (!fs.existsSync(pubspecPath)) fail('moonstomper_app/pubspec.yaml is missing');
  const match = fs.readFileSync(pubspecPath, 'utf8').match(/^version:\s*([0-9]+\.[0-9]+\.[0-9]+)\+(\d+)/m);
  if (!match) fail('cannot read a X.Y.Z+N version from moonstomper_app/pubspec.yaml');

  const [, pubVersion] = match;
  if (pubVersion !== String(version)) {
    fail(
      `tag version ${version} does not match the Flutter build version ${pubVersion}`,
      'The APK is stamped with pubspec.yaml; publish the version that was actually built.',
    );
  }

  return apk;
}

function collectMobileDifferentialAssets(version) {
  const patchDir = path.join(ROOT, 'beta/mobile/patches');
  const manifestPath = path.join(patchDir, 'update-manifest.android.json');
  if (!fs.existsSync(manifestPath)) return [];

  const manifest = readJson(manifestPath);
  if (String(manifest.latestVersion) !== String(version)) {
    warn(`Ignoring stale update-manifest.android.json (version ${manifest.latestVersion} != ${version})`);
    return [];
  }

  const extra = [];
  for (const patch of manifest.patches || []) {
    const pFile = path.join(patchDir, patch.fileName);
    if (!fs.existsSync(pFile)) {
      fail(`Android differential manifest references missing patch ${patch.fileName}`);
    }
    extra.push({
      path: pFile,
      name: patch.fileName,
      size: fs.statSync(pFile).size,
      sha256: sha256(pFile),
    });
  }

  extra.push({
    path: manifestPath,
    name: 'update-manifest.android.json',
    size: fs.statSync(manifestPath).size,
    sha256: sha256(manifestPath),
    isManifest: true,
  });

  return extra;
}

function legacyAssets(platform) {
  const candidates = platform === 'pc'
    ? ['beta/pc/MoonStomperChat-Setup (webpage based).exe']
    : ['beta/mobile/MoonStomperChat-v0.1.34 (webpage based).apk'];
  return candidates.map((p) => path.join(ROOT, p)).filter((p) => fs.existsSync(p));
}

function releaseNotes(version) {
  try {
    const raw = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    const regex = new RegExp(`##\\s*\\[${version}\\][^\n]*\n([\\s\\S]*?)(?=\n##\\s*\\[|$)`);
    const match = raw.match(regex);
    if (match && match[1]) return match[1].trim();
  } catch {}
  return `Release notes for v${version}`;
}

function assetEntry(platform, version, localFile) {
  return {
    path: localFile,
    name: artifactName(platform, version),
    size: fs.statSync(localFile).size,
    sha256: sha256(localFile),
  };
}

export function assetBlock(assets) {
  const lines = ['**Downloads**'];
  for (const asset of assets) {
    const size = asset.size ?? fs.statSync(asset.path).size;
    const digest = asset.sha256 ?? sha256(asset.path);
    lines.push(`- \`${asset.name}\` (${humanSize(size)})`);
    lines.push(`  SHA-256: \`${digest}\``);
  }
  if (assets.some((a) => a.legacy)) {
    lines.push('', '_Files marked as webpage-shell are legacy and are not version-stamped._');
  }
  return lines.join('\n');
}

/**
 * Builds the GitHub release body: user-facing notes first, then the asset
 * list inside a collapsed block. The SHA-256 lines stay machine-readable for
 * the update endpoints, but they are not part of the visible release notes.
 */
export function releaseBody({ platforms, notes, assets }) {
  const details = assetBlock(assets);
  return [
    `**Platform:** ${platformLabel(platforms)}`,
    '',
    notes,
    '',
    '---',
    '',
    '<details>',
    '<summary>Download details</summary>',
    '',
    details,
    '',
    '</details>',
  ].join('\n');
}

function stageFiles(assets, tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `moonstomper-${tag}-`));
  try {
    const files = assets.map((asset) => {
      const dest = path.join(dir, asset.name);
      fs.copyFileSync(asset.path, dest);
      return dest;
    });
    return { dir, files };
  } catch (err) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    throw err;
  }
}

function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const prune = argv.includes('--prune');
  const includeLegacy = argv.includes('--include-legacy');
  const allowDirty = argv.includes('--allow-dirty');
  const scopeArg = argv.find((a) => !a.startsWith('--')) || 'all';

  if (!['pc', 'mobile', 'all'].includes(scopeArg)) {
    fail(`Unknown scope "${scopeArg}". Expected pc, mobile or all.`);
  }

  const packageVersion = readJson(path.join(ROOT, 'package.json')).version;
  const pubspecRaw = fs.readFileSync(path.join(ROOT, 'moonstomper_app/pubspec.yaml'), 'utf8');
  const pubspecVersion = (pubspecRaw.match(/^version:\s*(\d+\.\d+\.\d+)/m) || [])[1];

  if (!packageVersion) fail('package.json has no version');
  if (!pubspecVersion) fail('moonstomper_app/pubspec.yaml has no version');

  const mirrorPath = path.join(ROOT, 'beta/version.json');
  let mirror = null;
  try { mirror = readJson(mirrorPath); } catch {}
  if (!mirror || mirror.pc !== packageVersion || mirror.mobile !== pubspecVersion) {
    fail(
      'beta/version.json does not match its sources (package.json / pubspec.yaml)',
      'Run: npm run version:sync - and commit the result before releasing.',
    );
  }

  let headSha = null;
  try {
    headSha = git(['rev-parse', 'HEAD']);
  } catch {
    fail('not a git repository (or git is unavailable)');
  }

  if (!allowDirty) {
    const dirty = git(['status', '--porcelain'])
      .split('\n')
      .map((line) => line.trimEnd())
      .filter(Boolean);

    if (dirty.length > 0) {
      fail(
        `working tree is dirty (${dirty.length} path(s)); a release must be built from a committed tree`,
        `Commit or discard these paths first:\n  ${dirty.slice(0, 12).join('\n  ')}${dirty.length > 12 ? `\n  ... ${dirty.length - 12} more` : ''}`,
      );
    }
  }

  let releases;
  try {
    releases = selectReleases({ pcVersion: packageVersion, mobileVersion: pubspecVersion, scope: scopeArg });
  } catch (err) {
    fail(err.message);
  }

  const plans = releases.map((release) => {
    const assets = [];
    for (const platform of release.platforms) {
      const localFile = platform === 'pc'
        ? verifyPcArtifact(release.version, headSha)
        : verifyMobileArtifact(release.version);
      assets.push(assetEntry(platform, release.version, localFile));

      if (platform === 'pc') {
        assets.push(...collectPcVelopackAssets(release.version));
      } else if (platform === 'mobile') {
        assets.push(...collectMobileDifferentialAssets(release.version));
      }

      if (includeLegacy) {
        const legacy = legacyAssets(platform);
        if (legacy.length > 0) {
          warn(`legacy webpage-shell assets are being uploaded with --include-legacy; their embedded version is not v${release.version}`);
          for (const file of legacy) {
            assets.push({ path: file, name: path.basename(file), legacy: true });
          }
        }
      }
    }

    try {
      validateReleaseAssets(assets);
    } catch (err) {
      fail(`Asset validation failed for ${release.tag}: ${err.message}`);
    }

    return {
      ...release,
      assets,
      notes: releaseBody({
        platforms: release.platforms,
        notes: releaseNotes(release.version),
        assets,
      }),
    };
  });

  if (dryRun) {
    console.log('[Release] DRY RUN - nothing will be uploaded and gh will not be called.');
    console.log(`[Release] Repo: ${GITHUB_REPO}  HEAD: ${headSha.slice(0, 7)}`);
    console.log(`[Release] Sources: package.json ${packageVersion} (pc), pubspec.yaml ${pubspecVersion} (mobile)`);
    for (const plan of plans) {
      const { binaries, manifests } = splitAssetsAndManifests(plan.assets);
      console.log(`\n[Release] Would create ${plan.tag} ("${plan.title}")`);
      console.log(`[Release]   phase 1 (binaries) : ${binaries.map((a) => a.name).join(', ')}`);
      console.log(`[Release]   phase 2 (manifests): ${manifests.map((a) => a.name).join(', ') || '(none)'}`);
      for (const asset of plan.assets) {
        console.log(`[Release]   asset    : ${path.relative(ROOT, asset.path)} -> ${asset.name} (${humanSize(asset.size)})`);
        console.log(`[Release]   sha256   : ${asset.name} ${asset.sha256}`);
      }
    }
    console.log('\n[Release] Dry run complete: all guards passed.');
    return;
  }

  for (const plan of plans) {
    if (releaseExists(plan.tag)) {
      fail(
        `release ${plan.tag} already exists; refusing to add assets or rewrite notes`,
        'Publish a new version instead. If the existing release is broken, delete it in the GitHub UI first.',
      );
    }

    const notesFile = path.join(os.tmpdir(), `moonstomper-notes-${plan.tag}-${process.pid}.md`);
    fs.writeFileSync(notesFile, plan.notes, 'utf8');

    const { binaries, manifests } = splitAssetsAndManifests(plan.assets);
    let stagedBinaries = null;
    let stagedManifests = null;
    let failure = null;

    try {
      console.log(`\n[Release] Creating draft ${plan.tag} (phase 1: ${binaries.length} binary asset(s))...`);
      stagedBinaries = stageFiles(binaries, `${plan.tag}-bin`);
      execFileSync(
        'gh',
        [
          'release', 'create', plan.tag,
          ...stagedBinaries.files,
          '--repo', GITHUB_REPO,
          '--title', plan.title,
          '--notes-file', notesFile,
          '--draft',
        ],
        { stdio: 'inherit' },
      );

      // Verify all binary assets exist on GitHub before publishing manifests
      const binView = JSON.parse(
        execFileSync(
          'gh',
          ['release', 'view', plan.tag, '--repo', GITHUB_REPO, '--json', 'assets'],
          { encoding: 'utf8' },
        ),
      );
      const uploadedBins = new Set((binView.assets || []).map((a) => a.name));
      const missingBins = binaries.map((a) => a.name).filter((name) => !uploadedBins.has(name));
      if (missingBins.length > 0) {
        failure = {
          message: `draft ${plan.tag} is missing binary assets: ${missingBins.join(', ')}`,
          hint: 'Manifests were NOT uploaded. Delete the draft in GitHub UI and retry.',
        };
      } else {
        if (manifests.length > 0) {
          console.log(`[Release] Phase 2: uploading ${manifests.length} manifest(s)...`);
          stagedManifests = stageFiles(manifests, `${plan.tag}-manifest`);
          execFileSync(
            'gh',
            [
              'release', 'upload', plan.tag,
              ...stagedManifests.files,
              '--repo', GITHUB_REPO,
              '--clobber',
            ],
            { stdio: 'inherit' },
          );
          const finalView = JSON.parse(
            execFileSync(
              'gh',
              ['release', 'view', plan.tag, '--repo', GITHUB_REPO, '--json', 'assets'],
              { encoding: 'utf8' },
            ),
          );
          const uploadedAll = new Set((finalView.assets || []).map((a) => a.name));
          const missingManifests = manifests.map((a) => a.name).filter((name) => !uploadedAll.has(name));
          if (missingManifests.length > 0) {
            throw new Error(`Manifest upload verification failed: missing ${missingManifests.join(', ')}`);
          }
        }

        execFileSync('gh', ['release', 'edit', plan.tag, '--draft=false', '--repo', GITHUB_REPO], {
          stdio: 'inherit',
        });
        console.log(`[Release] Published ${plan.tag} with ${plan.assets.length} asset(s):`);
        for (const asset of plan.assets) console.log(`[Release]   ${asset.name}`);
      }
    } catch (err) {
      failure = { message: `publishing ${plan.tag} failed: ${err.message}` };
      if (releaseExists(plan.tag)) {
        failure.hint = 'The release was created as a draft or partially assembled: delete it in the GitHub UI before retrying; do not re-run with the same tag.';
      }
    } finally {
      try { fs.unlinkSync(notesFile); } catch {}
      if (stagedBinaries) try { fs.rmSync(stagedBinaries.dir, { recursive: true, force: true }); } catch {}
      if (stagedManifests) try { fs.rmSync(stagedManifests.dir, { recursive: true, force: true }); } catch {}
    }

    if (failure) fail(failure.message, failure.hint);
  }

  console.log('\n[Release] SUCCESS.');
  if (prune) {
    try {
      prunePerPlatform({ repo: GITHUB_REPO, keepPerPlatform: 10, apply: true });
    } catch (err) {
      console.warn(`[Release] Retention cleanup skipped: ${err.message}`);
    }
  } else {
    console.log('[Release] No retention pruning (pass --prune to delete assets older than the newest 10 per platform).');
  }
  console.log('[Release] Cloudflare Worker serves updates at:');
  console.log('  - PC Installer / Velopack: https://moonstepdownload.voltz-01.workers.dev/pc');
  console.log('  - Windows Velopack Feed:   https://moonstepdownload.voltz-01.workers.dev/windows/releases.win.json');
  console.log('  - Mobile APK:              https://moonstepdownload.voltz-01.workers.dev/mobile');
  console.log('  - Android Manifest:        https://moonstepdownload.voltz-01.workers.dev/android/manifest.json');
  console.log('[Release] Prior releases were left untouched (use --prune for retention cleanup).');
}

function releaseExists(tag) {
  try {
    execFileSync('gh', ['release', 'view', tag, '--repo', GITHUB_REPO], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) main();
