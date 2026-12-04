import { allTracks, putTrack, deleteTrack } from './db.js';
import { Studio } from './studio.js';
import { Tracker, StatsView } from './stats.js';
import { prefs, applyPrefs, SettingsView } from './settings.js';

applyPrefs();

const $ = (id) => document.getElementById(id);
const els = {
  fileInput: $('fileInput'),
  trackList: $('trackList'),
  trackCount: $('trackCount'),
  cover: $('cover'),
  title: $('currentTitle'),
  artist: $('currentArtist'),
  fav: $('favoriteButton'),
  progress: $('progress'),
  current: $('currentTime'),
  duration: $('duration'),
  play: $('playButton'),
  prev: $('previousButton'),
  next: $('nextButton'),
  shuffle: $('shuffleButton'),
  repeat: $('repeatButton'),
  audio: $('audio'),
};

const settings = loadSettings();
const state = {
  tracks: [],
  currentId: null,
  shuffle: settings.shuffle ?? false,
  repeat: settings.repeat ?? 'off', // off | all | one
  objectUrl: null,
  seeking: false,
  history: [],
};

const studio = new Studio(els.audio);
const tracker = new Tracker();
let lastPosSave = 0;

/* ---------- Helpers ---------- */

function loadSettings() {
  try { return JSON.parse(localStorage.getItem('simba:settings')) || {}; } catch { return {}; }
}
function saveSettings() {
  try {
    localStorage.setItem('simba:settings', JSON.stringify({
      shuffle: state.shuffle, repeat: state.repeat, lastId: state.currentId,
      lastTime: prefs.resume ? Math.floor(state.pendingTime ?? els.audio.currentTime ?? 0) : 0,
    }));
  } catch { /* storage unavailable */ }
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function parseName(filename) {
  const base = filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  return { artist: 'Artiste inconnu', title: base || 'Sans titre' };
}

function initial(track) {
  return (track.title.match(/[\p{L}\p{N}]/u)?.[0] || 'S').toUpperCase();
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer;
export function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.append(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

function readDuration(blob) {
  return new Promise((resolve) => {
    const a = new Audio();
    const url = URL.createObjectURL(blob);
    const done = (d) => { URL.revokeObjectURL(url); resolve(d); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => done(0);
    setTimeout(() => done(0), 5000);
    a.src = url;
  });
}

const LOGO = '<img src="icons/logo.svg" alt="">';
const currentTrack = () => state.tracks.find((t) => t.id === state.currentId) || null;

/* ---------- Rendering ---------- */

function renderList() {
  const n = state.tracks.length;
  els.trackCount.textContent = `${n} TITRE${n > 1 ? 'S' : ''}`;

  if (!n) {
    els.trackList.innerHTML = `
      <div class="empty">
        <div class="empty-icon">♫</div>
        <h3>Ta musique commence ici</h3>
        <p>Importe tes fichiers audio depuis l’application Fichiers.</p>
        <button id="emptyImport" class="primary-button">Importer ma musique</button>
      </div>`;
    $('emptyImport').addEventListener('click', openPicker);
    return;
  }

  els.trackList.innerHTML = state.tracks.map((t) => `
    <div class="track${t.id === state.currentId ? ' active' : ''}" data-id="${t.id}" role="button" tabindex="0">
      <div class="track-art">${escapeHtml(initial(t))}</div>
      <div class="track-meta">
        <strong>${escapeHtml(t.title)}</strong>
        <span>${escapeHtml(t.artist)}${t.duration ? ' · ' + formatTime(t.duration) : ''}</span>
      </div>
      <span class="track-fav">${t.favorite ? '♥' : ''}</span>
      <span class="track-play" aria-hidden="true">${t.id === state.currentId && !els.audio.paused ? '❚❚' : '▶'}</span>
      <button class="track-remove" data-remove="${t.id}" aria-label="Supprimer">×</button>
    </div>`).join('');
}

function renderNowPlaying() {
  const t = currentTrack();
  if (!t) {
    els.title.textContent = 'Aucun titre';
    els.artist.textContent = state.tracks.length ? 'Choisis un titre' : 'Importe ta musique';
    els.cover.innerHTML = LOGO;
    els.fav.textContent = '♡';
    els.fav.classList.remove('on');
    return;
  }
  els.title.textContent = t.title;
  els.artist.textContent = t.artist;
  els.cover.textContent = initial(t);
  els.fav.textContent = t.favorite ? '♥' : '♡';
  els.fav.classList.toggle('on', !!t.favorite);
  document.title = `${t.title} · SIMBA`;

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: 'SIMBA PLAYER',
      artwork: [{ src: 'icons/icon.svg', sizes: '512x512', type: 'image/svg+xml' }],
    });
  }
}

function renderModes() {
  els.shuffle.classList.toggle('on', state.shuffle);
  els.repeat.classList.toggle('on', state.repeat !== 'off');
  els.repeat.classList.toggle('repeat-one', state.repeat === 'one');
  els.repeat.setAttribute('aria-label', { off: 'Répéter : non', all: 'Répéter : tout', one: 'Répéter : un titre' }[state.repeat]);
}

function renderPlayState() {
  const playing = !els.audio.paused;
  document.querySelector('.player').classList.toggle('is-playing', playing);
  const row = els.trackList.querySelector(`.track[data-id="${state.currentId}"] .track-play`);
  if (row) row.textContent = playing ? '❚❚' : '▶';
  els.play.textContent = playing ? '❚❚' : '▶';
  els.play.setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

function renderProgress() {
  const { currentTime, duration } = els.audio;
  const pct = duration ? (currentTime / duration) * 100 : 0;
  if (!state.seeking) els.progress.value = pct;
  els.progress.style.setProperty('--fill', `${els.progress.value}%`);
  els.current.textContent = formatTime(state.seeking ? (els.progress.value / 100) * duration : currentTime);
  els.duration.textContent = formatTime(duration);
}

/* ---------- Playback ---------- */

function load(id) {
  const t = state.tracks.find((x) => x.id === id);
  if (!t) return false;
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  state.objectUrl = URL.createObjectURL(t.blob);
  els.audio.src = state.objectUrl;
  state.currentId = id;
  tracker.newLoad();
  saveSettings();
  renderNowPlaying();
  renderList();
  renderProgress();
  return true;
}

async function play(id) {
  if (id != null && id !== state.currentId) {
    if (state.currentId != null) state.history.push(state.currentId);
    if (!load(id)) return;
  }
  if (!els.audio.src) {
    if (!state.tracks.length) { openPicker(); return; }
    load(state.tracks[0].id);
  }
  studio.resume();
  try { await els.audio.play(); } catch (e) { console.warn(e); }
}

function togglePlay() {
  if (els.audio.paused) play(); else els.audio.pause();
}

function nextId({ auto = false } = {}) {
  const list = state.tracks;
  if (!list.length) return null;
  if (state.shuffle && list.length > 1) {
    let id;
    do { id = list[Math.floor(Math.random() * list.length)].id; } while (id === state.currentId);
    return id;
  }
  const i = list.findIndex((t) => t.id === state.currentId);
  if (i === -1) return list[0].id;
  if (i + 1 < list.length) return list[i + 1].id;
  return auto && state.repeat === 'off' ? null : list[0].id;
}

function next(opts) {
  const id = nextId(opts);
  if (id == null) { els.audio.pause(); els.audio.currentTime = 0; return; }
  play(id);
}

function previous() {
  if (els.audio.currentTime > 3 || !state.tracks.length) { els.audio.currentTime = 0; return; }
  if (state.shuffle && state.history.length) {
    // Revenir au titre précédent sans l'ajouter de nouveau à l'historique.
    load(state.history.pop());
    play();
    return;
  }
  const i = state.tracks.findIndex((t) => t.id === state.currentId);
  play(state.tracks[(i - 1 + state.tracks.length) % state.tracks.length].id);
}

/* ---------- Library ---------- */

function openPicker() { els.fileInput.click(); }

async function importFiles(files) {
  const audioFiles = [...files].filter((f) => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|flac|ogg|opus|aiff?)$/i.test(f.name));
  if (!audioFiles.length) { toast('Aucun fichier audio reconnu'); return; }

  let added = 0;
  for (const file of audioFiles) {
    const { title, artist } = parseName(file.name);
    const track = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      title, artist,
      name: file.name,
      blob: file,
      favorite: false,
      added: Date.now(),
      duration: await readDuration(file),
    };
    try {
      await putTrack(track);
      state.tracks.push(track);
      added++;
    } catch (e) {
      console.error(e);
      toast('Stockage plein : import interrompu');
      break;
    }
  }
  renderList();
  renderNowPlaying();
  if (added) toast(`${added} titre${added > 1 ? 's' : ''} importé${added > 1 ? 's' : ''}`);
}

async function removeTrack(id) {
  const t = state.tracks.find((x) => x.id === id);
  if (!t || !confirm(`Supprimer « ${t.title} » ?`)) return;
  await deleteTrack(id);
  state.tracks = state.tracks.filter((x) => x.id !== id);
  state.history = state.history.filter((x) => x !== id);
  if (state.currentId === id) {
    els.audio.pause();
    els.audio.removeAttribute('src');
    els.audio.load();
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
    state.objectUrl = null;
    state.currentId = null;
    saveSettings();
    renderProgress();
  }
  renderList();
  renderNowPlaying();
}

async function clearLibrary() {
  for (const t of state.tracks) await deleteTrack(t.id);
  els.audio.pause();
  els.audio.removeAttribute('src');
  els.audio.load();
  if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
  Object.assign(state, { tracks: [], history: [], currentId: null, objectUrl: null });
  saveSettings();
  renderProgress();
  renderList();
  renderNowPlaying();
}

async function toggleFavorite() {
  const t = currentTrack();
  if (!t) return;
  t.favorite = !t.favorite;
  await putTrack(t);
  renderNowPlaying();
  renderList();
}

/* ---------- Events ---------- */

$('importButton').addEventListener('click', openPicker);
$('emptyImport').addEventListener('click', openPicker);
els.fileInput.addEventListener('change', async (e) => {
  await importFiles(e.target.files);
  e.target.value = '';
});

els.trackList.addEventListener('click', (e) => {
  const rm = e.target.closest('[data-remove]');
  if (rm) { e.stopPropagation(); removeTrack(rm.dataset.remove); return; }
  const row = e.target.closest('.track');
  if (!row) return;
  if (row.dataset.id === state.currentId) togglePlay(); else play(row.dataset.id);
});
els.trackList.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('track')) {
    e.preventDefault();
    e.target.click();
  }
});

els.play.addEventListener('click', togglePlay);
els.next.addEventListener('click', () => next());
els.prev.addEventListener('click', previous);
els.fav.addEventListener('click', toggleFavorite);
els.shuffle.addEventListener('click', () => {
  state.shuffle = !state.shuffle;
  renderModes(); saveSettings();
  toast(state.shuffle ? 'Lecture aléatoire activée' : 'Lecture aléatoire désactivée');
});
els.repeat.addEventListener('click', () => {
  state.repeat = { off: 'all', all: 'one', one: 'off' }[state.repeat];
  renderModes(); saveSettings();
  toast({ off: 'Répétition désactivée', all: 'Répéter tout', one: 'Répéter ce titre' }[state.repeat]);
});

els.progress.addEventListener('input', () => { state.seeking = true; renderProgress(); });
els.progress.addEventListener('change', () => {
  if (els.audio.duration) els.audio.currentTime = (els.progress.value / 100) * els.audio.duration;
  state.seeking = false;
  renderProgress();
});

els.audio.addEventListener('timeupdate', () => {
  renderProgress();
  tracker.tick(currentTrack(), !els.audio.paused && !state.seeking);
  if (prefs.resume && Date.now() - lastPosSave > 5000) { lastPosSave = Date.now(); saveSettings(); }
});
els.audio.addEventListener('loadedmetadata', renderProgress);
els.audio.addEventListener('play', renderPlayState);
els.audio.addEventListener('pause', () => { renderPlayState(); tracker.pause(); saveSettings(); });
els.audio.addEventListener('ended', () => {
  tracker.ended(currentTrack());
  if (state.repeat === 'one') { els.audio.currentTime = 0; tracker.newLoad(); play(); return; }
  if (!prefs.autoNext && state.repeat === 'off') { els.audio.currentTime = 0; return; }
  next({ auto: true });
});
els.audio.addEventListener('error', () => {
  if (els.audio.getAttribute('src')) toast('Format non pris en charge par ce navigateur');
});

$('studioButton').addEventListener('click', () => studio.open());

/* ---------- Navigation ---------- */

const statsView = new StatsView($('view-stats'));
const settingsView = new SettingsView($('view-settings'), {
  getTracks: () => state.tracks,
  clearLibrary,
  openStudio: () => studio.open(),
  openPicker,
  toast,
  onChange: () => {},
});

function show(view) {
  document.querySelectorAll('.view').forEach((v) => {
    const on = v.id === `view-${view}`;
    v.hidden = !on;
    v.classList.toggle('active', on);
  });
  document.querySelectorAll('.tab').forEach((t) => {
    const on = t.dataset.view === view;
    t.classList.toggle('active', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (view === 'stats') statsView.render();
  if (view === 'settings') settingsView.render();
  scrollTo({ top: 0 });
  if (location.hash !== `#${view}`) history.replaceState(null, '', view === 'home' ? location.pathname : `#${view}`);
}
addEventListener('hashchange', () => {
  const v = location.hash.slice(1);
  show(['stats', 'settings'].includes(v) ? v : 'home');
});
document.querySelector('.tabbar').addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (tab) show(tab.dataset.view);
});

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space' && !e.target.closest('button, .track')) { e.preventDefault(); togglePlay(); }
  if (e.code === 'ArrowRight' && e.shiftKey) next();
  if (e.code === 'ArrowLeft' && e.shiftKey) previous();
});

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => play());
  ms.setActionHandler('pause', () => els.audio.pause());
  ms.setActionHandler('previoustrack', previous);
  ms.setActionHandler('nexttrack', () => next());
  try {
    ms.setActionHandler('seekto', (d) => { els.audio.currentTime = d.seekTime; });
  } catch { /* unsupported */ }
}

/* ---------- Boot ---------- */

(async function init() {
  renderModes();
  renderPlayState();
  try {
    state.tracks = (await allTracks()).sort((a, b) => a.added - b.added);
  } catch (e) {
    console.error(e);
    toast('Bibliothèque indisponible (navigation privée ?)');
  }
  renderList();
  if (settings.lastId && state.tracks.some((t) => t.id === settings.lastId)) {
    if (prefs.resume && settings.lastTime > 0) {
      state.pendingTime = settings.lastTime;
      els.audio.addEventListener('loadedmetadata', () => {
        if (state.pendingTime < els.audio.duration - 1) els.audio.currentTime = state.pendingTime;
        state.pendingTime = null;
      }, { once: true });
    }
    load(settings.lastId);
  } else renderNowPlaying();

  const start = location.hash.slice(1);
  if (['stats', 'settings'].includes(start)) show(start);

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
