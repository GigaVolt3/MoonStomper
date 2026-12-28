#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_MAX_PATCH_RATIO,
  androidPatchFilename,
  buildAndroidManifest,
  sha256File,
  shouldPublishPatch,
} from './release-manifest.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    apk: path.join(ROOT, 'moonstomper_app/build/app/outputs/flutter-apk/app-release.apk'),
    version: null,
    versionCode: null,
    packageId: 'com.moonstomper.chat',
    outDir: path.join(ROOT, 'beta/mobile/patches'),
    previousDir: path.join(ROOT, 'beta/mobile/previous'),
    fetchPrevious: false,
    historyWindow: 5,
    maxRatio: DEFAULT_MAX_PATCH_RATIO,
    repo: 'GigaVolt3/MoonStomper',
    signingCertSha256: null,
    minSupportedVersion: '0.1.0',
    isMandatory: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apk' && argv[i + 1]) opts.apk = path.resolve(argv[++i]);
    else if (arg === '--version' && argv[i + 1]) opts.version = argv[++i];
    else if (arg === '--version-code' && argv[i + 1]) opts.versionCode = Number(argv[++i]);
    else if (arg === '--package-id' && argv[i + 1]) opts.packageId = argv[++i];
    else if (arg === '--out-dir' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (arg === '--previous-dir' && argv[i + 1]) opts.previousDir = path.resolve(argv[++i]);
    else if (arg === '--fetch-previous') opts.fetchPrevious = true;
    else if (arg === '--history-window' && argv[i + 1]) opts.historyWindow = Number(argv[++i]);
    else if (arg === '--max-ratio' && argv[i + 1]) opts.maxRatio = Number(argv[++i]);
    else if (arg === '--repo' && argv[i + 1]) opts.repo = argv[++i];
    else if (arg === '--signing-cert' && argv[i + 1]) opts.signingCertSha256 = argv[++i];
    else if (arg === '--min-supported' && argv[i + 1]) opts.minSupportedVersion = argv[++i];
    else if (arg === '--mandatory') opts.isMandatory = true;
  }
  return opts;
}

function readPubspecMeta() {
  const pubspecPath = path.join(ROOT, 'moonstomper_app/pubspec.yaml');
  if (!fs.existsSync(pubspecPath)) return { version: null, versionCode: null };
  const raw = fs.readFileSync(pubspecPath, 'utf8');
  const m = raw.match(/^version:\s*(\d+\.\d+\.\d+)\+(\d+)/m);
  return m ? { version: m[1], versionCode: Number(m[2]) } : { version: null, versionCode: null };
}

function extractSigningCertSha256(apkPath) {
  const candidates = ['apksigner', 'apksigner.bat'];
  const androidSdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (androidSdk && fs.existsSync(path.join(androidSdk, 'build-tools'))) {
    const dirs = fs.readdirSync(path.join(androidSdk, 'build-tools')).sort().reverse();
    for (const d of dirs) {
      for (const bin of ['apksigner', 'apksigner.bat']) {
        const p = path.join(androidSdk, 'build-tools', d, bin);
        if (fs.existsSync(p)) candidates.unshift(p);
      }
    }
  }

  for (const bin of candidates) {
    try {
      const out = execFileSync(bin, ['verify', '--print-certs', apkPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const m = out.match(/Signer #1 certificate SHA-256 digest:\s*([a-fA-F0-9]{64})/i);
      if (m) return m[1].toLowerCase();
    } catch {}
  }

  try {
    const out = execFileSync('keytool', ['-printcert', '-jarfile', apkPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const m = out.match(/SHA256:\s*([a-fA-F0-9:]{64,95})/i);
    if (m) return m[1].replace(/:/g, '').toLowerCase();
  } catch {}

  return null;
}

function detectDiffBackend() {
  try {
    execFileSync('which', ['bsdiff'], { stdio: 'pipe' });
    execFileSync('which', ['bspatch'], { stdio: 'pipe' });
    return 'bsdiff-cli';
  } catch {}

  try {
    execFileSync('bsdiff', [], { stdio: 'pipe' });
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      try {
        execFileSync('bspatch', [], { stdio: 'pipe' });
      } catch (err2) {
        if (err2 && err2.code !== 'ENOENT') return 'bsdiff-cli';
      }
    }
  }

  for (const py of ['python3', 'python']) {
    try {
      execFileSync(py, ['-c', 'import bsdiff4'], { stdio: 'pipe' });
      return `python:${py}`;
    } catch {}
  }
  return null;
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
      if (err) reject(err);
      else resolve();
    });
  });
}

// bsdiff keeps about 18 times the size of the APK in memory. Leave a third of
// the memory free, so several patches at once do not push the machine to swap.
export function patchesAtOnce(apkSize, totalMemory = os.totalmem()) {
  return Math.max(1, Math.floor((totalMemory * 0.67) / (apkSize * 18)));
}

// Runs `work` for every item, at most `limit` at a time. Results keep the order.
export async function mapLimited(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function runBsdiffAndVerify(backend, oldApk, newApk, patchFile) {
  // Several of these run at once, so the name comes from the patch.
  const verifyOut = path.join(os.tmpdir(), `moonstomper-verify-${process.pid}-${path.basename(patchFile)}.apk`);
  try {
    if (backend === 'bsdiff-cli') {
      await run('bsdiff', [oldApk, newApk, patchFile]);
      await run('bspatch', [oldApk, verifyOut, patchFile]);
    } else if (backend && backend.startsWith('python:')) {
      const py = backend.split(':')[1];
      await run(py, [
        '-c',
        'import sys, bsdiff4; bsdiff4.file_diff(sys.argv[1], sys.argv[2], sys.argv[3]); bsdiff4.file_patch(sys.argv[1], sys.argv[4], sys.argv[3])',
        oldApk,
        newApk,
        patchFile,
        verifyOut,
      ]);
    } else {
      throw new Error('No bsdiff/bspatch binary or Python bsdiff4 module found');
    }

    const expectedSha = sha256File(newApk);
    const actualSha = sha256File(verifyOut);
    if (actualSha !== expectedSha) {
      throw new Error(`Patch self-verification failed: reconstructed SHA-256 ${actualSha} !== ${expectedSha}`);
    }
  } finally {
    try { if (fs.existsSync(verifyOut)) fs.unlinkSync(verifyOut); } catch {}
  }
}

async function fetchPreviousApksFromGitHub({ repo, currentVersion, previousDir, historyWindow }) {
  fs.mkdirSync(previousDir, { recursive: true });
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_MEDIA_TOKEN || '';
  const headers = {
    'User-Agent': 'MoonStomper-Release-Automation',
    Accept: 'application/vnd.github.v3+json',
  };
  if (token) headers.Authorization = `token ${token}`;

  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=20`, { headers });
  if (!res.ok) {
    // Fail closed: falling back to unverified local bases can generate patches
    // against APK bytes no user has installed (wrong-base patch bug).
    throw new Error(
      `[AndroidPatch] Could not list releases from ${repo} (HTTP ${res.status}). Refusing to generate patches from unverified local bases; set GITHUB_TOKEN (e.g. GITHUB_TOKEN=$(gh auth token)) and retry.`,
    );
  }
  const releases = await res.json();
  let fetched = 0;
  const verifiedBases = new Map();

  for (const rel of releases) {
    if (!rel || rel.draft || rel.prerelease) continue;
    const tagMatch = String(rel.tag_name || '').match(/^(?:(pc|mobile)-)?v?(\d+\.\d+\.\d+)$/i);
    if (!tagMatch) continue;
    if (tagMatch[1] && tagMatch[1].toLowerCase() !== 'mobile') continue;
    const ver = tagMatch[2];
    if (ver === currentVersion) continue;

    const apkAsset = (rel.assets || []).find(
      (a) => a && typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk') && !a.name.toLowerCase().includes('webpage'),
    );
    if (!apkAsset) continue;

    const dest = path.join(previousDir, `MoonStomper-${ver}.apk`);
    // Never trust a cached base APK blindly: a stale local build with the same
    // filename produces a patch that reconstructs garbage on users' phones
    // (installed APK is the published asset), failing SHA verification and
    // silently falling back to a full download. Validate size + asset digest.
    const expectedSha =
      typeof apkAsset.digest === 'string' && apkAsset.digest.startsWith('sha256:')
        ? apkAsset.digest.slice('sha256:'.length).toLowerCase()
        : null;
    const cacheValid =
      fs.existsSync(dest) &&
      (typeof apkAsset.size !== 'number' || fs.statSync(dest).size === apkAsset.size) &&
      (!expectedSha || sha256File(dest) === expectedSha);
    if (!cacheValid) {
      if (fs.existsSync(dest)) {
        console.warn(
          `[AndroidPatch] Cached ${dest} does not match release asset ${apkAsset.name} (size/sha256); discarding and re-downloading.`,
        );
        fs.unlinkSync(dest);
      }
      console.log(`[AndroidPatch] Downloading previous APK ${apkAsset.name} (v${ver})...`);
      const dlHeaders = { 'User-Agent': 'MoonStomper-Release-Automation', Accept: 'application/octet-stream' };
      if (token) dlHeaders.Authorization = `token ${token}`;
      const dlRes = await fetch(apkAsset.url, { headers: dlHeaders, redirect: 'follow' });
      if (!dlRes.ok) {
        console.warn(`[AndroidPatch] Failed to download ${apkAsset.name}: HTTP ${dlRes.status}`);
        continue;
      }
      const buf = Buffer.from(await dlRes.arrayBuffer());
      fs.writeFileSync(dest, buf);
      if (expectedSha && sha256File(dest) !== expectedSha) {
        console.warn(`[AndroidPatch] Downloaded ${apkAsset.name} SHA-256 mismatch; discarding.`);
        fs.unlinkSync(dest);
        continue;
      }
    }
    verifiedBases.set(ver, expectedSha || sha256File(dest));
    fetched++;
    if (fetched >= historyWindow) break;
  }
  return verifiedBases;
}

export async function generateAndroidPatches(opts) {
  if (!fs.existsSync(opts.apk)) {
    throw new Error(`Target APK does not exist: ${opts.apk}`);
  }

  const pub = readPubspecMeta();
  const version = opts.version || pub.version;
  const versionCode = opts.versionCode ?? pub.versionCode;
  if (!version) throw new Error('Could not determine target APK version');

  fs.mkdirSync(opts.outDir, { recursive: true });
  const targetApkName = `MoonStomper-${version}.apk`;
  const targetApkDest = path.join(opts.outDir, targetApkName);
  if (path.resolve(opts.apk) !== path.resolve(targetApkDest)) {
    fs.copyFileSync(opts.apk, targetApkDest);
  }

  const fullSize = fs.statSync(targetApkDest).size;
  const fullSha = sha256File(targetApkDest);
  const certSha = opts.signingCertSha256 || extractSigningCertSha256(targetApkDest);

  let verifiedBases = null;
  if (opts.fetchPrevious) {
    verifiedBases = await fetchPreviousApksFromGitHub({
      repo: opts.repo,
      currentVersion: version,
      previousDir: opts.previousDir,
      historyWindow: opts.historyWindow,
    });
  } else {
    console.warn(
      '[AndroidPatch] WARNING: --fetch-previous not set; patch bases in previousDir are NOT verified against published release assets. A stale local build here generates patches that fail on users phones.',
    );
  }

  const prevFiles = fs.existsSync(opts.previousDir)
    ? fs.readdirSync(opts.previousDir)
        .filter((f) => /^MoonStomper-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.apk$/i.test(f))
        .map((f) => ({
          file: path.join(opts.previousDir, f),
          version: f.match(/^MoonStomper-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.apk$/i)[1],
        }))
        .filter((entry) => entry.version !== version)
        // Deterministic selection: newest versions first (readdir order is unspecified).
        .sort((a, b) => {
          const pa = a.version.split(/[-.]/).map((s) => Number(s) || 0);
          const pb = b.version.split(/[-.]/).map((s) => Number(s) || 0);
          for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
            const d = (pb[i] || 0) - (pa[i] || 0);
            if (d) return d;
          }
          return 0;
        })
        .slice(0, opts.historyWindow)
    : [];

  // Hard guarantee: with --fetch-previous, every base must be a digest-verified
  // published asset. Anything else aborts generation instead of emitting a
  // patch against bytes no installed user actually has.
  if (verifiedBases) {
    for (const prev of prevFiles) {
      const expected = verifiedBases.get(prev.version);
      if (!expected) {
        throw new Error(
          `[AndroidPatch] Refusing patch from unverified base v${prev.version} (${prev.file}): not among digest-verified fetched releases. Remove it from previousDir or check --history-window/fetch.`,
        );
      }
      const actual = sha256File(prev.file);
      if (actual !== expected) {
        throw new Error(
          `[AndroidPatch] Base APK SHA-256 mismatch for v${prev.version}: expected ${expected}, got ${actual}. Refusing to generate a patch against the wrong base.`,
        );
      }
    }
  }

  const patches = [];
  if (prevFiles.length > 0) {
    const backend = detectDiffBackend();
    if (!backend) {
      throw new Error(
        'Cannot generate Android BSDIFF patches: neither `bsdiff`/`bspatch` CLI nor Python `bsdiff4` is installed.',
      );
    }

    const made = await mapLimited(prevFiles, patchesAtOnce(fullSize), async (prev) => {
      const patchName = androidPatchFilename(prev.version, version);
      const patchPath = path.join(opts.outDir, patchName);
      console.log(`[AndroidPatch] Generating & verifying ${patchName}...`);
      await runBsdiffAndVerify(backend, prev.file, targetApkDest, patchPath);

      const patchSize = fs.statSync(patchPath).size;
      if (!shouldPublishPatch(patchSize, fullSize, opts.maxRatio)) {
        console.log(
          `[AndroidPatch] Skipping ${patchName}: size ${patchSize} >= ${(opts.maxRatio * 100).toFixed(0)}% of full APK (${fullSize})`,
        );
        fs.unlinkSync(patchPath);
        return null;
      }

      const patchSha = sha256File(patchPath);
      const sourceSha = sha256File(prev.file);
      const savings = (((fullSize - patchSize) / fullSize) * 100).toFixed(1);
      console.log(
        `[AndroidPatch] Verified ${patchName}: ${patchSize} bytes (${savings}% smaller than full APK)`,
      );

      return {
        fromVersion: prev.version,
        toVersion: version,
        toVersionCode: versionCode,
        algorithm: 'bsdiff4',
        fileName: patchName,
        size: patchSize,
        sha256: patchSha,
        targetSha256: fullSha,
        sourceSha256: sourceSha,
      };
    });
    patches.push(...made.filter(Boolean));
  } else {
    console.log('[AndroidPatch] No previous APKs found; emitting manifest with full APK only.');
  }

  const manifest = buildAndroidManifest({
    version,
    versionCode,
    packageId: opts.packageId,
    signingCertSha256: certSha,
    minSupportedVersion: opts.minSupportedVersion,
    isMandatory: opts.isMandatory,
    fullApk: {
      fileName: targetApkName,
      size: fullSize,
      sha256: fullSha,
    },
    patches,
  });

  const manifestPath = path.join(opts.outDir, 'update-manifest.android.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`[AndroidPatch] Wrote ${path.relative(ROOT, manifestPath)}`);
  return { manifestPath, manifest, outDir: opts.outDir };
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  const opts = parseArgs(process.argv.slice(2));
  generateAndroidPatches(opts).catch((err) => {
    console.error(`[AndroidPatch] FAILED: ${err.message}`);
    process.exit(1);
  });
}
