const CACHE_NAME = 'vag-scanner-v1';
const urlsToCache = ['/', '/index.html', '/manifest.json'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(urlsToCache))
  );
  self.skipWaiting();
});

self.addEventListener('fetch', event => {
  if (event.request.url.includes('/ws') || event.request.url.includes('/update')) return;
  event.respondWith(
    caches.match(event.request).then(response => response || fetch(event.request))
  );
});
