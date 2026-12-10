// Offline service worker. The build fills in VERSION and FILES (see scripts/pwa/plugin.mjs); this file
// is not used by the dev server.
const VERSION = '__VERSION__';
const FILES = /** @type {string[]} */ (__FILES__);
const PREFIX = 'dura-format-';
const CACHE = PREFIX + VERSION;
const INDEX = new URL('index.html', self.location.href).href;

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the HTTP cache, so a stale copy from an old deploy is never stored.
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

// The page asks for this when the user chooses to restart into a new version.
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') void self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Every page of the app is index.html; serve it from the cache so the app opens offline.
    event.respondWith(fromCache(INDEX).then((hit) => hit ?? fetch(req)));
    return;
  }
  event.respondWith(fromCache(req).then((hit) => hit ?? fetch(req)));
});

/** @param {RequestInfo} req */
async function fromCache(req) {
  const cache = await caches.open(CACHE);
  // ignoreVary: servers add Vary (Origin, Accept-Encoding), and module scripts are requested with an Origin
  // header the cached copy was not, which would otherwise make every script a cache miss offline.
  return (await cache.match(req, { ignoreSearch: true, ignoreVary: true })) ?? undefined;
}
