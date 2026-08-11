// NUCLEAR SELF-DESTRUCT SERVICE WORKER
// Immediately deletes ALL caches and unregisters itself.
// This ensures no stale cached files are ever served again.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll())
      .then((clients) => clients.forEach((c) => c.navigate(c.url)))
  );
});

// Never intercept any fetch requests
self.addEventListener('fetch', () => {});
