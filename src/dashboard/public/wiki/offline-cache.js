// W7: offline read. The service worker caches GET /api/wiki/pages (list and
// by slug) network-first; this module is the in-page fallback and the single
// place that stamps entries with cached-at and revalidates them.
//
// Rules: only wiki page GETs are cached here. Auth responses, POST/PUT/DELETE
// and wiki sub-resources (comments, reactions, history) are never stored.
// Entries expire after seven days and the store keeps the newest pages only.

export const WIKI_OFFLINE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const WIKI_OFFLINE_MAX_ENTRIES = 80;
export const WIKI_OFFLINE_STORAGE_KEY = 'wiki_offline_pages_v1';

const WIKI_PAGE_API = /^\/api\/wiki\/pages(?:\/[^/]+)?\/?$/;
const STORE_VERSION = 1;

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (e) {
    return null;
  }
}

function emptyStore() {
  return { version: STORE_VERSION, entries: {} };
}

export function isWikiPageApiUrl(url) {
  try {
    const parsed = new URL(url, 'http://localhost');
    return WIKI_PAGE_API.test(parsed.pathname);
  } catch (e) {
    return false;
  }
}

export function wikiCacheKey(url) {
  try {
    const parsed = new URL(url, 'http://localhost');
    if (!WIKI_PAGE_API.test(parsed.pathname)) return null;
    const params = new URLSearchParams(parsed.search);
    params.delete('_t');
    const search = params.toString();
    return parsed.pathname + (search ? '?' + search : '');
  } catch (e) {
    return null;
  }
}

export function isExpired(entry, now, ttl) {
  if (!entry || typeof entry.cachedAt !== 'number') return true;
  const maxAge = typeof ttl === 'number' ? ttl : WIKI_OFFLINE_TTL_MS;
  return now - entry.cachedAt > maxAge;
}

export function readWikiOfflineStore(storage) {
  const target = storage || defaultStorage();
  if (!target) return emptyStore();
  try {
    const raw = target.getItem(WIKI_OFFLINE_STORAGE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== STORE_VERSION || !parsed.entries || typeof parsed.entries !== 'object') {
      return emptyStore();
    }
    return parsed;
  } catch (e) {
    return emptyStore();
  }
}

function writeWikiOfflineStore(store, storage) {
  const target = storage || defaultStorage();
  if (!target) return;
  try {
    target.setItem(WIKI_OFFLINE_STORAGE_KEY, JSON.stringify(store));
  } catch (e) {
    // Quota or private mode: offline copy is best effort, never fatal.
  }
}

export function pruneWikiOfflineStore(store, now, ttl) {
  const current = now || Date.now();
  const entries = store && store.entries ? store.entries : {};
  const kept = {};
  Object.keys(entries).forEach(function (key) {
    if (!isExpired(entries[key], current, ttl)) kept[key] = entries[key];
  });
  const keys = Object.keys(kept).sort(function (a, b) {
    return kept[b].cachedAt - kept[a].cachedAt;
  });
  const trimmed = {};
  keys.slice(0, WIKI_OFFLINE_MAX_ENTRIES).forEach(function (key) {
    trimmed[key] = kept[key];
  });
  return { version: STORE_VERSION, entries: trimmed };
}

export function readWikiCacheEntry(url, options) {
  const opts = options || {};
  const key = wikiCacheKey(url);
  if (!key) return null;
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const store = readWikiOfflineStore(opts.storage);
  const entry = store.entries[key];
  if (!entry || entry.data === undefined || isExpired(entry, now, opts.ttl)) return null;
  return { data: entry.data, cachedAt: entry.cachedAt };
}

export function writeWikiCacheEntry(url, data, options) {
  const opts = options || {};
  const key = wikiCacheKey(url);
  if (!key || data === undefined || data === null) return null;
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const store = readWikiOfflineStore(opts.storage);
  store.entries[key] = { data: data, cachedAt: now };
  writeWikiOfflineStore(pruneWikiOfflineStore(store, now, opts.ttl), opts.storage);
  return { data: data, cachedAt: now };
}

export function clearWikiOfflineCache(storage) {
  const target = storage || defaultStorage();
  if (!target) return;
  try {
    target.removeItem(WIKI_OFFLINE_STORAGE_KEY);
  } catch (e) {
    // ignore
  }
}

export function formatSavedTime(savedAt) {
  if (!savedAt) return '';
  const date = new Date(savedAt);
  if (isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return hh + ':' + mm;
}

export function wikiOfflineBannerHtml(cachedAt) {
  const time = formatSavedTime(cachedAt);
  return '<div class="wiki-warning-banner wiki-warning-info wiki-offline-banner" id="wiki-offline-banner" role="status">' +
    '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 5.636a9 9 0 11-12.728 0M12 9v4m0 4h.01"/></svg>' +
    '<div><strong>You are reading a saved copy.</strong> Editing is paused until you reconnect. Your last draft is kept on this device.' +
    (time ? ' Saved copy from ' + time + '.' : '') +
    '</div>' +
    '<button type="button" class="btn btn-sm btn-secondary" id="wiki-offline-reconnect">Reconnect</button>' +
    '</div>';
}

export function wikiOfflineErrorHtml() {
  return '<div class="wiki-loading" style="gap:16px;">' +
    '<svg width="40" height="40" fill="none" stroke="var(--ds-danger)" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"/></svg>' +
    '<h3 style="color:var(--ds-text);">We could not load the wiki</h3>' +
    '<p style="color:var(--ds-text-muted);font-size:14px;">The server did not answer. Nothing on this page was changed, and your saved pages are still on this device.</p>' +
    '<button class="btn btn-secondary" id="wiki-load-retry">Try again</button>' +
    '</div>';
}

let lastOfflineState = { offline: false, cachedAt: null };

export function getWikiOfflineState() {
  return { offline: lastOfflineState.offline, cachedAt: lastOfflineState.cachedAt };
}

export function isWikiOffline() {
  return lastOfflineState.offline;
}

export function setWikiOfflineState(offline, cachedAt) {
  lastOfflineState = { offline: !!offline, cachedAt: cachedAt || null };
}

// Fetch a wiki page GET with the SW cache behind it and a stamped local copy
// underneath that. Returns { data, offline, cachedAt } and never throws.
export async function wikiFetchJson(url, options) {
  const opts = options || {};
  const nowFn = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
  const fetchImpl = opts.fetchImpl || (typeof fetch === 'function' ? fetch : null);

  if (fetchImpl) {
    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' }
      });
      if (res && res.ok) {
        const headerOffline = typeof res.headers?.get === 'function' && res.headers.get('X-Wiki-Offline') === '1';
        const headerCachedAt = typeof res.headers?.get === 'function'
          ? Number(res.headers.get('X-Wiki-Cached-At')) || 0
          : 0;
        let data = null;
        try { data = await res.json(); } catch (e) { data = null; }
        if (headerOffline) {
          const local = readWikiCacheEntry(url, { storage: opts.storage, now: nowFn() });
          const finalData = local ? local.data : data;
          const cachedAt = local ? local.cachedAt : (headerCachedAt || null);
          if (finalData === null) {
            setWikiOfflineState(true, cachedAt);
            return { data: null, offline: true, cachedAt: cachedAt };
          }
          if (!local) writeWikiCacheEntry(url, finalData, { storage: opts.storage, now: nowFn() });
          setWikiOfflineState(true, cachedAt);
          return { data: finalData, offline: true, cachedAt: cachedAt };
        }
        if (data !== null) {
          writeWikiCacheEntry(url, data, { storage: opts.storage, now: nowFn() });
          setWikiOfflineState(false, nowFn());
          return { data: data, offline: false, cachedAt: nowFn() };
        }
      } else if (res && res.status > 0 && res.status < 500) {
        setWikiOfflineState(false, null);
        return { data: null, offline: false, cachedAt: null };
      }
    } catch (e) {
      // Network failure: fall through to the stamped local copy.
    }
  }

  const cached = readWikiCacheEntry(url, { storage: opts.storage, now: nowFn() });
  if (cached) {
    setWikiOfflineState(true, cached.cachedAt);
    return { data: cached.data, offline: true, cachedAt: cached.cachedAt };
  }
  setWikiOfflineState(true, null);
  return { data: null, offline: true, cachedAt: null };
}
