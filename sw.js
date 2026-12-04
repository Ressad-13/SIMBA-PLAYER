// Service worker : met l'application en cache pour un fonctionnement hors ligne.
const CACHE = 'simba-v17';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/db.js', 'js/tags.js', 'js/audio.js', 'js/visualizer.js', 'js/stats.js',
  'js/settings.js', 'js/sound.js', 'js/nowplaying.js', 'js/player.js', 'js/lyrics.js', 'js/recap.js', 'js/features.js', 'js/scene.js', 'js/lab.js', 'js/icons.js', 'js/util.js',
  'assets/simba-icon.svg', 'icons/logo.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'assets/cover-moon.jpg', 'assets/cover-blue.jpg', 'assets/cover-violet.jpg', 'assets/cover-fire.jpg',
  'assets/brain.jpg', 'assets/splash-lake.jpg',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' : on ignore le cache HTTP du navigateur (GitHub Pages autorise 10 min),
  // sinon une nouvelle version pourrait enregistrer d'anciens fichiers.
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Réseau d'abord (toujours la dernière version, revalidée auprès du serveur), cache en secours hors ligne.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
