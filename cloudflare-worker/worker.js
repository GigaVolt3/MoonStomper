// Bound every upstream fetch: abort if response headers do not arrive in
// time. The timer is cleared once fetch resolves so long streamed bodies
// (APK/media downloads) are not cut off mid-transfer.
export async function fetchWithTimeout(url, opts = {}, timeoutMs = 10000, fetchImpl = fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...opts, signal: opts.signal || ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json', Allow: 'GET, HEAD' },
      });
    }

    const gatewayRoute = matchUpdateGatewayRoute(path, url);
    if (gatewayRoute) {
      if (gatewayRoute.error) {
        return new Response(JSON.stringify({ error: gatewayRoute.error }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (gatewayRoute.kind === 'android_manifest') {
        return handleAndroidManifest(request, env, ctx, url, gatewayRoute.version);
      }
      if (gatewayRoute.kind === 'android_patch' || gatewayRoute.kind === 'android_apk') {
        return handleNamedReleaseAsset(request, env, ctx, {
          platform: 'mobile',
          filename: gatewayRoute.filename,
          requestedVersion: gatewayRoute.version,
          immutable: gatewayRoute.kind === 'android_patch'
            ? true
            : isVersionedImmutableFilename(gatewayRoute.filename),
          contentType: gatewayRoute.kind === 'android_apk'
            ? 'application/vnd.android.package-archive'
            : 'application/octet-stream',
        });
      }
      if (gatewayRoute.kind === 'windows_feed') {
        return handleWindowsFeed(request, env, ctx, url, gatewayRoute.version);
      }
      if (gatewayRoute.kind === 'windows_package') {
        return handleNamedReleaseAsset(request, env, ctx, {
          platform: 'pc',
          filename: gatewayRoute.filename,
          requestedVersion: gatewayRoute.version,
          immutable: isVersionedImmutableFilename(gatewayRoute.filename),
          contentType: gatewayRoute.filename.toLowerCase().endsWith('.zip')
            ? 'application/zip'
            : 'application/octet-stream',
        });
      }
    }

    const installerRoute = matchInstallerRoute(path, url);
    if (installerRoute) {
      return handleInstaller(request, env, ctx, installerRoute.platform, installerRoute.version);
    }
    if (path === '/version') {
      return handleInstallerVersion(request, env, ctx, url);
    }

    const mediaMatch = path.match(/^\/v1\/media\/([^/]+)/);
    if (mediaMatch) {
      const mediaId = safeDecode(mediaMatch[1]);
      if (mediaId === null) {
        return new Response(JSON.stringify({ error: 'Malformed address' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return handleMediaDelivery(request, env, ctx, mediaId);
    }

    return new Response(JSON.stringify({
      name: 'MoonStomper Gateway',
      routes: [
        '/pc',
        '/pc/:version',
        '/mobile',
        '/mobile/:version',
        '/version',
        '/android/manifest.json',
        '/android/patches/:filename',
        '/android/apks/:filename',
        '/windows/releases.win.json',
        '/windows/packages/:filename',
        '/v1/media/:mediaId',
      ],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  },
};

const SAFE_ANDROID_PATCH_RE = /^MoonStomper-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?-to-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.bsdiff$/;
const SAFE_ANDROID_APK_RE = /^MoonStomper(?:-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)?\.apk$/;
const SAFE_WINDOWS_NUPKG_RE = /^MoonStomper-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?-(?:full|delta)\.nupkg$/;
const SAFE_WINDOWS_EXE_RE = /^(?:MoonStomper-Setup-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.exe|MoonStomper-win-(?:Setup\.exe|Portable\.zip))$/;

export function isValidAssetSegment(raw) {
  if (typeof raw !== 'string' || !raw) return false;
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return false;
  }
  if (!decoded || decoded.includes('\0') || decoded.includes('/') || decoded.includes('\\') || decoded.includes('..')) {
    return false;
  }
  return decoded === raw || !raw.includes('%2e') && !raw.includes('%2E') && !raw.includes('%2f') && !raw.includes('%2F');
}

export function isVersionedImmutableFilename(filename) {
  return SAFE_ANDROID_PATCH_RE.test(filename) ||
    /^MoonStomper-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.apk$/.test(filename) ||
    SAFE_WINDOWS_NUPKG_RE.test(filename) ||
    /^MoonStomper-Setup-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.exe$/.test(filename);
}

export function matchUpdateGatewayRoute(pathname, url) {
  const path = String(pathname || '');
  const versionParam = url && url.searchParams
    ? (url.searchParams.get('v') || url.searchParams.get('version') || null)
    : null;

  if (path === '/android/manifest.json' || path === '/mobile/manifest.json') {
    return { kind: 'android_manifest', version: versionParam };
  }

  if (path === '/windows/releases.win.json' || path === '/windows/manifest.json') {
    return { kind: 'windows_feed', version: versionParam };
  }

  const patchMatch = path.match(/^\/android\/patches\/([^/]+)$/);
  if (patchMatch) {
    const raw = patchMatch[1];
    if (!isValidAssetSegment(raw)) return { error: 'Invalid patch filename' };
    const filename = decodeURIComponent(raw);
    if (!SAFE_ANDROID_PATCH_RE.test(filename)) {
      return { error: 'Invalid patch asset name' };
    }
    const verMatch = filename.match(/-to-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.bsdiff$/);
    return { kind: 'android_patch', filename, version: versionParam || (verMatch ? verMatch[1] : null) };
  }

  const apkMatch = path.match(/^\/android\/apks\/([^/]+)$/);
  if (apkMatch) {
    const raw = apkMatch[1];
    if (!isValidAssetSegment(raw)) return { error: 'Invalid APK filename' };
    const filename = decodeURIComponent(raw);
    if (!SAFE_ANDROID_APK_RE.test(filename)) {
      return { error: 'Invalid APK asset name' };
    }
    const verMatch = filename.match(/^MoonStomper-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.apk$/);
    return { kind: 'android_apk', filename, version: versionParam || (verMatch ? verMatch[1] : null) };
  }

  const winPkgMatch = path.match(/^\/windows\/(?:packages\/)?([^/]+)$/);
  if (winPkgMatch) {
    const raw = winPkgMatch[1];
    if (!isValidAssetSegment(raw)) return { error: 'Invalid Windows package filename' };
    const filename = decodeURIComponent(raw);
    if (!SAFE_WINDOWS_NUPKG_RE.test(filename) && !SAFE_WINDOWS_EXE_RE.test(filename)) {
      return { error: 'Invalid Windows package asset name' };
    }
    const verMatch = filename.match(/^MoonStomper-(?:Setup-)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:-(?:full|delta)\.nupkg|\.exe)$/);
    return { kind: 'windows_package', filename, version: versionParam || (verMatch ? verMatch[1] : null) };
  }

  return null;
}

async function getCachedReleases(repo, ghToken, ctx) {
  const cacheKey = new Request(`https://moonstomper-internal.cache/releases-v2/${repo}`);
  const cache = caches.default;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return await cached.json();
    }
  } catch {}

  const headers = {
    'User-Agent': 'MoonStomper-Worker-Installer',
    Accept: 'application/vnd.github.v3+json',
  };
  if (ghToken) headers.Authorization = `token ${ghToken}`;

  const res = await fetchWithTimeout(`https://api.github.com/repos/${repo}/releases?per_page=25`, { headers });
  if (!res.ok) return null;
  const releases = await res.json();

  try {
    const cacheResponse = new Response(JSON.stringify(releases), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=120, s-maxage=120',
      },
    });
    if (ctx && ctx.waitUntil) {
      ctx.waitUntil(cache.put(cacheKey, cacheResponse));
    }
  } catch {}

  return releases;
}

function shouldSendGitHubAuth(targetUrl) {
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    return host === 'api.github.com' || host === 'github.com';
  } catch {
    return false;
  }
}

async function fetchReleaseAssetJson(asset, ghToken, ctx) {
  if (!asset || !asset.url) return null;

  const versionTag = encodeURIComponent(String(asset.updated_at || asset.size || ''));
  const cacheKey = new Request(
    `https://moonstomper-internal.cache/asset-json/${encodeURIComponent(asset.url)}?v=${versionTag}`,
  );
  let cache = null;
  try {
    cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) {
      return await cached.json();
    }
  } catch {}

  const headers = {
    'User-Agent': 'MoonStomper-Worker-Installer',
    Accept: 'application/octet-stream',
  };
  if (ghToken) headers.Authorization = `token ${ghToken}`;

  const redirectRes = await fetchWithTimeout(asset.url, {
    method: 'GET',
    headers,
    redirect: 'manual',
  });
  const location = redirectRes.headers.get('location');
  try { await redirectRes.body?.cancel?.(); } catch {}
  if (!location && !redirectRes.ok) {
    return null;
  }
  const cdnUrl = location || asset.url;
  const dataHeaders = new Headers({ 'User-Agent': 'MoonStomper-Worker-Installer' });
  if (ghToken && shouldSendGitHubAuth(cdnUrl)) {
    dataHeaders.set('Authorization', `token ${ghToken}`);
  }
  const res = await fetchWithTimeout(cdnUrl, { method: 'GET', headers: dataHeaders, redirect: 'follow' });
  if (!res.ok) return null;
  try {
    const parsed = await res.json();
    if (cache && parsed && typeof parsed === 'object') {
      const cacheResponse = new Response(JSON.stringify(parsed), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=86400, s-maxage=86400',
        },
      });
      if (ctx && ctx.waitUntil) {
        ctx.waitUntil(cache.put(cacheKey, cacheResponse));
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

// The address of a file in GitHub's storage, signed for about an hour. Only such
// an address may go to the outside: any other one could need our token.
export function isGitHubStorageUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && !url.username
      && /^(?:release-assets|objects)\.githubusercontent\.com$/.test(url.hostname);
  } catch {
    return false;
  }
}

/**
 * True when this device was sent to GitHub for the same part of the same file a
 * moment ago. It asks again because that did not work, for example in a network
 * that blocks GitHub. Works for every app version, they all try again.
 *
 * Many people can share one address at a mobile provider and look like one
 * device. So this counts for a short time and for one request only.
 */
async function wasJustSentToGitHub(request, assetName, ctx, cache = globalThis.caches?.default) {
  if (!cache) return false;
  const device = [
    request.headers.get('cf-connecting-ip') || '',
    request.headers.get('user-agent') || '',
    assetName,
    request.headers.get('range') || '',
  ].join('|');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(device));
  const id = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = new Request(`https://moonstomper-internal.cache/sent-to-github/${id}`);
  if (await cache.match(key).catch(() => null)) {
    await cache.delete(key).catch(() => {});
    return true;
  }
  const mark = cache.put(key, new Response('1', { headers: { 'Cache-Control': 'max-age=30' } })).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(mark);
  else await mark;
  return false;
}

async function streamGitHubAsset(request, targetAsset, ghToken, extraHeaders = {}, ctx = null) {
  const assetHeaders = {
    'User-Agent': 'MoonStomper-Worker-Installer',
    Accept: 'application/octet-stream',
  };
  if (ghToken) assetHeaders.Authorization = `token ${ghToken}`;

  const redirectRes = await fetchWithTimeout(targetAsset.url, {
    method: 'GET',
    headers: assetHeaders,
    redirect: 'manual',
  });

  const location = redirectRes.headers.get('location');
  try { await redirectRes.body?.cancel?.(); } catch {}
  if (!location && !redirectRes.ok) {
    return new Response(
      JSON.stringify({ error: `Upstream asset lookup failed (HTTP ${redirectRes.status})` }),
      {
        status: redirectRes.status === 404 ? 404 : 502,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }
  const cdnUrl = location || targetAsset.url;

  // Straight from GitHub a file arrives in seconds. Passed on by this worker it
  // took 20 to 60 times as long, because GitHub is slow towards Cloudflare.
  if (request.method === 'GET' && location && isGitHubStorageUrl(location)
      && !(await wasJustSentToGitHub(request, targetAsset.name, ctx))) {
    const headers = new Headers({
      Location: location,
      // The address expires, so nobody may keep this answer.
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    if (extraHeaders.version) headers.set('X-MoonStomper-Version', extraHeaders.version);
    if (extraHeaders.platform) headers.set('X-MoonStomper-Platform', extraHeaders.platform);
    if (extraHeaders.sha256) headers.set('X-Checksum-Sha256', extraHeaders.sha256);
    return new Response(null, { status: 302, headers });
  }

  const streamReqHeaders = new Headers();
  streamReqHeaders.set('User-Agent', 'MoonStomper-Worker-Installer');
  if (request.headers.get('range')) {
    streamReqHeaders.set('Range', request.headers.get('range'));
  }

  if (ghToken && shouldSendGitHubAuth(cdnUrl)) {
    streamReqHeaders.set('Authorization', `token ${ghToken}`);
  }

  const upstreamRes = await fetchWithTimeout(cdnUrl, {
    method: request.method,
    headers: streamReqHeaders,
    redirect: 'follow',
  });

  const responseHeaders = new Headers();
  responseHeaders.set('Content-Type', extraHeaders.contentType || 'application/octet-stream');
  responseHeaders.set('Content-Disposition', `attachment; filename="${targetAsset.name}"`);
  responseHeaders.set('Accept-Ranges', 'bytes');
  responseHeaders.set(
    'Cache-Control',
    extraHeaders.immutable
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=300, s-maxage=300, must-revalidate',
  );

  if (extraHeaders.version) {
    responseHeaders.set('X-MoonStomper-Version', extraHeaders.version);
  }
  if (extraHeaders.platform) {
    responseHeaders.set('X-MoonStomper-Platform', extraHeaders.platform);
  }
  if (extraHeaders.sha256) {
    responseHeaders.set('X-Checksum-Sha256', extraHeaders.sha256);
    responseHeaders.set('Digest', `sha-256=${extraHeaders.sha256}`);
  }

  for (const h of ['Content-Length', 'Content-Range', 'ETag', 'Last-Modified']) {
    if (upstreamRes.headers.has(h)) {
      responseHeaders.set(h, upstreamRes.headers.get(h));
    }
  }

  return new Response(request.method === 'HEAD' ? null : upstreamRes.body, {
    status: upstreamRes.status,
    headers: responseHeaders,
  });
}

async function handleNamedReleaseAsset(request, env, ctx, opts) {
  const repo = env.GITHUB_APP_REPO || 'GigaVolt3/MoonStomper';
  const ghToken = env.GITHUB_MEDIA_TOKEN || '';

  try {
    const releases = await getCachedReleases(repo, ghToken, ctx);
    if (!releases || !Array.isArray(releases)) {
      return new Response(JSON.stringify({ error: 'Release repository temporarily unreachable.' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const pin = parseReleasePin(env.RELEASE_PIN);
    const pinned = pin[opts.platform] || null;
    const found = findNamedAssetInReleases(releases, opts.platform, opts.filename, opts.requestedVersion || pinned);
    if (!found) {
      return new Response(JSON.stringify({ error: `Asset ${opts.filename} not found` }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const sha = shaForAssetFromBody(found.release.body, found.asset.name);
    return await streamGitHubAsset(request, found.asset, ghToken, {
      contentType: opts.contentType,
      immutable: opts.immutable,
      version: found.version,
      platform: opts.platform,
      sha256: sha,
    }, ctx);
  } catch (err) {
    return new Response(JSON.stringify({ error: `Asset gateway error: ${err.message}` }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

export function findNamedAssetInReleases(releases, platform, filename, targetVersion = null) {
  const wanted = normalizePlatform(platform);
  const candidates = [];

  for (const release of Array.isArray(releases) ? releases : []) {
    if (!release || release.draft || release.prerelease) continue;
    const parsed = parseReleaseTag(release.tag_name);
    if (!isTagApplicable(parsed, wanted)) continue;
    const asset = (release.assets || []).find((a) => a && a.name === filename);
    if (!asset) continue;
    if (targetVersion && compareVersions(parsed.version, targetVersion) === 0) {
      return { release, version: parsed.version, platform: wanted, asset };
    }
    candidates.push({ release, version: parsed.version, platform: wanted, asset });
  }

  if (targetVersion) {
    // Only fall back when the filename itself is unversioned (e.g. MoonStomper-win-Setup.exe)
    // and no exact tag match was found.
    if (isVersionedImmutableFilename(filename)) return null;
  }

  candidates.sort((a, b) => compareVersions(b.version, a.version));
  return candidates[0] || null;
}

const SHA_LINE = /SHA-?256:\s*`?([a-fA-F0-9]{64})`?/i;

export function shaForAssetFromBody(body, assetName) {
  if (!body || !assetName) return null;
  const text = String(body);
  const blocks = text.split(/\n(?=- )/);
  const block = blocks.find((entry) => entry.includes('`' + assetName + '`'));
  if (block) {
    const match = block.match(SHA_LINE);
    if (match) return match[1].toLowerCase();
  }
  return null;
}

async function handleAndroidManifest(request, env, ctx, url, requestedVersion) {
  const repo = env.GITHUB_APP_REPO || 'GigaVolt3/MoonStomper';
  const ghToken = env.GITHUB_MEDIA_TOKEN || '';

  try {
    const releases = await getCachedReleases(repo, ghToken, ctx);
    if (!releases || !Array.isArray(releases)) {
      return new Response(JSON.stringify({ error: 'Release repository unreachable' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const pin = parseReleasePin(env.RELEASE_PIN);
    const resolved = resolveInstallerAsset(releases, 'mobile', requestedVersion, pin.mobile || null);
    if (resolved.error) {
      return new Response(JSON.stringify({ error: resolved.error }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const origin = url.origin;
    const cacheKey = new Request(
      `https://moonstomper-internal.cache/android-manifest/${repo}?origin=${encodeURIComponent(origin)}&v=${encodeURIComponent(requestedVersion || '')}&pin=${encodeURIComponent(pin.mobile || '')}&tag=${encodeURIComponent(resolved.release.tag_name)}`,
    );
    let cache = null;
    try {
      cache = caches.default;
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch {}

    const manifestAsset = (resolved.release.assets || []).find(
      (a) => a && a.name === 'update-manifest.android.json',
    );

    // Collect patches from recent mobile releases as well so multi-hop skipped updates stay reachable.
    const extraCandidates = [];
    for (const rel of releases) {
      if (!rel || rel.draft || rel.prerelease) continue;
      if (rel.tag_name === resolved.release.tag_name) continue;
      const parsed = parseReleaseTag(rel.tag_name);
      if (!isTagApplicable(parsed, 'mobile')) continue;
      if (compareVersions(parsed.version, resolved.version) >= 0) continue;
      const mAsset = (rel.assets || []).find((a) => a && a.name === 'update-manifest.android.json');
      if (mAsset) {
        extraCandidates.push({ version: parsed.version, asset: mAsset, release: rel });
        if (extraCandidates.length >= 4) break;
      }
    }

    const [parsedAssetJson, ...extraJsons] = await Promise.all([
      manifestAsset ? fetchReleaseAssetJson(manifestAsset, ghToken, ctx) : Promise.resolve(null),
      ...extraCandidates.map((item) => fetchReleaseAssetJson(item.asset, ghToken, ctx)),
    ]);

    const extraManifests = [];
    for (let i = 0; i < extraCandidates.length; i++) {
      if (extraJsons[i]) {
        extraManifests.push({
          version: extraCandidates[i].version,
          json: extraJsons[i],
          release: extraCandidates[i].release,
        });
      }
    }

    const body = buildAndroidManifestPayload({
      origin,
      resolved,
      releaseManifestJson: parsedAssetJson,
      extraManifests,
      releases,
    });

    const response = new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=60, s-maxage=60, must-revalidate',
        'X-MoonStomper-Version': resolved.version,
      },
    });
    try {
      if (cache && ctx && ctx.waitUntil) {
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
      }
    } catch {}
    return response;
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

export function buildAndroidManifestPayload({
  origin,
  resolved,
  releaseManifestJson,
  extraManifests = [],
  releases = [],
}) {
  const baseJson = releaseManifestJson && typeof releaseManifestJson === 'object' ? releaseManifestJson : {};
  const fullName = resolved.asset.name;
  const fullSha = (baseJson.full && baseJson.full.sha256) || shaForAssetFromBody(resolved.release.body, fullName) || null;
  const fullSize = (baseJson.full && baseJson.full.size) || resolved.asset.size || 0;

  const patches = [];
  const seen = new Set();

  const addPatch = (p) => {
    if (!p || !p.fileName) return;
    const key = `${p.fromVersion}->${p.toVersion}`;
    if (seen.has(key)) return;
    seen.add(key);
    patches.push({
      fromVersion: p.fromVersion,
      toVersion: p.toVersion,
      fromVersionCode: p.fromVersionCode || null,
      toVersionCode: p.toVersionCode || null,
      algorithm: p.algorithm || 'bsdiff4',
      fileName: p.fileName,
      url: `${origin}/android/patches/${encodeURIComponent(p.fileName)}`,
      size: p.size || 0,
      sha256: p.sha256 || null,
      targetSha256: p.targetSha256 || null,
      sourceSha256: p.sourceSha256 || null,
    });
  };

  if (Array.isArray(baseJson.patches)) {
    for (const p of baseJson.patches) addPatch(p);
  }

  // Fallback discovery if release has .bsdiff assets directly attached without manifest rewrite
  for (const a of resolved.release.assets || []) {
    if (!a || typeof a.name !== 'string') continue;
    const m = a.name.match(/^MoonStomper-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-to-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.bsdiff$/);
    if (m) {
      addPatch({
        fromVersion: m[1],
        toVersion: m[2],
        fileName: a.name,
        size: a.size,
        sha256: shaForAssetFromBody(resolved.release.body, a.name),
        targetSha256: fullSha,
      });
    }
  }

  // Include intermediate release patches for multi-hop chains when users are several versions behind
  for (const extra of extraManifests) {
    const list = Array.isArray(extra.json?.patches) ? extra.json.patches : [];
    for (const p of list) addPatch(p);
  }

  return {
    schemaVersion: 2,
    platform: 'android',
    packageId: baseJson.packageId || 'com.moonstomper.chat',
    latestVersion: resolved.version,
    versionCode: baseJson.versionCode || null,
    minSupportedVersion: baseJson.minSupportedVersion || '0.1.0',
    isMandatory: baseJson.isMandatory === true,
    signingCertSha256: baseJson.signingCertSha256 || null,
    publishedAt: resolved.release.published_at || null,
    releaseNotes: resolved.release.body || '',
    full: {
      version: resolved.version,
      versionCode: baseJson.versionCode || null,
      fileName: fullName,
      url: `${origin}/android/apks/${encodeURIComponent(fullName)}`,
      size: fullSize,
      sha256: fullSha,
    },
    patches,
    retainedVersions: (releases || [])
      .filter((r) => r && !r.draft && !r.prerelease && isTagApplicable(parseReleaseTag(r.tag_name), 'mobile'))
      .map((r) => parseReleaseTag(r.tag_name).version),
  };
}

async function handleWindowsFeed(request, env, ctx, url, requestedVersion) {
  const repo = env.GITHUB_APP_REPO || 'GigaVolt3/MoonStomper';
  const ghToken = env.GITHUB_MEDIA_TOKEN || '';

  try {
    const releases = await getCachedReleases(repo, ghToken, ctx);
    if (!releases || !Array.isArray(releases)) {
      return new Response(JSON.stringify({ error: 'Release repository unreachable' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const pin = parseReleasePin(env.RELEASE_PIN);
    const resolved = resolveInstallerAsset(releases, 'pc', requestedVersion, pin.pc || null);
    if (resolved.error) {
      return new Response(JSON.stringify({ error: resolved.error }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const origin = url.origin;
    const cacheKey = new Request(
      `https://moonstomper-internal.cache/windows-feed/${repo}?origin=${encodeURIComponent(origin)}&v=${encodeURIComponent(requestedVersion || '')}&pin=${encodeURIComponent(pin.pc || '')}&tag=${encodeURIComponent(resolved.release.tag_name)}`,
    );
    let cache = null;
    try {
      cache = caches.default;
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    } catch {}

    const feedCandidates = [];
    for (const rel of releases) {
      if (!rel || rel.draft || rel.prerelease) continue;
      const parsed = parseReleaseTag(rel.tag_name);
      if (!isTagApplicable(parsed, 'pc')) continue;
      if (compareVersions(parsed.version, resolved.version) > 0) continue;
      const feedFile = (rel.assets || []).find((a) => a && a.name === 'releases.win.json');
      if (feedFile) {
        feedCandidates.push({ release: rel, version: parsed.version, feedFile });
        if (feedCandidates.length >= 6) break;
      }
    }

    const parsedFeeds = await Promise.all(
      feedCandidates.map((item) => fetchReleaseAssetJson(item.feedFile, ghToken, ctx)),
    );
    const feedAssets = [];
    for (let i = 0; i < feedCandidates.length; i++) {
      const parsedFeed = parsedFeeds[i];
      if (parsedFeed && Array.isArray(parsedFeed.Assets)) {
        feedAssets.push({
          release: feedCandidates[i].release,
          version: feedCandidates[i].version,
          feed: parsedFeed,
        });
      }
    }

    const payload = buildWindowsFeedPayload({
      origin,
      resolved,
      feedEntries: feedAssets,
    });

    const response = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=60, s-maxage=60, must-revalidate',
        'X-MoonStomper-Version': resolved.version,
      },
    });
    try {
      if (cache && ctx && ctx.waitUntil) {
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
      }
    } catch {}
    return response;
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

export function buildWindowsFeedPayload({ origin, resolved, feedEntries = [] }) {
  const merged = [];
  const seen = new Set();

  for (const entry of feedEntries) {
    for (const asset of entry.feed.Assets || []) {
      if (!asset || !asset.FileName || !asset.Version) continue;
      if (compareVersions(asset.Version, resolved.version) > 0) continue;
      const key = `${asset.FileName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        PackageId: asset.PackageId || 'MoonStomper',
        Version: asset.Version,
        Type: asset.Type,
        FileName: asset.FileName,
        Size: asset.Size || 0,
        SHA1: asset.SHA1 || null,
        SHA256: asset.SHA256 ? String(asset.SHA256).toLowerCase() : null,
        url: `${origin}/windows/packages/${encodeURIComponent(asset.FileName)}`,
      });
    }
  }

  // Sort newest first, Full before Delta within same version
  merged.sort((a, b) => {
    const cmp = compareVersions(b.Version, a.Version);
    if (cmp !== 0) return cmp;
    if (a.Type === b.Type) return 0;
    return a.Type === 'Full' ? -1 : 1;
  });

  const relAssets = resolved.release.assets || [];
  const veloSetup = relAssets.find((a) => a && a.name === 'MoonStomper-win-Setup.exe');
  const legacySetup = relAssets.find((a) => a && a.name && /^MoonStomper-Setup-.*\.exe$/i.test(a.name));
  const portableZip = relAssets.find((a) => a && a.name === 'MoonStomper-win-Portable.zip');
  const setupAsset = veloSetup || legacySetup || resolved.asset;

  return {
    Assets: merged,
    latestVersion: resolved.version,
    setup: setupAsset
      ? {
          fileName: setupAsset.name,
          size: setupAsset.size || 0,
          sha256: shaForAssetFromBody(resolved.release.body, setupAsset.name),
          url: `${origin}/windows/packages/${encodeURIComponent(setupAsset.name)}?v=${encodeURIComponent(resolved.version)}`,
        }
      : null,
    portable: portableZip
      ? {
          fileName: portableZip.name,
          size: portableZip.size || 0,
          sha256: shaForAssetFromBody(resolved.release.body, portableZip.name),
          url: `${origin}/windows/packages/${encodeURIComponent(portableZip.name)}?v=${encodeURIComponent(resolved.version)}`,
        }
      : null,
  };
}

async function handleInstaller(request, env, ctx, targetPlatform, requestedVersion) {
  const repo = env.GITHUB_APP_REPO || 'GigaVolt3/MoonStomper';
  const ghToken = env.GITHUB_MEDIA_TOKEN || '';

  try {
    const releases = await getCachedReleases(repo, ghToken, ctx);
    if (!releases || !Array.isArray(releases)) {
      return new Response('Installer release repository temporarily unreachable.', { status: 502 });
    }

    const pin = parseReleasePin(env.RELEASE_PIN);
    const pinned = pin[targetPlatform] || null;
    const resolved = resolveInstallerAsset(releases, targetPlatform, requestedVersion, pinned);
    if (resolved.error) {
      return new Response(JSON.stringify({
        error: resolved.error,
        platform: targetPlatform,
        requestedVersion: requestedVersion || pinned || null,
      }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const targetAsset = resolved.asset;
    const sha = shaForAssetFromBody(resolved.release.body, targetAsset.name);
    // Immutable caching is only safe when the URL itself pins the version.
    // Bare /pc and /mobile URLs serve whatever the newest release is, so
    // they must revalidate instead of pinning browsers to a stale binary.
    const immutable = isVersionedImmutableFilename(targetAsset.name) && Boolean(requestedVersion);

    return await streamGitHubAsset(request, targetAsset, ghToken, {
      contentType: targetPlatform === 'mobile'
        ? 'application/vnd.android.package-archive'
        : 'application/octet-stream',
      immutable,
      version: resolved.version,
      platform: resolved.platform,
      sha256: sha,
    }, ctx);
  } catch (err) {
    return new Response(`Failed to stream installer: ${err.message}`, { status: 500 });
  }
}

async function handleInstallerVersion(request, env, ctx, url) {
  const repo = env.GITHUB_APP_REPO || 'GigaVolt3/MoonStomper';
  const ghToken = env.GITHUB_MEDIA_TOKEN || '';

  const platformParam = url && url.searchParams ? url.searchParams.get('platform') : null;
  const platform = platformParam ? normalizePlatform(platformParam) : null;

  const cacheKey = new Request(`https://moonstomper-internal.cache/releases/latest/${repo}?platform=${platform || 'any'}`);
  const cache = caches.default;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  } catch {}

  const releases = await getCachedReleases(repo, ghToken, ctx);
  if (!releases || !Array.isArray(releases)) {
    return new Response(JSON.stringify({ error: 'Upstream release metadata unavailable', platform: platform || 'pc' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const picked = platform ? pickReleaseForPlatform(releases, platform) : pickHighestRelease(releases);

  if (!picked) {
    return new Response(JSON.stringify({ error: `No published ${platform || 'applicable'} release found.` }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const versionRes = new Response(JSON.stringify({
    tag: picked.version,
    version: picked.version,
    platform: picked.platform,
    name: picked.release.name,
    body: picked.release.body || '',
    release_notes: picked.release.body || '',
    published_at: picked.release.published_at,
    assets: (picked.release.assets || []).map((a) => ({
      name: a.name,
      size: a.size,
      download_count: a.download_count,
    })),
  }), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=120, s-maxage=120, must-revalidate',
    },
  });

  try {
    if (ctx && ctx.waitUntil) {
      ctx.waitUntil(cache.put(cacheKey, versionRes.clone()));
    }
  } catch {}

  return versionRes;
}

const PLATFORM_ALIASES = {
  windows: 'pc', win32: 'pc', win: 'pc', pc: 'pc', desktop: 'pc',
  android: 'mobile', mobile: 'mobile', apk: 'mobile',
};

// A half-written percent code makes decodeURIComponent throw.
function safeDecode(text) {
  try { return decodeURIComponent(text); } catch { return null; }
}

export function normalizePlatform(platform) {
  return PLATFORM_ALIASES[String(platform || '').toLowerCase()] || 'pc';
}

export function matchInstallerRoute(pathname, url) {
  const match = String(pathname || '').match(/^\/(pc|mobile)(?:\/([^/]+))?\/?$/);
  if (!match) return null;
  let version = null;
  if (match[2]) {
    version = safeDecode(match[2]);
  } else if (url && url.searchParams) {
    version = url.searchParams.get('v') || url.searchParams.get('version');
  }
  return { platform: match[1], version: version || null };
}

export function parseReleaseTag(tag) {
  if (typeof tag !== 'string') return null;
  const match = tag.trim().match(/^(?:(pc|mobile)-)?v?(\d+\.\d+\.\d+)$/i);
  if (!match) return null;
  return { platform: match[1] ? match[1].toLowerCase() : null, version: match[2] };
}

export function isTagApplicable(parsed, platform) {
  if (!parsed) return false;
  return parsed.platform === null || parsed.platform === normalizePlatform(platform);
}

export function assetForPlatform(release, platform) {
  const ext = normalizePlatform(platform) === 'mobile' ? '.apk' : '.exe';
  const assets = (release && Array.isArray(release.assets)) ? release.assets : [];
  const matching = assets.filter(a => a && typeof a.name === 'string' && a.name.toLowerCase().endsWith(ext));
  return matching.find(a => !a.name.toLowerCase().includes('webpage')) || matching[0] || null;
}

export function artifactName(platform, version) {
  if (platform === 'pc') return `MoonStomper-Setup-${version}.exe`;
  if (platform === 'mobile') return `MoonStomper-${version}.apk`;
  throw new Error(`Unknown platform "${platform}"`);
}

export function assetForVersion(release, platform, version) {
  const wanted = normalizePlatform(platform);
  const ext = wanted === 'mobile' ? '.apk' : '.exe';
  const assets = (release && Array.isArray(release.assets)) ? release.assets : [];
  const native = assets.filter(a => a && typeof a.name === 'string' && a.name.toLowerCase().endsWith(ext));
  if (native.length === 0) return null;

  const exact = native.find(a => a.name === artifactName(wanted, version));
  if (exact) return exact;

  const veloSetup = wanted === 'pc' ? native.find(a => a.name === 'MoonStomper-win-Setup.exe') : null;
  if (veloSetup) return veloSetup;

  const escaped = String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stamp = new RegExp(`-${escaped}\\.(?:exe|apk)$`, 'i');
  const stamped = native.find(a => stamp.test(a.name));
  if (stamped) return stamped;

  return native.find(a => !a.name.toLowerCase().includes('webpage')) || native[0];
}

export function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(?:(?:pc|mobile)-)?v?(\d+\.\d+\.\d+)$/i);
  return match ? { version: match[1] } : null;
}

export function parseReleasePin(raw) {
  const pin = {};
  if (raw == null || raw === '') return pin;

  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return pin;

  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      for (const platform of ['pc', 'mobile']) {
        const version = parseVersion(parsed && parsed[platform]);
        if (version) pin[platform] = version.version;
      }
    } catch {
      return {};
    }
    return pin;
  }

  for (const part of text.split(',')) {
    const match = part.trim().match(/^(pc|mobile)\s*[=:]\s*(.+)$/i);
    if (!match) continue;
    const version = parseVersion(match[2]);
    if (version) pin[match[1].toLowerCase()] = version.version;
  }
  return pin;
}

export function resolveInstallerAsset(releases, platform, requestedVersion, pinnedVersion) {
  const wanted = normalizePlatform(platform);
  const exactVersion = requestedVersion || pinnedVersion || null;

  if (exactVersion) {
    const parsedWanted = parseVersion(String(exactVersion));
    if (!parsedWanted) {
      return { error: `Invalid version "${exactVersion}" for ${wanted}; expected X.Y.Z.` };
    }

    let sawVersion = false;
    for (const release of Array.isArray(releases) ? releases : []) {
      if (!release || release.draft || release.prerelease) continue;
      const parsed = parseReleaseTag(release.tag_name);
      if (!isTagApplicable(parsed, wanted)) continue;
      if (compareVersions(parsed.version, parsedWanted.version) !== 0) continue;
      sawVersion = true;

      const asset = assetForVersion(release, wanted, parsed.version);
      if (!asset) {
        return { error: `${wanted} ${parsed.version} has no native installer asset.` };
      }
      return { release, version: parsed.version, platform: wanted, asset };
    }

    return {
      error: sawVersion
        ? `${wanted} ${parsedWanted.version} has no native installer asset.`
        : `No published ${wanted} release for version ${parsedWanted.version}.`,
    };
  }

  const picked = pickReleaseForPlatform(releases, wanted);
  if (!picked) return { error: `No published ${wanted} release found.` };
  return picked;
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

export function pickHighestRelease(releases) {
  let best = null;
  for (const release of Array.isArray(releases) ? releases : []) {
    if (!release || release.draft || release.prerelease) continue;
    const parsed = parseReleaseTag(release.tag_name);
    if (!parsed) continue;
    const platform = parsed.platform || 'pc';
    const asset = assetForPlatform(release, platform);
    if (!asset) continue;
    if (!best || compareVersions(parsed.version, best.version) > 0) {
      best = { release, version: parsed.version, platform, asset };
    }
  }
  return best;
}

export async function handleMediaDelivery(request, env, ctx, mediaId) {
  const url = new URL(request.url);
  const cache = caches.default;
  const isPrivate = url.searchParams.has('token');

  if (request.method === 'GET' && !isPrivate) {
    const cachedResponse = await cache.match(request);
    if (cachedResponse) {
      return cachedResponse;
    }
  }

  if (isPrivate) {
    const token = url.searchParams.get('token');
    const secret = env.MEDIA_PROXY_SIGNING_SECRET || '';
    if (!secret) {
      return new Response(JSON.stringify({ error: 'Media proxy is not configured: MEDIA_PROXY_SIGNING_SECRET is not set on the worker. Private media delivery is disabled.' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const isValid = await verifyMediaSignature(mediaId, token, secret);
    if (!isValid) {
      return new Response(JSON.stringify({ error: 'Unauthorized: Invalid or expired signed media token' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  const owner = env.GITHUB_MEDIA_OWNER || 'GigaVolt3';
  const repo = env.GITHUB_MEDIA_REPO || 'MoonStomper-Media';
  const token = env.GITHUB_MEDIA_TOKEN || '';

  const upstreamHeaders = {
    'User-Agent': 'MoonStomper-Media-Gateway',
    Accept: 'application/octet-stream',
  };
  if (token) upstreamHeaders.Authorization = `token ${token}`;

  const clientRange = request.headers.get('Range');
  if (clientRange) {
    upstreamHeaders.Range = clientRange;
  }

  try {
    // Cache the media repo's release list for 60s so uncached media requests
    // do not re-list releases upstream every time.
    const mediaCacheKey = new Request(`https://moonstomper-media.cache/releases/${owner}/${repo}`);
    let releases = null;
    try {
      const cached = await caches.default.match(mediaCacheKey);
      if (cached) releases = await cached.json();
    } catch {}
    if (!releases) {
      const releasesRes = await fetchWithTimeout(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=10`, {
        headers: {
          'User-Agent': 'MoonStomper-Media-Gateway',
          Accept: 'application/vnd.github.v3+json',
          ...(token ? { Authorization: `token ${token}` } : {}),
        },
      });

      if (!releasesRes.ok) {
        return new Response('Media repository upstream unavailable', { status: 502 });
      }

      releases = await releasesRes.json();
      try {
        const cacheResponse = new Response(JSON.stringify(releases), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=60, s-maxage=60',
          },
        });
        if (ctx?.waitUntil) ctx.waitUntil(caches.default.put(mediaCacheKey, cacheResponse));
      } catch {}
    }
    let targetAsset = null;

    for (const rel of releases) {
      for (const a of (rel.assets || [])) {
        if (a.name.startsWith(`${mediaId}__`) || a.name === mediaId) {
          targetAsset = a;
          break;
        }
      }
      if (targetAsset) break;
    }

    if (!targetAsset) {
      return new Response(JSON.stringify({ error: 'Media asset not found in storage' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Checked on the stored name: the address may hold more than the id and still match.
    if (!isPrivate && isPrivateAssetName(targetAsset.name)) {
      return new Response(JSON.stringify({ error: 'Unauthorized: this file needs a signed media token' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    const upstreamRes = await fetchWithTimeout(targetAsset.url, {
      method: request.method,
      headers: upstreamHeaders,
      redirect: 'follow',
    });

    const clientHeaders = new Headers();
    const contentType = targetAsset.content_type || upstreamRes.headers.get('Content-Type') || 'application/octet-stream';
    clientHeaders.set('Content-Type', contentType);

    const safeFilename = targetAsset.name.replace(/^m_[0-9]+_[a-f0-9]+__(?:private__)?/, '');
    clientHeaders.set('Content-Disposition', `inline; filename="${safeFilename}"`);

    if (upstreamRes.headers.get('Content-Range')) {
      clientHeaders.set('Content-Range', upstreamRes.headers.get('Content-Range'));
    }
    if (upstreamRes.headers.get('Accept-Ranges')) {
      clientHeaders.set('Accept-Ranges', upstreamRes.headers.get('Accept-Ranges'));
    } else {
      clientHeaders.set('Accept-Ranges', 'bytes');
    }
    if (upstreamRes.headers.get('Content-Length')) {
      clientHeaders.set('Content-Length', upstreamRes.headers.get('Content-Length'));
    }

    if (!isPrivate && (upstreamRes.status === 200 || upstreamRes.status === 206)) {
      clientHeaders.set('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      clientHeaders.set('Cache-Control', 'private, no-cache, no-store, must-revalidate');
    }

    clientHeaders.delete('x-github-request-id');
    clientHeaders.delete('x-served-by');
    clientHeaders.delete('x-timer');
    clientHeaders.delete('x-ms-request-id');

    const clientResponse = new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: clientHeaders,
    });

    if (!isPrivate && upstreamRes.status === 200 && request.method === 'GET') {
      ctx.waitUntil(cache.put(request, clientResponse.clone()));
    }

    return clientResponse;
  } catch {
    return new Response(JSON.stringify({ error: 'Gateway delivery failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

export function isPrivateAssetName(name) {
  return /^m_[0-9]+_[a-f0-9]+__private__/i.test(String(name || ''));
}

export async function verifyMediaSignature(mediaId, token, secret) {
  if (!token) return false;
  try {
    const raw = atob(token.replace(/-/g, '+').replace(/_/g, '/'));
    const parts = raw.split(':');
    if (parts.length !== 4) return false;
    const [tMediaId, tUserId, tExp, tHmac] = parts;

    if (tMediaId !== mediaId) return false;
    if (Date.now() / 1000 > Number(tExp)) return false;

    const payload = `${tMediaId}:${tUserId}:${tExp}`;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
    const hex = Array.from(new Uint8Array(signature)).map(b => b.toString(16).padStart(2, '0')).join('');
    if (hex.length !== tHmac.length) return false;
    let diff = 0;
    for (let i = 0; i < hex.length; i++) {
      diff |= hex.charCodeAt(i) ^ tHmac.charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}
