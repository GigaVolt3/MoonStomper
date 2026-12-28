// Guides saved for offline reading can include drafts that only their owner may
// open. They stay on this device for the same person, and go when another
// account (or nobody) uses it, however the account changed.

const LAST_ACCOUNT_KEY = 'ms_last_account';
const WIKI_REQUEST = /^\/api\/wiki\/pages(?:\/[^/]+)?\/?$/;

export async function forgetSavedWikiPages(cacheStorage = globalThis.caches) {
  if (!cacheStorage) return;
  for (const name of await cacheStorage.keys()) {
    const cache = await cacheStorage.open(name);
    for (const request of await cache.keys()) {
      if (WIKI_REQUEST.test(new URL(request.url).pathname)) await cache.delete(request);
    }
  }
}

export async function forgetPreviousAccount(userId, { storage = globalThis.localStorage, cacheStorage = globalThis.caches } = {}) {
  const current = String(userId || '');
  let previous = null;
  try {
    previous = storage.getItem(LAST_ACCOUNT_KEY);
    storage.setItem(LAST_ACCOUNT_KEY, current);
  } catch { return false; }
  if (previous === null || previous === current) return false;
  for (const key of ['wiki_offline_pages_v1', 'moonstomper_home_cache_v1']) {
    try { storage.removeItem(key); } catch {}
  }
  // Marks that still wait belong to the account that made them. Marks of a
  // guest (no account) go to whoever signs in, that is what they wait for.
  if (previous) {
    try { storage.removeItem('moonstomper_codes_local'); } catch {}
  }
  await forgetSavedWikiPages(cacheStorage).catch(() => {});
  return true;
}
