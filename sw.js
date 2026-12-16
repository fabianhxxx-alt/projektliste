// Offline-Unterstützung: immer zuerst das Netz fragen (am HTTP-Cache vorbei), bei Funkloch aus dem Cache.
// version.json und GitHub-API-Aufrufe werden nie zwischengespeichert – so sieht die App Updates sofort.
const CACHE = 'projektliste';
const DATEIEN = ['./', 'index.html', 'app.js', 'style.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(DATEIEN)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/version.json')) return;
  e.respondWith(
    fetch(url.href, { cache: 'no-cache' }).then((res) => {
      if (res.ok) {
        const kopie = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, kopie));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
