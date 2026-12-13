import { describe, it, expect, beforeEach } from 'vitest';
import {
  WIKI_OFFLINE_MAX_ENTRIES,
  WIKI_OFFLINE_TTL_MS,
  clearWikiOfflineCache,
  formatSavedTime,
  isWikiPageApiUrl,
  pruneWikiOfflineStore,
  readWikiCacheEntry,
  readWikiOfflineStore,
  wikiCacheKey,
  wikiFetchJson,
  wikiOfflineBannerHtml,
  writeWikiCacheEntry,
} from './offline-cache.js';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); }
  };
}

function jsonResponse(body, headers) {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name) => {
        const lower = String(name).toLowerCase();
        const found = Object.keys(headers || {}).find((key) => key.toLowerCase() === lower);
        return found ? headers[found] : null;
      }
    },
    json: async () => body
  };
}

const DAY = 24 * 60 * 60 * 1000;
const PAGES = '/api/wiki/pages';
const SLUG = '/api/wiki/pages/silkbind-healer';

describe('W7 wiki offline cache', () => {
  let storage;
  beforeEach(() => { storage = memoryStorage(); });

  it('accepts page and slug URLs only and strips cache-busting query', () => {
    expect(isWikiPageApiUrl(PAGES)).toBe(true);
    expect(isWikiPageApiUrl(SLUG)).toBe(true);
    expect(isWikiPageApiUrl('/api/wiki/pages/one/comments')).toBe(false);
    expect(isWikiPageApiUrl('/api/wiki/categories')).toBe(false);
    expect(isWikiPageApiUrl('/api/auth/user')).toBe(false);
    expect(wikiCacheKey('https://example.test' + PAGES + '?_t=123')).toBe(PAGES);
    expect(wikiCacheKey('/api/wiki/pages/one/comments')).toBeNull();
  });

  it('stores, reads and expires entries after seven days', () => {
    const now = 1700000000000;
    const written = readWikiOfflineStore(storage);
    expect(written.entries).toEqual({});

    const write = writeWikiCacheEntry(SLUG, { title: 'Saved' }, { storage, now });
    expect(write.cachedAt).toBe(now);
    expect(readWikiCacheEntry(SLUG, { storage, now: now + DAY }).data.title).toBe('Saved');
    expect(readWikiCacheEntry(SLUG, { storage, now: now + WIKI_OFFLINE_TTL_MS + 1 })).toBeNull();
  });

  it('caps the store and drops the oldest pages first', () => {
    const store = { version: 1, entries: {} };
    for (let i = 0; i < WIKI_OFFLINE_MAX_ENTRIES + 5; i += 1) {
      store.entries['/api/wiki/pages/p' + i] = { data: { i }, cachedAt: 1000 + i };
    }
    const pruned = pruneWikiOfflineStore(store, 2000);
    expect(Object.keys(pruned.entries)).toHaveLength(WIKI_OFFLINE_MAX_ENTRIES);
    expect(pruned.entries['/api/wiki/pages/p0']).toBeUndefined();
    expect(pruned.entries['/api/wiki/pages/p' + (WIKI_OFFLINE_MAX_ENTRIES + 4)]).toBeDefined();
  });

  it('serves the stamped copy when the network fails', async () => {
    const now = 1700000000000;
    const value = { pages: [{ slug: 'a' }] };
    await wikiFetchJson(PAGES, {
      storage,
      now: () => now,
      fetchImpl: async () => jsonResponse(value)
    });

    const offline = await wikiFetchJson(PAGES, {
      storage,
      now: () => now + 60000,
      fetchImpl: async () => { throw new Error('network down'); }
    });
    expect(offline.offline).toBe(true);
    expect(offline.cachedAt).toBe(now);
    expect(offline.data.pages[0].slug).toBe('a');
  });

  it('uses the service worker saved-copy header and keeps the draft copy', async () => {
    const now = 1700000000000;
    await wikiFetchJson(SLUG, {
      storage,
      now: () => now,
      fetchImpl: async () => jsonResponse({ title: 'Fresh' })
    });

    const offline = await wikiFetchJson(SLUG, {
      storage,
      now: () => now + 60000,
      fetchImpl: async () => jsonResponse({ title: 'Fresh' }, {
        'X-Wiki-Offline': '1',
        'X-Wiki-Cached-At': String(now)
      })
    });
    expect(offline.offline).toBe(true);
    expect(offline.cachedAt).toBe(now);
    expect(offline.data.title).toBe('Fresh');
    expect(wikiOfflineBannerHtml(now)).toContain('saved copy');
  });

  it('never caches missing data and clear removes the store', async () => {
    await wikiFetchJson(PAGES, {
      storage,
      now: () => 1000,
      fetchImpl: async () => ({ ok: false, status: 404, headers: { get: () => null } })
    });
    expect(readWikiOfflineStore(storage).entries).toEqual({});
    clearWikiOfflineCache(storage);
    expect(readWikiOfflineStore(storage).entries).toEqual({});
  });

  it('formats saved times as HH:MM', () => {
    const stamp = new Date(2026, 0, 2, 9, 5, 0).getTime();
    expect(formatSavedTime(stamp)).toBe('09:05');
    expect(formatSavedTime(null)).toBe('');
  });
});
