/* Service worker: guscio dell'app in cache e ultima risposta dell'API per l'uso offline. */
const VERSIONE = 'cerca-casa-v11'; // cambiarla a ogni modifica di app.js o style.css
const DATI = 'cerca-casa-dati';
const GUSCIO = ['./', 'index.html', 'style.css', 'app.js', 'manifest.json', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
const CHIAVE_LISTA = 'ultima-lista';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSIONE).then((c) => c.addAll(GUSCIO)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((chiavi) => Promise.all(
    chiavi.filter((k) => k !== VERSIONE && k !== DATI).map((k) => caches.delete(k)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // API: prima la rete, poi l'ultima risposta salvata (segnata con un'intestazione).
  if (url.searchParams.get('action') === 'list') {
    e.respondWith((async () => {
      try {
        const r = await fetch(req, { redirect: 'follow' });
        const testo = await r.clone().text();
        if (r.ok && testo) {
          const cache = await caches.open(DATI);
          await cache.put(CHIAVE_LISTA, new Response(testo, { headers: { 'Content-Type': 'application/json' } }));
        }
        return r;
      } catch (err) {
        const cache = await caches.open(DATI);
        const salvata = await cache.match(CHIAVE_LISTA);
        if (!salvata) throw err;
        return new Response(await salvata.text(), { headers: { 'Content-Type': 'application/json', 'X-Cerca-Casa-Cache': '1' } });
      }
    })());
    return;
  }

  // Guscio dell'app: prima la cache, poi la rete.
  if (url.origin === self.location.origin) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then((c) => c || fetch(req)));
  }
});
