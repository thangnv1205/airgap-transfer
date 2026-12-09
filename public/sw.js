const CACHE_NAME = 'airgap-v3';
const PRECACHE = ['./', './index.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await self.skipWaiting();
      const cache = await caches.open(CACHE_NAME);
      try {
        const indexRes = await fetch('./index.html');
        const html = await indexRes.text();
        const assets = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)]
          .map((m) => m[1]);
        await cache.addAll([...PRECACHE, ...assets]);
      } catch {
        await cache.addAll(PRECACHE);
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (request.mode === 'navigate') {
        try {
          const networked = await fetch(request);
          cache.put(request, networked.clone());
          return networked;
        } catch {
          return cached || (await cache.match('./index.html'));
        }
      }
      try {
        const networked = await fetch(request);
        if (networked.ok) cache.put(request, networked.clone());
        return networked;
      } catch {
        return cached || undefined;
      }
    })(),
  );
});
