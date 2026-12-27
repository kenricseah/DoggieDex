// Keeps DoggieDex opening on a poor signal. Page files: newest first, saved copy if offline.
// Big recogniser files and photos: saved copy first.
const V = 'dex-v1', BIG = /(tf\.min\.js|dogsight\.bin)$/, PHOTO = /\/storage\/v1\/object\/sign\/photos\//;
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(V).then(c => c.addAll(['./', 'config.js', 'store.js', 'supabase.js', 'dogsight.js', 'manifest.webmanifest', 'icon-192.png']))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => ![V, 'dex-photos'].includes(n)).map(n => caches.delete(n)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET') return;
  const first = async (name, key) => { const c = await caches.open(name), hit = await c.match(key); if (hit) return hit; const n = await fetch(r); if (n.ok) c.put(key, n.clone()); return n; };
  if (PHOTO.test(u.pathname)) return e.respondWith(first('dex-photos', u.origin + u.pathname));
  if (u.origin !== location.origin) return;
  if (BIG.test(u.pathname)) return e.respondWith(first(V, u.pathname));
  e.respondWith(fetch(r, {cache: 'no-cache'}).then(n => { if (n.ok) { const k = n.clone(); caches.open(V).then(c => c.put(r, k)); } return n; }).catch(async () => await caches.match(r, {ignoreSearch: true}) || (r.mode === 'navigate' ? caches.match('./') : Response.error())));
});
