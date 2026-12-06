/* Pedagogo Desk V2 service worker — offline-first app shell scoped strictly to /desk/ (zero API caching). */
const CACHE_NAME = 'pedagogo-desk-v2-' + (self.__PRECACHE_BUILD || 'dev');
const APP_SHELL = ['./index.html', './manifest.webmanifest'];

self.__PRECACHE_BUILD = '';
self.__PRECACHE_MANIFEST = [];

function getScopePath() {
  try {
    return new URL('./', self.registration.scope).pathname;
  } catch {
    return '/';
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(APP_SHELL);
      // Skip heavy lazy chunks (pdf.worker ~2.2 MB, vendor-pdf, vendor-docs) on first install
      // to protect prepaid mobile data; they cache lazily on first Studio document open.
      const eagerFiles = (self.__PRECACHE_MANIFEST || []).filter(
        (f) =>
          !APP_SHELL.includes(f) &&
          !f.includes('pdf.worker') &&
          !f.includes('vendor-pdf') &&
          !f.includes('vendor-docs'),
      );
      await Promise.all(
        eagerFiles.map(async (f) => {
          try {
            if (await cache.match(f)) return;
            await cache.add(f);
          } catch {
            /* best-effort precache */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Critical same-origin security boundary: NEVER intercept API routes (/pedagogo/*, /auth/*, /organization/*, etc.)
  const scopePath = getScopePath();
  if (
    url.pathname.startsWith('/pedagogo/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/organization/') ||
    url.pathname.startsWith('/tasks') ||
    url.pathname.startsWith('/notes') ||
    url.pathname.startsWith('/calendar') ||
    url.pathname.startsWith('/health') ||
    !url.pathname.startsWith(scopePath)
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html')),
    );
    return;
  }

  // Immutable hashed assets (/assets/): cache-first, zero background data drain.
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Remaining scoped static assets (manifest, icons): stale-while-revalidate.
  event.respondWith(
    caches.match(request).then((cached) => {
      const live = fetch(request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || live;
    }),
  );
});
