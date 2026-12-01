#!/usr/bin/env node








































import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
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

function verifyMobileArtifact(version) {
  const candidates = [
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
  const lines = ['**Assets**'];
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






function stageAssets(plan) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `moonstomper-${plan.tag}-`));
  try {
    const files = plan.assets.map((asset) => {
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
  const includeLegacy = argv.includes('--include-legacy');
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

    const names = new Set(assets.map((a) => a.name));
    if (names.size !== assets.length) {
      fail(`tag ${release.tag} would upload two different files under one asset name`, 'Refusing; check the build output names.');
    }

    return {
      ...release,
      assets,
      notes: `**Platform:** ${platformLabel(release.platforms)}\n\n${assetBlock(assets)}\n\n${releaseNotes(release.version)}`,
    };
  });


  if (dryRun) {
    console.log('[Release] DRY RUN - nothing will be uploaded and gh will not be called.');
    console.log(`[Release] Repo: ${GITHUB_REPO}  HEAD: ${headSha.slice(0, 7)}  tree: clean`);
    console.log(`[Release] Sources: package.json ${packageVersion} (pc), pubspec.yaml ${pubspecVersion} (mobile)`);
    for (const plan of plans) {
      console.log(`\n[Release] Would create ${plan.tag} ("${plan.title}")`);
      console.log(`[Release]   platforms: ${plan.platforms.join(' + ')}  version: ${plan.version}`);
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

    let staged = null;
    let failure = null;
    try {
      console.log(`\n[Release] Creating draft ${plan.tag}...`);
      staged = stageAssets(plan);
      execFileSync(
        'gh',
        [
          'release', 'create', plan.tag,
          ...staged.files,
          '--repo', GITHUB_REPO,
          '--title', plan.title,
          '--notes-file', notesFile,
          '--draft',
        ],
        { stdio: 'inherit' },
      );

      const view = JSON.parse(
        execFileSync(
          'gh',
          ['release', 'view', plan.tag, '--repo', GITHUB_REPO, '--json', 'assets,isDraft,url'],
          { encoding: 'utf8' },
        ),
      );
      const uploaded = new Set((view.assets || []).map((a) => a.name));
      const missing = plan.assets.map((a) => a.name).filter((name) => !uploaded.has(name));
      if (missing.length > 0) {
        failure = {
          message: `draft ${plan.tag} is missing ${missing.join(', ')}`,
          hint: 'The draft was left in place and is NOT visible to users. Delete it in the GitHub UI and retry.',
        };
      } else {
        execFileSync('gh', ['release', 'edit', plan.tag, '--draft=false', '--repo', GITHUB_REPO], {
          stdio: 'inherit',
        });
        console.log(`[Release] Published ${plan.tag} with ${plan.assets.length} asset(s):`);
        for (const asset of plan.assets) console.log(`[Release]   ${asset.name}`);
      }
    } catch (err) {
      failure = { message: `publishing ${plan.tag} failed: ${err.message}` };
      if (releaseExists(plan.tag)) {
        failure.hint = 'The release was created but not published. It is a draft or partially assembled: delete it in the GitHub UI before retrying; do not re-run with the same tag.';
      }
    } finally {


      try { fs.unlinkSync(notesFile); } catch {}
      if (staged) {
        try { fs.rmSync(staged.dir, { recursive: true, force: true }); } catch {}
      }
    }

    if (failure) fail(failure.message, failure.hint);
  }

  console.log('\n[Release] SUCCESS.');
  console.log('[Release] Cloudflare Worker serves the newest assets at:');
  console.log('  - PC:     https://moonstepdownload.voltz-01.workers.dev/pc');
  console.log('  - Mobile: https://moonstepdownload.voltz-01.workers.dev/mobile');
  console.log('[Release] Assets are version-stamped, so any earlier release can still be served:');
  console.log('  - pin:    set the Worker variable RELEASE_PIN, e.g. {"pc":"1.0.23"}');
  console.log('  - direct: /pc?v=1.0.23 or /mobile?v=1.0.23');
  console.log('[Release] Prior releases are retained; nothing is deleted or overwritten.');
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
