export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;





    const installerRoute = matchInstallerRoute(path, url);
    if (installerRoute) {
      return handleInstaller(request, env, ctx, installerRoute.platform, installerRoute.version);
    }
    if (path === '/version') {
      return handleInstallerVersion(request, env, ctx, url);
    }


    const mediaMatch = path.match(/^\/v1\/media\/([^/]+)/);
    if (mediaMatch) {
      const mediaId = decodeURIComponent(mediaMatch[1]);
      return handleMediaDelivery(request, env, ctx, mediaId);
    }

    return new Response(JSON.stringify({
      name: 'MoonStomper Gateway',
      routes: ['/pc', '/pc/:version', '/mobile', '/mobile/:version', '/version', '/v1/media/:mediaId']
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};





async function getCachedReleases(repo, ghToken, ctx) {
  const cacheKey = new Request(`https://moonstomper-internal.cache/releases/${repo}`);
  const cache = caches.default;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return await cached.json();
    }
  } catch (_) {}

  const headers = {
    'User-Agent': 'MoonStomper-Worker-Installer',
    Accept: 'application/vnd.github.v3+json'
  };
  if (ghToken) headers.Authorization = `token ${ghToken}`;



  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, { headers });
  if (!res.ok) return null;
  const releases = await res.json();

  try {
    const cacheResponse = new Response(JSON.stringify(releases), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=300, s-maxage=300'
      }
    });
    if (ctx && ctx.waitUntil) {
      ctx.waitUntil(cache.put(cacheKey, cacheResponse));
    }
  } catch (_) {}

  return releases;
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


    const assetHeaders = {
      'User-Agent': 'MoonStomper-Worker-Installer',
      Accept: 'application/octet-stream'
    };
    if (ghToken) assetHeaders.Authorization = `token ${ghToken}`;

    const redirectRes = await fetch(targetAsset.url, {
      method: 'GET',
      headers: assetHeaders,
      redirect: 'manual'
    });

    const cdnUrl = redirectRes.headers.get('location') || targetAsset.url;


    const streamReqHeaders = new Headers();
    streamReqHeaders.set('User-Agent', 'MoonStomper-Worker-Installer');
    if (request.headers.get('range')) {
      streamReqHeaders.set('Range', request.headers.get('range'));
    }

    if (!cdnUrl.includes('amazonaws') && !cdnUrl.includes('blob.core.windows.net') && ghToken) {
      streamReqHeaders.set('Authorization', `token ${ghToken}`);
    }

    const upstreamRes = await fetch(cdnUrl, {
      method: request.method,
      headers: streamReqHeaders,
      redirect: 'follow'
    });


    const responseHeaders = new Headers();
    responseHeaders.set('Content-Type', 'application/octet-stream');
    responseHeaders.set('Content-Disposition', `attachment; filename="${targetAsset.name}"`);
    responseHeaders.set('Accept-Ranges', 'bytes');
    responseHeaders.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');

    responseHeaders.set('X-MoonStomper-Version', resolved.version);
    responseHeaders.set('X-MoonStomper-Platform', resolved.platform);

    if (upstreamRes.headers.has('Content-Length')) {
      responseHeaders.set('Content-Length', upstreamRes.headers.get('Content-Length'));
    }
    if (upstreamRes.headers.has('Content-Range')) {
      responseHeaders.set('Content-Range', upstreamRes.headers.get('Content-Range'));
    }
    if (upstreamRes.headers.has('ETag')) {
      responseHeaders.set('ETag', upstreamRes.headers.get('ETag'));
    }
    if (upstreamRes.headers.has('Last-Modified')) {
      responseHeaders.set('Last-Modified', upstreamRes.headers.get('Last-Modified'));
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: responseHeaders
    });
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
  } catch (_) {}

  const headers = { 'User-Agent': 'MoonStomper-Worker', Accept: 'application/vnd.github.v3+json' };
  if (ghToken) headers.Authorization = `token ${ghToken}`;



  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, { headers });
  if (!res.ok) {
    return new Response(JSON.stringify({ version: '1.0.3', tag: '1.0.3', platform: platform || 'pc' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const releases = await res.json();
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
    assets: (picked.release.assets || []).map(a => ({ name: a.name, size: a.size, download_count: a.download_count })),
  }), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
    },
  });

  try {
    if (ctx && ctx.waitUntil) {
      ctx.waitUntil(cache.put(cacheKey, versionRes.clone()));
    }
  } catch (_) {}

  return versionRes;
}






const PLATFORM_ALIASES = {
  windows: 'pc', win32: 'pc', win: 'pc', pc: 'pc', desktop: 'pc',
  android: 'mobile', mobile: 'mobile', apk: 'mobile',
};

export function normalizePlatform(platform) {
  return PLATFORM_ALIASES[String(platform || '').toLowerCase()] || 'pc';
}








export function matchInstallerRoute(pathname, url) {
  const match = String(pathname || '').match(/^\/(pc|mobile)(?:\/([^/]+))?\/?$/);
  if (!match) return null;
  let version = null;
  if (match[2]) {
    version = decodeURIComponent(match[2]);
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
        headers: { 'Content-Type': 'application/json' }
      });
    }
    const isValid = await verifyMediaSignature(mediaId, token, secret);
    if (!isValid) {
      return new Response(JSON.stringify({ error: 'Unauthorized: Invalid or expired signed media token' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  }


  const owner = env.GITHUB_MEDIA_OWNER || 'GigaVolt3';
  const repo = env.GITHUB_MEDIA_REPO || 'MoonStomper-Media';
  const token = env.GITHUB_MEDIA_TOKEN || '';


  const upstreamHeaders = {
    'User-Agent': 'MoonStomper-Media-Gateway',
    Accept: 'application/octet-stream'
  };
  if (token) upstreamHeaders.Authorization = `token ${token}`;

  const clientRange = request.headers.get('Range');
  if (clientRange) {
    upstreamHeaders.Range = clientRange;
  }

  try {

    const releasesRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=10`, {
      headers: {
        'User-Agent': 'MoonStomper-Media-Gateway',
        Accept: 'application/vnd.github.v3+json',
        ...(token ? { Authorization: `token ${token}` } : {})
      }
    });

    if (!releasesRes.ok) {
      return new Response('Media repository upstream unavailable', { status: 502 });
    }

    const releases = await releasesRes.json();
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
        headers: { 'Content-Type': 'application/json' }
      });
    }


    const upstreamRes = await fetch(targetAsset.url, {
      method: request.method,
      headers: upstreamHeaders,
      redirect: 'follow'
    });


    const clientHeaders = new Headers();
    const contentType = targetAsset.content_type || upstreamRes.headers.get('Content-Type') || 'application/octet-stream';
    clientHeaders.set('Content-Type', contentType);

    const safeFilename = targetAsset.name.replace(/^m_[0-9]+_[a-f0-9]+__/, '');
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
      headers: clientHeaders
    });


    if (!isPrivate && upstreamRes.status === 200 && request.method === 'GET') {
      ctx.waitUntil(cache.put(request, clientResponse.clone()));
    }

    return clientResponse;
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Gateway delivery failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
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
      ['sign']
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
