#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_MAX_PATCH_RATIO,
  normalizeAndPruneVelopackFeed,
  sha256File,
} from './release-manifest.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function fail(message) {
  console.error(`\n[Build] FAILED: ${message}`);
  process.exit(1);
}

function findVpkBinary() {
  const candidates = [
    'vpk',
    path.join(process.env.USERPROFILE || '', '.dotnet', 'tools', 'vpk.exe'),
    path.join(process.env.HOME || '', '.dotnet', 'tools', 'vpk'),
  ].filter(Boolean);

  for (const bin of candidates) {
    for (const probeArg of ['--help', '--version']) {
      try {
        execFileSync(bin, [probeArg], { stdio: 'pipe' });
        return bin;
      } catch {}
    }
  }
  return null;
}

function findMakensis() {
  const candidates = [
    'makensis',
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ];
  for (const bin of candidates) {
    try {
      if (bin === 'makensis') {
        execSync('where makensis', { stdio: 'pipe' });
        return 'makensis';
      }
      if (fs.existsSync(bin)) return `"${bin}"`;
    } catch {}
  }
  return null;
}

function findSignTool() {
  if (process.env.SIGNTOOL_PATH && fs.existsSync(process.env.SIGNTOOL_PATH)) {
    return process.env.SIGNTOOL_PATH;
  }
  try {
    execSync('where signtool', { stdio: 'pipe' });
    return 'signtool';
  } catch {}
  const kitsRoot = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  try {
    const versions = fs.readdirSync(kitsRoot).sort().reverse();
    for (const ver of versions) {
      const candidate = path.join(kitsRoot, ver, 'x64', 'signtool.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch {}
  return null;
}

// Optional Authenticode signing. Preferred: WINDOWS_CERT_THUMBPRINT signs
// with a certificate in the Windows store via /sha1, so no password is ever
// passed. Fallback: WINDOWS_PFX_PATH + WINDOWS_PFX_PASSWORD (/p), where
// signtool has no password-from-env/stdin mode - the password is visible in
// local process listings only, so use that path solely on ephemeral
// single-purpose build machines/runners. Returns false when unset.
export function buildSignToolArgs({ filePath, pfxPath = '', password = '', thumbprint = '' } = {}) {
  const args = ['sign', '/fd', 'SHA256'];
  if (thumbprint) {
    args.push('/sha1', thumbprint);
  } else {
    args.push('/f', pfxPath, '/p', password);
  }
  args.push('/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', filePath);
  return args;
}

function signWindowsBinary(filePath) {
  const thumbprint = process.env.WINDOWS_CERT_THUMBPRINT || '';
  const pfxPath = process.env.WINDOWS_PFX_PATH || '';
  if (!thumbprint && !pfxPath) return false;
  const password = process.env.WINDOWS_PFX_PASSWORD || '';
  if (!thumbprint && !password) {
    fail('WINDOWS_PFX_PATH is set but WINDOWS_PFX_PASSWORD is empty; refusing to build unsigned when signing was requested.');
  }
  if (!thumbprint && !fs.existsSync(pfxPath)) {
    fail(`WINDOWS_PFX_PATH does not exist: ${pfxPath}`);
  }
  const signtool = findSignTool();
  if (!signtool) {
    fail('signtool.exe not found; install the Windows SDK or set SIGNTOOL_PATH.');
  }
  console.log(`[Build] Authenticode-signing ${path.basename(filePath)} ...`);
  const out = execFileSync(signtool, buildSignToolArgs({ filePath, pfxPath, password, thumbprint }), { encoding: 'utf8' });
  if (out) console.log(password ? out.split(password).join('[removed]').trim() : out.trim());
  try {
    execFileSync(signtool, ['verify', '/v', filePath], { stdio: 'pipe' });
  } catch {
    console.warn('[Build] signtool verify reported a chain warning (common for self-signed certs); signature was still applied.');
  }
  return true;
}

async function fetchPreviousVelopackNupkgs({ repo, currentVersion, velopackDir, historyWindow = 5 }) {
  fs.mkdirSync(velopackDir, { recursive: true });
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_MEDIA_TOKEN || '';
  const headers = {
    'User-Agent': 'MoonStomper-Release-Automation',
    Accept: 'application/vnd.github.v3+json',
  };
  if (token) headers.Authorization = `token ${token}`;

  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=20`, { headers });
  if (!res.ok) {
    // Fail closed: falling back to unverified local bases can emit Velopack
    // deltas against packages no user has installed (wrong-base delta bug).
    throw new Error(
      `[Build] Could not query previous releases from ${repo} (HTTP ${res.status}). Refusing to build deltas from unverified local bases; set GITHUB_TOKEN (e.g. GITHUB_TOKEN=$(gh auth token)) and retry.`,
    );
  }

  const releases = await res.json();
  let fetched = 0;
  const verifiedBases = new Set();

  for (const rel of releases) {
    if (!rel || rel.draft || rel.prerelease) continue;
    const tagMatch = String(rel.tag_name || '').match(/^(?:(pc|mobile)-)?v?(\d+\.\d+\.\d+)$/i);
    if (!tagMatch) continue;
    if (tagMatch[1] && tagMatch[1].toLowerCase() !== 'pc') continue;
    const ver = tagMatch[2];
    if (ver === currentVersion) continue;

    const fullNupkg = (rel.assets || []).find(
      (a) => a && typeof a.name === 'string' && a.name.toLowerCase() === `moonstomper-${ver}-full.nupkg`,
    );
    if (!fullNupkg) continue;

    const dest = path.join(velopackDir, fullNupkg.name);
    // Same stale-cache hazard as Android patch bases: a mismatched cached
    // full NUPKG yields deltas that fail reconstruction on user machines.
    const expectedSha =
      typeof fullNupkg.digest === 'string' && fullNupkg.digest.startsWith('sha256:')
        ? fullNupkg.digest.slice('sha256:'.length).toLowerCase()
        : null;
    const cacheValid =
      fs.existsSync(dest) &&
      (typeof fullNupkg.size !== 'number' || fs.statSync(dest).size === fullNupkg.size) &&
      (!expectedSha || sha256File(dest) === expectedSha);
    if (!cacheValid) {
      if (fs.existsSync(dest)) {
        console.warn(
          `[Build] Cached ${dest} does not match release asset ${fullNupkg.name} (size/sha256); discarding and re-downloading.`,
        );
        fs.unlinkSync(dest);
      }
      console.log(`[Build] Downloading previous Velopack base ${fullNupkg.name}...`);
      const dlHeaders = { 'User-Agent': 'MoonStomper-Release-Automation', Accept: 'application/octet-stream' };
      if (token) dlHeaders.Authorization = `token ${token}`;
      const dlRes = await fetch(fullNupkg.url, { headers: dlHeaders, redirect: 'follow' });
      if (!dlRes.ok) {
        console.warn(`[Build] Failed to download ${fullNupkg.name}: HTTP ${dlRes.status}`);
        continue;
      }
      fs.writeFileSync(dest, Buffer.from(await dlRes.arrayBuffer()));
      if (expectedSha && sha256File(dest) !== expectedSha) {
        console.warn(`[Build] Downloaded ${fullNupkg.name} SHA-256 mismatch; discarding.`);
        fs.unlinkSync(dest);
        continue;
      }
    }
    verifiedBases.add(fullNupkg.name.toLowerCase());

    const feedAsset = (rel.assets || []).find((a) => a && a.name === 'releases.win.json');
    if (feedAsset && fetched === 0) {
      const dlHeaders = { 'User-Agent': 'MoonStomper-Release-Automation', Accept: 'application/octet-stream' };
      if (token) dlHeaders.Authorization = `token ${token}`;
      const feedRes = await fetch(feedAsset.url, { headers: dlHeaders, redirect: 'follow' });
      if (feedRes.ok) {
        fs.writeFileSync(path.join(velopackDir, 'releases.win.json'), Buffer.from(await feedRes.arrayBuffer()));
      }
    }

    fetched++;
    if (fetched >= historyWindow) break;
  }
  return verifiedBases;
}

async function main() {
  const argv = process.argv.slice(2);
  const fetchPrev = argv.includes('--fetch-previous') || process.env.CI === 'true';
  const requireVelopack = argv.includes('--velopack') || process.env.REQUIRE_VELOPACK === '1';
  const skipFlutterBuild = argv.includes('--skip-flutter-build');
  const positionalVer = argv.find((a) => !a.startsWith('--'));

  let appVer = '1.0.1';
  try {
    const versionJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'beta/version.json'), 'utf8'));
    appVer = versionJson.pc || appVer;
  } catch {}
  if (positionalVer) appVer = positionalVer;

  if (!/^\d+\.\d+\.\d+$/.test(appVer)) {
    fail(`version "${appVer}" is not X.Y.Z; refusing to stamp an unversioned installer`);
  }

  console.log('========================================================');
  console.log(`  MoonStomper Client - Full Build & Package (v${appVer})`);
  console.log('========================================================\n');

  if (!skipFlutterBuild) {
    console.log('[1/4] Compiling Flutter Windows Release...');
    execSync('flutter build windows --release', {
      cwd: path.join(ROOT, 'moonstomper_app'),
      stdio: 'inherit',
    });
  } else {
    console.log('[1/4] Reusing existing Flutter Windows Release build (--skip-flutter-build)...');
  }

  const releaseDir = path.join(ROOT, 'moonstomper_app/build/windows/x64/runner/Release');
  if (!fs.existsSync(path.join(releaseDir, 'moonstomper_app.exe'))) {
    fail(`Missing compiled executable in ${path.relative(ROOT, releaseDir)}`);
  }

  // Sign before packaging so Velopack/NSIS ship the signed binary.
  signWindowsBinary(path.join(releaseDir, 'moonstomper_app.exe'));

  const betaPcDir = path.join(ROOT, 'beta/pc');
  const velopackDir = path.join(betaPcDir, 'velopack');
  fs.mkdirSync(betaPcDir, { recursive: true });

  console.log('\n[2/4] Packaging Windows Velopack Distribution...');
  const vpkBin = findVpkBinary();
  let velopackInfo = null;

  if (!vpkBin && requireVelopack) {
    fail('Velopack CLI (vpk) is required but not installed. Run: dotnet tool install -g vpk');
  }

  if (vpkBin) {
    fs.mkdirSync(velopackDir, { recursive: true });
    let verifiedBases = new Set();
    if (fetchPrev) {
      try {
        verifiedBases =
          (await fetchPreviousVelopackNupkgs({
            repo: 'GigaVolt3/MoonStomper',
            currentVersion: appVer,
            velopackDir,
          })) || new Set();
      } catch (err) {
        fail(err.message);
      }
    } else {
      console.warn(
        '[Build] WARNING: --fetch-previous not set; no Velopack delta bases will be trusted. Unverified previous packages in the output dir are purged so vpk cannot emit a delta against an unverified local build.',
      );
    }
    // Hard guarantee: vpk pack --delta uses whatever *-full.nupkg sits in the
    // output dir. Only digest-verified published releases may remain, so a
    // delta can never be generated against bytes users do not have installed.
    // Without --fetch-previous this degrades safely to a full-only package.
    for (const entry of fs.readdirSync(velopackDir)) {
      const isPackage = /^MoonStomper-.*-(full|delta)\.nupkg$/i.test(entry);
      const isStaleFeed = entry.toLowerCase() === 'releases.win.json' && !fetchPrev;
      if ((isPackage && !verifiedBases.has(entry.toLowerCase())) || isStaleFeed) {
        console.warn(
          `[Build] Purging unverified Velopack artifact ${entry} from output dir (delta bases must be digest-verified published releases).`,
        );
        try {
          fs.unlinkSync(path.join(velopackDir, entry));
        } catch {}
      }
    }

    const iconPath = path.join(ROOT, 'moonstomper_app/windows/runner/resources/app_icon.ico');
    execFileSync(
      vpkBin,
      [
        'pack',
        '--packId', 'MoonStomper',
        '--packVersion', appVer,
        '--packDir', releaseDir,
        '--mainExe', 'moonstomper_app.exe',
        '--runtime', 'win-x64',
        '--packTitle', 'MoonStomper',
        '--packAuthors', 'MoonStomper',
        '--icon', iconPath,
        '--outputDir', velopackDir,
        '--channel', 'win',
        '--delta', 'BestSpeed',
      ],
      { stdio: 'inherit' },
    );

    const feedPath = path.join(velopackDir, 'releases.win.json');
    if (!fs.existsSync(feedPath)) {
      fail('vpk pack completed but releases.win.json was not generated');
    }
    const rawFeed = JSON.parse(fs.readFileSync(feedPath, 'utf8'));
    const { feed: normalizedFeed, prunedDeltas } = normalizeAndPruneVelopackFeed(
      rawFeed,
      velopackDir,
      DEFAULT_MAX_PATCH_RATIO,
    );
    normalizedFeed.latestVersion = appVer;
    fs.writeFileSync(feedPath, `${JSON.stringify(normalizedFeed, null, 2)}\n`, 'utf8');

    if (prunedDeltas.length > 0) {
      console.log(`[Build] Pruned oversized Velopack delta(s): ${prunedDeltas.join(', ')}`);
    }

    const fullNupkg = path.join(velopackDir, `MoonStomper-${appVer}-full.nupkg`);
    const deltaNupkg = path.join(velopackDir, `MoonStomper-${appVer}-delta.nupkg`);
    const veloSetup = path.join(velopackDir, 'MoonStomper-win-Setup.exe');
    const veloPortable = path.join(velopackDir, 'MoonStomper-win-Portable.zip');

    if (!fs.existsSync(fullNupkg) || fs.statSync(fullNupkg).size <= 0) {
      fail(`Missing or empty Velopack full package: ${fullNupkg}`);
    }
    if (!fs.existsSync(veloSetup) || fs.statSync(veloSetup).size <= 0) {
      fail(`Missing or empty Velopack Setup.exe: ${veloSetup}`);
    }

    // Sign before hashing into velopackInfo so the manifest matches the shipped file.
    signWindowsBinary(veloSetup);

    velopackInfo = {
      feedFile: 'releases.win.json',
      fullNupkg: path.basename(fullNupkg),
      fullSha256: sha256File(fullNupkg),
      fullBytes: fs.statSync(fullNupkg).size,
      deltaNupkg: fs.existsSync(deltaNupkg) ? path.basename(deltaNupkg) : null,
      deltaSha256: fs.existsSync(deltaNupkg) ? sha256File(deltaNupkg) : null,
      deltaBytes: fs.existsSync(deltaNupkg) ? fs.statSync(deltaNupkg).size : null,
      setupExe: path.basename(veloSetup),
      setupSha256: sha256File(veloSetup),
      setupBytes: fs.statSync(veloSetup).size,
      portableZip: fs.existsSync(veloPortable) ? path.basename(veloPortable) : null,
      portableSha256: fs.existsSync(veloPortable) ? sha256File(veloPortable) : null,
      portableBytes: fs.existsSync(veloPortable) ? fs.statSync(veloPortable).size : null,
    };
  } else {
    console.log('[Build] Velopack CLI (vpk) not found; skipping Velopack NUPKG generation.');
  }

  console.log('\n[3/4] Generating Legacy NSIS / Setup Installer...');
  const makensis = findMakensis();
  const distDir = path.join(ROOT, 'moonstomper_app/dist');
  fs.mkdirSync(distDir, { recursive: true });
  const publishedInstaller = path.join(betaPcDir, 'MoonStomper-Setup.exe');

  if (makensis) {
    execSync(`${makensis} /DAPPVER=${appVer} installer.nsi`, {
      cwd: path.join(ROOT, 'moonstomper_app'),
      stdio: 'inherit',
    });
    const builtInstaller = path.join(distDir, 'MoonStomper-Setup.exe');
    if (!fs.existsSync(builtInstaller) || fs.statSync(builtInstaller).size <= 0) {
      fail(`NSIS reported success but ${path.relative(ROOT, builtInstaller)} is missing or empty`);
    }
    fs.copyFileSync(builtInstaller, publishedInstaller);
    // Sign before the manifest SHA256 is computed below.
    signWindowsBinary(publishedInstaller);
  } else if (velopackInfo) {
    fs.copyFileSync(path.join(velopackDir, velopackInfo.setupExe), publishedInstaller);
  } else {
    fail('Neither Velopack (vpk) nor NSIS (makensis.exe) is installed.');
  }

  console.log('\n[4/4] Writing build-manifest.json...');
  const publishedSize = fs.statSync(publishedInstaller).size;
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(publishedInstaller)).digest('hex');

  let gitSha = null;
  let gitDirty = null;
  try {
    gitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    gitDirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim().length > 0;
  } catch {}

  const manifest = {
    platform: 'pc',
    version: appVer,
    bytes: publishedSize,
    sha256,
    file: path.basename(publishedInstaller),
    velopack: velopackInfo,
    builtAt: new Date().toISOString(),
    gitSha,
    gitDirty,
  };
  fs.writeFileSync(
    path.join(betaPcDir, 'build-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );

  console.log('\n========================================================');
  console.log(`  BUILD SUCCESSFUL! (v${appVer})`);
  console.log(`  Setup:     ${path.relative(ROOT, publishedInstaller)} (${publishedSize} bytes)`);
  if (velopackInfo) {
    console.log(`  Velopack:  ${velopackInfo.fullNupkg} (${velopackInfo.fullBytes} bytes)`);
    if (velopackInfo.deltaNupkg) {
      console.log(`  Delta:     ${velopackInfo.deltaNupkg} (${velopackInfo.deltaBytes} bytes)`);
    }
    if (velopackInfo.portableZip) {
      console.log(`  Portable:  ${velopackInfo.portableZip} (${velopackInfo.portableBytes} bytes)`);
    }
  }
  console.log(`  Manifest:  beta/pc/build-manifest.json`);
  console.log(`  SHA256:    ${sha256}`);
  console.log('========================================================');
}

const invokedDirectly = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((err) => {
    fail(err && err.message ? err.message : String(err));
  });
}
