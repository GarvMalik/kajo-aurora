/* Kajo service worker — offline app shell, honest offline data, notification clicks.
 * Plain JavaScript; the build injects the precache list and version. */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL_CACHE = `kajo-shell-${VERSION}`;
const API_CACHE = 'kajo-api-v2';
const RUNTIME_CACHE = `kajo-runtime-${VERSION}`;
const TILE_CACHE = 'kajo-tiles-v1';
const MAX_TILES = 400;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => (k.startsWith('kajo-shell-') && k !== SHELL_CACHE) || (k.startsWith('kajo-runtime-') && k !== RUNTIME_CACHE) || k === 'kajo-api-v1')
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function trimCache(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

/** Network-first for API data. When offline, serve the last copy, flagged so the UI never shows it as live. */
async function apiFirst(request) {
  const cache = await caches.open(API_CACHE);
  try {
    const res = await fetch(request);
    if (res.ok) {
      // Remember when this copy was received, so offline views can say how old it is.
      const headers = new Headers(res.headers);
      headers.set('X-Kajo-Cached-At', String(Date.now()));
      const copy = new Response(await res.clone().blob(), { status: res.status, headers });
      cache.put(request, copy).catch(() => undefined);
    }
    return res;
  } catch (err) {
    const hit = await cache.match(request);
    if (!hit) throw err;
    const headers = new Headers(hit.headers);
    headers.set('X-Kajo-Offline', '1');
    return new Response(await hit.blob(), { status: hit.status, headers });
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/geocode' || url.pathname === '/api/health') return;
    event.respondWith(apiFirst(req));
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => (await caches.match('/')) || (await caches.match('/index.html')) || Response.error()),
    );
    return;
  }

  if (url.origin === self.location.origin) {
    // Cache-first for static files; lazily loaded chunks (e.g. the map) are cached on first
    // use so they keep working offline.
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok && /\.(js|css|woff2?|png|svg|webmanifest)$/.test(url.pathname)) {
              const copy = res.clone();
              caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Basemap tiles/fonts: stale-while-revalidate with a small cap (OpenFreeMap allows caching).
  if (url.hostname === 'tiles.openfreemap.org') {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        const net = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone()).then(() => trimCache(TILE_CACHE, MAX_TILES));
            return res;
          })
          .catch(() => hit);
        return hit || net;
      }),
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.navigate(target).catch(() => undefined);
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
