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

  const getCurrentVersion = (platform = 'windows') => {
    try {
      const vPath = path.join(ROOT, 'beta/version.json');
      if (fs.existsSync(vPath)) {
        const parsed = JSON.parse(fs.readFileSync(vPath, 'utf8'));
        if (platform === 'android' || platform === 'mobile') return parsed.mobile || '0.1.34';
        return parsed.pc || '1.0.1';
      }
    } catch {}
    try {
      const pPath = path.join(ROOT, 'package.json');
      const pJson = JSON.parse(fs.readFileSync(pPath, 'utf8'));
      return pJson.version || '1.0.1';
    } catch {
      return '1.0.1';
    }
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
    const now = Date.now();
    const cached = releaseCache.get(platform);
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
        path: '/repos/GigaVolt3/MoonStomper/releases?per_page=10',
        headers
      });

      const picked = pickReleaseForPlatform(releases, releasePlatform);

      if (picked) {
        releaseInfo.latestVersion = picked.version;
        releaseInfo.releasePlatform = picked.platform;
        releaseInfo.releaseNotes = picked.release.body || releaseInfo.releaseNotes;
        releaseInfo.releaseDate = picked.release.published_at || releaseInfo.releaseDate;
        releaseInfo.fileSize = picked.asset.size;

        const sha = shaForAsset(picked.release.body, picked.asset.name);
        if (sha) {
          releaseInfo.sha256 = sha;
        }
      } else {

        try {
          const workerData = await getJson(
            `https://moonstepdownload.voltz-01.workers.dev/version?platform=${releasePlatform}`,
          );

          const workerTag = parseReleaseTag(workerData && (workerData.tag || workerData.version));
          const workerApplies = workerData
            && workerTag
            && (workerData.platform == null || normalizePlatform(workerData.platform) === releasePlatform)
            && isTagApplicable(workerTag, releasePlatform);

          if (workerApplies) {
            releaseInfo.latestVersion = workerTag.version;
            releaseInfo.releaseNotes = workerData.release_notes || workerData.body || releaseInfo.releaseNotes;
            releaseInfo.releaseDate = workerData.published_at || releaseInfo.releaseDate;
            const asset = assetForPlatform({ assets: workerData.assets }, releasePlatform);
            if (asset) {
              releaseInfo.fileSize = asset.size;
              const sha = shaForAsset(releaseInfo.releaseNotes, asset.name);
              if (sha) releaseInfo.sha256 = sha;
            }
          }
        } catch (_) {}


        if (!releaseInfo.releaseNotes || releaseInfo.releaseNotes === 'Latest MoonStomper maintenance release.') {
          try {
            const clPath = path.join(ROOT, 'CHANGELOG.md');
            if (fs.existsSync(clPath)) {
              releaseInfo.releaseNotes = fs.readFileSync(clPath, 'utf8');
            }
          } catch (_) {}
        }
      }

      if (!releaseCache.has(platform) && releaseCache.size >= RELEASE_CACHE_MAX) {
        releaseCache.delete(releaseCache.keys().next().value);
      }
      releaseCache.set(platform, { info: releaseInfo, time: now });
    } catch {

    }

    return releaseInfo;
  };





  const handleUpdateCheck = async (req, res) => {
    const platform = (req.query.platform || (process.platform === 'win32' ? 'windows' : 'android')).toLowerCase();
    const arch = (req.query.arch || process.arch || 'x64').toLowerCase();
    const clientVersion = req.query.currentVersion || req.query.version || req.query.installedVersion || null;
    const installedVersion = clientVersion || getCurrentVersion(platform);
    const now = Date.now();

    try {
      const release = await getLatestReleaseInfo(
        platform,
        req.query.force === '1',
      );
      const isNewer = compareVersions(release.latestVersion, installedVersion) > 0;
      const history = parseChangelogHistory();

      res.json({
        currentVersion: installedVersion,
        installedVersion,
        latestVersion: release.latestVersion,
        minSupportedVersion: '0.1.0',
        platform,
        arch,
        releaseNotes: release.releaseNotes,
        releaseDate: release.releaseDate,
        downloadUrl: resolveDownloadUrl(platform),
        fileSize: release.fileSize,
        sha256: release.sha256 || null,
        isMandatory: false,
        updateAvailable: isNewer,
        history,
        checkedAt: now
      });
    } catch (err) {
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
        error: err.message
      });
    }
  };

  app.get('/api/updates/manifest', handleUpdateCheck);
  app.get('/api/version/check', handleUpdateCheck);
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

/**
 * Return the SHA-256 that belongs to `assetName` in a release body.
 *
 * A release body lists every asset with its own digest, so taking the first
 * match gives the wrong hash whenever a release ships more than one platform
 * (desktop EXE + Android APK). Match inside the asset's own bullet instead.
 * Falls back to the single digest when the body only carries one.
 */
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


function getJson(target) {
  return new Promise((resolve) => {
    try {
      const request = https.get(target, (resp) => {
        let data = '';
        resp.on('data', (chunk) => { data += chunk; });
        resp.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve(null);
          }
        });
      });
      request.on('error', () => resolve(null));
    } catch {
      resolve(null);
    }
  });
}

function parseChangelogHistory() {
  try {
    const clPath = path.join(ROOT, 'CHANGELOG.md');
    if (!fs.existsSync(clPath)) return [];
    const raw = fs.readFileSync(clPath, 'utf8');
    const sections = raw.split(/^##\s+\[/m).slice(1);
    return sections.map(sec => {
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
  } catch {
    return [];
  }
}
