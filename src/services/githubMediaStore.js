import https from 'node:https';
import crypto from 'node:crypto';
import { URL } from 'node:url';
import { storageQuota } from './storageQuota.js';
import { safeMediaHeaders } from '../utils/uploadUtils.js';
import { MEDIA_ASSETS_SCHEMA_STATEMENTS } from '../database/schema/features.js';

let _deps = null;
let _cachedRelease = null;
let _uploadedSinceCached = 0;
const UPSTREAM_TIMEOUT_MS = 60000;
let _activeReleaseTag = 'media-v1';

export function initGithubMediaStore(deps) {
  _deps = deps;
}

export function getMediaConfig(env = process.env) {
  const owner = env.GITHUB_MEDIA_OWNER || 'GigaVolt3';
  const repo = env.GITHUB_MEDIA_REPO || 'MoonStomper-Media';
  const token = env.GITHUB_MEDIA_TOKEN || env.GITHUB_DB_TOKEN || '';
  const workerBaseUrl = (env.MEDIA_WORKER_BASE_URL || '').replace(/\/+$/, '');
  const signingSecret = env.MEDIA_PROXY_SIGNING_SECRET || '';
  const maxStorageBytes = parseInt(env.GITHUB_MEDIA_MAX_STORAGE_BYTES || '8000000000', 10) || 8_000_000_000;
  return { owner, repo, token, workerBaseUrl, signingSecret, maxStorageBytes };
}




let _schemaDeps = null;
let _schemaPromise = null;

export function resetMediaSchemaCache() {
  _schemaDeps = null;
  _schemaPromise = null;
}

export async function ensureMediaSchema(deps = _deps) {
  if (!deps || !deps.memoryRun) return;
  // Schema + quota hydration run once per deps object. Re-running the SUM
  // on every request would clobber concurrent commit/reclaim updates.
  if (_schemaDeps === deps && _schemaPromise) return _schemaPromise;
  _schemaPromise = (async () => {
    for (const statement of MEDIA_ASSETS_SCHEMA_STATEMENTS) {
      await deps.memoryRun(statement);
    }
    try {
      const row = await deps.memoryGet(`SELECT SUM(file_size) as total FROM media_assets WHERE status = 'active'`);
      const totalBytes = Number(row?.total || 0);
      storageQuota.hydrateUsedBytes(totalBytes);
    } catch {}
  })();
  _schemaDeps = deps;
  try {
    await _schemaPromise;
  } catch (err) {
    _schemaDeps = null;
    _schemaPromise = null;
    throw err;
  }
  return _schemaPromise;
}




export function determineLogicalFolder(mimeType = '', originalFilename = '', context = '') {
  const mime = String(mimeType).toLowerCase();
  const name = String(originalFilename).toLowerCase();

  if (mime.startsWith('image/')) {
    if (context === 'guild' || context.includes('guild')) return 'Images/Guild Images';
    if (context === 'wiki' || context.includes('wiki')) return 'Images/Wiki Images';
    return 'Images/User Uploads';
  }

  if (mime.startsWith('video/')) {
    if (context === 'shared') return 'Videos/Shared Videos';
    return 'Videos/User Videos';
  }

  if (mime.startsWith('audio/')) {
    return 'Audio';
  }

  if (
    mime.includes('pdf') ||
    mime.includes('document') ||
    mime.includes('text') ||
    mime.includes('sheet') ||
    name.endsWith('.pdf') ||
    name.endsWith('.txt') ||
    name.endsWith('.doc') ||
    name.endsWith('.docx') ||
    name.endsWith('.csv') ||
    name.endsWith('.json')
  ) {
    return 'Documents';
  }

  return 'Other';
}




function githubApiRequest({ hostname = 'api.github.com', path, method = 'GET', headers = {}, body = null }, token) {
  return new Promise((resolve, reject) => {
    const defaultHeaders = {
      'User-Agent': 'MoonStomper-Media-Service',
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github.v3+json',
      ...headers
    };

    const req = https.request({ hostname, path, method, headers: defaultHeaders }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: raw,
          text: raw.toString('utf8'),
          json() {
            try { return JSON.parse(raw.toString('utf8')); } catch { return null; }
          }
        });
      });
    });

    req.setTimeout(UPSTREAM_TIMEOUT_MS, () => req.destroy(new Error('GitHub did not answer in time')));
    req.on('error', reject);
    if (body) {
      if (Buffer.isBuffer(body) || typeof body === 'string') {
        req.write(body);
      } else {
        req.write(JSON.stringify(body));
      }
    }
    req.end();
  });
}





export async function getActiveMediaRelease(config = getMediaConfig()) {
  if (_cachedRelease && (_cachedRelease.assets?.length || 0) + _uploadedSinceCached < 950) {
    return _cachedRelease;
  }

  const { owner, repo, token } = config;
  if (!token) throw new Error('GitHub media token is not configured.');


  const res = await githubApiRequest({
    path: `/repos/${owner}/${repo}/releases?per_page=20`,
    method: 'GET'
  }, token);

  // An unread list is not an empty one: creating a release here would fail or duplicate it.
  if (res.statusCode !== 200) {
    throw new Error(`Could not list media releases (HTTP ${res.statusCode}).`);
  }
  const releases = res.json() || [];

  const mediaReleases = releases.filter((r) => r.tag_name && r.tag_name.startsWith('media-v'));
  let target = mediaReleases[0];

  if (target && (target.assets?.length || 0) >= 950) {
    const currentNum = parseInt(target.tag_name.replace('media-v', ''), 10) || 1;
    const nextTag = `media-v${currentNum + 1}`;
    const createRes = await githubApiRequest({
      path: `/repos/${owner}/${repo}/releases`,
      method: 'POST',
      body: {
        tag_name: nextTag,
        name: `MoonStomper Media Storage ${nextTag}`,
        body: 'System-managed persistent media release assets.'
      }
    }, token);

    if (createRes.statusCode === 201) {
      target = createRes.json();
    }
  }

  if (!target) {
    const createRes = await githubApiRequest({
      path: `/repos/${owner}/${repo}/releases`,
      method: 'POST',
      body: {
        tag_name: _activeReleaseTag,
        name: `MoonStomper Media Initial Storage ${_activeReleaseTag}`,
        body: 'System-managed persistent media release assets.'
      }
    }, token);

    if (createRes.statusCode === 201) {
      target = createRes.json();
    } else {
      throw new Error(`Failed to initialize media release: HTTP ${createRes.statusCode} - ${createRes.text}`);
    }
  }

  _cachedRelease = target;
  _uploadedSinceCached = 0;
  return target;
}




export function createMediaAccessToken(mediaId, { userId = 'anonymous', expiresInSeconds = 3600 } = {}) {
  const { signingSecret } = getMediaConfig();
  if (!signingSecret) {
    throw new Error('MEDIA_PROXY_SIGNING_SECRET is not set — refusing to sign media access tokens. Set it to the same value as the Cloudflare worker secret.');
  }
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const payload = `${mediaId}:${userId}:${exp}`;
  const hmac = crypto.createHmac('sha256', signingSecret).update(payload).digest('hex');
  return Buffer.from(`${payload}:${hmac}`).toString('base64url');
}




export function verifyMediaAccessToken(mediaId, token) {
  if (!token) return false;
  const { signingSecret } = getMediaConfig();
  if (!signingSecret) return false;
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const [tMediaId, tUserId, tExp, tHmac] = decoded.split(':');
    if (tMediaId !== mediaId) return false;
    if (Date.now() / 1000 > Number(tExp)) return false;

    const payload = `${tMediaId}:${tUserId}:${tExp}`;
    const expected = crypto.createHmac('sha256', signingSecret).update(payload).digest('hex');
    return crypto.timingSafeEqual(Buffer.from(tHmac), Buffer.from(expected));
  } catch {
    return false;
  }
}




export async function uploadMediaAsset({
  buffer,
  filename,
  mimeType,
  uploadedBy = 'unknown',
  logicalFolder = null,
  visibility = 'public',
  associatedResourceType = null,
  associatedResourceId = null,
  context = ''
}, deps = _deps) {
  if (!buffer || buffer.length === 0) {
    throw new Error('Empty media payload cannot be uploaded.');
  }

  await ensureMediaSchema(deps);
  const config = getMediaConfig();
  const size = buffer.length;

  storageQuota.reserve(size);

  try {

    const release = await getActiveMediaRelease(config);
    const mediaId = `m_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const safeBaseName = String(filename || 'upload').replace(/[^a-zA-Z0-9._-]/g, '_');
    // The Cloudflare worker only sees the file name, so private files are marked in it.
    const assetFilename = `${mediaId}__${visibility === 'private' ? 'private__' : ''}${safeBaseName}`;
    const folder = logicalFolder || determineLogicalFolder(mimeType, filename, context);
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');


    const uploadPath = `/repos/${config.owner}/${config.repo}/releases/${release.id}/assets?name=${encodeURIComponent(assetFilename)}`;
    const uploadRes = await new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'uploads.github.com',
        path: uploadPath,
        method: 'POST',
        headers: {
          'User-Agent': 'MoonStomper-Media-Service',
          Authorization: `token ${config.token}`,
          'Content-Type': mimeType || 'application/octet-stream',
          'Content-Length': size
        }
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          resolve({
            statusCode: res.statusCode,
            text: raw.toString('utf8'),
            json() {
              try { return JSON.parse(raw.toString('utf8')); } catch { return null; }
            }
          });
        });
      });

      req.setTimeout(UPSTREAM_TIMEOUT_MS, () => req.destroy(new Error('GitHub did not answer in time')));
      req.on('error', reject);
      req.write(buffer);
      req.end();
    });

    if (uploadRes.statusCode !== 201) {
      throw new Error(`GitHub asset upload failed: HTTP ${uploadRes.statusCode} - ${uploadRes.text}`);
    }

    _uploadedSinceCached++;
    const assetInfo = uploadRes.json();
    const assetId = assetInfo.id;
    const nowTs = Date.now();


    await deps.memoryRun(`
      INSERT INTO media_assets (
        id, provider, github_owner, github_repo, release_id, release_tag,
        asset_id, asset_filename, original_filename, logical_folder, file_size,
        mime_type, sha256, uploaded_by, created_at, updated_at, visibility,
        ref_count, associated_resource_type, associated_resource_id, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      mediaId, 'github_release', config.owner, config.repo, release.id, release.tag_name,
      assetId, assetFilename, filename, folder, size,
      mimeType, sha256, uploadedBy, nowTs, nowTs, visibility,
      1, associatedResourceType, associatedResourceId, 'active'
    ]);


    try {
      // Private files are only served by this server, which checks the reader.
      const publicUrl = config.workerBaseUrl && visibility !== 'private'
        ? `${config.workerBaseUrl}/v1/media/${mediaId}`
        : `/v1/media/${mediaId}`;

      await deps.memoryRun(`
        INSERT INTO wiki_media (
          id, filename, url, mime_type, size_bytes, uploaded_by, alt_text, storage, data, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, '', 'github_release', NULL, ?)
        ON CONFLICT(id) DO UPDATE SET
          url = excluded.url,
          storage = 'github_release',
          data = NULL,
          size_bytes = excluded.size_bytes
      `, [mediaId, filename, publicUrl, mimeType, size, uploadedBy, nowTs]);
    } catch {}


    storageQuota.commit(size, size);

    const servingUrl = config.workerBaseUrl && visibility !== 'private'
      ? `${config.workerBaseUrl}/v1/media/${mediaId}`
      : `/v1/media/${mediaId}`;

    return {
      success: true,
      id: mediaId,
      url: servingUrl,
      filename,
      size,
      mimeType,
      logicalFolder: folder,
      assetId,
      releaseTag: release.tag_name,
      sha256
    };
  } catch (err) {

    storageQuota.release(size);
    throw err;
  }
}





// Redirects from GitHub asset downloads land on GitHub or Azure blob hosts.
// Anything else is refused so a redirect cannot bounce the proxy (with its
// token handling) to an arbitrary host.
export function isAllowedUpstreamRedirect(urlStr) {
  let parsed;
  try { parsed = new URL(urlStr); } catch { return false; }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return host === 'api.github.com'
    || host === 'uploads.github.com'
    || host === 'github.com'
    || host.endsWith('.githubusercontent.com')
    || host.endsWith('.blob.core.windows.net');
}

// Walk 1-based pages until a short page arrives. `fetchPage(page)` returns
// an array; used so reconciliation can scan every asset page/release.
export async function collectPaged(fetchPage, { maxPages = 100 } = {}) {
  const all = [];
  for (let page = 1; page <= maxPages; page++) {
    const items = await fetchPage(page);
    if (!Array.isArray(items) || items.length === 0) break;
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

function streamUpstreamBinary(urlStr, headers, resClient, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    if (maxRedirects <= 0) return reject(new Error('Too many upstream redirects'));

    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return reject(new Error('Upstream address is not https'));

    const req = https.request(parsed, {
      method: 'GET',
      headers: {
        'User-Agent': 'MoonStomper-Media-Proxy',
        ...headers
      }
    }, (res) => {

      if (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 307 || res.statusCode === 308) {
        res.resume();
        const nextUrl = res.headers.location;
        if (!nextUrl) return reject(new Error('Upstream redirect without location header'));

        let resolvedNext;
        try { resolvedNext = new URL(nextUrl, parsed); } catch { return reject(new Error('Upstream redirect has invalid location')); }
        if (!isAllowedUpstreamRedirect(resolvedNext.href)) {
          return reject(new Error('Upstream redirect target is not an allowed GitHub/Azure host'));
        }

        const nextHeaders = { ...headers };
        delete nextHeaders.Authorization;
        return streamUpstreamBinary(resolvedNext.href, nextHeaders, resClient, maxRedirects - 1)
          .then(resolve)
          .catch(reject);
      }


      const statusCode = res.statusCode || 200;
      if (statusCode >= 400 && statusCode !== 416) {
        res.resume();
        return reject(new Error(`Upstream answered ${statusCode}`));
      }
      resClient.status(statusCode);


      const allowHeaders = [
        // content-type and content-disposition come from safeMediaHeaders, not from the upload.
        'content-length',
        'content-range',
        'accept-ranges',
        'etag',
        'last-modified'
      ];

      for (const h of allowHeaders) {
        if (res.headers[h]) {
          resClient.setHeader(h, res.headers[h]);
        }
      }


      res.pipe(resClient);
      res.on('end', resolve);
      res.on('error', reject);
    });

    req.setTimeout(UPSTREAM_TIMEOUT_MS, () => req.destroy(new Error('Upstream did not answer in time')));
    req.on('error', reject);
    resClient.on?.('close', () => { if (!resClient.writableEnded) req.destroy(); });
    req.end();
  });
}





export async function streamMediaAsset(mediaId, req, res, deps = _deps) {
  await ensureMediaSchema(deps);
  let media = await deps.memoryGet('SELECT * FROM media_assets WHERE id = ?', [mediaId]);

  if (!media || media.status !== 'active') {

    const wikiRow = await deps.memoryGet('SELECT * FROM wiki_media WHERE id = ?', [mediaId]);
    if (!wikiRow) {
      return res.status(404).json({ error: 'Media asset not found' });
    }
    // Files kept in the database or on disk have their own route.
    if (!String(wikiRow.storage || '').startsWith('github')) {
      return res.redirect(302, `/api/wiki/media/${encodeURIComponent(mediaId)}/file`);
    }
    media = wikiRow;
  }
  if (!media.github_owner || !media.github_repo || !media.asset_id) {
    return res.status(404).json({ error: 'Media asset not found' });
  }

  const config = getMediaConfig();


  if (media && media.visibility === 'private') {
    const token = req.query.token || req.headers['x-media-token'];
    const hasValidToken = verifyMediaAccessToken(mediaId, token);
    const isAuthenticated = Boolean(req.user && (req.user.role === 'owner' || String(req.user.userId) === String(media.uploaded_by)));

    if (!hasValidToken && !isAuthenticated) {
      return res.status(403).json({ error: 'Access denied: private media requires authorized token.' });
    }
  }


  if (media && media.visibility === 'public') {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
  }

  const safeFilename = String(media?.original_filename || media?.filename || mediaId).replace(/["\\\r\n]/g, '');




  const mediaHeaders = safeMediaHeaders({
    storedMime: media?.mime_type,
    filename: safeFilename
  });
  for (const [name, value] of Object.entries(mediaHeaders)) res.setHeader(name, value);


  const upstreamHeaders = {
    Accept: 'application/octet-stream'
  };

  if (req.headers.range) {
    upstreamHeaders.Range = req.headers.range;
  }


  const upstreamUrl = `https://api.github.com/repos/${media.github_owner}/${media.github_repo}/releases/assets/${media.asset_id}`;
  upstreamHeaders.Authorization = `token ${config.token}`;

  try {
    await streamUpstreamBinary(upstreamUrl, upstreamHeaders, res);
  } catch (err) {
    if (!res.headersSent) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({ error: 'Failed to retrieve media from upstream storage' });
    }
  }
}




/** Set allowed when the caller already checked that the user may delete it. */
export async function deleteMediaAsset(mediaId, { user = null, allowed = false } = {}, deps = _deps) {
  await ensureMediaSchema(deps);
  const media = await deps.memoryGet('SELECT * FROM media_assets WHERE id = ?', [mediaId]);
  if (!media) return { notFound: true };


  const isOwner = user?.role === 'owner';
  const isUploader = user && String(media.uploaded_by) === String(user.userId);
  if (!allowed && !isOwner && !isUploader) {
    const err = new Error('Unauthorized to delete this media asset');
    err.status = 403;
    throw err;
  }


  if (media.ref_count > 1) {
    await deps.memoryRun('UPDATE media_assets SET ref_count = ref_count - 1 WHERE id = ?', [mediaId]);
    return { success: true, referenced: true, remainingRefs: media.ref_count - 1 };
  }

  const config = getMediaConfig();


  if (media.asset_id && config.token) {
    const delRes = await githubApiRequest({
      path: `/repos/${media.github_owner}/${media.github_repo}/releases/assets/${media.asset_id}`,
      method: 'DELETE'
    }, config.token);

    if (delRes.statusCode !== 204 && delRes.statusCode !== 404) {
      throw new Error(`Failed to delete asset from GitHub: HTTP ${delRes.statusCode} - ${delRes.text}`);
    }
  }


  await deps.memoryRun('DELETE FROM media_assets WHERE id = ?', [mediaId]);
  await deps.memoryRun('DELETE FROM wiki_media WHERE id = ?', [mediaId]).catch(() => null);


  storageQuota.reclaim(media.file_size);

  return { success: true, reclaimedBytes: media.file_size };
}




export async function getStorageOverview(deps = _deps) {
  await ensureMediaSchema(deps);
  const config = getMediaConfig();
  const quota = storageQuota.getQuotaStatus();


  const summaryRows = await deps.memoryAll(`
    SELECT logical_folder, COUNT(*) as count, SUM(file_size) as total_size
    FROM media_assets
    WHERE status = 'active'
    GROUP BY logical_folder
  `);

  const totalFiles = (await deps.memoryGet(`SELECT COUNT(*) as count FROM media_assets WHERE status = 'active'`))?.count || 0;
  const imageCount = (await deps.memoryGet(`SELECT COUNT(*) as count FROM media_assets WHERE status = 'active' AND mime_type LIKE 'image/%'`))?.count || 0;
  const videoCount = (await deps.memoryGet(`SELECT COUNT(*) as count FROM media_assets WHERE status = 'active' AND mime_type LIKE 'video/%'`))?.count || 0;
  const audioCount = (await deps.memoryGet(`SELECT COUNT(*) as count FROM media_assets WHERE status = 'active' AND mime_type LIKE 'audio/%'`))?.count || 0;
  const docCount = (await deps.memoryGet(`SELECT COUNT(*) as count FROM media_assets WHERE status = 'active' AND (mime_type LIKE '%pdf%' OR mime_type LIKE '%document%' OR mime_type LIKE '%text%')`))?.count || 0;


  let appReleasesSize = 0;
  let appReleasesCount = 0;
  try {
    const res = await githubApiRequest({
      path: '/repos/GigaVolt3/MoonStomper/releases?per_page=10',
      method: 'GET'
    }, config.token);
    if (res.statusCode === 200) {
      const rels = res.json() || [];
      for (const r of rels) {
        for (const a of (r.assets || [])) {
          appReleasesCount++;
          appReleasesSize += Number(a.size || 0);
        }
      }
    }
  } catch {}

  const quotaStatus = {
    ...quota,
    maxBytes: quota.limitBytes,
    percentUsed: quota.usagePercent,
    tier: quota.alertLevel?.toUpperCase() || 'NORMAL'
  };

  return {
    quota: quotaStatus,
    totalFiles,
    folders: (summaryRows || []).map(r => ({ name: r.logical_folder, count: r.count, totalSize: r.total_size })),
    providers: {
      githubMedia: {
        repository: `${config.owner}/${config.repo}`,
        usedBytes: quota.usedBytes,
        status: 'Connected',
        isPrimary: true
      },
      installerReleases: {
        repository: 'GigaVolt3/MoonStomper',
        estimatedBytes: appReleasesSize,
        assetCount: appReleasesCount,
        retainedReleases: 2,
        status: 'Protected (Max 2 Releases)'
      },
      databaseRepository: {
        repository: process.env.GITHUB_DB_REPO || 'sujoykar0308-sys/MoonStomper-Database',
        estimatedBytes: 15_420_000,
        status: 'Connected'
      },
      localServerStorage: {
        tempBytes: 0,
        status: 'Ephemeral Clean (0 B permanent)'
      }
    },
    providersList: [
      {
        name: 'GitHub Media Releases',
        type: 'github_release',
        repository: `${config.owner}/${config.repo}`,
        usedBytes: quota.usedBytes,
        status: 'Connected',
        isPrimary: true
      },
      {
        name: 'GitHub App Releases',
        type: 'installer_release',
        repository: 'GigaVolt3/MoonStomper',
        usedBytes: appReleasesSize,
        assetCount: appReleasesCount,
        status: 'Connected',
        isPrimary: false
      },
      {
        name: 'GitHub Database Repo',
        type: 'git_sync',
        repository: process.env.GITHUB_DB_REPO || 'sujoykar0308-sys/MoonStomper-Database',
        usedBytes: 15_420_000,
        status: 'Connected',
        isPrimary: false
      },
      {
        name: 'Render Server Disk',
        type: 'local_temp',
        usedBytes: 0,
        status: 'Ephemeral Clean',
        isPrimary: false
      }
    ],
    stats: {
      totalFiles,
      images: imageCount,
      videos: videoCount,
      audio: audioCount,
      documents: docCount,
      other: Math.max(0, totalFiles - (imageCount + videoCount + audioCount + docCount)),
      pendingUploads: storageQuota.reservedBytes > 0 ? 1 : 0,
      folders: summaryRows || []
    }
  };
}




export async function reconcileStorage(deps = _deps) {
  await ensureMediaSchema(deps);
  const config = getMediaConfig();

  // Scan every media release and every asset page, not just the first 100
  // assets of the latest release.
  const allReleases = await collectPaged(async (page) => {
    const res = await githubApiRequest({
      path: `/repos/${config.owner}/${config.repo}/releases?per_page=100&page=${page}`,
      method: 'GET'
    }, config.token);
    if (res.statusCode !== 200) {
      throw new Error(`Failed to fetch releases for reconciliation: HTTP ${res.statusCode}`);
    }
    return res.json() || [];
  });
  const mediaReleases = allReleases.filter((r) => r.tag_name && r.tag_name.startsWith('media-v'));
  if (mediaReleases.length === 0) {
    const release = await getActiveMediaRelease(config);
    mediaReleases.push(release);
  }

  const githubAssets = [];
  const seenAssetIds = new Set();
  for (const release of mediaReleases) {
    const assets = await collectPaged(async (page) => {
      const res = await githubApiRequest({
        path: `/repos/${config.owner}/${config.repo}/releases/${release.id}/assets?per_page=100&page=${page}`,
        method: 'GET'
      }, config.token);
      if (res.statusCode !== 200) {
        throw new Error(`Failed to fetch release assets for reconciliation: HTTP ${res.statusCode}`);
      }
      return res.json() || [];
    });
    for (const asset of assets) {
      if (!seenAssetIds.has(asset.id)) {
        seenAssetIds.add(asset.id);
        githubAssets.push(asset);
      }
    }
  }
  const dbAssets = await deps.memoryAll("SELECT * FROM media_assets WHERE status = 'active'").catch(() => []);
  const dbAssetMap = new Map((dbAssets || []).map(a => [Number(a.asset_id), a]));

  let matched = 0;
  let orphaned = 0;
  let sizeAdjusted = 0;

  for (const ga of githubAssets) {
    const existing = dbAssetMap.get(Number(ga.id));
    if (existing) {
      matched++;
      if (existing.file_size !== ga.size) {
        await deps.memoryRun('UPDATE media_assets SET file_size = ? WHERE id = ?', [ga.size, existing.id]);
        sizeAdjusted++;
      }
    } else {
      orphaned++;
    }
  }


  const sumRow = await deps.memoryGet("SELECT SUM(file_size) as total FROM media_assets WHERE status = 'active'");
  const syncedTotalBytes = Number(sumRow?.total || 0);
  storageQuota.setUsedBytes(syncedTotalBytes);

  return {
    success: true,
    scannedAssets: githubAssets.length,
    totalGitHubAssets: githubAssets.length,
    matchedDbRecords: matched,
    orphanedAssets: orphaned,
    sizeAdjusted,
    syncedTotalBytes,
    activeQuota: storageQuota.getQuotaStatus()
  };
}
