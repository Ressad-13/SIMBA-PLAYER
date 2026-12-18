// Service worker : met l'application en cache pour un fonctionnement hors ligne.
const CACHE = 'simba-v70';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css', 'css/refine.css',
  'js/app.js', 'js/db.js', 'js/tags.js', 'js/audio.js', 'js/visualizer.js', 'js/waveform3d.js', 'js/simba-avatar-generator.js', 'js/simba-avatar-animation.js', 'js/simba-music-dance-engine.js', 'js/simba-dance-visualizer.js', 'js/vendor/three.module.min.js', 'js/stats.js',
  'js/settings.js', 'js/sound.js', 'js/nowplaying.js', 'js/player.js', 'js/lyrics.js', 'js/recap.js', 'js/features.js', 'js/scene.js', 'js/experience.js', 'js/icons.js', 'js/util.js',
  'js/dj.js', 'js/crossfade.js', 'js/library.js', 'js/downloads.js', 'js/voice.js', 'js/vinyl.js', 'js/tools.js', 'js/route.js', 'js/video.js', 'js/mastering.js', 'js/master-worklet.js', 'js/studio.js', 'js/genre-profiles.js', 'js/genreiq.js', 'js/genreui.js', 'js/sound-intelligence.js', 'js/covers.js', 'js/zip.js', 'js/transcribe.js', 'js/transcribe-worker.js', 'js/simba-karaoke.js', 'js/separate-worker.js',
  'assets/simba-icon.svg', 'icons/logo.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'assets/cover-none.jpg', 'assets/cover-moon.jpg', 'assets/cover-blue.jpg', 'assets/cover-violet.jpg', 'assets/cover-fire.jpg',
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
  const done = caches.keys()
    .then((keys) => {
      // Les versions antérieures à la 17 ne savent pas se recharger seules après une mise à jour :
      // pour elles (et seulement elles), le service worker recharge la page. Les versions récentes
      // le font elles-mêmes, sans couper la musique en cours.
      const updating = keys.some((k) => { const m = k.match(/^simba-v(\d+)$/); return m && Number(m[1]) < 17; });
      // Seules les anciennes versions de l'app sont effacées : le modèle de paroles (transformers-cache) et le moteur restent
      return Promise.all(keys.filter((k) => /^simba-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k))).then(() => updating);
    })
    .then((updating) => self.clients.claim().then(() => updating))
    .catch(() => false);
  e.waitUntil(done);
  // Mise à jour d'une ancienne version : on recharge nous-mêmes les pages ouvertes, car les anciennes
  // versions de l'app ne savent pas le faire. À faire APRÈS l'activation (sinon le rechargement attendrait
  // l'activation, qui l'attendrait : blocage). Les données (musique, réglages) ne sont pas touchées.
  done.then((updating) => {
    if (!updating) return;
    setTimeout(() => {
      self.clients.matchAll({ type: 'window' })
        .then((list) => list.forEach((c) => { try { c.navigate(c.url).catch(() => {}); } catch { /* non pris en charge */ } }));
    }, 400);
  });
});

// Réseau d'abord (toujours la dernière version, revalidée auprès du serveur), cache en secours hors ligne.
// Réseau d'abord (pour avoir toujours la dernière version), mais jamais plus de 3 s d'attente :
// sans connexion qui répond (mode avion, Wi-Fi sans internet, réseau très faible), l'app démarre depuis le cache.
// Avant, un réseau « présent mais qui ne répond pas » faisait attendre la page sans fin : écran bloqué au lancement.
const NET_WAIT = 3000;
// Dès qu'une réponse n'arrive pas à temps, les fichiers suivants sont servis tout de suite depuis l'appareil
// pendant 30 s (sinon chaque fichier de l'app attendrait 3 s, l'un après l'autre).
let slowUntil = 0;
// Moteur de reconnaissance des paroles (bibliothèque à version fixe, servie par jsDelivr) : gardé sur l'appareil
// dès la première utilisation, pour que la reconnaissance marche ensuite sans connexion.
// (Le modèle lui-même est gardé par la bibliothèque dans son propre cache.)
const PINNED = ['https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/', 'https://cdn.jsdelivr.net/npm/mp4box@0.5.3/', 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/'];
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'GET' && PINNED.some((p) => e.request.url.startsWith(p))) {
    e.respondWith(caches.open('simba-engines').then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone()).catch(() => {});
      return res;
    }));
    return;
  }
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // Modèles d'IA (dizaines de Mo) : gardés par le module qui les utilise, pas en double dans le cache de l'app
  if (new URL(e.request.url).pathname.includes('/models/')) return;
  const net = fetch(e.request, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {}); }
    return res;
  });
  e.waitUntil(net.catch(() => {})); // la mise à jour du cache continue en arrière-plan, même après la réponse
  e.respondWith((async () => {
    const cached = await caches.match(e.request, { ignoreSearch: true });
    if (cached && Date.now() < slowUntil) return cached;
    try {
      const fast = await Promise.race([net, new Promise((r) => setTimeout(() => r(null), NET_WAIT))]);
      if (fast) { slowUntil = 0; return fast; }
      slowUntil = Date.now() + 30000;
    } catch { slowUntil = Date.now() + 30000; /* pas de réseau : on passe au cache */ }
    return cached || net; // rien en cache : on attend quand même le réseau
  })());
});
