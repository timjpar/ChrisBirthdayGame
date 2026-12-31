/* Turtle Ball service worker: makes the installed app open (and local games work) without internet.
   Network first, so a new deploy shows up right away; the cache is only the offline fallback. */
const CACHE = 'crabball-v9';
const SHELL = ['./', 'index.html', 'js/game.js', 'js/net.js', 'js/config.js', 'js/account.js', 'js/ui.js', 'vendor/peerjs.min.js', 'vendor/qrcode.js',
  'manifest.webmanifest', 'icons/turtle-192.png', 'icons/turtle-512.png', 'icons/turtle-touch.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === 'navigate' ? caches.match('./') : undefined)))
  );
});
