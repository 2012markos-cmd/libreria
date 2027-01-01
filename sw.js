// Apre l'app anche senza rete e conserva il lettore di testo gia' scaricato.
const V = 'libreria-6', F = ['./', 'index.html', 'app.js', 'crop.js', 'local.js', 'github.js', 'folder.js', 'manifest.webmanifest', 'icon-192.png'];
addEventListener('install', e => { skipWaiting(); e.waitUntil(caches.open(V).then(c => c.addAll(F))); });
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  const keep = r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(V).then(x => x.put(e.request, c))); } return r; };
  if (u.origin === location.origin) e.respondWith(fetch(new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })).then(keep).catch(() => caches.match(e.request, { ignoreSearch: true })));
  else if (/^(cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com)$/.test(u.host)) e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(keep)));
});
