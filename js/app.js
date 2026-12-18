import { allTracks, putTrack, deleteTrack } from './db.js';
import { readTags } from './tags.js';
import { Engine, sound, saveSound } from './audio.js';
import { Visualizer, setVisualContext, css as cssVar } from './visualizer.js';
import { Waveform3D, STRIP_MODES, is3dStrip } from './waveform3d.js';
import { FrameLoop, AudioFeatures } from './features.js';
import { SceneRenderer, AmbientDriver, SCENE_MODES } from './scene.js';
import { Tracker, StatsView, topTrackIds, recentlyPlayedIds, mergeStats } from './stats.js';
import { prefs, applyPrefs, SettingsView, THEMES } from './settings.js';
import { GenreDetector, IntelligenceView, EqView } from './sound.js';
import { NowPlaying } from './nowplaying.js';
import { parseLyrics, lineAt, matchLyricsFile } from './lyrics.js';
import { LyricsTranscriber, TX_MODELS, segmentsToLrc, heavyCrashed, crashedBefore, IS_IOS as TX_IOS } from './transcribe.js';
import { openRecap } from './recap.js';
import { ExperienceView } from './experience.js';
import { DualAudio, claimPlaybackSession, bgLog } from './player.js';
import { AudioRoute } from './route.js';
import { VideoView, isVideoFile, probeVideo, resLabel } from './video.js';
import { Mastering, analyzeMastering, MASTER_PROFILES, SIM_MODES, simMode, effProfile, fpKey, bindCurrentTrack, manualOf } from './mastering.js';
import { SimbaSoundIntelligence } from './sound-intelligence.js';
import { SoundStudio } from './studio.js';
import { GenreIQ, GenreView } from './genreui.js';
import { GX_VERSION } from './genreiq.js';
import { SmartCrossfade } from './crossfade.js';
import { Analyzer, autoGainFor, suggestNext } from './dj.js';
import { ToolsView } from './tools.js';
import { VinylView } from './vinyl.js';
import { VoiceControl } from './voice.js';
import { DownloadManager } from './downloads.js';
import { buildBackup, writeMp3Tags, saveFile, pickText } from './library.js';
import { searchCovers, fetchCover } from './covers.js';
import { unzip, isZip } from './zip.js';
import { I } from './icons.js';
import { esc, fmtTime, fmtDur, hash, toast } from './util.js';

applyPrefs();
if (navigator.standalone) document.body.classList.add('is-standalone'); // ancien Safari iOS

const $ = (id) => document.getElementById(id);
const fxAudio = $('audio');
// Deux lecteurs : SIMBA Sound au premier plan, lecteur natif iOS en arrière-plan (voir player.js)
const audio = new DualAudio(fxAudio, $('audioBg'));
const hasAudioSession = claimPlaybackSession();
// Fichier vidéo lu en AUDIO ONLY : les lecteurs audio désactivent la piste image (rien n'est décodé
// ni affiché, le fichier n'est pas modifié) — favorise la lecture en arrière-plan sur iOS.
for (const el of [fxAudio, $('audioBg')]) {
  el.addEventListener('loadedmetadata', () => { try { for (const vt of el.videoTracks || []) vt.selected = false; } catch { /* non pris en charge */ } });
}

/* ======================= État ======================= */

const saved = (() => { try { return JSON.parse(localStorage.getItem('simba:settings')) || {}; } catch { return {}; } })();
const state = {
  tracks: [],
  currentId: null,
  queue: [],
  shuffle: !!saved.shuffle,
  repeat: saved.repeat || 'off', // off | all | one
  history: [],
  objectUrl: null,
  sort: 'recent',
  tab: 'home',
  pendingTime: null,
  fadingOut: false,
};
let vizMode = prefs.strip || saved.vizMode || 'center';
let playlists = (() => { try { return JSON.parse(localStorage.getItem('simba:playlists')) || []; } catch { return []; } })();
const savePlaylists = () => { try { localStorage.setItem('simba:playlists', JSON.stringify(playlists)); } catch { /* ignore */ } };

function saveState() {
  try {
    localStorage.setItem('simba:settings', JSON.stringify({
      shuffle: state.shuffle, repeat: state.repeat, lastId: state.currentId, queue: state.queue.slice(0, 500),
      // Position fiable au dixième de seconde (audio.position : jamais 0 à cause d'un lecteur vidé par iOS)
      lastTime: prefs.resume ? Math.round((state.pendingTime ?? audio.position ?? 0) * 10) / 10 : 0,
      vizMode,
    }));
  } catch { /* ignore */ }
}

const engine = new Engine(fxAudio);
// Le lecteur natif prend le relais dès que l'app n'est plus visible (écran verrouillé, autre app)
// Arrière-plan, ou traitement désactivé dans les réglages : lecteur natif (s'applique tout de suite)
// Lecteur natif aussi quand iOS a suspendu le moteur audio SIMBA (changement d'écouteurs, interruption)
let engineDown = false;
let karaokeOn = false; // le karaoké a besoin du moteur SIMBA, même si le traitement audio est désactivé
audio.wantsNative = () => (document.hidden || (!prefs.processing && !karaokeOn) || engineDown) && engine.active;
audio.useMirror = () => engine.active;
engine.onState = (st) => {
  if (engine.refreshing) return; // redémarrage volontaire de la sortie (changement d'écouteurs)
  bgLog(`moteur audio : ${st}${document.hidden ? ' (masquée)' : ''}`);
  if (st === 'running') {
    // Le moteur est reparti : retour sur SIMBA Sound
    if (engineDown) { engineDown = false; bgLog('moteur rétabli → retour SIMBA Sound'); audio.sync(); }
    return;
  }
  // 'suspended' ou 'interrupted' (iOS) pendant la lecture : on tente de relancer, sinon la musique
  // passe tout de suite sur le lecteur natif pour ne jamais se retrouver sans son.
  if (audio.paused || document.hidden) return;
  engine.ctx.resume().catch(() => {});
  setTimeout(() => {
    if (engine.ctx.state !== 'running' && !audio.paused) {
      engineDown = true;
      bgLog('⚠ moteur SIMBA suspendu par iOS → lecteur natif');
      audio.sync();
    }
  }, 500);
};
// Écouteurs sans fil / filaires : iOS choisit la sortie, SIMBA suit (voir route.js).
const route = new AudioRoute({
  engine, audio, fxEl: fxAudio,
  isPlaying: () => !audio.paused,
  // Le moteur ne produit plus de son : la musique passe tout de suite sur le lecteur natif d'iOS
  // (qui suit toujours la sortie choisie par le système), puis on tente de relancer le moteur.
  onStall: () => {
    engineDown = true;
    audio.sync();
    setTimeout(() => { if (!document.hidden) engine.refreshOutput(); }, 800);
  },
  onRecover: () => { if (engineDown) { engineDown = false; bgLog('retour SIMBA Sound'); audio.sync(); } },
  onChange: () => {
    remote.refresh();
    if (!engine.active || document.hidden) return;
    // Rouvre la sortie du moteur sur l'appareil choisi par iOS (évite le son bloqué sur le haut-parleur)
    engine.refreshOutput().then((ok) => {
      bgLog(`sortie SIMBA rouverte : ${ok ? 'OK' : 'échec → lecteur natif'}`);
      if (!ok && !audio.paused) { engineDown = true; audio.sync(); }
      else if (ok && engineDown) { engineDown = false; audio.sync(); }
    });
  },
});
// Relais entre les deux lecteurs : le son SIMBA est coupé dans le moteur avant que le lecteur natif joue
// (jamais de son doublé), puis rétabli par un fondu court quand SIMBA reprend la main (pas de saut ni de clic).
audio.onSwitch = (toNative, phase) => {
  if (!engine.active) return;
  if (toNative && phase === 'avant') {
    if (document.hidden) {
      // Sortie de l'app : SIMBA continue 0,6 s puis s'efface en 0,4 s (programmé dans le moteur audio)
      const g = engine.duck.gain, now = engine.ctx.currentTime;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.setValueAtTime(g.value, now + 0.6); g.linearRampToValueAtTime(0, now + 1.0);
    } else engine.duckTo(0, 0);
  }
  if (!toNative && phase === 'avant') engine.duckTo(0, 0);
  if (!toNative && phase === 'après') { engine.duckTo(1, 0.3); route.grace(3000); }
};
let visHidden = null, visSeq = 0;
async function onVisibility() {
  const hidden = document.hidden;
  if (hidden === visHidden) return;           // visibilitychange + pagehide/pageshow : un seul traitement par changement
  visHidden = hidden;
  const seq = ++visSeq;
  if (state.currentId) bgLog(`${hidden ? 'APP MASQUÉE' : 'APP VISIBLE'} · ${audio.paused ? 'en pause' : 'joue'} · lecteur ${audio.native ? 'natif' : 'SIMBA'} · moteur ${engine.active ? engine.ctx.state : 'inactif'}`);
  if (hidden) {
    saveState();                          // position enregistrée AVANT qu'iOS gèle la page (ou la ferme pour libérer de la mémoire)
    if (xf.state !== 'idle') xf.reset(); // écran verrouillé : le lecteur natif enchaîne sans fondu
    audio.sync();                         // relais immédiat, sans attente (voir DualAudio.handoffToNativeNow)
    return;
  }
  // Retour : on attend que le moteur SIMBA tourne vraiment avant de lui rendre le son (sinon le chien de garde le
  // croit muet et la musique fait des allers-retours entre les lecteurs pendant plusieurs secondes).
  route.grace(4000);
  if (engine.active && audio.native) {
    const ok = await engine.resumeAndWait(1500);
    if (seq !== visSeq) return;               // l'app a été quittée entre-temps
    if (!ok) { engineDown = true; bgLog('moteur SIMBA pas encore prêt → reste sur le lecteur natif'); return; }
    engineDown = false;
  } else engine.resume();
  await audio.sync();
  if (seq !== visSeq) return;
  if (!audio.native && engine.active) { state.fadingOut = false; engine.fadeTo(1, 0.08); }
}
document.addEventListener('visibilitychange', onVisibility);
document.addEventListener('visibilitychange', () => { if (document.hidden && voice?.listening) voice.stop(); });
addEventListener('pagehide', onVisibility);
addEventListener('pageshow', onVisibility);
// Page gelée ou fermée par le système : dernière chance d'enregistrer titre, file d'attente et position exacte
addEventListener('pagehide', () => saveState());
document.addEventListener('freeze', () => saveState());
engine.enabled = prefs.processing;
// Couche commune d'analyse audio + boucle d'animation partagée par tous les effets visuels
const loop = new FrameLoop();
loop.lowPower = prefs.performance;
const features = new AudioFeatures({ engine, isPlaying: () => !audio.paused, isNative: () => audio.native });
setVisualContext(features, loop);
const tracker = new Tracker();
const detector = new GenreDetector(engine);

/* ---------- SIMBA MASTERING ENGINE (chaîne DSP entre la balance et la sortie) ---------- */
// SIMBA GENRE IQ : profil d'égalisation de chaque morceau (appliqué par le moteur de mastering)
const giq = new GenreIQ({
  onChange: () => { mastering.update(); genreView?.refresh(); soundStudio?.refresh(); if (overlayStack.includes('player')) renderPlayer(); },
});
/*
 * Enregistrement protégé d'un titre. La fiche d'un titre contient son fichier audio : la réécrire pendant que ce
 * fichier est lu peut le rendre illisible sur iPhone (Safari stocke les fichiers à part et remplace l'ancien) →
 * silence, arrêt ou « format non pris en charge ». Le titre en cours (et celui préchargé pour le fondu) n'est donc
 * jamais réécrit pendant la lecture : ses données restent en mémoire et sont enregistrées dès qu'il n'est plus lu.
 */
const pendingSaves = new Map();
function inUse(t) {
  if (!t) return false;
  if (t.id === state.currentId) return true;
  try { return !!xf && xf.state !== 'idle' && plannedNext() === t.id; } catch { return false; }
}
function saveTrack(t) {
  if (!t) return Promise.resolve();
  if (inUse(t)) { pendingSaves.set(t.id, t); return Promise.resolve(); }
  pendingSaves.delete(t.id);
  return putTrack(t);
}
function flushSaves() {
  for (const [id, t] of pendingSaves) if (!inUse(t)) { pendingSaves.delete(id); putTrack(t).catch(() => {}); }
}
// Application fermée ou rechargée : les titres qui ne sont plus lus sont enregistrés
addEventListener('pagehide', (e) => {
  flushSaves();
  // Fermeture réelle (page non conservée en mémoire) : plus aucune lecture possible, le titre en cours peut être enregistré
  if (!e.persisted) for (const t of pendingSaves.values()) putTrack(t).catch(() => {});
});

const mastering = new Mastering({
  engine,
  getTrack: () => current(),
  genreProfile: (t) => giq.resolve(t),
  save: (t, now) => (now ? putTrack(t) : saveTrack(t)),
  onMeter: (m) => { soundStudio?.meter(m); si?.onMeter(m); },
});
// Analyse de mastering avant lecture (une à la fois, en tâche de fond)
const mxQueue = [];
let mxBusy = false;
/*
 * SIMBA SOUND INTELLIGENCE : contrôleur morceau par morceau (profil, empreinte du contenu, contrôle qualité).
 * Il pilote le moteur ci-dessus sans créer de nœud audio : aucun double signal possible.
 */
// MANUAL : réglages enregistrés pour le morceau en cours (préréglage ORIGINAL compris)
bindCurrentTrack(() => current());
engine.manualProfile = () => manualOf()?.profile ?? null;
const si = new SimbaSoundIntelligence({
  mastering, engine, giq,
  getTrack: () => current(),
  getTracks: () => state.tracks,
  putTrack: (t) => saveTrack(t),
  isBusy: () => mxBusy || analyzer.running || xf.busy || audio.native, // lecteur natif (écran verrouillé) : aucun calcul
  reanalyze: (t) => mxEnqueue([t], true),
  onChange: () => soundStudio?.refresh(),
  onQcStep: (s) => soundStudio?.qcStep(s),
});
const r1 = (x) => Math.round(x * 10) / 10;
function saveSip(t, extra) { si.saveProfile(t, extra); }

function mxEnqueue(list, priority = false) {
  for (const t of list) if (t?.sip?.id && t.sip.id !== fpKey(t)) { t.mx = null; t.gx = null; } // fichier modifié
  const add = list.filter((t) => t && t.blob && t.kind !== 'video' && (!t.mx || t.gx?.v !== GX_VERSION) && t.blob.size < 80e6 && !mxQueue.includes(t));
  if (priority) mxQueue.unshift(...add); else mxQueue.push(...add);
  mxRun();
}
async function mxRun() {
  if (mxBusy) return;
  mxBusy = true;
  while (mxQueue.length) {
    const t = mxQueue.shift();
    if (t.mx && t.gx?.v === GX_VERSION) continue;
    try { const r = await analyzeMastering(t); t.gx = r.gx; delete r.gx; t.mx = r; } catch (e) { t.mx = { v: 1, src: 'analyse impossible', error: String(e.message || e), at: Date.now() }; t.gx = { v: GX_VERSION, failed: true }; }
    try { await saveTrack(t); } catch { /* ignore */ }
    if (t.id === state.currentId) { giq.changed(); si.schedule(1500); }
    saveSip(t);
    soundStudio?.refresh();
    genreView?.refresh();
    await new Promise((r) => setTimeout(r, 150));
  }
  mxBusy = false;
}

/* ---------- Volume Intelligence : gain du titre ---------- */
// ReplayGain des tags s'il existe (et activé), sinon gain calculé par l'analyse (si activé).
function trackGainFor(t) {
  if (!t) return 0;
  if (sound.replaygain && Number.isFinite(t.rg)) return t.rg;
  if (sound.autoGain) return autoGainFor(t) ?? 0;
  return 0;
}

/* ---------- SIMBA DJ Engine : analyse (BPM, niveau sonore, empreinte) en tâche de fond ---------- */
const analyzer = new Analyzer({
  save: (t, now) => (now ? putTrack(t) : saveTrack(t)),
  onProgress: (done, total, t) => {
    if (t.id === state.currentId) { engine.setTrackGain(trackGainFor(t)); if (overlayStack.includes('player')) renderPlayer(); }
    toolsView?.refresh('analysis');
  },
});

/* ---------- Smart Crossfade : 2e lecteur branché sur le même moteur ---------- */
const xf = new SmartCrossfade({
  engine, audio, fxEl: fxAudio,
  peekNext: () => byId(plannedNext()),
  canRun: () => !document.hidden && !audio.native && !engineDown && state.repeat !== 'one'
    && !(prefs.videoMode !== 'audio' && (current()?.kind === 'video' || byId(plannedNext())?.kind === 'video'))
    && (prefs.autoNext || state.repeat === 'all') && !np.stopAtEnd,
  urlFor: (t) => URL.createObjectURL(t.blob),
});
if (new URLSearchParams(location.search).has('debug')) window.__simba = { xf, analyzer, engine, get mastering() { return mastering; }, get si() { return si; } }; // tests uniquement
let xfResume = null; // position de reprise quand le titre suivant prend le relais du fondu

// Index des titres (reconstruit quand la bibliothèque change) : rapide même avec des milliers de titres
let index = null, indexArr = null, indexLen = -1;
const byId = (id) => {
  if (indexArr !== state.tracks || indexLen !== state.tracks.length) {
    index = new Map(state.tracks.map((t) => [t.id, t]));
    indexArr = state.tracks; indexLen = state.tracks.length;
  }
  return index.get(id);
};
const current = () => byId(state.currentId);

/* ======================= Pochettes ======================= */

const DEFAULT_ART = ['assets/cover-moon.jpg', 'assets/cover-blue.jpg', 'assets/cover-violet.jpg', 'assets/cover-fire.jpg'];
const NO_ART = 'assets/cover-none.jpg'; // titre sans pochette d'origine
const artCache = new Map();
function artFor(id, seed = id) {
  const t = byId(id);
  if (t?.art) {
    if (artCache.has(id)) {
      // LRU : la pochette redevient la plus récente
      const u = artCache.get(id); artCache.delete(id); artCache.set(id, u);
      return u;
    }
    const url = URL.createObjectURL(t.art);
    artCache.set(id, url);
    // Mémoire : au-delà de 400 pochettes, on libère les plus anciennes (jamais celle en cours)
    if (artCache.size > 400) {
      for (const [k, u] of artCache) {
        if (artCache.size <= 360) break;
        if (k === state.currentId) continue;
        URL.revokeObjectURL(u); artCache.delete(k);
      }
    }
    return url;
  }
  // Pas de pochette d'origine : visuel neutre (plus d'illustration choisie au hasard qui passerait pour la pochette)
  if (t) return NO_ART;
  return DEFAULT_ART[hash(seed || '') % DEFAULT_ART.length];
}
function dropArt(id) {
  if (artCache.has(id)) { URL.revokeObjectURL(artCache.get(id)); artCache.delete(id); }
}

/* ======================= Icônes statiques ======================= */

document.querySelectorAll('[data-i]').forEach((el) => {
  const svg = I[el.dataset.i];
  if (svg) el.insertAdjacentHTML('afterbegin', svg);
});

/* ======================= Feuille d'actions ======================= */

const sheet = $('sheet'), sheetBackdrop = $('sheetBackdrop');
let sheetPick = null;
function openSheet({ title, items, onPick }) {
  sheetPick = onPick;
  sheet.innerHTML = `
    <div class="sheet-grip"></div>
    ${title ? `<h3>${esc(title)}</h3>` : ''}
    <div class="sheet-items">
      ${items.map((it) => `
        <button class="sheet-item${it.active ? ' on' : ''}${it.danger ? ' danger' : ''}" data-pick="${esc(it.id)}">
          ${it.img ? `<img src="${it.img}" alt="">` : it.icon ? `<span class="si-ic">${I[it.icon] || ''}</span>` : ''}
          <span class="si-text">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>
          ${it.active ? '<span class="si-check"></span>' : ''}
        </button>`).join('')}
    </div>`;
  sheet.classList.add('open');
  sheetBackdrop.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
}
function closeSheet() {
  sheet.classList.remove('open');
  sheetBackdrop.classList.remove('open');
  sheet.setAttribute('aria-hidden', 'true');
}
sheetBackdrop.addEventListener('click', closeSheet);
sheet.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pick]');
  if (!b) return;
  const fn = sheetPick;
  closeSheet();
  fn?.(b.dataset.pick);
});

/* ======================= Navigation ======================= */

const pushStack = [];
const overlayStack = [];
const collStack = [];
let collFromDrawer = false; // collection ouverte depuis un dossier de la fenêtre latérale : le retour y ramène

function showTab(tab) {
  closeLibrary();
  collFromDrawer = false;
  state.tab = tab;
  while (pushStack.length) hidePush(pushStack.pop());
  collStack.length = 0;
  document.querySelectorAll('.screen[data-tab]').forEach((s) => {
    const on = s.dataset.tab === tab;
    s.hidden = !on;
    s.classList.toggle('active', on);
  });
  document.querySelectorAll('.tab').forEach((t) => { const on = t.dataset.tabGo === tab; t.classList.toggle('active', on); if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current'); });
  if (tab === 'library') renderLibrary();
  if (tab === 'search') { renderSearch(); searchInput.focus(); } // clavier ouvert directement
  if (tab === 'stats') statsView.render();
  if (tab === 'settings') settingsView.render();
  scrollTo(0, 0);
}

function push(id) {
  const el = $(id);
  if (!pushStack.includes(id)) pushStack.push(id);
  el.hidden = false;
  el.scrollTop = 0;
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
}
function hidePush(id) {
  const el = $(id);
  el.classList.remove('in');
  setTimeout(() => { if (!el.classList.contains('in')) el.hidden = true; }, prefs.animations ? 320 : 0);
}
function back() {
  if (pushStack.at(-1) === 'screen-collection' && collStack.length > 1) {
    collStack.pop();
    renderCollection();
    return;
  }
  const id = pushStack.pop();
  if (!id) { showTab('home'); return; }
  if (id === 'screen-collection') collStack.length = 0;
  hidePush(id);
  if (id === 'screen-collection' && collFromDrawer) { collFromDrawer = false; openLibrary(); }
}

/* Bibliothèque (« Mes titres ») : fenêtre latérale par-dessus l'écran en cours, qui reste intact dessous.
   La fermer ramène exactement à l'écran précédent ; la lecture n'est jamais touchée. */
let libOpen = false;
function openLibrary() {
  if (libOpen) return;
  libOpen = true;
  const el = $('screen-library'), scrim = $('libScrim');
  renderLibrary();
  renderFolders();
  el.hidden = false; scrim.hidden = false;
  el.scrollTop = 0;
  $('libSide').setAttribute('aria-expanded', 'true');
  document.body.classList.add('lib-open'); // mini-lecteur et onglets restent visibles au-dessus
  requestAnimationFrame(() => requestAnimationFrame(() => { el.classList.add('in'); scrim.classList.add('in'); }));
}
/** Nombre d'éléments de chaque dossier de la fenêtre latérale. */
function renderFolders() {
  const n = (v, one, many) => `${v} ${v > 1 ? many : one}`;
  const set = (k, txt) => { const el = document.querySelector(`[data-fcount="${k}"]`); if (el) el.textContent = txt; };
  set('playlists', n(playlists.length, 'playlist', 'playlists'));
  set('artists', n(groupBy('artist', 'Artiste inconnu').length, 'artiste', 'artistes'));
  set('albums', n(groupBy('album', 'Singles').length, 'album', 'albums'));
  set('genres', n(groupBy('genre', 'Non classé').length, 'genre', 'genres'));
  set('videos', n(state.tracks.filter((t) => t.kind === 'video').length, 'vidéo', 'vidéos'));
  // Image de chaque dossier : une pochette de ta musique (différente d'un dossier à l'autre quand c'est possible)
  const withArt = (list) => list.filter((t) => t && t.art);
  const plTracks = playlists.flatMap((pl) => (pl.trackIds || []).map(byId));
  const pools = {
    playlists: withArt(plTracks),
    artists: withArt(state.tracks.filter((t) => (t.artist || '').trim())),
    albums: withArt(state.tracks.filter((t) => (t.album || '').trim())),
    genres: withArt(state.tracks.filter((t) => (t.genre || '').trim())),
    videos: withArt(state.tracks.filter((t) => t.kind === 'video')),
  };
  const counts = { playlists: playlists.length, artists: 1, albums: 1, genres: 1, videos: state.tracks.filter((t) => t.kind === 'video').length };
  if (!state.tracks.length) counts.artists = counts.albums = counts.genres = 0;
  const used = new Set();
  for (const el of document.querySelectorAll('#libFolders [data-folder]')) {
    const k = el.dataset.folder, pool = pools[k] || [];
    const pick = pool.find((t) => !used.has(t.id)) || pool[0];
    if (pick) used.add(pick.id);
    const bg = el.querySelector('.lf-bg');
    const url = pick ? artFor(pick.id) : '';
    bg.style.backgroundImage = url ? `url("${url}")` : '';
    bg.classList.toggle('none', !url);
    el.classList.toggle('empty', !counts[k]);
  }
  // Tant que tu n'as rien choisi, le premier dossier non vide est ouvert en grand
  if (!libFolderPicked) {
    const all = [...document.querySelectorAll('#libFolders .lf')];
    const first = all.find((x) => !x.classList.contains('empty')) || all[0];
    all.forEach((x) => x.classList.toggle('on', x === first));
  }
}
let libFolderPicked = false;
function closeLibrary() {
  if (!libOpen) return;
  libOpen = false;
  const el = $('screen-library'), scrim = $('libScrim');
  el.classList.remove('in'); scrim.classList.remove('in');
  $('libSide').setAttribute('aria-expanded', 'false');
  document.body.classList.remove('lib-open');
  setTimeout(() => { if (!libOpen) { el.hidden = true; scrim.hidden = true; } }, prefs.animations ? 320 : 0);
}

/* Geste : glisser depuis le bord gauche ouvre la Bibliothèque (depuis n'importe quel onglet) ;
   glisser vers la gauche la referme. Le bouton visible reste le moyen principal. */
{
  let sx = 0, sy = 0, st = 0, mode = null;
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0]; mode = null;
    if (e.touches.length !== 1) return;
    if (libOpen) mode = 'close';
    else if (t.clientX < 22 && !pushStack.length && !overlayStack.length && !document.querySelector('.sheet.open')) mode = 'open';
    sx = t.clientX; sy = t.clientY; st = performance.now();
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!mode) return;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy), fast = performance.now() - st < 700;
    if (mode === 'open' && dx > 60 && dy < dx / 1.5 && fast) openLibrary();
    if (mode === 'close' && dx < -60 && dy < -dx / 1.5 && fast) closeLibrary();
    mode = null;
  }, { passive: true });
}

/*
 * Retour par glissement depuis le bord gauche, comme sur iPhone : sur un écran empilé ou une fenêtre qui a une
 * flèche retour, l'écran suit le doigt ; relâché assez loin (ou d'un geste rapide), il part vers la droite et
 * l'action de sa flèche retour est exécutée (même comportement que le bouton) ; sinon il revient en place.
 */
{
  const BACK_SEL = '[data-back], [data-exp-back], [data-close]';
  let g = null;
  const topEl = () => {
    const ov = overlayStack.at(-1);
    if (ov) { const el = $(ov); return el.querySelector(BACK_SEL) ? { el, ov: true } : null; } // lecteur compris (sa flèche ⌄ le ferme)
    const id = pushStack.at(-1);
    return id ? { el: $(id), ov: false } : null;
  };
  const pos = (o, dx) => (o.ov ? `translate(calc(-50% + ${dx}px), 0)` : `translateX(calc(-50% + ${dx}px))`);
  document.addEventListener('touchstart', (e) => {
    g = null;
    if (e.touches.length !== 1 || libOpen || sheet.classList.contains('open')) return;
    const t = e.touches[0];
    if (t.clientX > 24) return;
    const o = topEl();
    if (o) g = { ...o, x: t.clientX, y: t.clientY, t: performance.now(), dx: 0, lock: null };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!g) return;
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.lock && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) g.lock = dx > Math.abs(dy) ? 'h' : 'v';
    if (g.lock === 'v') { g = null; return; }
    if (g.lock !== 'h') return;
    e.preventDefault(); // pas de défilement pendant le geste
    g.dx = Math.max(0, dx);
    g.el.style.transition = 'none';
    g.el.style.transform = pos(g, g.dx);
    g.el.style.boxShadow = '-12px 0 30px rgba(0, 0, 0, .45)';
  }, { passive: false });
  const end = () => {
    if (!g) return;
    const o = g; g = null;
    if (o.lock !== 'h') return;
    const w = o.el.offsetWidth || innerWidth, v = o.dx / Math.max(1, performance.now() - o.t);
    o.el.style.boxShadow = '';
    const go = o.dx > w * 0.35 || (v > 0.5 && o.dx > 40);
    if (!go) { o.el.style.transition = 'transform .25s ease-out'; o.el.style.transform = ''; setTimeout(() => { o.el.style.transition = ''; }, 300); return; }
    // Même action que la flèche retour de l'écran (sinon retour standard)
    const btn = [...o.el.querySelectorAll(BACK_SEL)].find((b) => b.offsetParent !== null);
    if (btn) btn.click(); else if (o.ov) closeOverlay(); else back();
    if (o.el.classList.contains('in')) {
      // L'écran reste affiché (ex. niveau précédent d'une collection, vue simple du Studio) : il revient en place
      o.el.style.transition = 'transform .25s ease-out'; o.el.style.transform = '';
      setTimeout(() => { o.el.style.transition = ''; }, 300);
    } else {
      o.el.style.transition = 'transform .25s ease-out';
      o.el.style.transform = o.ov ? 'translate(50%, 0)' : 'translateX(50%)';
      setTimeout(() => { o.el.style.transition = ''; o.el.style.transform = ''; }, 450);
    }
  };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
}

const views = {};
// SIMBA Dance : module 3D chargé seulement à la première ouverture
views.dance = {
  async show() {
    if (!this.v) {
      const { DanceVisualizer } = await import('./simba-dance-visualizer.js');
      this.v = new DanceVisualizer($('dance'), { features, loop, giq, current, artFor, isPlaying: () => !audio.paused, musicTime: () => audio.currentTime, toast, close: () => { if (overlayStack.at(-1) === 'dance') closeOverlay(); } });
    }
    if (overlayStack.includes('dance')) this.v.show();
  },
  hide() { this.v?.hide(); },
};
// SIMBA Karaoké : module chargé seulement à la première ouverture
views.karaoke = {
  async show() {
    if (!this.v) {
      const { KaraokeView } = await import('./simba-karaoke.js');
      this.v = new KaraokeView($('karaoke'), {
        engine, audio, tracks: () => state.tracks, byId, current,
        load: (id) => load(id), play: () => play(), objectUrl: () => state.objectUrl, artFor,
        recentIds: (n) => recentlyPlayedIds(n, (id) => !!byId(id)), tx, txModel: () => prefs.txModel,
        parseLyrics, lineAt, I, esc, saveFile, toast, editTrack: (id) => editTrack(id),
        close: () => { if (overlayStack.at(-1) === 'karaoke') closeOverlay(); },
      });
    }
    if (overlayStack.includes('karaoke')) this.v.show();
  },
  hide() { this.v?.hide(); },
};
function openOverlay(name) {
  if (overlayStack.at(-1) === name) return;
  const el = $(name);
  overlayStack.push(name);
  el.hidden = false;
  el.style.zIndex = 40 + overlayStack.length;
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
  if (name === 'player') { renderPlayer(); startPlayerFx(); }
  if (name === 'dance' && overlayStack.includes('player')) stopPlayerFx();   // une seule scène 3D à la fois
  if (name === 'karaoke') {
    karaokeOn = true; engine.enabled = true; engine.ensure(); audio.sync();
    if (overlayStack.includes('player')) stopPlayerFx();
  }
  views[name]?.show();
}
function closeOverlay() {
  const name = overlayStack.pop();
  if (!name) return;
  const el = $(name);
  el.classList.remove('in');
  views[name]?.hide();
  if (name === 'player') stopPlayerFx();
  if (name === 'karaoke') { karaokeOn = false; engine.enabled = prefs.processing || engine.active; audio.sync(); }
  setTimeout(() => { if (!el.classList.contains('in')) el.hidden = true; }, prefs.animations ? 360 : 0);
  if (overlayStack.at(-1) === 'intelligence') views.intelligence.render();
  if (overlayStack.at(-1) === 'player') { renderPlayer(); if (name === 'dance' || name === 'karaoke') startPlayerFx(); }
}

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-studio-open]')) { while (overlayStack.length) closeOverlay(); openMaster(); return; }
  if (e.target.closest('[data-lib-open]')) { libOpen ? closeLibrary() : openLibrary(); return; }
  if (e.target.closest('[data-lib-close]')) { closeLibrary(); return; }
  const folder = e.target.closest('[data-folder]');
  // Accordéon : toucher une bande fermée l'ouvre en grand ; toucher la carte ouverte entre dans le dossier
  if (folder?.classList.contains('lf') && !folder.classList.contains('on')) {
    folder.parentElement.querySelectorAll('.lf').forEach((x) => x.classList.toggle('on', x === folder));
    libFolderPicked = true;
    return;
  }
  if (folder) { closeLibrary(); openCollection(folder.dataset.folder, true); collFromDrawer = true; return; }
  const go = e.target.closest('[data-tab-go]');
  if (go && go.dataset.tabGo === 'library') {
    if (go.closest('.sec-head')) state.sort = 'recent';
    openLibrary();
    return;
  }
  if (go) {
    if (go.closest('.sec-head')) state.sort = 'recent';
    while (overlayStack.length) closeOverlay();
    showTab(go.dataset.tabGo);
    return;
  }
  const open = e.target.closest('[data-open]');
  if (open) { openCollection(open.dataset.open, true); return; }
  if (e.target.closest('[data-action="import"]')) { openPicker(); return; }
  const ov = e.target.closest('[data-overlay]');
  if (ov) { openOverlay(ov.dataset.overlay); return; }
  if (e.target.closest('#player [data-close]')) closeOverlay();
});

/* ======================= Rangées de titres ======================= */

const ctxLists = new Map(); // contexte → liste d'identifiants (file d'attente)

function rowHtml(t, ctx) {
  const active = t.id === state.currentId;
  return `
    <div class="t-row${active ? ' active' : ''}" data-id="${t.id}" data-ctx="${esc(ctx)}" role="button" tabindex="0">
      <img class="t-art" src="${artFor(t.id)}" alt="" loading="lazy">
      <div class="t-meta"><strong>${esc(t.title)}</strong><span>${t.kind === 'video' ? '<em class="t-badge">VIDÉO</em>' : ''}${esc(t.artist)}${t.duration ? ` · ${fmtTime(t.duration)}` : ''}</span></div>
      ${active && !audio.paused ? '<span class="t-eq"><i></i><i></i><i></i></span>' : ''}
      <button class="t-fav${t.favorite ? ' on' : ''}" data-fav="${t.id}" aria-label="Favori">${t.favorite ? I.heartFill : I.heart}</button>
      <button class="t-more" data-menu="${t.id}" aria-label="Options">${I.dots}</button>
    </div>`;
}

function rows(list, ctx) {
  ctxLists.set(ctx, list.map((t) => t.id));
  if (!list.length) return '<p class="muted-line">Aucun titre</p>';
  return list.map((t) => rowHtml(t, ctx)).join('');
}

document.addEventListener('click', (e) => {
  const fav = e.target.closest('[data-fav]');
  if (fav) { e.stopPropagation(); toggleFavorite(fav.dataset.fav); return; }
  const menu = e.target.closest('[data-menu]');
  if (menu) { e.stopPropagation(); trackMenu(menu.dataset.menu, menu.closest('[data-ctx]')?.dataset.ctx); return; }
  const row = e.target.closest('.t-row');
  if (row) {
    if (row.dataset.id === state.currentId) { togglePlay(); return; }
    playFrom(ctxLists.get(row.dataset.ctx) || [row.dataset.id], row.dataset.id);
    openIfVideo(row.dataset.id);
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.t-row, .mix-card, .r-card')) { e.preventDefault(); e.target.click(); }
});

/* ======================= Accueil ======================= */

let mixIds = null;
function buildMix() {
  const top = topTrackIds(60, 40);
  const score = new Map(top.map((x) => [x.id, x.s]));
  const maxS = Math.max(1, ...top.map((x) => x.s));
  mixIds = state.tracks
    .map((t) => ({ id: t.id, w: Math.random() * 0.6 + (score.get(t.id) || 0) / maxS + (t.favorite ? 0.6 : 0) }))
    .sort((a, b) => b.w - a.w).slice(0, 40).map((x) => x.id);
  return mixIds;
}

function renderHome() {
  const has = state.tracks.length > 0;
  const mix = mixIds || buildMix();
  $('mixCard').innerHTML = `
    <img class="mix-art" src="${mix[0] ? artFor(mix[0]) : 'assets/cover-moon.jpg'}" alt="">
    <div class="mix-text"><strong>SIMBA MIX</strong><span>${has ? 'Votre mix personnalisé' : 'Importe ta musique pour créer ton mix'}</span></div>
    <span class="mix-play">${I.play}</span>`;

  const recent = [...state.tracks].sort((a, b) => b.added - a.added).slice(0, 12);
  ctxLists.set('recent', recent.map((t) => t.id));
  $('recentRow').innerHTML = has ? recent.map((t) => `
    <div class="r-card" data-rid="${t.id}" role="button" tabindex="0">
      <img src="${artFor(t.id)}" alt="" loading="lazy">
      <strong>${esc(t.title)}</strong><span>${esc(t.artist)}</span>
    </div>`).join('') : `
    <button class="r-card r-import" data-action="import">
      <span class="r-plus">${I.plus}</span>
      <strong>Importer</strong><span>depuis Fichiers</span>
    </button>`;
  renderPlayed();
  renderSearch();
}

/** Accueil : « Écoutés récemment » (6 derniers titres écoutés, d'après l'historique des Statistiques). */
function renderPlayed() {
  // Le titre en cours (ou le dernier repris) toujours en premier, puis l'historique
  const cur = state.currentId && byId(state.currentId) ? [state.currentId] : [];
  const ids = [...cur, ...recentlyPlayedIds(6, (id) => !!byId(id) && id !== state.currentId)].slice(0, 6);
  ctxLists.set('played', ids);
  $('playedSec').hidden = !ids.length;
  $('playedGrid').innerHTML = ids.map((id) => { const t = byId(id); return `
    <div class="p-tile${id === state.currentId ? ' active' : ''}" data-pid="${id}" role="button" tabindex="0" aria-label="${esc(t.title)} · ${esc(t.artist)}">
      <img src="${artFor(id)}" alt="" loading="lazy"><strong>${esc(t.title)}</strong>
    </div>`; }).join('');
}
$('playedGrid').addEventListener('click', (e) => {
  const c = e.target.closest('[data-pid]');
  if (c) playFrom(ctxLists.get('played'), c.dataset.pid);
});

$('mixCard').addEventListener('click', () => {
  if (!state.tracks.length) { openPicker(); return; }
  const ids = buildMix();
  state.shuffle = false; renderModes();
  playFrom(ids, ids[0]);
  renderHome();
});
$('recentRow').addEventListener('click', (e) => {
  const c = e.target.closest('[data-rid]');
  if (c) playFrom(ctxLists.get('recent'), c.dataset.rid);
});

const searchInput = $('searchInput');
function renderSearch() {
  const q = searchInput.value.trim().toLowerCase();
  $('searchHint').hidden = !!q;
  $('searchResults').hidden = !q;
  if (!q) return;
  const words = q.split(/\s+/);
  const hits = state.tracks.filter((t) => {
    const hay = `${t.title} ${t.artist} ${t.album || ''} ${t.genre || ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  $('searchResults').innerHTML = `<p class="count-line">${hits.length} résultat${hits.length > 1 ? 's' : ''}</p>${rows(hits, 'search')}`;
}
searchInput.addEventListener('input', renderSearch);

/* ======================= Mes titres ======================= */

function sortedTracks(sort = state.sort) {
  const list = [...state.tracks];
  const coll = new Intl.Collator('fr', { sensitivity: 'base' });
  if (sort === 'recent') list.sort((a, b) => b.added - a.added);
  if (sort === 'az') list.sort((a, b) => coll.compare(a.title, b.title));
  if (sort === 'artist') list.sort((a, b) => coll.compare(a.artist, b.artist) || coll.compare(a.title, b.title));
  if (sort === 'video') return list.filter((t) => t.kind === 'video').sort((a, b) => b.added - a.added);
  if (sort === 'audio') return list.filter((t) => t.kind !== 'video').sort((a, b) => b.added - a.added);
  if (sort === 'fav') return list.filter((t) => t.favorite).sort((a, b) => b.added - a.added);
  return list;
}

function renderLibrary() {
  document.querySelectorAll('#sortPills button').forEach((b) => b.classList.toggle('on', b.dataset.sort === state.sort));
  const list = sortedTracks();
  const n = state.tracks.length;
  $('libCount').textContent = n ? `${n} titre${n > 1 ? 's' : ''} · ${fmtDur(state.tracks.reduce((s, t) => s + (t.duration || 0), 0))}` : '';
  $('libraryList').innerHTML = n
    ? rows(list, `lib:${state.sort}`) + (state.sort === 'fav' && !list.length ? '<p class="muted-line">Touche ♡ sur un titre pour l’ajouter à tes favoris.</p>' : '')
    : emptyLib('Ta musique commence ici', 'Importe tes fichiers audio depuis l’application Fichiers.');
}
$('sortPills').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sort]');
  if (b) { state.sort = b.dataset.sort; renderLibrary(); }
});

function emptyLib(title = 'Rien ici pour l’instant', text = 'Importe ta musique pour remplir ta bibliothèque.') {
  return `<div class="empty-card"><img src="assets/cover-moon.jpg" alt=""><h3>${title}</h3><p>${text}</p><button class="glow-btn" data-action="import">Importer ma musique</button></div>`;
}

/* ======================= Collections ======================= */

const collEl = $('screen-collection');
function openCollection(type, fresh) {
  if (fresh) { collStack.length = 0; collFromDrawer = false; }
  collStack.push(type);
  renderCollection();
  push('screen-collection');
}

function groupBy(key, fallback) {
  const m = new Map();
  for (const t of state.tracks) {
    const k = (t[key] || '').trim() || fallback;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(t);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr', { sensitivity: 'base' }));
}

function smartList(id) {
  if (id === 'fav') return { name: 'Favoris', list: state.tracks.filter((t) => t.favorite) };
  if (id === 'top') return { name: 'Les plus écoutés', list: topTrackIds(365, 50).map((x) => byId(x.id)).filter(Boolean) };
  if (id === 'recent') return { name: 'Ajoutés récemment', list: sortedTracks('recent').slice(0, 50) };
  return { name: '', list: [] };
}

const count = (n) => `${n} titre${n > 1 ? 's' : ''}`;
const headHtml = (title) => `<header class="bar-head"><button class="circle-btn" data-back aria-label="Retour">${I.back}</button><h1>${esc(title)}</h1><span class="head-spacer"></span></header>`;

function detailHtml({ title, sub, art, list, ctx, extra = '' }) {
  return `
    <div class="detail-hero">
      <img src="${art}" alt="">
      <div><h2>${esc(title)}</h2><p>${esc(sub)}</p>
        <div class="detail-actions">
          <button class="glow-btn small" data-play-all ${list.length ? '' : 'disabled'}>${I.play} Lecture</button>
          <button class="outline-btn small" data-shuffle-all ${list.length ? '' : 'disabled'}>${I.shuffle} Aléatoire</button>
        </div>
      </div>
    </div>
    ${extra}
    <div class="track-rows">${rows(list, ctx)}</div>`;
}

function renderCollection() {
  const type = collStack.at(-1);
  if (!type) return;
  const [kind, ...rest] = type.split(':');
  const arg = rest.join(':');
  let title = '', body = '';

  if (kind === 'playlists') {
    title = 'Playlists';
    const smart = [['fav', 'Favoris', I.heartFill], ['top', 'Les plus écoutés', I.bars], ['recent', 'Ajoutés récemment', I.note]];
    body = `
      <button class="new-pl" data-new-playlist><span>${I.plus}</span>Nouvelle playlist</button>
      <div class="list-card">
        ${smart.map(([id, name, ic]) => `
          <button class="g-row" data-go="smart:${id}"><span class="g-ic">${ic}</span><span class="g-text"><strong>${name}</strong><small>${count(smartList(id).list.length)}</small></span>${I.chevron}</button>`).join('')}
        ${playlists.map((p) => `
          <button class="g-row" data-go="playlist:${p.id}"><img class="g-img" src="${p.trackIds.find(byId) ? artFor(p.trackIds.find(byId)) : DEFAULT_ART[hash(p.id) % 4]}" alt=""><span class="g-text"><strong>${esc(p.name)}</strong><small>${count(p.trackIds.filter(byId).length)}</small></span>${I.chevron}</button>`).join('')}
      </div>`;
  } else if (kind === 'artists' || kind === 'genres') {
    const isArtist = kind === 'artists';
    title = isArtist ? 'Artistes' : 'Genres';
    const groups = groupBy(isArtist ? 'artist' : 'genre', isArtist ? 'Artiste inconnu' : 'Non classé');
    body = groups.length ? `<div class="list-card">${groups.map(([name, list]) => `
      <button class="g-row" data-go="${isArtist ? 'artist' : 'genre'}:${esc(name)}">
        <img class="g-img${isArtist ? ' round' : ''}" src="${artFor(list[0].id)}" alt="">
        <span class="g-text"><strong>${esc(name)}</strong><small>${count(list.length)}</small></span>${I.chevron}
      </button>`).join('')}</div>` : emptyLib();
  } else if (kind === 'albums') {
    title = 'Albums';
    const groups = groupBy('album', 'Singles');
    body = groups.length ? `<div class="album-grid">${groups.map(([name, list]) => `
      <button class="album" data-go="album:${esc(name)}">
        <img src="${artFor(list[0].id)}" alt="" loading="lazy">
        <strong>${esc(name)}</strong><span>${esc(new Set(list.map((t) => t.artist)).size > 1 ? 'Artistes variés' : list[0].artist)}</span>
      </button>`).join('')}</div>` : emptyLib();
  } else if (kind === 'videos') {
    title = 'Vidéos';
    const list = sortedTracks('video');
    ctxLists.set('videos', list.map((t) => t.id));
    body = list.length ? `
      <div class="detail-actions vid-actions">
        <button class="glow-btn small" data-play-all>${I.play} Tout lire</button>
        <button class="outline-btn small" data-shuffle-all>${I.shuffle} Aléatoire</button>
      </div>
      <div class="video-grid">${list.map((t) => `
        <div class="v-card${t.id === state.currentId ? ' active' : ''}" data-vid="${t.id}" role="button" tabindex="0">
          <div class="v-thumb"><img src="${artFor(t.id)}" alt="" loading="lazy"><span class="v-dur">${fmtTime(t.duration || 0)}</span>${t.width ? `<span class="v-res">${resLabel(t.width, t.height)}</span>` : ''}</div>
          <strong>${esc(t.title)}</strong><span>${esc((t.name || '').split('.').pop().toUpperCase())} · ${(t.blob?.size || 0) < 1e7 ? ((t.blob?.size || 0) / 1e6).toFixed(1) : Math.round((t.blob?.size || 0) / 1e6)} Mo</span>
          <button class="t-more" data-menu="${t.id}" aria-label="Options">${I.dots}</button>
        </div>`).join('')}</div>`
      : `<div class="empty-card"><img src="assets/cover-moon.jpg" alt=""><h3>Aucune vidéo</h3><p>Importe des vidéos MP4, MOV ou M4V depuis l’app Fichiers : tu pourras les regarder, ou n’écouter que le son.</p><button class="glow-btn" data-action="import">Importer</button></div>`;
  } else if (kind === 'mix') {
    title = 'Mix Intelligent';
    const list = (mixIds || buildMix()).map(byId).filter(Boolean);
    body = detailHtml({
      title: 'SIMBA MIX', sub: 'Tes favoris et tes titres les plus écoutés, mélangés pour toi',
      art: list[0] ? artFor(list[0].id) : 'assets/cover-moon.jpg', list, ctx: 'mix',
      extra: '<button class="outline-btn small refresh" data-remix>↻ Nouveau mix</button>',
    });
  } else {
    let list = [], sub = '', extra = '';
    if (kind === 'artist') { list = state.tracks.filter((t) => (t.artist || 'Artiste inconnu') === arg); title = arg; sub = count(list.length); }
    if (kind === 'genre') { list = state.tracks.filter((t) => ((t.genre || '').trim() || 'Non classé') === arg); title = arg; sub = count(list.length); }
    if (kind === 'album') { list = state.tracks.filter((t) => ((t.album || '').trim() || 'Singles') === arg); title = arg; sub = `${list[0]?.artist || ''} · ${count(list.length)}`; }
    if (kind === 'smart') { const s = smartList(arg); list = s.list; title = s.name; sub = count(list.length); }
    if (kind === 'playlist') {
      const p = playlists.find((x) => x.id === arg);
      if (!p) { back(); return; }
      list = p.trackIds.map(byId).filter(Boolean);
      title = p.name; sub = `Playlist · ${count(list.length)}`;
      extra = `<div class="pl-tools"><button class="outline-btn small" data-rename="${p.id}">Renommer</button><button class="outline-btn small danger" data-delete-pl="${p.id}">Supprimer</button></div>`;
    }
    body = detailHtml({ title, sub, art: list[0] ? artFor(list[0].id) : DEFAULT_ART[hash(title) % 4], list, ctx: type, extra });
  }
  collEl.innerHTML = headHtml(title) + body;
}

collEl.addEventListener('click', (e) => {
  const vc = e.target.closest('[data-vid]');
  if (vc && !e.target.closest('[data-menu]')) {
    if (vc.dataset.vid === state.currentId) { if (audio.paused) play(); openIfVideo(vc.dataset.vid); return; }
    playFrom(ctxLists.get('videos'), vc.dataset.vid); openIfVideo(vc.dataset.vid);
    return;
  }
  const t = e.target.closest('[data-back],[data-go],[data-play-all],[data-shuffle-all],[data-new-playlist],[data-remix],[data-rename],[data-delete-pl]');
  if (!t) return;
  if ('back' in t.dataset) back();
  else if (t.dataset.go) openCollection(t.dataset.go);
  else if ('playAll' in t.dataset || 'shuffleAll' in t.dataset) {
    const ids = ctxLists.get(collStack.at(-1)) || [];
    if (!ids.length) return;
    state.shuffle = 'shuffleAll' in t.dataset; renderModes(); saveState();
    playFrom(ids, state.shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0]);
  } else if ('newPlaylist' in t.dataset) newPlaylist();
  else if ('remix' in t.dataset) { buildMix(); renderCollection(); renderHome(); }
  else if (t.dataset.rename) {
    const p = playlists.find((x) => x.id === t.dataset.rename);
    const name = prompt('Nouveau nom de la playlist', p.name)?.trim();
    if (name) { p.name = name; savePlaylists(); renderCollection(); }
  } else if (t.dataset.deletePl) {
    const p = playlists.find((x) => x.id === t.dataset.deletePl);
    if (confirm(`Supprimer la playlist « ${p.name} » ?`)) { playlists = playlists.filter((x) => x !== p); savePlaylists(); back(); }
  }
});

function newPlaylist(thenAdd) {
  const name = prompt('Nom de la nouvelle playlist')?.trim();
  if (!name) return null;
  const p = { id: `pl-${Date.now()}`, name, trackIds: thenAdd ? [thenAdd] : [], created: Date.now() };
  playlists.push(p);
  savePlaylists();
  if (collStack.length) renderCollection();
  toast(thenAdd ? `Ajouté à « ${name} »` : `Playlist « ${name} » créée`);
  return p;
}

/* ======================= Menus ======================= */

function trackMenu(id, ctx) {
  const m = trackActions(id, ctx);
  if (m) openSheet({ title: m.title, items: m.items, onPick: m.pick });
}

/** Actions d'un titre (menu du titre, et début du menu du lecteur plein écran). */
function trackActions(id, ctx) {
  const t = byId(id);
  if (!t) return null;
  const inPlaylist = ctx?.startsWith('playlist:') ? ctx.slice(9) : null;
  const items = [
    { id: 'next', label: 'Lire ensuite', icon: 'playNext' },
    { id: 'queue', label: 'Ajouter à la file d’attente', icon: 'list' },
    { id: 'playlist', label: 'Ajouter à une playlist', icon: 'plus' },
    { id: 'fav', label: t.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris', icon: t.favorite ? 'heartFill' : 'heart' },
    { id: 'artist', label: `Voir l’artiste · ${t.artist}`, icon: 'nArtists' },
    { id: 'cover', label: t.art ? 'Changer la pochette (chercher l’originale)' : 'Trouver la pochette originale', icon: 'search' },
    { id: 'edit', label: 'Modifier les infos et les paroles', icon: 'edit' },
  ];
  if (inPlaylist) items.push({ id: 'unlist', label: 'Retirer de cette playlist', icon: 'close' });
  items.push({ id: 'delete', label: 'Supprimer de la bibliothèque', icon: 'trash', danger: true });
  return {
    title: `${t.title} · ${t.artist}`,
    items,
    pick: (a) => {
      if (a === 'next' || a === 'queue') addToQueue(id, a === 'next');
      if (a === 'playlist') addToPlaylist(id);
      if (a === 'fav') toggleFavorite(id);
      if (a === 'artist') {
        while (overlayStack.length) closeOverlay();
        openCollection(`artist:${t.artist || 'Artiste inconnu'}`, true);
      }
      if (a === 'unlist') {
        const p = playlists.find((x) => x.id === inPlaylist);
        p.trackIds = p.trackIds.filter((x) => x !== id); savePlaylists(); renderCollection();
      }
      if (a === 'edit') editTrack(id);
      if (a === 'cover') findCover(id);
      if (a === 'delete') removeTrack(id);
    },
  };
}

/* ---------- Pochettes originales (recherche iTunes : artiste + titre seulement) ---------- */
const COVER_OK = 'simba:coverConsent';
function coverConsent() {
  try { if (localStorage.getItem(COVER_OK)) return true; } catch { /* ignore */ }
  const yes = confirm('Rechercher la pochette originale ?\n\nSIMBA envoie seulement l’artiste et le titre au catalogue d’Apple (iTunes) pour trouver la pochette. Le fichier audio n’est jamais envoyé.');
  if (yes) try { localStorage.setItem(COVER_OK, '1'); } catch { /* ignore */ }
  return yes;
}
/** Applique une pochette à un titre (stockée avec lui : disponible hors ligne). */
async function applyCover(t, blob) {
  t.art = await shrinkImage(blob, 800);
  const u = artCache.get(t.id); if (u) { URL.revokeObjectURL(u); artCache.delete(t.id); }
  remote.art.delete(t.id);
  await saveTrack(t);
  refreshAll();
  if (t.id === state.currentId) { renderNowPlaying(); remote.meta(t); if (overlayStack.includes('player')) renderPlayer(); }
}
/** Un titre : les pochettes trouvées sont proposées, l'utilisateur choisit (rien n'est appliqué sans son choix). */
async function findCover(id) {
  const t = byId(id); if (!t || !coverConsent()) return;
  toast('Recherche de la pochette…');
  let list;
  try { list = await searchCovers(t); } catch (e) { toast(navigator.onLine ? 'Recherche impossible pour le moment' : 'Pas de connexion internet'); return; }
  if (!list.length) { toast(`Aucune pochette trouvée pour « ${t.title} »`); return; }
  openSheet({
    title: `Pochette originale · ${t.title}`,
    items: list.slice(0, 8).map((c, i) => ({ id: String(i), img: c.thumb, label: c.album || c.title, sub: `${c.artist}${c.year ? ` · ${c.year}` : ''}${c.exact ? ' · correspondance exacte' : ''}` })),
    onPick: async (i) => {
      const c = list[+i]; if (!c) return;
      if (t.art && !confirm('Remplacer la pochette actuelle de ce titre ?')) return;
      try { await applyCover(t, await fetchCover(c.art)); toast('Pochette appliquée'); } catch (e) { toast(e.message || 'Image inaccessible'); }
    },
  });
}
/**
 * Titres sans pochette : la pochette n'est appliquée que si l'artiste ET le titre correspondent exactement ;
 * les autres sont laissés tels quels (à choisir à la main depuis le menu du titre). Rythme limité (catalogue Apple).
 */
async function findMissingCovers({ onProgress, shouldStop } = {}) {
  if (!coverConsent()) return null;
  const todo = state.tracks.filter((t) => !t.art && t.kind !== 'video');
  let done = 0, applied = 0, missed = 0;
  for (const t of todo) {
    if (shouldStop?.()) break;
    try {
      const c = (await searchCovers(t, { limit: 5 })).find((x) => x.exact);
      if (c) { await applyCover(t, await fetchCover(c.art)); applied++; } else missed++;
    } catch { missed++; }
    done++; onProgress?.({ done, total: todo.length, applied, missed });
    await new Promise((r) => setTimeout(r, 3200)); // ≈ 20 recherches par minute au plus
  }
  return { done, total: todo.length, applied, missed };
}

function addToPlaylist(id) {
  openSheet({
    title: 'Ajouter à une playlist',
    items: [
      { id: '__new', label: 'Nouvelle playlist', icon: 'plus' },
      ...playlists.map((p) => ({ id: p.id, label: p.name, sub: count(p.trackIds.length), img: p.trackIds.find(byId) ? artFor(p.trackIds.find(byId)) : DEFAULT_ART[0], active: p.trackIds.includes(id) })),
    ],
    onPick: (pid) => {
      if (pid === '__new') { newPlaylist(id); return; }
      const p = playlists.find((x) => x.id === pid);
      if (p.trackIds.includes(id)) { toast('Déjà dans cette playlist'); return; }
      p.trackIds.push(id); savePlaylists();
      if (collStack.length) renderCollection();
      toast(`Ajouté à « ${p.name} »`);
    },
  });
}

/* ---------- Panneau libre dans la feuille ---------- */

function openPanel(html, onMount) {
  sheetPick = null;
  sheet.innerHTML = `<div class="sheet-grip"></div>${html}`;
  sheet.classList.add('open');
  sheetBackdrop.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
  onMount?.(sheet);
}

/* ---------- File d'attente modifiable ---------- */

function queueSheet() {
  const q = state.queue.filter(byId);
  if (!q.length || !state.currentId) { toast('La file d’attente est vide'); return; }
  const i = Math.max(0, q.indexOf(state.currentId));
  const now = byId(state.currentId);
  const upcoming = q.slice(i + 1, i + 201).map(byId);
  openPanel(`
    <div class="q-head"><h3>File d’attente</h3>${upcoming.length ? '<button class="q-clear" data-q-clear>Vider</button>' : ''}</div>
    <div class="q-now"><img src="${artFor(now.id)}" alt=""><span><small>En cours</small><strong>${esc(now.title)}</strong><em>${esc(now.artist)}</em></span></div>
    ${state.shuffle ? '<p class="q-note">Lecture aléatoire activée : le prochain titre est tiré au hasard dans cette liste.</p>' : ''}
    <p class="q-sub">À suivre · ${count(upcoming.length)}${upcoming.length > 1 ? ' · glisse ≡ pour réorganiser' : ''}</p>
    ${smartSuggestHtml(now, q)}
    <div class="q-list">${upcoming.map((t) => `
      <div class="q-row" data-qid="${t.id}">
        <img src="${artFor(t.id)}" alt="" loading="lazy">
        <span class="q-meta"><strong>${esc(t.title)}</strong><em>${esc(t.artist)}</em></span>
        <button class="q-del" data-q-del="${t.id}" aria-label="Retirer de la file">${I.close}</button>
        <span class="q-handle" aria-label="Déplacer">${I.list}</span>
      </div>`).join('') || '<p class="muted-line">Rien à suivre.</p>'}</div>`, (el) => {
    const list = el.querySelector('.q-list');
    const shown = new Set(upcoming.map((t) => t.id));
    const commit = () => {
      const order = [...list.querySelectorAll('.q-row')].map((r) => r.dataset.qid);
      const ci = state.queue.indexOf(state.currentId);
      const head = state.queue.slice(0, ci + 1);
      const rest = state.queue.slice(ci + 1).filter((id) => !shown.has(id)); // au-delà des 200 affichés
      state.queue = [...head, ...order, ...rest];
      saveState();
    };
    el.querySelector('[data-q-clear]')?.addEventListener('click', () => {
      state.queue = state.queue.slice(0, state.queue.indexOf(state.currentId) + 1);
      saveState(); closeSheet(); toast('File d’attente vidée');
    });
    el.querySelector('.q-sugg')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-q-add]');
      if (!b) return;
      addToQueue(b.dataset.qAdd, true);
      closeSheet(); queueSheet();
    });
    list.addEventListener('click', (e) => {
      const del = e.target.closest('[data-q-del]');
      if (del) { del.closest('.q-row').remove(); commit(); return; }
      const row = e.target.closest('.q-row');
      if (row && !e.target.closest('.q-handle')) { closeSheet(); play(row.dataset.qid); }
    });
    // Glisser-déposer avec la poignée
    list.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.q-handle');
      if (!handle) return;
      e.preventDefault();
      const row = handle.closest('.q-row');
      row.classList.add('dragging');
      // Écoute sur la page entière : déplacer la ligne dans le DOM ne doit pas interrompre le geste
      const move = (ev) => {
        ev.preventDefault();
        const rows = [...list.querySelectorAll('.q-row:not(.dragging)')];
        const after = rows.find((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; }) || null;
        if (row.nextElementSibling !== after) list.insertBefore(row, after);
        if (ev.clientY < 90) sheet.scrollTop -= 12; else if (ev.clientY > innerHeight - 60) sheet.scrollTop += 12;
      };
      const up = () => {
        row.classList.remove('dragging');
        removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
        commit();
      };
      addEventListener('pointermove', move, { passive: false });
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    });
  });
}

/** Smart Queue : titres qui s'enchaînent bien (tempo, genre, niveau sonore). */
function smartSuggestHtml(now, q) {
  if (state.tracks.length < 3) return '';
  // On exclut le titre en cours et les 10 suivants : les suggestions sont des titres qu'on n'entendra pas tout de suite
  const i = q.indexOf(now.id);
  const sugg = suggestNext(now, state.tracks, new Set([now.id, ...q.slice(i + 1, i + 11)]), 4);
  if (!sugg.length) return '';
  return `<p class="q-sub">Suggestions SIMBA</p><div class="q-sugg">${sugg.map(({ t }) => `
    <button class="q-sg" data-q-add="${t.id}"><img src="${artFor(t.id)}" alt=""><span><strong>${esc(t.title)}</strong><em>${esc(t.artist)}${t.bpm ? ` · ${t.bpm} BPM` : ''}</em></span><i>${I.plus}</i></button>`).join('')}</div>`;
}

/** Ajoute un titre à la file (après le titre en cours si `next`). */
function addToQueue(id, next = false) {
  if (!state.currentId) { playFrom([id], id); return; }
  if (id !== state.currentId) state.queue = state.queue.filter((x) => x !== id);
  const pos = next ? state.queue.indexOf(state.currentId) + 1 : state.queue.length;
  state.queue.splice(pos, 0, id);
  saveState();
  toast(next ? 'Sera lu ensuite' : 'Ajouté à la file d’attente');
}

/* ---------- Modifier les infos d'un titre ---------- */

function editTrack(id) {
  const t = byId(id);
  if (!t) return;
  let newArt; // undefined = inchangé, null = retirée, Blob = nouvelle
  openPanel(`
    <h3>Modifier les infos</h3>
    <form class="edit-form">
      <div class="ed-art">
        <img id="edArt" src="${artFor(t.id)}" alt="">
        <div>
          <label class="outline-btn small">Changer la pochette<input type="file" accept="image/*" id="edArtInput" hidden></label>
          ${t.art ? '<button type="button" class="outline-btn small danger" id="edArtDel">Retirer</button>' : ''}
        </div>
      </div>
      <label>Titre<input name="title" value="${esc(t.title)}" required></label>
      <label>Artiste<input name="artist" value="${esc(t.artist)}"></label>
      <label>Album<input name="album" value="${esc(t.album || '')}"></label>
      <label>Genre<input name="genre" value="${esc(t.genre || '')}" placeholder="ex. Rap, Pop, Électro"></label>
      <label>Paroles<textarea name="lyrics" rows="7" placeholder="Colle les paroles ici.&#10;Pour les synchroniser, utilise le format LRC :&#10;[00:12.50] Première ligne&#10;Mot par mot : [00:12.50] <00:12.50>Pre <00:12.90>mière">${esc(t.lyrics || '')}</textarea></label>
      <label>Décalage des paroles (secondes)<input name="lyricsOffset" type="number" step="0.1" value="${Number(t.lyricsOffset) || 0}"></label>
      ${isMp3(t) ? `<label class="ed-check"><input type="checkbox" name="writeFile"> Écrire aussi les infos dans le fichier MP3<small>Tags ID3 (titre, artiste, album, genre, paroles, pochette) : le fichier exporté les garde. Le son n’est pas modifié.</small></label>` : ''}
      <button class="glow-btn" type="submit">Enregistrer</button>
      ${isMp3(t) ? '<button type="button" class="outline-btn wide" id="edExport">Exporter le fichier avec ses infos</button>' : ''}
    </form>`, (el) => {
    el.querySelector('#edArtInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      newArt = await shrinkImage(f);
      el.querySelector('#edArt').src = URL.createObjectURL(newArt);
    });
    el.querySelector('#edExport')?.addEventListener('click', async () => {
      try { const nb = await writeMp3Tags(t.blob, t); await saveFile(t.name || `${t.artist} - ${t.title}.mp3`, nb, 'audio/mpeg'); } catch (err) { toast(err.message); }
    });
    el.querySelector('#edArtDel')?.addEventListener('click', () => { newArt = null; el.querySelector('#edArt').src = NO_ART; });
    el.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      t.title = f.get('title').trim() || t.title;
      t.artist = f.get('artist').trim() || 'Artiste inconnu';
      t.album = f.get('album').trim();
      t.genre = f.get('genre').trim();
      if (f.get('lyrics') !== t.lyrics) {
        // Paroles corrigées à la main : elles deviennent les tiennes (la reconnaissance ne les touchera plus)
        if (tx.job?.track.id === t.id) tx.stop(true);
        delete t.lyricsAuto;
      }
      t.lyrics = f.get('lyrics');
      t.lyricsOffset = Math.max(-30, Math.min(30, Number(f.get('lyricsOffset')) || 0));
      if (newArt !== undefined) { t.art = newArt; dropArt(t.id); }
      t.edited = true;
      t.editedAt = Date.now();
      if (f.get('writeFile')) {
        try {
          const nb = await writeMp3Tags(t.blob, t);
          if (nb.size > 0) { t.blob = new File([nb], t.name || 'titre.mp3', { type: 'audio/mpeg' }); }
        } catch (err) { toast(`Écriture du fichier impossible : ${err.message}`); }
      }
      await putTrack(t);
      if (t.id === state.currentId) detector.reset(t);
      lyricsFor = null;
      closeSheet();
      refreshAll();
      toast('Infos enregistrées');
    });
  });
}

const isMp3 = (t) => /\.mp3$/i.test(t.name || '') || t.blob?.type === 'audio/mpeg';

/** Réduit une image de pochette à 800 px pour ne pas alourdir le stockage. */
function shrinkImage(file, max = 800) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => resolve(b || file), 'image/jpeg', 0.88);
    };
    img.onerror = () => resolve(file);
    img.src = URL.createObjectURL(file);
  });
}

/* ======================= Lecture ======================= */

function load(id) {
  const t = byId(id);
  if (!t) return false;
  // Smart Crossfade : si ce titre joue déjà dans le 2e lecteur, on reprend à sa position
  const at = xf.handoff(id);
  xfResume = at;
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  state.objectUrl = URL.createObjectURL(t.blob);
  audio.src = state.objectUrl;
  if (at != null) {
    audio.addEventListener('loadedmetadata', () => { if (xfResume != null) audio.currentTime = Math.min(xf.el.currentTime + 0.05, (audio.duration || 1) - 0.5); }, { once: true });
  }
  state.currentId = id;
  setTimeout(flushSaves, 1500); // l'ancien titre n'est plus lu : ses données sont enregistrées
  videoView.setSource(t.kind === 'video' ? state.objectUrl : null, t.kind === 'video' ? artFor(t.id) : '');
  state.fadingOut = false;
  state.plan = null;
  tracker.newLoad();
  detector.reset(t);
  engine.setTrackGain(trackGainFor(t));
  mastering.setTrack(t);
  si.setTrack(t);
  state.measureStart = id;
  if (sound.master.on && (!t.mx || t.gx?.v !== GX_VERSION)) mxEnqueue([t], true);
  if (prefs.autoAnalyze || sound.autoGain) analyzer.enqueue([t], true);
  saveState();
  renderNowPlaying();
  renderPlayed(); // titre en cours mis en évidence
  return true;
}

async function play(id) {
  // Commande « lecture » reçue écran verrouillé (AirPods, écran de verrouillage) : le lecteur natif
  // joue, on ne touche pas au moteur (suspendu par iOS en arrière-plan)
  if (id == null && document.hidden && audio.getAttribute('src')) {
    // Commande de l'écran verrouillé / des écouteurs : le moteur SIMBA est suspendu par iOS, le son doit
    // sortir du lecteur natif, calé sur la position actuelle (jamais de reprise à 0:00).
    try { if (engine.active && !audio.native) await audio.prepareNative(); await audio.play(); } catch (e) { bgLog(`lecture refusée (arrière-plan) : ${e.name}`); }
    return;
  }
  if (id != null && id !== state.currentId) {
    if (state.currentId) state.history.push(state.currentId);
    if (!load(id)) return;
    if (!state.queue.includes(id)) state.queue.push(id);
  }
  if (!audio.getAttribute('src')) {
    if (!state.tracks.length) { openPicker(); return; }
    playFrom(sortedTracks('recent').map((t) => t.id));
    return;
  }
  engine.ensure();
  engine.resume();
  if (engine.active && !xf.ready) xf.attach();
  if (engine.active && !mastering.ready) mastering.init();
  if (xf.ready && sound.crossfade && !document.hidden) xf.unlock();
  if (engine.active) {
    if (xfResume != null) engine.fadeTo(1, 0.05);
    else if (sound.crossfade && audio.currentTime < 0.5) { engine.fade.gain.value = 0; engine.fadeTo(1, 1.6); } else engine.fadeTo(1, 0.05);
  }
  try { await audio.play(); } catch (e) { console.warn(e); }
}

function playFrom(ids, startId) {
  if (!ids?.length) return;
  state.queue = [...ids];
  play(startId ?? (state.shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0]));
}

function togglePlay() {
  if (audio.paused) play(); else audio.pause();
}

function nextId(auto) {
  const q = state.queue.filter(byId);
  if (!q.length) return null;
  if (state.shuffle && q.length > 1) {
    let id;
    do { id = q[Math.floor(Math.random() * q.length)]; } while (id === state.currentId);
    return id;
  }
  const i = q.indexOf(state.currentId);
  if (i + 1 < q.length) return q[i + 1];
  return auto && state.repeat === 'off' ? null : q[0];
}

/** Titre suivant prévu (stable en aléatoire, pour que le crossfade précharge le bon titre). */
function plannedNext() {
  if (state.plan && state.plan.from === state.currentId && (state.plan.id == null || state.queue.includes(state.plan.id))) {
    if (!state.shuffle) state.plan.id = nextId(true); // file modifiée : on recalcule (déterministe)
    return state.plan.id;
  }
  state.plan = { from: state.currentId, id: nextId(true) };
  return state.plan.id;
}

function next(auto = false) {
  const id = auto ? plannedNext() : (state.shuffle && state.plan?.from === state.currentId && state.plan.id ? state.plan.id : nextId(auto));
  if (!id) { audio.pause(); audio.currentTime = 0; engine.fadeTo(1, 0.05); return; }
  if (id === state.currentId) { audio.currentTime = 0; play(); return; }
  play(id);
}

/** force : aller au titre précédent même après 3 s (glissement de la pochette vers la pochette précédente). */
function previous(force = false) {
  if ((!force && audio.currentTime > 3) || !state.queue.length) { audio.currentTime = 0; return; }
  if (state.shuffle && state.history.length) { load(state.history.pop()); play(); return; }
  const q = state.queue.filter(byId);
  const i = q.indexOf(state.currentId);
  const id = q[(i - 1 + q.length) % q.length];
  if (state.currentId) state.history.push(state.currentId);
  load(id); play();
}

/** Pochettes des titres précédent / suivant pour le cover flow du lecteur (mêmes règles que previous() / next()). */
function coverNeighbors() {
  const q = state.queue.filter(byId);
  if (!state.currentId || q.length < 2) return { prev: null, next: null };
  let n = null;
  try { n = state.shuffle ? plannedNext() : nextId(false); } catch { n = null; }
  let p;
  if (state.shuffle && state.history.length) p = state.history[state.history.length - 1];
  else { const i = q.indexOf(state.currentId); p = q[(i - 1 + q.length) % q.length]; }
  const url = (id) => (id && id !== state.currentId && byId(id) ? artFor(id) : null);
  return { prev: url(p), next: url(n) };
}

/* ======================= Bibliothèque ======================= */

const fileInput = $('fileInput');
/* Import : fichiers (plusieurs à la fois), dossier complet (si le navigateur le permet), dossiers compressés (.zip,
   plusieurs à la fois — c'est ainsi qu'on importe des dossiers sur iPhone : Fichiers › Sélectionner › Compresser). */
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const DIR_OK = 'webkitdirectory' in document.createElement('input') && !IS_IOS;
function pickFiles() { fileInput.click(); }
function pickFolder() {
  const i = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
  i.webkitdirectory = true;
  i.onchange = () => importFiles(i.files);
  i.click();
}
function openPicker() {
  const items = [{ id: 'files', label: 'Fichiers', sub: 'Un ou plusieurs à la fois (« Sélectionner » dans Fichiers) · les .zip sont décompressés', icon: 'import' }];
  if (DIR_OK) items.push({ id: 'folder', label: 'Un dossier complet', sub: 'Toutes ses musiques, sous-dossiers compris', icon: 'folder' });
  items.push({ id: 'zip', label: 'Plusieurs dossiers à la fois', sub: IS_IOS ? 'Compresse-les dans l’app Fichiers, puis importe le .zip' : 'En dossiers compressés (.zip)', icon: 'folder' });
  openSheet({
    title: 'Importer de la musique', items,
    onPick: (id) => {
      if (id === 'files') pickFiles();
      if (id === 'folder') pickFolder();
      if (id === 'zip') {
        openPanel(`<h3>Importer plusieurs dossiers</h3>
          <ol class="zip-steps"><li>Ouvre l’app <b>Fichiers</b> et va là où sont tes dossiers.</li><li>Appuie sur <b>⋯</b> › <b>Sélectionner</b>, puis coche un ou plusieurs dossiers.</li><li>Appuie sur <b>⋯</b> (en bas à droite) › <b>Compresser</b> : un fichier .zip est créé.</li><li>Reviens ici et choisis ce .zip (tu peux en choisir plusieurs, et mélanger avec des fichiers).</li></ol>
          <p class="note small">SIMBA décompresse l’archive et importe toutes les musiques, sous-dossiers compris. Le .zip d’origine n’est pas modifié.</p>
          <button class="glow-btn wide" id="zipPick">Choisir les fichiers .zip</button>`, (el) => el.querySelector('#zipPick').addEventListener('click', () => { closeSheet(); pickFiles(); }));
      }
    },
  });
}
fileInput.addEventListener('change', async (e) => {
  await importFiles(e.target.files);
  e.target.value = '';
});

function parseName(filename) {
  const base = filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\d{1,3}[\s.-]+/, '').trim();
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  return { artist: 'Artiste inconnu', title: base || 'Sans titre' };
}

function readDuration(blob) {
  return new Promise((resolve) => {
    const a = new Audio();
    const url = URL.createObjectURL(blob);
    let done = false;
    const end = (d) => { if (done) return; done = true; URL.revokeObjectURL(url); resolve(d); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => end(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => end(0);
    setTimeout(() => end(0), 6000);
    a.src = url;
  });
}

async function enrich(track, file) {
  const tags = await readTags(file);
  const fromName = parseName(track.name || '');
  track.title = tags.title?.trim() || fromName.title;
  track.artist = tags.artist?.trim() || (track.kind === 'video' && fromName.artist === 'Artiste inconnu' ? 'Vidéo' : fromName.artist);
  track.album = tags.album?.trim() || '';
  track.genre = tags.genre?.trim() || '';
  track.art = tags.picture || (track.kind === 'video' ? track.art || null : null); // vidéo : miniature générée
  track.rg = tags.rg ?? null;
  if (tags.lyrics) track.lyrics = tags.lyrics;
  track.tagged = 2;
  return track;
}

async function importFiles(files) {
  let all = [...files];
  // Dossiers compressés (.zip) : leurs musiques, vidéos et paroles sont extraites (sous-dossiers compris)
  const zips = all.filter(isZip);
  if (zips.length) {
    all = all.filter((f) => !isZip(f));
    for (const z of zips) {
      toast(`Décompression de « ${z.name} »…`);
      try { all.push(...await unzip(z, (n) => /\.(mp3|m4a|aac|wav|flac|ogg|opus|aiff?|alac|mp4|m4v|mov|webm|lrc|txt)$/i.test(n))); }
      catch (err) { toast(`« ${z.name} » : ${err.message || 'archive illisible'}`); }
    }
  }
  const lyricFiles = all.filter((f) => /\.(lrc|txt)$/i.test(f.name));
  const list = all.filter((f) => !lyricFiles.includes(f) && (f.type.startsWith('audio/') || isVideoFile(f) || /\.(mp3|m4a|aac|wav|flac|ogg|opus|aiff?|alac)$/i.test(f.name)));
  if (!list.length && !lyricFiles.length) { toast('Aucun fichier audio ou vidéo reconnu'); return; }
  const rejected = [];
  if (!list.length) { await importLyricFiles(lyricFiles); return; }
  toast(`Import de ${count(list.length)}…`);
  let added = 0, skipped = 0;
  const known = new Set(state.tracks.map((t) => `${t.name}|${t.blob?.size}`));
  const fresh = [];
  for (const file of list) {
    // Importation intelligente : un fichier déjà présent (même nom, même taille) n'est pas réimporté
    if (prefs.importSkipDup && known.has(`${file.name}|${file.size}`)) { skipped++; continue; }
    known.add(`${file.name}|${file.size}`);
    // Vidéo : on vérifie que l'appareil sait la lire et on génère une miniature (fichier intact)
    let probe = null;
    if (isVideoFile(file)) {
      probe = await probeVideo(file);
      if (!probe.ok) { rejected.push(`${file.name} : ${probe.reason}`); continue; }
    }
    const track = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      name: file.name, blob: file, favorite: false, added: Date.now() + added,
      duration: probe ? probe.duration : await readDuration(file),
    };
    if (probe?.hasVideo) Object.assign(track, { kind: 'video', width: probe.width, height: probe.height, art: probe.thumb });
    await enrich(track, file);
    try {
      await putTrack(track);
      state.tracks.push(track);
      fresh.push(track);
      added++;
    } catch (err) {
      console.error(err);
      toast('Stockage plein : import interrompu');
      break;
    }
  }
  mixIds = null;
  const withLyrics = lyricFiles.length ? await importLyricFiles(lyricFiles, true) : 0;
  refreshAll();
  if (rejected.length) {
    alert(`${count(rejected.length).replace('titre', 'fichier')} non lisible${rejected.length > 1 ? 's' : ''} sur cet appareil, non importé${rejected.length > 1 ? 's' : ''} :\n\n${rejected.slice(0, 10).join('\n')}\n\nFormats vidéo lus par l’iPhone : MP4 et MOV (H.264 / HEVC), M4V. Le fichier d’origine n’a pas été modifié.`);
  }
  if (added || skipped) toast(`${count(added)} importé${added > 1 ? 's' : ''}${withLyrics ? ` · ${withLyrics} paroles` : ''}${skipped ? ` · ${skipped} déjà présent${skipped > 1 ? 's' : ''}` : ''}`);
  if (prefs.autoAnalyze && fresh.length) analyzer.enqueue(fresh);
}

/** Associe des fichiers .lrc / .txt aux titres portant le même nom. */
async function importLyricFiles(files, quiet) {
  let n = 0;
  for (const f of files) {
    const t = matchLyricsFile(f.name, state.tracks);
    if (!t) continue;
    t.lyrics = await f.text();
    await saveTrack(t);
    n++;
  }
  if (!quiet) {
    toast(n ? `Paroles ajoutées à ${count(n)}` : 'Aucun titre ne correspond (nomme le fichier comme le titre)');
    if (n) { lyricsFor = null; renderPlayer(); }
  }
  return n;
}

async function removeTrack(id) {
  const t = byId(id);
  if (!t || !confirm(`Supprimer « ${t.title} » de la bibliothèque ?`)) return;
  await purge([id]);
}

/** Suppression groupée (doublons) : toujours après confirmation explicite. */
async function deleteTracks(ids) {
  const list = ids.map(byId).filter(Boolean);
  if (!list.length) return false;
  const names = list.slice(0, 8).map((t) => `• ${t.title} · ${t.artist}`).join('\n');
  if (!confirm(`Supprimer définitivement ${count(list.length)} de cet appareil ?\n\n${names}${list.length > 8 ? '\n…' : ''}`)) return false;
  await purge(list.map((t) => t.id));
  toast(`${count(list.length)} supprimé${list.length > 1 ? 's' : ''}`);
  return true;
}

async function purge(ids) {
  const set = new Set(ids);
  for (const id of ids) { await deleteTrack(id); dropArt(id); }
  state.tracks = state.tracks.filter((x) => !set.has(x.id));
  state.queue = state.queue.filter((x) => !set.has(x));
  state.history = state.history.filter((x) => !set.has(x));
  playlists.forEach((p) => { p.trackIds = p.trackIds.filter((x) => !set.has(x)); });
  savePlaylists();
  if (set.has(state.currentId)) stopAndClear();
  mixIds = null;
  refreshAll();
}

function stopAndClear() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  state.objectUrl = null;
  state.currentId = null;
  detector.reset(null);
  saveState();
}

async function clearLibrary() {
  for (const t of state.tracks) { await deleteTrack(t.id); dropArt(t.id); }
  state.tracks = []; state.queue = []; state.history = [];
  stopAndClear();
  mixIds = null;
  refreshAll();
}

async function toggleFavorite(id = state.currentId) {
  const t = byId(id);
  if (!t) return;
  t.favorite = !t.favorite;
  await saveTrack(t);
  refreshAll();
}

function refreshAll() {
  renderHome();
  if (state.tab === 'library' || libOpen) renderLibrary();
  if (libOpen) renderFolders();
  if (state.tab === 'settings') settingsView.render();
  if (collStack.length) renderCollection();
  renderNowPlaying();
}

/* ======================= Mini lecteur + Lecture en cours ======================= */

const mini = $('miniPlayer');
function renderNowPlaying() {
  const t = current();
  mini.hidden = !t;
  document.body.classList.toggle('has-mini', !!t);
  if (t) {
    $('miniArt').src = artFor(t.id);
    $('miniTitle').textContent = t.title;
    $('miniArtist').textContent = t.artist;
    document.title = `${t.title} · SIMBA`;
    remote.meta(t);
  } else document.title = 'SIMBA PLAYER';
  renderPlayState();
  if (overlayStack.includes('player')) renderPlayer();
  document.querySelectorAll('.t-row').forEach((r) => r.classList.toggle('active', r.dataset.id === state.currentId));
}

function renderPlayer() {
  const t = current();
  const newArt = t ? artFor(t.id) : 'assets/cover-moon.jpg';
  const artImg = $('npArt');
  if (artImg.getAttribute('src') !== newArt) {
    artImg.src = newArt;
    // Fondu de pochette (le swipe gère sa propre animation)
    if (!artWrap.classList.contains('spring') && !artWrap.classList.contains('dragging')) {
      artImg.classList.remove('swap'); void artImg.offsetWidth; artImg.classList.add('swap');
    }
  }
  $('npTitle').textContent = t ? t.title : 'Aucun titre';
  $('npArtist').textContent = t ? t.artist : 'Importe ta musique';
  const fav = $('npFav');
  fav.innerHTML = t?.favorite ? I.heartFill : I.heart;
  fav.classList.toggle('on', !!t?.favorite);
  const ext = t?.name?.includes('.') ? t.name.split('.').pop().toUpperCase() : 'AUDIO';
  $('formatBadge').innerHTML = t ? `${I.wave}<span>${esc(ext)}${np.badge() ? '' : (audio.native ? (audio.wireless ? ' · AirPlay' : ' · Arrière-plan') : engine.active && mastering.active ? (mastering.abOn ? ' · A/B original' : ` · ${simMode() === 'manual' ? MASTER_PROFILES[effProfile()]?.name || 'MANUAL' : SIM_MODES[simMode()].name}`) : engine.active && sound.mode !== 'pure' && effProfile() !== 'original' ? ' · SIMBA Sound' : ' · Original')}${np.badge()}</span>` : '';
  if (t?.kind === 'video') $('formatBadge').querySelector('span')?.insertAdjacentText('beforeend', `${t.width ? ` · ${resLabel(t.width, t.height)}` : ''} · ${prefs.videoMode === 'audio' ? 'Audio only' : 'Vidéo'}`);
  if (t?.bpm) $('formatBadge').querySelector('span')?.insertAdjacentText('beforeend', ` · ${t.bpm} BPM`);
  np.tint(t ? artFor(t.id) : 'assets/cover-moon.jpg');
  np.cfRefresh?.();
  if (vinylOn) vinyl.setArt(newArt);
  renderLyrics();
  renderModes();
  renderProgress();
  updateVideoUI();
}

/* ---------- Paroles ---------- */

let lyricsOn = false;
let lyricsFor = null;      // identifiant du titre dont les paroles sont affichées
let lyricsData = null;
let lyricsActive = -1;
let lyricsUserScroll = 0;
const lyricsBox = $('npLyrics');

/* ---------- Paroles reconnues par l'app (sur l'appareil, toutes les langues) ---------- */
const tx = new LyricsTranscriber({
  save: (t, now) => (now ? putTrack(t) : saveTrack(t)),
  position: () => (tx.job && tx.job.track.id === state.currentId ? audio.currentTime : 0),
  onChange: (j) => {
    if (!lyricsOn || !j || j.track.id !== state.currentId) return;
    const keep = lyricsBox.scrollTop;
    lyricsFor = null; renderLyrics();
    if (Date.now() - lyricsUserScroll < 3500) lyricsBox.scrollTop = keep;
  },
});
audio.addEventListener('seeked', () => tx.seek());
{
  const crashed = heavyCrashed();
  if (crashed) {
    if (crashed === 'tx-precise') prefs.txModel = 'fast';
    try { localStorage.setItem('simba:prefs', JSON.stringify(prefs)); } catch { /* stockage indisponible */ }
    const msg = {
      'tx-precise': 'L’iPhone a manqué de mémoire avec le modèle de paroles Précis : SIMBA utilise désormais le modèle Rapide.',
      'tx-fast': 'L’iPhone a manqué de mémoire pendant la reconnaissance des paroles. Ferme les autres apps puis réessaie.',
      separate: 'L’iPhone a manqué de mémoire pendant le retrait de la voix : le karaoké effacera la voix en direct.',
    }[crashed];
    if (msg) setTimeout(() => toast(msg), 2500);
  }
}
const langName = (c) => { try { return new Intl.DisplayNames(['fr'], { type: 'language' }).of(c); } catch { return c; } };
/** Bandeau d'état de la reconnaissance (au-dessus des paroles). */
function txBanner(t) {
  const j = tx.job && tx.job.track.id === t.id ? tx.job : null;
  const a = t.lyricsAuto;
  if (!j && !a) return '';
  const st = j ? j.status : a.done ? 'done' : 'stopped';
  const lang = (j?.lang || a?.lang) ? ` · ${langName(j?.lang || a?.lang)}` : '';
  const cov = (j?.covered || a?.covered || []).reduce((n, [x, y]) => n + (y - x), 0);
  const dur = j?.duration || t.duration || 0;
  const pct = dur ? Math.min(100, Math.round((cov / dur) * 100)) : 0;
  const txt = {
    prepare: 'Préparation…',
    model: j?.dl ? `Chargement du modèle : ${Math.round(j.dl.loaded / 1e6)} / ${Math.round(j.dl.total / 1e6)} Mo (téléchargé une seule fois)` : 'Chargement du modèle…',
    decode: 'Lecture du fichier…',
    detect: 'Reconnaissance de la langue…',
    listen: `Écoute en cours${lang} · ${pct} % du titre${j?.downgraded ? ' · modèle Rapide' : ''}`,
    done: `Paroles reconnues par SIMBA${lang} · peuvent contenir des erreurs`,
    stopped: `Reconnaissance en pause${lang} · ${pct} % du titre`,
    error: `La reconnaissance a échoué : ${esc(j?.error || '')}`,
  }[st];
  const btn = st === 'done' ? '<button data-ly-edit>Corriger</button>'
    : st === 'stopped' || st === 'error' ? '<button data-ly-tx>Continuer</button>'
    : '<button data-ly-tx-stop>Arrêter</button>';
  const busy = !['done', 'stopped', 'error'].includes(st);
  return `<div class="ly-tx${busy ? ' busy' : ''}${st === 'error' ? ' err' : ''}"><i></i><span>${txt}</span>${btn}</div>`;
}

function renderLyrics() {
  const t = current();
  if (t && tx.job && tx.job.track.id !== t.id && tx.busy) tx.stop(true); // autre titre : la reconnaissance se met en pause (gardée)
  $('player').classList.toggle('lyrics-on', lyricsOn);
  lyricsBox.hidden = !lyricsOn;
  $('lyricsBtn').classList.toggle('on', lyricsOn);
  { const sl = np.sleepLabel(); $('sleepBtn').classList.toggle('on', !!sl); $('sleepBtn').setAttribute('aria-label', sl ? `Minuteur de sommeil : ${sl}` : 'Minuteur de sommeil'); }
  if (!lyricsOn) return;
  if (lyricsFor === (t?.id ?? '') && lyricsBox.childElementCount) { syncLyrics(true); return; }
  lyricsFor = t?.id ?? '';
  lyricsData = t ? parseLyrics(t.lyrics) : null;
  lyricsActive = -1;
  const banner = t ? txBanner(t) : '';
  if (!lyricsData && banner) {
    // Reconnaissance lancée, pas encore de ligne : on montre où elle en est
    lyricsBox.innerHTML = `${banner}<div class="ly-empty ly-wait"><span>${I.lyrics}</span><h3>Le lecteur écoute le morceau…</h3><p>Les paroles apparaissent ici au fur et à mesure, synchronisées avec la lecture.</p></div>`;
    return;
  }
  if (!lyricsData) {

    lyricsBox.innerHTML = `
      <div class="ly-empty">
        <span>${I.lyrics}</span>
        <h3>Pas de paroles pour ce titre</h3>
        ${t ? `<button class="glow-btn ly-tx-go" data-ly-tx>Reconnaître les paroles</button>
        <div class="ly-tx-models" role="radiogroup" aria-label="Modèle de reconnaissance">${Object.entries(TX_MODELS).map(([k, v]) => `<button role="radio" aria-checked="${k === prefs.txModel}" class="${(TX_MODELS[prefs.txModel] ? k === prefs.txModel : k === 'precise') ? 'on' : ''}" data-ly-txm="${k}">${v.label}<small>${v.size} Mo</small></button>`).join('')}</div>
        <p class="ly-tx-sub">Le lecteur écoute le morceau et écrit les paroles pendant la lecture, dans toutes les langues. Tout se fait sur ton iPhone ; le modèle se télécharge une fois.${crashedBefore('tx-precise') ? ' Le modèle Précis est trop lourd pour cet iPhone : SIMBA utilise le Rapide.' : TX_IOS ? ' Le Précis est plus juste, mais il peut faire fermer l’app sur certains iPhone (mémoire).' : ''}</p>
        <button class="ly-tx-link" data-ly-edit>ou ajouter des paroles toi-même</button>` : ''}
      </div>`;

    return;
  }
  const karaoke = prefs.karaoke && lyricsData.wordSync;
  const off = Number(t.lyricsOffset) || 0;
  const j = tx.job && tx.job.track.id === t.id ? tx.job : null;
  const lastT = lyricsData.lines.at(-1)?.t ?? 0;
  lyricsBox.innerHTML = `<div class="ly-head">${banner}
    ${lyricsData.synced ? `<div class="ly-tools"><button data-ly-off="-0.5" aria-label="Paroles plus tôt">−0,5 s</button><span data-ly-offv>${off ? `${off > 0 ? '+' : ''}${String(off).replace('.', ',')} s` : 'Synchro'}</span><button data-ly-off="0.5" aria-label="Paroles plus tard">+0,5 s</button></div>` : ''}</div>
    <div class="ly-lines${lyricsData.synced ? ' synced' : ''}${karaoke ? ' karaoke' : ''}">${lyricsData.lines.map((l, i) =>
    `<p data-li="${i}"${l.t != null ? ` data-t="${l.t}"` : ''}>${karaoke && l.words ? l.words.map((w, k) => `<span class="w" data-w="${k}">${esc(w.text)}</span>`).join('') : l.text ? esc(l.text) : '<span class="ly-gap">♪</span>'}</p>`).join('')}${j && j.status === 'listen' && audio.currentTime > lastT ? '<p class="ly-listen"><span class="ly-gap">♪ écoute…</span></p>' : ''}</div>
    ${lyricsData.synced ? '' : '<p class="ly-note">Paroles non synchronisées</p>'}`;
  lyricsBox.dataset.size = prefs.lyricsSize;
  lyricsBox.dataset.align = prefs.lyricsAlign;
  lyricsBox.scrollTop = 0;
  syncLyrics(true);
  lyricsLoop();
}

/** Karaoké mot par mot : rafraîchi à chaque image tant que les paroles sont visibles. */
let lyricsUnsub = null;
function lyricsLoop() {
  const want = lyricsOn && overlayStack.includes('player') && lyricsData?.wordSync && prefs.karaoke;
  if (want && !lyricsUnsub) lyricsUnsub = loop.add(() => syncLyrics());
  if (!want && lyricsUnsub) { lyricsUnsub(); lyricsUnsub = null; }
}
const lyricsTime = () => audio.currentTime - (Number(current()?.lyricsOffset) || 0);

function syncLyrics(force) {
  if (!lyricsOn || !lyricsData?.synced) return;
  const now = lyricsTime();
  const i = lineAt(lyricsData.lines, now);
  if (lyricsData.wordSync && i >= 0) {
    const words = lyricsData.lines[i].words;
    const p = lyricsBox.querySelector(`p[data-li="${i}"]`);
    if (words && p) words.forEach((w, j) => { const sp = p.children[j]; if (sp) sp.classList.toggle('sung', w.t <= now); });
  }
  if (i === lyricsActive && !force) return;
  lyricsBox.querySelectorAll('p.on .w.sung').forEach((x) => x.classList.remove('sung'));
  lyricsBox.querySelector('p.on')?.classList.remove('on');
  lyricsActive = i;
  const el = i >= 0 ? lyricsBox.querySelector(`p[data-li="${i}"]`) : null;
  if (!el) return;
  el.classList.add('on');
  if (Date.now() - lyricsUserScroll > 3500) {
    lyricsBox.scrollTo({ top: el.offsetTop - lyricsBox.clientHeight * 0.38, behavior: force ? 'auto' : 'smooth' });
  }
}

$('lyricsBtn').addEventListener('click', () => { lyricsOn = !lyricsOn; renderLyrics(); lyricsLoop(); updateVideoUI(); });
lyricsBox.addEventListener('click', async (e) => {
  if (e.target.closest('[data-ly-edit]')) { if (state.currentId) editTrack(state.currentId); return; }
  const txm = e.target.closest('[data-ly-txm]');
  if (txm) { settingsView.setPref('txModel', txm.dataset.lyTxm); lyricsFor = null; renderLyrics(); return; }
  if (e.target.closest('[data-ly-tx-stop]')) { tx.stop(); lyricsFor = null; renderLyrics(); return; }
  if (e.target.closest('[data-ly-tx]')) {
    const t = current(); if (!t || !t.blob) return;
    if (t.lyrics && !t.lyricsAuto) return; // paroles ajoutées à la main : jamais remplacées
    if (t.blob.size > 400e6) { toast('Fichier trop gros pour la reconnaissance des paroles'); return; }
    tx.start(t, { model: t.lyricsAuto?.model || prefs.txModel || 'precise' });
    if (audio.paused) play();
    return;
  }
  const ob = e.target.closest('[data-ly-off]');
  if (ob) {
    // Décalage enregistré pour ce titre (paroles en avance / en retard)
    const t = current(); if (!t) return;
    t.lyricsOffset = Math.round(((Number(t.lyricsOffset) || 0) + Number(ob.dataset.lyOff)) * 10) / 10;
    lyricsBox.querySelector('[data-ly-offv]').textContent = t.lyricsOffset ? `${t.lyricsOffset > 0 ? '+' : ''}${String(t.lyricsOffset).replace('.', ',')} s` : 'Synchro';
    syncLyrics(true);
    await saveTrack(t);
    return;
  }
  const p = e.target.closest('p[data-t]');
  if (p) { audio.currentTime = Math.max(0, Number(p.dataset.t) + (Number(current()?.lyricsOffset) || 0)); lyricsUserScroll = 0; syncLyrics(true); if (audio.paused) play(); }
});
for (const ev of ['touchmove', 'wheel']) lyricsBox.addEventListener(ev, () => { lyricsUserScroll = Date.now(); }, { passive: true });

let lastPlaying = null;
function renderPlayState() {
  const playing = !audio.paused;
  if (lastPlaying !== null && lastPlaying !== playing) {
    for (const b of [$('playBtn'), $('miniPlay')]) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
  }
  lastPlaying = playing;
  $('miniPlay').innerHTML = playing ? I.pause : I.play;
  $('miniPlay').setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  $('playBtn').innerHTML = playing ? I.pause : I.playPause;
  $('playBtn').setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  document.body.classList.toggle('is-playing', playing);
  document.querySelectorAll('.t-eq').forEach((e) => e.remove());
  if (playing) {
    document.querySelectorAll(`.t-row[data-id="${state.currentId}"] .t-meta`).forEach((m) => m.insertAdjacentHTML('afterend', '<span class="t-eq"><i></i><i></i><i></i></span>'));
  }
  remote.state();
}

function renderModes() {
  try { if (overlayStack.includes('player')) np.cfRefresh(); } catch { /* lecteur pas encore prêt */ } // aléatoire / file changés : pochettes des côtés à jour
  $('shuffleBtn').classList.toggle('on', state.shuffle);
  const r = $('repeatBtn');
  r.classList.toggle('on', state.repeat !== 'off');
  r.classList.toggle('one', state.repeat === 'one');
  r.innerHTML = state.repeat === 'one' ? I.repeatOne : I.repeat; // icône dédiée « répéter ce titre »
  r.setAttribute('aria-label', { off: 'Répéter : non', all: 'Répéter : tout', one: 'Répéter : ce titre' }[state.repeat]);
}

const seek = $('seek');
let seeking = false;
function renderProgress() {
  const { currentTime: c, duration: d } = audio;
  const p = d ? c / d : 0;
  $('miniProgress').style.width = `${p * 100}%`;
  if (seeking) return;
  seek.style.setProperty('--p', p);
  $('npCur').textContent = fmtTime(c);
  $('npRem').textContent = `-${fmtTime((d || 0) - c)}`;
}

function seekFrom(e, commit) {
  const r = seek.getBoundingClientRect();
  const p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  seek.style.setProperty('--p', p);
  const d = audio.duration || 0;
  $('npCur').textContent = fmtTime(p * d);
  $('npRem').textContent = `-${fmtTime(d - p * d)}`;
  if (commit && d) audio.currentTime = p * d;
}
seek.addEventListener('pointerdown', (e) => {
  if (!audio.duration) return;
  seeking = true;
  seek.setPointerCapture(e.pointerId);
  seekFrom(e);
  const move = (ev) => seekFrom(ev);
  const up = (ev) => {
    seekFrom(ev, true); seeking = false;
    seek.removeEventListener('pointermove', move); seek.removeEventListener('pointerup', up); seek.removeEventListener('pointercancel', up);
  };
  seek.addEventListener('pointermove', move);
  seek.addEventListener('pointerup', up);
  seek.addEventListener('pointercancel', up);
});

// Waveform sous le titre : 3D premium (verre, chrome, tubes de lumière), Spectre, Barres ou masquée.
// Toucher la waveform ouvre le choix ; aussi dans Expérience visuelle. La place reste la même dans tous les cas.
if (!STRIP_MODES[vizMode]) vizMode = 'glass';
let wave3d = null, wave3dFailed = false;
const stripColors = () => ({ tint: np.currentTint, violet: cssVar('--violet', '#8a3dff'), cyan: cssVar('--cyan', '#3cc8ff') });
let npViz = makeStripViz();
function makeStripViz() {
  const cv = $('npViz'), cv3 = $('npViz3d');
  // Mode Performance ou WebGL indisponible : la bande 2D « Spectre » prend le relais
  if (is3dStrip(vizMode) && !prefs.performance && !wave3dFailed) {
    if (!wave3d) {
      wave3d = new Waveform3D(cv3, { mode: vizMode, colors: stripColors });
      wave3d.onFail = () => { // contexte graphique perdu : repli propre, sans écran vide
        wave3dFailed = true; wave3d = null; npViz.stop(); npViz = makeStripViz();
        if (overlayStack.includes('player')) npViz.start();
      };
      if (!wave3d.ok) { wave3dFailed = true; wave3d = null; }
    }
    if (wave3d) {
      wave3d.setMode(vizMode);
      cv3.hidden = false; cv.classList.add('is3d'); cv.classList.remove('off');
      return wave3d;
    }
  }
  cv3.hidden = true; cv.classList.remove('is3d');
  const v = new Visualizer(cv, { style: vizMode === 'bars' || vizMode === 'aurora' ? vizMode : 'spectrum', bars: vizMode === 'bars' ? 40 : 64 });
  v.lowPower = prefs.performance;
  cv.classList.toggle('off', vizMode === 'off');
  return v;
}
function setStripMode(mode) {
  npViz.stop();
  vizMode = mode;
  npViz = makeStripViz();
  saveState();
  if (overlayStack.includes('player') && vizMode !== 'off') npViz.start();
}

/** Petit choix de waveform, ouvert en touchant la waveform (un choix ou un toucher ailleurs le ferme). */
let stripPop = null, stripOut = null;
function closeStripPopover() {
  stripPop?.remove(); stripPop = null;
  document.removeEventListener('click', stripOut, true);
}
function stripPopover(anchor) {
  if (stripPop) { closeStripPopover(); return; }
  const pop = document.createElement('div');
  pop.className = 'sleep-pop strip-pop'; pop.setAttribute('role', 'menu');
  pop.innerHTML = `<b>Waveform</b>${Object.entries(STRIP_MODES).map(([k, l]) => `<button role="menuitem" data-strip-pick="${k}" class="${k === vizMode ? 'on' : ''}">${l}${is3dStrip(k) ? '<small>3D</small>' : k === 'aurora' ? '<small>NOUVEAU</small>' : ''}</button>`).join('')}`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect(), h = pop.offsetHeight, w = pop.offsetWidth;
  pop.style.top = `${r.bottom + 8 + h < innerHeight ? r.bottom + 8 : Math.max(8, r.top - 8 - h)}px`;
  pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-strip-pick]');
    if (!b) return;
    settingsView.setPref('strip', b.dataset.stripPick);
    closeStripPopover();
    toast(b.dataset.stripPick === 'off' ? 'Waveform masquée · touche sa place pour la remettre' : `Waveform : ${STRIP_MODES[b.dataset.stripPick]}`);
  });
  // Toucher ailleurs : ferme SANS déclencher ce qui est dessous (ex. ne met pas la musique en pause)
  stripOut = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) { e.stopPropagation(); e.preventDefault(); closeStripPopover(); } };
  setTimeout(() => document.addEventListener('click', stripOut, true), 0);
  stripPop = pop;
}
$('npVizWrap').addEventListener('click', (e) => stripPopover(e.currentTarget));
$('npVizWrap').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stripPopover(e.currentTarget); } });

// Bouton visualiseur du lecteur : fait défiler les modes de la scène
$('vizModeBtn').addEventListener('click', () => {
  const order = Object.keys(SCENE_MODES);
  const nextMode = order[(order.indexOf(prefs.scene) + 1) % order.length];
  settingsView.setPref('scene', nextMode);
  toast(`Visualiseur : ${SCENE_MODES[nextMode]}`);
});

// Effet 3D : la pochette suit le doigt
const artWrap = $('npArtWrap');
const stage = document.querySelector('.np-stage');
stage.addEventListener('pointermove', (e) => {
  if (!prefs.effects3d) return;
  const r = artWrap.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
  artWrap.style.setProperty('--rx', `${(-y * 14).toFixed(2)}deg`);
  artWrap.style.setProperty('--ry', `${(x * 14).toFixed(2)}deg`);
});
stage.addEventListener('pointerleave', () => {
  artWrap.style.setProperty('--rx', '0deg'); artWrap.style.setProperty('--ry', '0deg');
});

mini.addEventListener('click', (e) => {
  if (e.target.closest('#miniPlay')) { togglePlay(); return; }
  if (e.target.closest('#miniNext')) { next(); return; }
  openOverlay('player');
});
$('playBtn').addEventListener('click', togglePlay);
$('nextBtn').addEventListener('click', () => (state.currentId ? np.changeTrack('next', undefined, true) : next()));
$('prevBtn').addEventListener('click', () => {
  // « Précédent » au-delà de 3 s revient au début du titre : pas d'animation de changement
  if (audio.currentTime > 3 || !state.currentId) previous(); else np.changeTrack('prev', undefined, true);
});
$('npFav').addEventListener('click', () => toggleFavorite());
$('npMore').addEventListener('click', () => np.menu()); // menu unique : titre, lecture, fonctions
$('sleepBtn').addEventListener('click', (e) => { e.stopPropagation(); np.sleepPopover($('sleepBtn')); }); // petite fenêtre à côté du bouton
$('trackMenuBtn').addEventListener('click', () => np.menu());
$('queueBtn').addEventListener('click', queueSheet);
$('shuffleBtn').addEventListener('click', () => {
  state.shuffle = !state.shuffle; renderModes(); saveState();
  toast(state.shuffle ? 'Lecture aléatoire activée' : 'Lecture aléatoire désactivée');
});
$('repeatBtn').addEventListener('click', () => {
  state.repeat = { off: 'all', all: 'one', one: 'off' }[state.repeat]; renderModes(); saveState();
  toast({ off: 'Répétition désactivée', all: 'Répéter tout', one: 'Répéter ce titre' }[state.repeat]);
});

/* ======================= Évènements audio ======================= */

let lastPosSave = 0;
audio.addEventListener('timeupdate', () => {
  renderProgress();
  syncLyrics();
  np.position();
  tracker.tick(current(), !audio.paused && !seeking);
  if (prefs.resume && Date.now() - lastPosSave > 5000) { lastPosSave = Date.now(); saveState(); }
  // Adaptation continue par section (intro, couplet, refrain…)
  mastering.onTime(current(), audio.currentTime);
  // Smart Crossfade (les deux titres se superposent) ; à défaut, simple fondu de sortie
  xf.tick();
  const left = (audio.duration || 0) - audio.currentTime;
  if (xf.state === 'idle' && engine.active && !audio.native && sound.crossfade && !state.fadingOut && audio.duration > 12 && left < 3 && left > 0
      && state.repeat !== 'one' && (prefs.autoNext || state.repeat === 'all')) {
    state.fadingOut = true;
    engine.fadeTo(0, left);
  }
});
audio.addEventListener('loadedmetadata', () => {
  renderProgress();
  np.position(true);
  const t = current();
  if (t && !t.duration && Number.isFinite(audio.duration)) { t.duration = audio.duration; saveTrack(t); }
});
audio.addEventListener('play', () => { renderPlayState(); xf.resume(); setTimeout(renderPlayed, 2500); }); // « Écoutés récemment » à jour
// Le titre suivant joue dans le lecteur principal : le 2e lecteur du fondu est libéré
fxAudio.addEventListener('playing', () => {
  if (xfResume != null) { xfResume = null; xf.complete(); setTimeout(flushSaves, 1500); }
  // Mesures du mastering repartent quand le nouveau morceau sonne vraiment
  if (state.measureStart === state.currentId) { state.measureStart = null; mastering.markStart(); }
});
audio.addEventListener('handoff', () => { if (overlayStack.includes('player')) renderPlayer(); });
audio.addEventListener('pause', () => { renderPlayState(); tracker.pause(); saveState(); xf.pause(); });
audio.addEventListener('ended', () => {
  if (views.karaoke.v?.holdsEnd()) { views.karaoke.v.onEnded(); return; } // le karaoké garde la fin du titre (sa note)
  // Comparaison original / optimisé, mesurée en direct pendant l'écoute (loudness intégré, True Peak, PLR)
  const done = current();
  const mm = mastering.meter;
  if (done && mm && !mm.off && mm.in.i > -70 && mm.out.i > -70) {
    saveSip(done, { compare: { at: Date.now(), mode: simMode(), inLufs: r1(mm.in.i), outLufs: r1(mm.out.i), inTp: r1(mm.in.tpMax), outTp: r1(mm.out.tpMax), inPlr: r1(mm.in.tpMax - mm.in.i), outPlr: r1(mm.out.tpMax - mm.out.i) } });
  }
  if (done && (!done.mx || done.mx.lufs == null) && mastering.ready) {
    mastering.requestProfile().then((p) => {
      if (p && p.lufs != null && p.seconds >= Math.min(60, (done.duration || 0) * 0.6)) { done.mx = { v: 1, ...p, src: 'mesure en direct', at: Date.now() }; saveTrack(done); }
    });
  }
  tracker.ended(current());
  if (np.stopAtEnd) { np.stopForSleep(true); engine.fadeTo(1, 0.05); return; }
  if (state.repeat === 'one') { audio.currentTime = 0; tracker.newLoad(); play(); return; }
  if (!prefs.autoNext && state.repeat === 'off') { audio.currentTime = 0; engine.fadeTo(1, 0.05); return; }
  next(true);
});
audio.addEventListener('error', () => {
  if (audio.getAttribute('src')) toast('Format non pris en charge sur cet appareil');
});

/* ---------- Commandes système : AirPods, écouteurs, écran verrouillé, Centre de contrôle ---------- */
// Media Session API : iOS transmet ici les boutons des écouteurs (AirPods : 1 appui = lecture/pause,
// 2 = suivant, 3 = précédent) et ceux de l'écran verrouillé. On ne déclare PAS seekforward /
// seekbackward : sur iOS ils remplaceraient les boutons « suivant / précédent » par ±10 s.
const remote = {
  ok: 'mediaSession' in navigator,
  art: new Map(), // id → pochette en data: URL (l'écran verrouillé n'affiche pas toujours les URL blob:)
  meta(t) {
    if (!this.ok || !t) return;
    const set = (src, type) => {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: t.title, artist: t.artist, album: t.album || 'SIMBA PLAYER',
          artwork: [256, 512].map((n) => ({ src, sizes: `${n}x${n}`, type })),
        });
      } catch { /* ignore */ }
    };
    if (this.art.has(t.id)) { set(this.art.get(t.id), 'image/jpeg'); return; }
    if (!t.art) { set(new URL(artFor(t.id), location.href).href, 'image/jpeg'); return; }
    set(new URL(artFor(t.id), location.href).href, t.art.type || 'image/jpeg');
    // Version data: URL 512 px, puis mise à jour des infos système
    createImageBitmap(t.art).then((bmp) => {
      const c = document.createElement('canvas');
      const k = 512 / Math.max(bmp.width, bmp.height);
      c.width = Math.round(bmp.width * Math.min(1, k)); c.height = Math.round(bmp.height * Math.min(1, k));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const url = c.toDataURL('image/jpeg', 0.85);
      this.art.set(t.id, url);
      if (this.art.size > 30) this.art.delete(this.art.keys().next().value);
      if (state.currentId === t.id) set(url, 'image/jpeg');
    }).catch(() => {});
  },
  state() {
    if (!this.ok) return;
    try { navigator.mediaSession.playbackState = !state.currentId ? 'none' : audio.paused ? 'paused' : 'playing'; } catch { /* ignore */ }
    np.position(true);
  },
  /** Réaffirme titre, pochette et état (après un changement de lecteur ou de sortie audio). */
  refresh() { if (state.currentId) { this.meta(current()); this.state(); } },
};
if (remote.ok) {
  const ms = navigator.mediaSession;
  const handle = (action, fn) => {
    try { ms.setActionHandler(action, (d) => { bgLog(`commande système : ${action}${document.hidden ? ' · masquée' : ''}`); fn(d); }); } catch { /* non pris en charge */ }
  };
  handle('play', () => play());
  handle('pause', () => audio.pause());
  handle('stop', () => audio.pause());
  handle('previoustrack', () => previous());
  handle('nexttrack', () => next());
  handle('seekto', (d) => { audio.currentTime = d.seekTime; np.position(true); });
}
audio.addEventListener('handoff', () => remote.refresh());
audio.addEventListener('seeked', () => np.position(true));

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space' && !e.target.closest('button, .t-row, [role="slider"]')) { e.preventDefault(); togglePlay(); }
  if (e.key === 'Escape') {
    if (sheet.classList.contains('open')) closeSheet();
    else if (overlayStack.length) closeOverlay();
    else if (libOpen) closeLibrary();
    else if (pushStack.length) back();
  }
});

/* ======================= Écrans ======================= */

const statsView = new StatsView($('screen-stats'), {
  artFor,
  back: () => showTab('home'),
  search: () => showTab('search'),
  play: (id) => byId(id) && playFrom(sortedTracks('recent').map((t) => t.id), id),
  recap: () => openRecap({ artFor }),
});

const settingsView = new SettingsView($('screen-settings'), $('screen-sub'), {
  getTracks: () => state.tracks,
  clearLibrary,
  openPicker,
  openOverlay,
  toast,
  push,
  back,
  home: () => showTab('home'),
  openStudio: (panel) => openStudio(panel),
  routeInfo: () => route.info(),
  log: (m) => bgLog(m),
  onPref: (key) => {
    if (key === 'videoMode') updateVideoUI();
    if (key === 'lyrics' || key === 'karaoke') { lyricsFor = null; if (overlayStack.includes('player')) renderLyrics(); }
    if (['performance', 'fx', 'scene', 'density', 'immersive', 'glow', 'reset'].includes(key)) applyVisualPrefs();
    if (key === 'strip') setStripMode(prefs.strip);
    if (key === 'processing') {
      engine.enabled = prefs.processing || engine.active;
      audio.sync();
      toast(prefs.processing ? 'Traitement audio SIMBA activé' : 'Lecteur natif d’iOS : sans égaliseur ni effets');
    }
  },
});

const np = new NowPlaying({
  audio, engine,
  root: $('player'), art: $('npArtWrap'), stage,
  next: () => next(), previous,
  neighbors: coverNeighbors,
  close: closeOverlay, sheet: openSheet, toast,
  hasTrack: () => !!state.currentId,
  trackMenu: () => state.currentId && trackMenu(state.currentId),
  trackActions: () => (state.currentId ? trackActions(state.currentId) : null),
  onBadge: () => { if (overlayStack.includes('player')) renderPlayer(); },
  swipeEnabled: () => prefs.gestures.swipeTrack !== false,
  extraItems: () => [
    { id: 'genre', label: 'SIMBA Genre IQ', sub: (() => { const gp = current() ? giq.resolve(current()) : null; return gp ? `Profil : ${gp.name}` : sound.giq.mode === 'original' ? 'ORIGINAL : sans correction' : 'Style et profil d’égalisation'; })(), icon: 'genreIQ' },
    { id: 'master', label: 'SIMBA Sound Studio', sub: `Sound Intelligence : ${SIM_MODES[simMode()].name}${mastering.abOn ? ' · A/B original' : ''}`, icon: 'soundStudio' },
    { id: 'vinyl', label: vinylOn ? 'Vue pochette' : 'Vue vinyle 3D', sub: 'Platine synchronisée avec la lecture', icon: 'vinyl' },
    { id: 'voice', label: 'Commande vocale', sub: voice.supported ? '« joue… », « suivant », « pause »' : 'Indisponible sur cet appareil', icon: 'mic' },
    { id: 'dj', label: 'SIMBA DJ Engine', sub: current()?.bpm ? `${current().bpm} BPM · suggestions d’enchaînement` : 'Tempo, transitions, mode DJ', icon: 'dj' },
    { id: 'share', label: 'Partager l’écoute', sub: 'Envoyer ce que tu écoutes', icon: 'share' },
    { id: 'wake', label: 'Sommeil & réveil', sub: prefs.wake.on ? `Réveil à ${prefs.wake.time} (app ouverte)` : 'Réveil musical', icon: 'moonSmall' },
    { id: 'eq', label: 'Égaliseur 10 bandes', sub: 'Pour tous les morceaux', icon: 'equalizer' },
    { id: 'viz', label: 'Style du visualiseur', sub: 'Change l’animation sous le titre', icon: 'visualizer' },
    { id: 'dance', label: 'SIMBA Dance 3D', sub: 'Avatars créés par l’app, qui dansent sur la musique', icon: 'dance3d' },
    { id: 'karaoke', label: 'SIMBA Karaoké', sub: 'Chanter sur tes titres, sans la voix', icon: 'mic' },
  ],
  onExtra: (id) => {
    if (id === 'master') { closeOverlay(); openMaster(); }
    if (id === 'genre') { closeOverlay(); openGenre(); }
    if (id === 'vinyl') toggleVinyl();
    if (id === 'voice') startVoice();
    if (id === 'dj') openStudio('dj');
    if (id === 'share') shareListening();
    if (id === 'wake') openStudio('sleep');
    if (id === 'eq') openOverlay('eq');
    if (id === 'viz') $('vizModeBtn').click();
    if (id === 'dance') openOverlay('dance');
    if (id === 'karaoke') openOverlay('karaoke');
  },
});

/* ---------- 3D Vinyl ---------- */

/* ---------- SIMBA DUAL PLAYBACK : VIDEO / AUDIO ONLY ---------- */

const npVideo = $('npVideo');
const videoEl = $('videoEl');
const videoView = new VideoView({
  host: npVideo, el: videoEl, audio, engine,
  offsetMs: () => prefs.avOffset || 0,
  onState: (s) => { if (s === 'error' && current()?.kind === 'video') toast('Image vidéo non lisible sur cet appareil : le son continue (AUDIO ONLY)'); },
});
videoEl.style.filter = `brightness(${(prefs.videoBright || 100) / 100})`;

const isVideoTrack = (t = current()) => t?.kind === 'video';
/** L'image est-elle à l'écran ? (vidéo, mode VIDEO, lecteur ouvert, paroles fermées) */
const videoVisible = () => isVideoTrack() && prefs.videoMode !== 'audio' && overlayStack.includes('player') && !lyricsOn && !document.hidden;

function updateVideoUI() {
  const v = isVideoTrack();
  const sw = $('modeSwitch');
  sw.hidden = !v;
  document.querySelector('#player .ov-title').hidden = v; // même place, même hauteur : rien ne se décale
  sw.dataset.mode = prefs.videoMode === 'audio' ? 'audio' : 'video';
  sw.querySelectorAll('[data-vmode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.vmode === sw.dataset.mode)));
  const show = v && prefs.videoMode !== 'audio';
  $('player').classList.toggle('video-on', show);
  npVideo.hidden = !show;
  if (show && vinylOn) toggleVinyl(false);
  if (videoVisible()) videoView.activate();
  else { videoView.deactivate(); exitVideoFull(); }
}

/** Bascule instantanée : seul l'affichage change, le son continue à la même position. */
function setVideoMode(mode) {
  if ((prefs.videoMode === 'audio' ? 'audio' : 'video') === mode) return;
  settingsView.setPref('videoMode', mode);
  bgLog(`mode ${mode === 'audio' ? 'AUDIO ONLY' : 'VIDEO'} à ${fmtTime(audio.currentTime)}`);
  updateVideoUI();
  renderPlayer();
}
$('modeSwitch').addEventListener('click', (e) => { const b = e.target.closest('[data-vmode]'); if (b) setVideoMode(b.dataset.vmode); });

function openIfVideo(id) {
  if (byId(id)?.kind === 'video' && prefs.videoMode !== 'audio') openOverlay('player');
}

/* Plein écran SIMBA (l'image occupe l'écran, commandes au toucher) */
let nvHideT = 0;
function showVideoUi() {
  npVideo.classList.add('ui');
  clearTimeout(nvHideT);
  nvHideT = setTimeout(() => { if (!audio.paused) npVideo.classList.remove('ui'); }, 3200);
}
// Le lecteur utilise une perspective 3D qui empêcherait le plein écran : pendant le plein écran,
// le bloc vidéo est déplacé à la racine de la page (déplacer un élément ne coupe pas sa lecture).
const npVideoHome = npVideo.parentNode, npVideoNext = npVideo.nextSibling;
function enterVideoFull() {
  document.body.append(npVideo);
  $('player').classList.add('video-full');
  npVideo.classList.add('full');
  $('nvTitle').textContent = current()?.title || '';
  renderVideoUi(); showVideoUi();
  videoView.follow(true);
}
function exitVideoFull() {
  if (!npVideo.classList.contains('full')) return;
  npVideo.classList.remove('full', 'rot', 'ui');
  $('player').classList.remove('video-full');
  npVideoHome.insertBefore(npVideo, npVideoNext);
  videoView.follow(true);
}
function renderVideoUi() {
  if (!npVideo.classList.contains('full')) return;
  $('nvPlay').innerHTML = audio.paused ? I.play : I.pause;
  const d = audio.duration || 0;
  if (!nvSeeking) $('nvSeek').value = d ? Math.round((audio.currentTime / d) * 1000) : 0;
  $('nvTime').textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(d)}`;
}
let nvSeeking = false;
for (const ev of ['pointerdown', 'touchstart']) npVideo.addEventListener(ev, (e) => { if (npVideo.classList.contains('full')) e.stopPropagation(); }, { passive: true });
npVideo.addEventListener('click', (e) => {
  const b = e.target.closest('[data-nv]');
  if (!b) { if (npVideo.classList.contains('full')) { if (npVideo.classList.contains('ui')) npVideo.classList.remove('ui'); else showVideoUi(); } return; }
  showVideoUi();
  const a = b.dataset.nv;
  if (a === 'full') enterVideoFull();
  if (a === 'exit') exitVideoFull();
  if (a === 'rotate') npVideo.classList.toggle('rot');
  if (a === 'play') togglePlay();
  if (a === 'next') next();
  if (a === 'prev') previous();
  if (a === 'audio') setVideoMode('audio');
});
$('nvSeek').addEventListener('input', (e) => { nvSeeking = true; showVideoUi(); const d = audio.duration || 0; $('nvTime').textContent = `${fmtTime((e.target.value / 1000) * d)} / ${fmtTime(d)}`; });
$('nvSeek').addEventListener('change', (e) => { nvSeeking = false; if (audio.duration) audio.currentTime = (e.target.value / 1000) * audio.duration; });
$('nvBright').value = prefs.videoBright || 100;
$('nvBright').addEventListener('input', (e) => { videoEl.style.filter = `brightness(${e.target.value / 100})`; showVideoUi(); });
$('nvBright').addEventListener('change', (e) => settingsView.setPref('videoBright', Number(e.target.value)));
for (const ev of ['timeupdate', 'play', 'pause']) audio.addEventListener(ev, renderVideoUi);
document.addEventListener('visibilitychange', () => { if (!document.hidden && isVideoTrack()) updateVideoUI(); });

let vinylOn = false;
const vinyl = new VinylView($('npVinyl'), {
  audio, loop, togglePlay, features,
  artFor: () => (state.currentId ? artFor(state.currentId) : 'assets/cover-moon.jpg'),
});
function toggleVinyl(force = !vinylOn) {
  vinylOn = force;
  $('player').classList.toggle('vinyl-on', vinylOn);
  $('npVinyl').hidden = !vinylOn;
  if (vinylOn && overlayStack.includes('player')) vinyl.show(); else vinyl.hide();
}

/* ---------- Gestes premium sur la pochette ---------- */

const GESTURE_ACTIONS = {
  playpause: [() => togglePlay(), () => (audio.paused ? I.play : I.pause)],
  favorite: [() => toggleFavorite(), () => (current()?.favorite ? I.heart : I.heartFill)],
  lyrics: [() => { lyricsOn = !lyricsOn; renderLyrics(); lyricsLoop(); }, () => I.lyrics],
  queue: [() => queueSheet(), () => I.list],
  vinyl: [() => toggleVinyl(), () => I.note],
  none: null,
};
function gestureFx(x, y, svg) {
  const fx = $('gestFx');
  const r = stage.getBoundingClientRect();
  fx.innerHTML = svg;
  fx.style.left = `${x - r.left}px`; fx.style.top = `${y - r.top}px`;
  fx.classList.remove('show'); void fx.offsetWidth; fx.classList.add('show');
}
function runGesture(kind, x, y) {
  const g = GESTURE_ACTIONS[prefs.gestures[kind]];
  if (!g || !state.currentId) return;
  const icon = g[1]();
  g[0]();
  gestureFx(x, y, icon);
  navigator.vibrate?.(12);
}
{
  let g = null, lastTap = 0, tapTimer = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.target.closest('button, .np-vinyl, .np-lyrics, input')) return;
    g = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false, long: false };
    g.timer = setTimeout(() => { if (g && !g.moved) { g.long = true; runGesture('longPress', g.x, g.y); } }, 550);
  });
  addEventListener('pointermove', (e) => {
    if (!g) return;
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 12) { g.moved = true; clearTimeout(g.timer); }
  }, { passive: true });
  const up = (e) => {
    if (!g) return;
    const d = g; g = null;
    clearTimeout(d.timer);
    if (d.long || np.hDrag) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (dy < -70 && Math.abs(dx) < Math.abs(dy) / 1.5 && performance.now() - d.t < 700) { runGesture('swipeUp', e.clientX, e.clientY); return; }
    if (d.moved) return;
    const now = performance.now();
    if (now - lastTap < 300) { clearTimeout(tapTimer); lastTap = 0; runGesture('doubleTap', e.clientX, e.clientY); }
    else lastTap = now;
  };
  addEventListener('pointerup', up);
  addEventListener('pointercancel', () => { if (g) clearTimeout(g.timer); g = null; });
}

/* ---------- SIMBA Voice Control ---------- */

const voiceHud = document.createElement('div');
voiceHud.className = 'voice-hud';
voiceHud.hidden = true;
document.body.append(voiceHud);
let voiceHideT = 0;
const voice = new VoiceControl({
  run: (cmd) => {
    if (cmd.action === 'search') {
      const words = cmd.query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean);
      const norm = (x) => (x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const hits = state.tracks.filter((t) => { const h = norm(`${t.title} ${t.artist} ${t.album} ${t.genre}`); return words.every((w) => h.includes(w)); });
      if (!hits.length) return `Rien trouvé pour « ${cmd.query} »`;
      playFrom(hits.map((t) => t.id), hits[0].id);
      return `Lecture : ${hits[0].title} · ${hits[0].artist}${hits.length > 1 ? ` (+${hits.length - 1})` : ''}`;
    }
    if (cmd.action === 'next') { next(); return 'Titre suivant'; }
    if (cmd.action === 'prev') { previous(); return 'Titre précédent'; }
    if (cmd.action === 'pause') { audio.pause(); return 'Pause'; }
    if (cmd.action === 'play') { play(); return 'Lecture'; }
    if (cmd.action === 'shuffle') { state.shuffle = !state.shuffle; renderModes(); saveState(); return state.shuffle ? 'Aléatoire activé' : 'Aléatoire désactivé'; }
    if (cmd.action === 'repeat') { state.repeat = state.repeat === 'off' ? 'all' : 'off'; renderModes(); saveState(); return state.repeat === 'all' ? 'Répéter tout' : 'Répétition désactivée'; }
    if (cmd.action === 'favorite') { if (state.currentId) { toggleFavorite(); return current()?.favorite ? 'Retiré des favoris' : 'Ajouté aux favoris'; } return 'Aucun titre en cours'; }
    if (cmd.action === 'lyrics') { openOverlay('player'); lyricsOn = true; renderLyrics(); lyricsLoop(); return 'Paroles'; }
    return `Commande non comprise : « ${cmd.query} »`;
  },
  onState: (st) => {
    // Le micro fait passer la session audio en « lecture + enregistrement » (AirPods en mode appel) :
    // dès la fin de l'écoute, on redemande la session « lecture » pour retrouver le son normal.
    if (!st.listening) { claimPlaybackSession(); setTimeout(() => route.change('fin de la commande vocale'), 300); }
    clearTimeout(voiceHideT);
    voiceHud.hidden = false;
    voiceHud.classList.toggle('listening', !!st.listening);
    voiceHud.innerHTML = `<span class="vh-mic">${I.mic}</span><span>${esc(st.error || st.done || st.text || (st.listening ? 'Je t’écoute…' : ''))}</span>`;
    if (!st.listening) voiceHideT = setTimeout(() => { voiceHud.hidden = true; }, st.error ? 5000 : 2600);
  },
});
voiceHud.addEventListener('click', () => voice.stop());
function startVoice() { voice.start(); }

/* ---------- Share Listening ---------- */

async function shareListening() {
  const t = current();
  if (!t) { toast('Aucun titre en cours'); return; }
  const text = `🎧 J’écoute « ${t.title} » de ${t.artist}${t.album ? ` (${t.album})` : ''} sur SIMBA PLAYER`;
  try {
    if (navigator.share) { await navigator.share({ title: 'SIMBA PLAYER', text }); return; }
    await navigator.clipboard.writeText(text);
    toast('Copié : colle-le où tu veux');
  } catch (e) { if (e.name !== 'AbortError') toast('Partage indisponible'); }
}

/* ---------- Réveil musical (application ouverte uniquement) ---------- */

let wakeFiredOn = '';
setInterval(() => {
  const w = prefs.wake;
  if (!w.on || document.hidden) return;
  const d = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = d.toDateString();
  if (hm !== w.time || wakeFiredOn === day) return;
  wakeFiredOn = day;
  let ids = [];
  if (w.src === 'fav') ids = state.tracks.filter((t) => t.favorite).map((t) => t.id);
  else if (w.src !== 'mix') ids = playlists.find((p) => p.id === w.src)?.trackIds.filter(byId) || [];
  if (!ids.length) ids = buildMix();
  if (!ids.length) return;
  bgLog(`⏰ réveil ${w.time}`);
  playFrom(ids, ids[0]);
  // Montée progressive sur 30 s quand le moteur est actif
  if (engine.active) { engine.fade.gain.value = 0.05; engine.fadeTo(1, 30); }
  toast(`⏰ Réveil ${w.time} — bonne journée !`);
}, 15000);

/* ---------- Téléchargements ---------- */

const downloads = new DownloadManager({
  onImport: (file) => importFiles([file]),
  onChange: () => toolsView?.refresh('downloads'),
});

/* ---------- SIMBA Studio (fonctionnalités avancées) ---------- */

const THEMES_KEY = 'simba:themes';
const savedThemes = () => { try { return JSON.parse(localStorage.getItem(THEMES_KEY)) || []; } catch { return []; } };
const storeThemes = (l) => { try { localStorage.setItem(THEMES_KEY, JSON.stringify(l.slice(0, 30))); } catch { /* ignore */ } };

const toolsView = new ToolsView($('screen-studio'), {
  engine, audio, prefs, np, voice, downloads,
  current, byId, artFor, toast, editTrack, openPicker, importFiles, deleteTracks, startVoice, findMissingCovers,
  getTracks: () => state.tracks,
  getPlaylists: () => playlists,
  getQueue: () => state.queue,
  getQueueUpcoming: () => { const i = state.queue.indexOf(state.currentId); return state.queue.slice(i + 1); },
  peekNext: () => byId(plannedNext()),
  analyzedCount: () => state.tracks.filter((t) => t.analyzedAt).length,
  analyzeAll: () => analyzer.enqueue(state.tracks),
  analyzeNow: (t) => analyzer.enqueue([t], true),
  addToQueue: (id) => addToQueue(id, true),
  setQueueAfterCurrent: (ids) => {
    const i = state.queue.indexOf(state.currentId);
    state.queue = [...state.queue.slice(0, i + 1), ...ids];
    state.shuffle = false; state.plan = null; renderModes(); saveState();
  },
  back,
  setPref: (k, v, live) => settingsView.setPref(k, v, live),
  applyPrefs,
  onSoundChange: (key) => {
    if (key === 'autoGain' || key === 'replaygain') {
      engine.setTrackGain(trackGainFor(current()));
      if (key === 'autoGain' && sound.autoGain) analyzer.enqueue(state.tracks);
    }
    if (key === 'crossfade' && !sound.crossfade) xf.reset();
  },
  createPlaylist: (name, ids) => {
    playlists.push({ id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name, trackIds: ids, created: Date.now() });
    savePlaylists();
  },
  fixRefs: () => {
    playlists.forEach((p) => { p.trackIds = p.trackIds.filter(byId); });
    savePlaylists();
    state.queue = state.queue.filter(byId);
    saveState();
  },
  snapshot: () => {
    // Copie de sécurité avant une restauration (récupérable depuis la console / une future version)
    try { localStorage.setItem('simba:prerestore', JSON.stringify(buildBackup(state.tracks))); return true; } catch { return false; }
  },
  afterRestore: async (updated) => { for (const t of updated) await putTrack(t); },
  syncImport: (data) => syncImport(data),
  savedThemes,
  saveTheme: (th) => storeThemes([...savedThemes(), th]),
  deleteTheme: (i) => { const l = savedThemes(); l.splice(i, 1); storeThemes(l); },
  openSettings: (sub) => { settingsView.subPage = sub; settingsView.renderSub(); push('screen-sub'); },
});

function openStudio(panel) {
  if (panel === 'master') { openMaster(); return; }
  if (panel === 'genre') { openGenre(); return; }
  toolsView.open(panel);
  push('screen-studio');
}

/* ---------- SIMBA SOUND STUDIO ---------- */

const soundStudio = new SoundStudio($('screen-master'), {
  mastering, engine, audio, current, toast, giq,
  saveSip: (t) => saveSip(t),
  si,
  back: () => { soundStudio.close(); back(); },
  analyzeCurrent: () => { const t = current(); if (t) { t.mx = null; t.gx = null; mxEnqueue([t], true); } },
  openGenre: () => openGenre(),
  analyzeAll: () => mxEnqueue(state.tracks),
  analyzedCount: () => state.tracks.filter((t) => t.mx?.lufs != null).length,
  getTracks: () => state.tracks,
  saveFile,
  openStudioPanel: (p) => { toolsView.open(p); push('screen-studio'); },
  openEq: () => openOverlay('eq'),
  openIntel: () => openOverlay('intelligence'),
  onChange: () => { if (overlayStack.includes('player')) renderPlayer(); },
});
/* ---------- SIMBA GENRE IQ ---------- */

const genreView = new GenreView($('screen-genre'), {
  giq, mastering, current, toast, saveFile, pickText,
  back: () => back(),
  analyze: () => { const t = current(); if (t) { t.gx = null; t.mx = null; mxEnqueue([t], true); } },
});
function openGenre() {
  if (engine.active && !mastering.ready) mastering.init();
  genreView.open();
  push('screen-genre');
}
// Sound DNA : temps d'écoute par style
let dnaTicks = 0;
setInterval(() => {
  if (audio.paused || !current()) return;
  giq.listened(current(), 15);
  if (++dnaTicks % 4 === 0) saveSound();
}, 15000);

function openMaster() {
  if (engine.active && !mastering.ready) mastering.init();
  soundStudio.open();
  push('screen-master');
}

/** Synchronisation par fichier : fusion élément par élément, sans rien supprimer. */
async function syncImport(data) {
  if (!data || data.app !== 'SIMBA PLAYER' || !Array.isArray(data.tracks)) throw new Error('Ce fichier n’est pas un fichier de synchronisation SIMBA PLAYER.');
  const byName = new Map(state.tracks.map((t) => [`${t.name}|${t.blob?.size}`, t]));
  const idMap = new Map();
  let meta = 0, conflicts = 0, missing = 0;
  for (const m of data.tracks) {
    const t = byId(m.id) || byName.get(`${m.name}|${m.size}`);
    if (!t) { missing++; continue; }
    idMap.set(m.id, t.id);
    let changed = false;
    if (m.favorite && !t.favorite) { t.favorite = true; changed = true; }
    // Infos modifiées : la modification la plus récente l'emporte
    if (m.edited && (m.editedAt || 0) > (t.editedAt || 0)) {
      if (t.edited) conflicts++;
      for (const f of ['title', 'artist', 'album', 'genre', 'lyrics', 'lyricsOffset']) if (m[f] !== undefined) t[f] = m[f];
      t.edited = true; t.editedAt = m.editedAt || Date.now(); changed = true;
    }
    if (!t.lyrics && m.lyrics) { t.lyrics = m.lyrics; changed = true; }
    if (!t.analyzedAt && m.analyzedAt) { for (const f of ['bpm', 'bpmConfidence', 'loudness', 'peakDb', 'fingerprint', 'analyzedAt']) t[f] = m[f]; changed = true; }
    if (changed) { await putTrack(t); meta++; }
  }
  let plNew = 0, plMerged = 0;
  for (const p of data.storage?.['simba:playlists'] || []) {
    const ids = p.trackIds.map((id) => idMap.get(id) || id).filter(byId);
    const mine = playlists.find((x) => x.id === p.id) || playlists.find((x) => x.name === p.name);
    if (!mine) { playlists.push({ ...p, trackIds: ids }); plNew++; continue; }
    const before = mine.trackIds.length;
    mine.trackIds = [...new Set([...mine.trackIds, ...ids])];
    if (mine.trackIds.length !== before) plMerged++;
  }
  savePlaylists();
  const stats = mergeStats(data.storage?.['simba:stats']);
  mixIds = null;
  refreshAll();
  return `Synchronisation terminée\n\n• ${meta} titre(s) mis à jour${conflicts ? ` (${conflicts} conflit(s) : version la plus récente gardée)` : ''}\n• ${plNew} playlist(s) ajoutée(s), ${plMerged} complétée(s)\n• ${stats} entrée(s) de statistiques fusionnée(s)\n• ${missing} titre(s) absent(s) de cet appareil (à importer)\n\nTes réglages locaux sont conservés.`;
}

/* ---------- Expérience visuelle du lecteur ---------- */

const scene = new SceneRenderer($('npScene'), $('npSceneGL'), {
  features, loop,
  anchor: () => (lyricsOn ? null : artWrap.getBoundingClientRect()),
  settings: () => ({ glow: prefs.glow / 100, density: prefs.density, perf: prefs.performance, tint: np.currentTint }),
});
scene.setMode(prefs.scene);
const ambient = new AmbientDriver($('player'), features, loop);
let disposeTimer = 0;

function startPlayerFx() {
  clearTimeout(disposeTimer);
  lyricsLoop();
  if (vinylOn) vinyl.show();
  if (vizMode !== 'off') npViz.start();
  if (prefs.fx) {
    ambient.start();
    if (prefs.scene !== 'off') scene.start();
  }
}
function stopPlayerFx() {
  closeStripPopover();
  npViz.stop();
  videoView.deactivate();
  exitVideoFull();
  vinyl.hide();
  if (lyricsUnsub) { lyricsUnsub(); lyricsUnsub = null; }
  scene.stop();
  ambient.stop();
  // Libère le contexte WebGL si le lecteur reste fermé
  disposeTimer = setTimeout(() => { if (!overlayStack.includes('player')) scene.dispose(); }, 30000);
}
function applyVisualPrefs() {
  loop.lowPower = prefs.performance;
  npViz.lowPower = prefs.performance;
  if (views.intelligence?.viz) views.intelligence.viz.lowPower = prefs.performance;
  if (scene.mode !== prefs.scene) scene.setMode(prefs.scene);
  // Mode Performance : la waveform 3D cède la place à la bande 2D (et revient quand on le désactive)
  if (is3dStrip(vizMode) && (npViz instanceof Waveform3D) === !!prefs.performance) { npViz.stop(); npViz = makeStripViz(); }
  if (overlayStack.includes('player')) { stopPlayerFx(); startPlayerFx(); }
}

/* ======================= SIMBA LAB ======================= */

views.experience = new ExperienceView($('experience'), {
  getTracks: () => state.tracks,
  getSpectrum: () => engine.spectrum(),
  playFrom: (ids, id) => playFrom(ids, id),
  toast,
  close: closeOverlay,
  // Live Visuals : spectre utilisé seulement si l'analyse est réellement active
  isLive: () => engine.active && engine.ctx.state === 'running' && !audio.paused && !audio.native,
  // « Changer l'ambiance » : thème suivant de l'app (réglage mémorisé)
  nextTheme: () => {
    const ids = Object.keys(THEMES);
    const nextId = ids[(ids.indexOf(prefs.theme) + 1) % ids.length];
    settingsView.setPref('theme', nextId);
    return THEMES[nextId].name;
  },
});

views.intelligence = new IntelligenceView($('intelligence'), {
  engine, detector, toast, openOverlay,
  close: closeOverlay,
  isPlaying: () => !audio.paused,
  hasTrack: () => !!state.currentId,
  perf: () => prefs.performance,
});
views.eq = new EqView($('eq'), { engine, close: closeOverlay, sheet: openSheet, toast, features, loop });

/* ======================= Démarrage ======================= */

/* ---------- Écran de démarrage cinématique ---------- */

const splashAnimated = prefs.animations && !matchMedia('(prefers-reduced-motion: reduce)').matches;
let splashFxStop = null;

/** Particules lumineuses autour du logo (s'arrêtent avec l'écran de démarrage). */
function runSplashFx() {
  const c = $('splashFx');
  if (!c || !splashAnimated) return;
  const g = c.getContext('2d');
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const logo = document.querySelector('.splash-logo');
  let raf = 0;
  const t0 = performance.now();
  const parts = Array.from({ length: prefs.performance ? 40 : 80 }, () => ({
    a: Math.random() * Math.PI * 2, r: 60 + Math.random() * 140, s: (Math.random() - 0.5) * 0.5,
    z: 0.4 + Math.random() * 0.6, ph: Math.random() * 6, out: 4 + Math.random() * 14,
  }));
  const stars = Array.from({ length: 60 }, () => ({ x: Math.random(), y: Math.random() * 0.6, ph: Math.random() * 6 }));
  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const t = (now - t0) / 1000;
    const w = c.width = innerWidth * dpr, h = c.height = innerHeight * dpr;
    const r = logo.getBoundingClientRect();
    const cx = (r.left + r.width / 2) * dpr, cy = (r.top + r.height / 2) * dpr;
    const appear = Math.min(1, Math.max(0, (t - 0.35) / 0.8));
    g.globalCompositeOperation = 'lighter';
    for (const st of stars) {
      g.fillStyle = `rgba(255,255,255,${(0.25 + 0.25 * Math.sin(t * 2 + st.ph)) * appear})`;
      g.fillRect(st.x * w, st.y * h, dpr, dpr);
    }
    for (const p of parts) {
      const ang = p.a + t * p.s;
      const rad = (p.r + t * p.out) * dpr;
      const x = cx + Math.cos(ang) * rad, y = cy + Math.sin(ang) * rad * 0.62;
      const a = appear * p.z * (0.55 + 0.45 * Math.sin(t * 3 + p.ph));
      const grd = g.createRadialGradient(x, y, 0, x, y, 3.2 * dpr * p.z);
      grd.addColorStop(0, `rgba(160,220,255,${a})`);
      grd.addColorStop(1, 'rgba(120,80,255,0)');
      g.fillStyle = grd;
      g.fillRect(x - 4 * dpr, y - 4 * dpr, 8 * dpr, 8 * dpr);
    }
  };
  raf = requestAnimationFrame(frame);
  splashFxStop = () => cancelAnimationFrame(raf);
}
runSplashFx();

function hideSplash() {
  const s = $('splash');
  if (!s || s.classList.contains('gone')) return;
  s.classList.add('gone');
  setTimeout(() => { splashFxStop?.(); s.remove(); }, 650);
}
$('splash')?.addEventListener('click', hideSplash); // toucher pour passer

(async function init() {
  const t0 = performance.now();
  try {
    state.tracks = (await allTracks()).sort((a, b) => a.added - b.added);
  } catch (e) {
    console.error(e);
    toast('Bibliothèque indisponible (navigation privée ?)');
  }
  state.queue = (saved.queue || []).filter(byId);
  renderModes();
  renderHome();
  window.__simbaReady = true; // démarrage réussi : le filet de sécurité n'est plus nécessaire

  if (saved.lastId && byId(saved.lastId)) {
    if (prefs.resume && saved.lastTime > 0) {
      state.pendingTime = saved.lastTime;
      audio.addEventListener('loadedmetadata', () => {
        if (state.pendingTime < audio.duration - 1) audio.currentTime = state.pendingTime;
        state.pendingTime = null;
      }, { once: true });
    }
    load(saved.lastId);
    if (!state.queue.length) state.queue = sortedTracks('recent').map((t) => t.id);
  } else renderNowPlaying();

  // Durée de l'animation (≈ 2,2 s), jamais plus : la bibliothèque est déjà prête derrière
  const minSplash = splashAnimated ? 2200 : 300;
  setTimeout(hideSplash, Math.max(0, minSplash - (performance.now() - t0)));

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // Quand une nouvelle version prend le relais, on recharge une fois : tous les fichiers
    // viennent alors de la même version (évite les mélanges ancienne / nouvelle version).
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      // Jamais de rechargement quand un titre est chargé : une pause imposée par iOS (autre app, appel) ressemble à
      // une pause, et recharger ferait perdre la session (titre relancé, position perdue). La nouvelle version
      // s'appliquera au prochain lancement de l'app ; les données ne sont pas concernées.
      if (!state.currentId && !document.hidden) location.reload();
      else bgLog('nouvelle version prête : appliquée au prochain lancement (session de lecture conservée)');
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update?.()).catch(() => {});
  }

  // Titres importés avant la lecture des métadonnées : on complète en arrière-plan
  const old = state.tracks.filter((t) => t.tagged !== 2);
  for (const t of old) {
    try { await enrich(t, t.blob); await putTrack(t); } catch (e) { console.warn(e); }
  }
  if (old.length) { mixIds = null; refreshAll(); }
})();
