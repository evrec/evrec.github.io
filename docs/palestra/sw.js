/* Service worker del tracker: in palestra la rete va e viene.
   Prova la rete per 3 secondi (così piano e app aggiornati arrivano subito),
   altrimenti usa la copia salvata. */
const CACHE = 'palestra-2026-12-03-jp3';
const SHELL = ['./', 'index.html', 'app.js', 'piano.json', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', ev => {
  ev.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('palestra-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function conTimeout(promessa, ms) {
  return new Promise((ok, ko) => {
    const t = setTimeout(() => ko(new Error('timeout')), ms);
    promessa.then(r => { clearTimeout(t); ok(r); }, e => { clearTimeout(t); ko(e); });
  });
}

self.addEventListener('fetch', ev => {
  const req = ev.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  ev.respondWith((async () => {
    try {
      const res = await conTimeout(fetch(req, { cache: 'no-cache' }), 3000);
      if (res && res.ok) {
        const copia = res.clone();
        caches.open(CACHE).then(c => c.put(req, copia));
      }
      return res;
    } catch (e) {
      const salvata = await caches.match(req, { ignoreSearch: true });
      if (salvata) return salvata;
      if (req.mode === 'navigate') return caches.match('index.html');
      throw e;
    }
  })());
});
