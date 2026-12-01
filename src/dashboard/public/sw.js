const BUILD_VERSION = '__BUILD_VERSION__';
const CACHE_PREFIX = 'moonstomper-';
const CACHE_NAME = CACHE_PREFIX + BUILD_VERSION;
const RE_NO_CACHE = /^\/(?:api|auth)\//;
const SHELL_URLS = ['/', '/index.html'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {


    const cache = await caches.open(CACHE_NAME);
    await Promise.allSettled(SHELL_URLS.map((u) => cache.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.allSettled(
      keys
        .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

async function fetchAndCache(req, cache) {
  const res = await fetch(req);
  if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {



    cache.put(req, res.clone()).catch(() => {});
  }
  return res;
}

async function findCachedShell() {

  const keys = (await caches.keys()).reverse();
  for (const key of keys) {
    const cache = await caches.open(key).catch(() => null);
    if (!cache) continue;
    for (const u of SHELL_URLS) {
      const hit = await cache.match(u).catch(() => null);
      if (hit) return hit;
    }
  }
  return null;
}

async function networkFirst(req, options) {
  const fallbackToShell = options && options.fallbackToShell !== false;
  const cache = await caches.open(CACHE_NAME);
  try {
    return await fetchAndCache(req, cache);
  } catch {




    const exact = await cache.match(req).catch(() => null);
    if (exact) return exact;
    if (!fallbackToShell) return Response.error();
    const shell = await findCachedShell();
    return shell || Response.error();
  }
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(req).catch(() => null);
  if (cached) {

    fetchAndCache(req, cache).catch(() => {});
    return cached;
  }
  try {
    return await fetchAndCache(req, cache);
  } catch {
    return cached || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (RE_NO_CACHE.test(url.pathname)) return;

  const isNavigation = req.mode === 'navigate';




  const isModule = /\.(?:js|mjs)(?:\?|$)/.test(url.pathname);
  event.respondWith(
    isNavigation || isModule
      ? networkFirst(req, { fallbackToShell: isNavigation })
      : staleWhileRevalidate(req)
  );
});


self.addEventListener('push', (event) => {
  let data = { title: 'MoonStomper', body: 'New notification', icon: '/favicon.ico' };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    if (event.data) data.body = event.data.text();
  }
  const options = {
    body: data.body,
    icon: data.icon || '/favicon.ico',
    badge: '/favicon.ico',
    data: data.data || {},
    tag: data.tag || 'moonstomper-notification',
    actions: data.actions || []
  };
  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const urlToOpen = event.notification.data?.url || '/beta/shell.html';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(urlToOpen) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(urlToOpen);
    })
  );
});