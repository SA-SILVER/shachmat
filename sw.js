// Offline support: network first (short timeout), cached copy as fallback.
// Only same-origin requests are handled; nothing is ever sent elsewhere.
const CACHE = 'capablanca-chess-1.8';
const FILES = ['./', './index.html', './book.js', './backup.js', './stockfish.js', './stockfish.wasm', './manifest.json', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('capablanca-chess-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // the update check must always ask the server, never a stored copy
  if (url.pathname.endsWith('/version.json')) { e.respondWith(fetch(e.request.url, { cache: 'no-store' })); return; }
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const net = await Promise.race([
        // 'no-cache' = always ask the server whether the file changed (no stale copies)
        fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500)),
      ]);
      if (net && net.ok) cache.put(e.request, net.clone());
      // a navigation must not be answered with a redirected response
      if (net.redirected && e.request.mode === 'navigate') return new Response(await net.blob(), { status: net.status, headers: net.headers });
      return net;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      if (e.request.mode === 'navigate') { const idx = await cache.match('./index.html'); if (idx) return idx; }
      throw err;
    }
  })());
});
