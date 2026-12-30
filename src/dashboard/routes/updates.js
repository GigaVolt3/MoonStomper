import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../..');



const releaseCache = new Map();
const RELEASE_CACHE_MAX = 8;


const CACHE_TTL_MS = 60 * 1000;

export function registerUpdateRoutes(app) {

  // Version files change only on deploy: cache by mtime instead of
  // re-reading and re-parsing them on every public poll.
  let versionCache = null;
  const getCurrentVersion = (platform = 'windows') => {
    const vPath = path.join(ROOT, 'beta/version.json');
    const pPath = path.join(ROOT, 'package.json');
    const stamp = (p) => { try { const s = fs.statSync(p); return `${s.mtimeMs}:${s.size}`; } catch { return 'missing'; } };
    const key = `${stamp(vPath)}|${stamp(pPath)}`;
    if (!versionCache || versionCache.key !== key) {
      let versions = null;
      try {
        if (fs.existsSync(vPath)) {
          const parsed = JSON.parse(fs.readFileSync(vPath, 'utf8'));
          versions = { mobile: parsed.mobile || '0.1.34', pc: parsed.pc || '1.0.1' };
        }
      } catch {}
      if (!versions) {
        try {
          const pJson = JSON.parse(fs.readFileSync(pPath, 'utf8'));
          const v = pJson.version || '1.0.1';
          versions = { mobile: v, pc: v };
        } catch {
          versions = { mobile: '1.0.1', pc: '1.0.1' };
        }
      }
      versionCache = { key, versions };
    }
    if (platform === 'android' || platform === 'mobile') return versionCache.versions.mobile;
    return versionCache.versions.pc;
  };





  app.get('/api/version', (req, res) => {
    res.json({
      version: getCurrentVersion(),
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      timestamp: Date.now()
    });
  });




  const getLatestReleaseInfo = async (platform, forceRefresh = false) => {
    // Cache under the normalized platform so made-up platform names cannot
    // churn the small cache; they all share the pc slot.
    const cacheKey = normalizePlatform(platform);
    const now = Date.now();
    const cached = releaseCache.get(cacheKey);
    if (!forceRefresh && cached && (now - cached.time < CACHE_TTL_MS)) {
      return cached.info;
    }

    const fallbackVersion = getCurrentVersion(platform);
    let releaseInfo = {
      latestVersion: fallbackVersion,
      releaseNotes: 'Latest MoonStomper maintenance release.',
      releaseDate: new Date().toISOString(),
      fileSize: 0
    };

    const releasePlatform = normalizePlatform(platform);

    try {
      const token = process.env.GITHUB_MEDIA_TOKEN || process.env.GITHUB_DB_TOKEN;
      const headers = {
        'User-Agent': 'MoonStomper-Updater',
        Accept: 'application/vnd.github.v3+json'
      };
      if (token) headers.Authorization = `token ${token}`;





      const releases = await getJson({
        hostname: 'api.github.com',
        path: '/repos/GigaVolt3/MoonStomper/releases?per_page=20',
        headers
      });

      const picked = pickReleaseForPlatform(releases, releasePlatform);
      const workerBase = process.env.MEDIA_WORKER_BASE_URL || 'https://moonstepdownload.voltz-01.workers.dev';

      if (picked) {
        releaseInfo.latestVersion = picked.version;
        releaseInfo.confirmed = true;
        releaseInfo.releasePlatform = picked.platform;
        releaseInfo.releaseNotes = picked.release.body || releaseInfo.releaseNotes;
        releaseInfo.releaseDate = picked.release.published_at || releaseInfo.releaseDate;
        releaseInfo.fileSize = picked.asset.size;

        const sha = shaForAsset(picked.release.body, picked.asset.name);
        if (sha) {
          releaseInfo.sha256 = sha;
        }

        const policyMeta = parseReleasePolicy(releaseInfo.releaseNotes);
        releaseInfo.minSupportedVersion = policyMeta.minSupportedVersion;
        releaseInfo.isMandatory = policyMeta.isMandatory;

        const hasManifestAsset = (picked.release.assets || []).some((a) =>
          a && (a.name === 'update-manifest.android.json' || a.name === 'releases.win.json'));
        let workerManifest = null;
        if (hasManifestAsset) {
          const manifestEndpoint = releasePlatform === 'mobile'
            ? `${workerBase}/android/manifest.json`
            : `${workerBase}/windows/releases.win.json`;
          workerManifest = await getJson(manifestEndpoint);
        }

        releaseInfo.differential = buildDifferentialSummary({
          releasePlatform,
          workerBase,
          picked,
          releases,
          workerManifest,
        });
        if (workerManifest && typeof workerManifest.isMandatory === 'boolean') {
          releaseInfo.isMandatory = releaseInfo.isMandatory || workerManifest.isMandatory;
        }
        if (workerManifest && workerManifest.minSupportedVersion) {
          releaseInfo.minSupportedVersion = workerManifest.minSupportedVersion;
        }
      } else {

        try {
          const manifestEndpoint = releasePlatform === 'mobile'
            ? `${workerBase}/android/manifest.json`
            : `${workerBase}/windows/releases.win.json`;
          const [workerData, workerManifest] = await Promise.all([
            getJson(`${workerBase}/version?platform=${releasePlatform}`),
            getJson(manifestEndpoint).catch(() => null),
          ]);

          const workerTag = parseReleaseTag(workerData && (workerData.tag || workerData.version));
          const workerApplies = workerData
            && workerTag
            && (workerData.platform == null || normalizePlatform(workerData.platform) === releasePlatform)
            && isTagApplicable(workerTag, releasePlatform);

          if (workerApplies) {
            releaseInfo.latestVersion = workerTag.version;
            releaseInfo.confirmed = true;
            releaseInfo.releaseNotes = workerData.release_notes || workerData.body || releaseInfo.releaseNotes;
            releaseInfo.releaseDate = workerData.published_at || releaseInfo.releaseDate;
            const asset = assetForPlatform({ assets: workerData.assets }, releasePlatform);
            if (asset) {
              releaseInfo.fileSize = asset.size;
              const sha = shaForAsset(releaseInfo.releaseNotes, asset.name);
              if (sha) releaseInfo.sha256 = sha;
            }

            // Differential metadata must not depend on the GitHub API pickup
            // above: that call fails whenever this host has no effective
            // token for the (private) repo, which silently forced every
            // client into full downloads. The worker manifests are public,
            // so build the same summary from them here.
            try {
              if (asset) {
                const synthPicked = {
                  version: workerTag.version,
                  platform: releasePlatform,
                  asset,
                  release: {
                    body: releaseInfo.releaseNotes || '',
                    assets: Array.isArray(workerData.assets) ? workerData.assets : [],
                  },
                };
                releaseInfo.differential = buildDifferentialSummary({
                  releasePlatform,
                  workerBase,
                  picked: synthPicked,
                  releases: [],
                  workerManifest,
                });
                if (workerManifest && typeof workerManifest.isMandatory === 'boolean') {
                  releaseInfo.isMandatory = releaseInfo.isMandatory || workerManifest.isMandatory;
                }
                if (workerManifest && workerManifest.minSupportedVersion) {
                  releaseInfo.minSupportedVersion = workerManifest.minSupportedVersion;
                }
              }
            } catch (_) {}
          }
        } catch (_) {}


        if (!releaseInfo.releaseNotes || releaseInfo.releaseNotes === 'Latest MoonStomper maintenance release.') {
          try {
            const raw = getChangelogRaw();
            if (raw) releaseInfo.releaseNotes = raw;
          } catch (_) {}
        }
      }

      if (!releaseCache.has(cacheKey) && releaseCache.size >= RELEASE_CACHE_MAX) {
        releaseCache.delete(releaseCache.keys().next().value);
      }
      releaseCache.set(cacheKey, { info: releaseInfo, time: now });
    } catch {

    }

    return releaseInfo;
  };





  // Anyone can ask for a fresh check, so together they get one every 10 seconds
  // per platform. Made-up platform names share one slot.
  const lastForcedAt = {};
  const mayForceRefresh = (platform) => {
    const slot = normalizePlatform(platform);
    if (Date.now() - (lastForcedAt[slot] || 0) < 10000) return false;
    lastForcedAt[slot] = Date.now();
    return true;
  };

  const handleUpdateCheck = async (req, res) => {
    const platform = String(req.query.platform || (process.platform === 'win32' ? 'windows' : 'android')).toLowerCase();
    const arch = (req.query.arch || process.arch || 'x64').toLowerCase();
    const clientVersion = req.query.currentVersion || req.query.version || req.query.installedVersion || null;
    const installedVersion = clientVersion || getCurrentVersion(platform);
    const now = Date.now();

    try {
      const release = await getLatestReleaseInfo(
        platform,
        req.query.force === '1' && mayForceRefresh(platform),
      );
      // Without an answer from GitHub or the worker nobody knows whether a file
      // for the server's own version exists: offering it leads to a failed download.
      if (!release.confirmed) throw new Error('no release list available');
      const isNewer = compareVersions(release.latestVersion, installedVersion) > 0;
      const history = parseChangelogHistory();

      res.json({
        currentVersion: installedVersion,
        installedVersion,
        latestVersion: release.latestVersion,
        minSupportedVersion: release.minSupportedVersion || '0.1.0',
        platform,
        arch,
        releaseNotes: release.releaseNotes,
        releaseDate: release.releaseDate,
        downloadUrl: resolveDownloadUrl(platform),
        fileSize: release.fileSize,
        sha256: release.sha256 || null,
        isMandatory: Boolean(release.isMandatory),
        updateAvailable: isNewer,
        history,
        differential: release.differential || null,
        checkedAt: now
      });
    } catch (err) {
      console.error('[Updates] Manifest check failed:', err);
      res.json({
        currentVersion: installedVersion,
        installedVersion,
        latestVersion: installedVersion,
        minSupportedVersion: '0.1.0',
        platform,
        arch,
        releaseNotes: 'Could not reach update server.',
        releaseDate: new Date().toISOString(),
        downloadUrl: resolveDownloadUrl(platform),
        fileSize: 0,
        sha256: null,
        isMandatory: false,
        updateAvailable: false,
        error: 'Could not reach the update server.'
      });
    }
  };

  app.get('/api/updates/manifest', handleUpdateCheck);
  app.get('/api/version/check', handleUpdateCheck);
}

function parseReleasePolicy(body) {
  const text = String(body || '');
  const isMandatory = /\[MANDATORY\]|isMandatory:\s*true/i.test(text);
  const minMatch = text.match(/Min-Supported-Version:\s*v?(\d+\.\d+\.\d+)/i);
  return {
    isMandatory,
    minSupportedVersion: minMatch ? minMatch[1] : '0.1.0',
  };
}

function buildDifferentialSummary({ releasePlatform, workerBase, picked, releases, workerManifest }) {
  if (releasePlatform === 'mobile') {
    if (workerManifest && workerManifest.full) {
      // Patch/full entries from the raw published manifest carry fileName
      // but no URL; the app planner skips URL-less patches and falls back
      // to a full download. Fill URLs the same way the worker does.
      const patches = (Array.isArray(workerManifest.patches) ? workerManifest.patches : [])
        .map((p) => ({
          ...p,
          url: p.url || `${workerBase}/android/patches/${encodeURIComponent(p.fileName || '')}`,
        }));
      return {
        engine: 'bsdiff4',
        manifestUrl: `${workerBase}/android/manifest.json`,
        packageId: workerManifest.packageId || 'com.moonstomper.chat',
        signingCertSha256: workerManifest.signingCertSha256 || null,
        targetVersionCode: workerManifest.versionCode || null,
        full: {
          ...workerManifest.full,
          url: workerManifest.full.url
            || `${workerBase}/android/apks/${encodeURIComponent(workerManifest.full.fileName || '')}`,
        },
        patches,
      };
    }

    const patches = [];
    const seen = new Set();
    const fullSha = shaForAsset(picked.release.body, picked.asset.name);
    for (const rel of Array.isArray(releases) ? releases : []) {
      if (!rel || rel.draft || rel.prerelease) continue;
      for (const a of rel.assets || []) {
        if (!a || typeof a.name !== 'string') continue;
        const m = a.name.match(/^MoonStomper-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-to-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.bsdiff$/);
        if (!m) continue;
        const key = `${m[1]}->${m[2]}`;
        if (seen.has(key)) continue;
        seen.add(key);
        patches.push({
          fromVersion: m[1],
          toVersion: m[2],
          algorithm: 'bsdiff4',
          fileName: a.name,
          url: `${workerBase}/android/patches/${encodeURIComponent(a.name)}`,
          size: a.size || 0,
          sha256: shaForAsset(rel.body, a.name),
          targetSha256: m[2] === picked.version ? fullSha : null,
        });
      }
    }

    return {
      engine: 'bsdiff4',
      manifestUrl: `${workerBase}/android/manifest.json`,
      packageId: 'com.moonstomper.chat',
      full: {
        version: picked.version,
        fileName: picked.asset.name,
        url: `${workerBase}/android/apks/${encodeURIComponent(picked.asset.name)}`,
        size: picked.asset.size || 0,
        sha256: fullSha,
      },
      patches,
    };
  }

  // Windows / Velopack
  if (workerManifest && Array.isArray(workerManifest.Assets)) {
    const velopackAssets = workerManifest.Assets.map((a) => ({
      ...a,
      url: a.url || `${workerBase}/windows/packages/${encodeURIComponent(a.FileName || a.fileName || '')}`,
    }));
    const fullPkg = velopackAssets.find(
      (a) => a && String(a.Type).toLowerCase() === 'full' && compareVersions(a.Version, picked.version) === 0,
    );
    return {
      engine: 'velopack',
      velopackFeedUrl: `${workerBase}/windows/releases.win.json`,
      setupUrl: workerManifest.setup?.url || `${workerBase}/pc`,
      setupSize: workerManifest.setup?.size || picked.asset.size || 0,
      setupSha256: workerManifest.setup?.sha256 || shaForAsset(picked.release.body, picked.asset.name),
      portableUrl: workerManifest.portable?.url || null,
      fullPackage: fullPkg || null,
      velopackAssets,
    };
  }

  const relAssets = picked.release.assets || [];
  const veloAssets = [];
  for (const rel of Array.isArray(releases) ? releases : []) {
    if (!rel || rel.draft || rel.prerelease) continue;
    const parsed = parseReleaseTag(rel.tag_name);
    if (!isTagApplicable(parsed, 'pc')) continue;
    for (const a of rel.assets || []) {
      if (!a || typeof a.name !== 'string') continue;
      const m = a.name.match(/^MoonStomper-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-(full|delta)\.nupkg$/i);
      if (!m) continue;
      veloAssets.push({
        PackageId: 'MoonStomper',
        Version: m[1],
        Type: m[2].toLowerCase() === 'full' ? 'Full' : 'Delta',
        FileName: a.name,
        Size: a.size || 0,
        SHA256: shaForAsset(rel.body, a.name),
        url: `${workerBase}/windows/packages/${encodeURIComponent(a.name)}`,
      });
    }
  }

  const setupAsset = relAssets.find((a) => a && a.name === 'MoonStomper-win-Setup.exe') || picked.asset;
  const portableAsset = relAssets.find((a) => a && a.name === 'MoonStomper-win-Portable.zip');
  const fullPkg = veloAssets.find(
    (a) => a.Type === 'Full' && compareVersions(a.Version, picked.version) === 0,
  );

  return {
    engine: 'velopack',
    velopackFeedUrl: `${workerBase}/windows/releases.win.json`,
    setupUrl: `${workerBase}/windows/packages/${encodeURIComponent(setupAsset.name)}`,
    setupSize: setupAsset.size || 0,
    setupSha256: shaForAsset(picked.release.body, setupAsset.name),
    portableUrl: portableAsset
      ? `${workerBase}/windows/packages/${encodeURIComponent(portableAsset.name)}`
      : null,
    fullPackage: fullPkg || null,
    velopackAssets: veloAssets,
  };
}

function resolveDownloadUrl(platform) {
  const base = process.env.MEDIA_WORKER_BASE_URL || 'https://moonstepdownload.voltz-01.workers.dev';
  if (normalizePlatform(platform) === 'mobile') {
    return `${base}/mobile`;
  }
  return `${base}/pc`;
}






const PLATFORM_ALIASES = {
  windows: 'pc',
  win32: 'pc',
  win: 'pc',
  pc: 'pc',
  desktop: 'pc',
  android: 'mobile',
  mobile: 'mobile',
  apk: 'mobile',
};

export function normalizePlatform(platform) {
  return PLATFORM_ALIASES[String(platform || '').toLowerCase()] || 'pc';
}





export function parseReleaseTag(tag) {
  if (typeof tag !== 'string') return null;
  const match = tag.trim().match(/^(?:(pc|mobile)-)?v?(\d+\.\d+\.\d+)$/i);
  if (!match) return null;
  return {
    platform: match[1] ? match[1].toLowerCase() : null,
    version: match[2]
  };
}

export function isTagApplicable(parsed, platform) {
  if (!parsed) return false;
  return parsed.platform === null || parsed.platform === normalizePlatform(platform);
}


const SHA_LINE = /SHA-?256:\s*`?([a-fA-F0-9]{64})`?/i;

export function shaForAsset(body, assetName) {
  if (!body || !assetName) return null;
  const text = String(body);
  const blocks = text.split(/\n(?=- )/);
  const block = blocks.find((entry) => entry.includes('`' + assetName + '`'));
  if (block) {
    const match = block.match(SHA_LINE);
    if (match) return match[1].toLowerCase();
  }
  const all = text.match(new RegExp(SHA_LINE.source, 'gi')) || [];
  if (all.length === 1) {
    const match = text.match(SHA_LINE);
    return match ? match[1].toLowerCase() : null;
  }
  return null;
}

export function assetForPlatform(release, platform) {
  const ext = normalizePlatform(platform) === 'mobile' ? '.apk' : '.exe';
  const assets = (release && Array.isArray(release.assets)) ? release.assets : [];
  const matching = assets.filter(a => a && typeof a.name === 'string' && a.name.toLowerCase().endsWith(ext));
  return matching.find(a => !a.name.toLowerCase().includes('webpage')) || matching[0] || null;
}







export function pickReleaseForPlatform(releases, platform) {
  const wanted = normalizePlatform(platform);
  let best = null;

  for (const release of Array.isArray(releases) ? releases : []) {
    if (!release || release.draft || release.prerelease) continue;
    const parsed = parseReleaseTag(release.tag_name);
    if (!isTagApplicable(parsed, wanted)) continue;

    const asset = assetForPlatform(release, wanted);
    if (!asset) continue;

    if (!best || compareVersions(parsed.version, best.version) > 0) {
      best = { release, version: parsed.version, platform: wanted, asset };
    }
  }

  return best;
}

export function compareVersions(v1, v2) {
  const numbers = (value) => String(value || '0')
    .replace(/^(?:pc|mobile)-/, '')
    .replace(/^v/, '')
    .split('.')
    .map((part) => {
      const match = String(part).match(/^\d+/);
      return match ? Number(match[0]) : 0;
    });
  const p1 = numbers(v1);
  const p2 = numbers(v2);
  for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
    const a = p1[i] || 0;
    const b = p2[i] || 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}


function getJson(target, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let settled = false;
    let request;
    let timer;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(val);
    };
    timer = setTimeout(() => {
      try { request?.destroy?.(); } catch {}
      finish(null);
    }, timeoutMs);
    try {
      request = https.get(target, (resp) => {
        let data = '';
        let bytes = 0;
        resp.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > 5 * 1024 * 1024) { resp.destroy(); finish(null); return; }
          data += chunk;
        });
        resp.on('end', () => {
          try {
            finish(JSON.parse(data));
          } catch {
            finish(null);
          }
        });
      });
      if (typeof request?.on === 'function') {
        request.on('error', () => finish(null));
      }
    } catch {
      finish(null);
    }
  });
}

// Parsed changelog, cached by file mtime: update checks poll this often,
// and re-reading+re-parsing the whole file per request blocks the loop.
let changelogCache = { key: null, raw: '', history: null };

export function getChangelogRaw() {
  const clPath = path.join(ROOT, 'CHANGELOG.md');
  let key = 'missing';
  try {
    const s = fs.statSync(clPath);
    key = `${s.mtimeMs}:${s.size}`;
  } catch { return ''; }
  if (changelogCache.key !== key) {
    let raw = '';
    try { raw = fs.readFileSync(clPath, 'utf8'); } catch { raw = ''; }
    changelogCache = { key, raw, history: null };
  }
  return changelogCache.raw;
}

function parseChangelogHistory() {
  try {
    const raw = getChangelogRaw();
    if (!raw) return [];
    if (changelogCache.history) return changelogCache.history;
    const sections = raw.split(/^##\s+\[/m).slice(1);
    const history = sections.map(sec => {
      const closingBracketIdx = sec.indexOf(']');
      const version = sec.substring(0, closingBracketIdx).trim();
      const afterBracket = sec.substring(closingBracketIdx + 1);
      const firstLineEnd = afterBracket.indexOf('\n');
      const datePart = (firstLineEnd !== -1 ? afterBracket.substring(0, firstLineEnd) : afterBracket)
        .replace(/^[\s\-]+/, '')
        .trim();
      const content = (firstLineEnd !== -1 ? afterBracket.substring(firstLineEnd + 1) : '')
        .replace(/---+\s*$/, '')
        .trim();
      return {
        version,
        date: datePart,
        notes: content
      };
    });
    changelogCache.history = history;
    return history;
  } catch {
    return [];
  }
}
