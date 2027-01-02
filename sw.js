// Keeps the app on the phone so it opens fast, and so the shopping list opens with no signal. Data always comes live from Supabase.
const CACHE = 'organizer-v66';
const KEEP = [CACHE, 'lib', 'shop-photos'];   // shop-photos: photos for the saved shopping list (js/app.js fills it)
const SHELL = ['/', '/index.html', '/app.css', '/js/app.js', '/js/config.js', '/manifest.json', '/icons/icon-192.png'];
const LIB = 'https://esm.sh';                 // the Supabase library

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => !KEEP.includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Newest version first; if the network fails or takes over 4 seconds, the saved copy.
async function fresh(net, key) {
  const saved = await caches.match(key);
  if (!saved) return net;
  return Promise.race([net.catch(() => saved), new Promise(r => setTimeout(() => r(saved), 4000))]);
}
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === LIB) {   // saved copy right away, refreshed in the background
    e.respondWith(caches.open('lib').then(async c => {
      const saved = await c.match(e.request);
      const net = fetch(e.request).then(res => { if (res.ok) c.put(e.request, res.clone()); return res; });
      if (!saved) return net;
      e.waitUntil(net.catch(() => {})); return saved;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  const net = fetch(e.request, { cache: 'no-cache' });
  // Pages (/, /b/XMAS-07, /loc/GAR-A1 …) all serve the app. The fire / EMS page (/e) is its own page: never swap it for the app.
  if (e.request.mode === 'navigate') {
    if (url.pathname === '/e' || url.pathname === '/emergency.html') return e.respondWith(net);
    return e.respondWith(fresh(net, '/index.html'));
  }
  const kept = net.then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return res; });
  e.respondWith(fresh(kept, e.request));
});
