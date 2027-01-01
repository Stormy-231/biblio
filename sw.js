// Rend l'application utilisable hors ligne.
// À chaque modification de l'application, changer VERSION pour que le téléphone se mette à jour.
const VERSION = '5';
const CACHE = `biblio-${VERSION}`;
const FICHIERS = [
  './', 'style.css', 'manifest.webmanifest',
  'js/app.js', 'js/catalogue.js', 'js/db.js', 'js/donnees.js', 'js/genres.js', 'js/outils.js', 'js/scan.js', 'js/stats.js',
  'icones/icone-192.png', 'icones/icone-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) =>
    c.addAll(FICHIERS.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const nom of await caches.keys()) {
      if (nom.startsWith('biblio-') && nom !== CACHE) await caches.delete(nom);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'mettre-a-jour') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const garde = request.mode === 'navigate'
      ? await cache.match('./')
      : await cache.match(request, { ignoreSearch: true });
    return garde || fetch(request);
  })());
});
