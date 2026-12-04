const CACHE = 'listenme-v1';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'providers.js', 'icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // never cache API calls
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
