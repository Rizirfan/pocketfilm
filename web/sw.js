// PocketFilm Service Worker — Versioned app-shell cache only.
// Explicitly bypasses large media streams, Range requests, and HLS segments.
const CACHE_NAME = 'pocketfilm-shell-v1';
const APP_SHELL = [
  '/',
  '/index.html',
  '/player.html',
  '/offline.html',
  '/style.css',
  '/app.js',
  '/player.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-maskable.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache media streams, remux, transcode, HLS segments, or byte-range requests.
  if (
    req.headers.has('range') ||
    url.pathname.startsWith('/api/stream/') ||
    url.pathname.startsWith('/api/remux/') ||
    url.pathname.startsWith('/api/transcode/') ||
    url.pathname.startsWith('/api/hls/') ||
    url.pathname.endsWith('.ts') ||
    url.pathname.endsWith('.mp4') ||
    url.pathname.endsWith('.mkv')
  ) {
    return;
  }

  // Network-first for API metadata requests so library changes reflect immediately.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(req).catch(() =>
        new Response(JSON.stringify({ error: 'You appear to be offline.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        })
      )
    );
    return;
  }

  // Stale-while-revalidate for app shell assets, with offline.html fallback for navigations.
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => {
          if (cached) return cached;
          if (req.mode === 'navigate') return caches.match('/offline.html');
          return new Response('Offline', { status: 503 });
        });
      return cached || networkFetch;
    })
  );
});
