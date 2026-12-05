// Statistiques d'écoute : enregistrement local (localStorage) + rendu de l'écran.
// Format : { days: { 'AAAA-MM-JJ': { [trackId]: { s: secondes, p: écoutes, t: titre, a: artiste, l: dernière écoute (ms) } } } }

const KEY = 'simba:stats';
const PLAY_THRESHOLD = 30; // secondes d'écoute pour compter une « écoute »

let data = load();
let dirty = false;

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && d.days) return d;
  } catch { /* ignore */ }
  return { days: {} };
}

/**
 * Données à jour : les secondes d'écoute encore en mémoire sont d'abord enregistrées, puis relues.
 * (Avant : relecture directe du stockage → jusqu'à 10 s d'écoute perdues à chaque calcul.)
 */
function sync() { flush(); data = load(); }

/** Après une restauration : adopte les statistiques restaurées (rien d'ancien ne sera réécrit par-dessus). */
export function adoptStoredStats() { data = load(); dirty = false; }

export function flush() {
  if (!dirty) return;
  try { localStorage.setItem(KEY, JSON.stringify(data)); dirty = false; } catch { /* stockage plein */ }
}

/** Identifiants des titres les plus écoutés sur `days` jours (pour le mix et la playlist « Plus écoutés »). */
export function topTrackIds(days = 60, limit = 50) {
  sync();
  const since = new Date(); since.setDate(since.getDate() - days);
  const sinceKey = dayKey(since);
  const m = new Map();
  for (const [k, day] of Object.entries(data.days)) {
    if (k < sinceKey) continue;
    for (const [id, e] of Object.entries(day)) m.set(id, (m.get(id) || 0) + e.s);
  }
  return [...m.entries()].filter(([, s]) => s >= 1).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id, s]) => ({ id, s }));
}

/**
 * Titres écoutés récemment, du plus récent au plus ancien (jour, puis heure de la dernière écoute ;
 * les anciennes données sans heure sont rangées par temps d'écoute dans la journée).
 */
export function recentlyPlayedIds(limit = 6, keep = () => true) {
  // Données en mémoire (à jour à la seconde) : pas de relecture du stockage, rien n'est perdu
  const out = [];
  for (const k of Object.keys(data.days).sort().reverse()) {
    const day = Object.entries(data.days[k]).filter(([, e]) => e.s >= 3)
      .sort((a, b) => (b[1].l || 0) - (a[1].l || 0) || b[1].s - a[1].s);
    for (const [id] of day) {
      if (!out.includes(id) && keep(id)) out.push(id);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function clearStats() {
  data = { days: {} };
  dirty = true;
  flush();
}

const dayKey = (d = new Date()) => d.toLocaleDateString('sv'); // AAAA-MM-JJ, heure locale

function entry(track, key = dayKey()) {
  const day = (data.days[key] ||= {});
  const e = (day[track.id] ||= { s: 0, p: 0 });
  e.t = track.title;
  e.a = track.artist;
  return e;
}

/* ---------- Suivi de la lecture ---------- */

export class Tracker {
  constructor() {
    this.last = null;
    this.listened = 0;   // secondes écoutées pour le chargement en cours
    this.counted = false;
    setInterval(flush, 10000);
    addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  }

  newLoad() {
    this.last = null;
    this.listened = 0;
    this.counted = false;
  }

  /** Appelé à chaque timeupdate. */
  tick(track, playing) {
    const now = performance.now();
    if (!track || !playing) { this.last = null; return; }
    if (this.last != null) {
      const delta = Math.min((now - this.last) / 1000, 2); // ignore les sauts (veille, onglet en pause)
      const e = entry(track);
      e.s += delta;
      e.l = Date.now(); // dernière écoute (pour « Écoutés récemment »)
      this.listened += delta;
      dirty = true;
      if (!this.counted && this.listened >= PLAY_THRESHOLD) this.countPlay(track);
    }
    this.last = now;
  }

  /** Titre terminé : compte l'écoute même s'il dure moins de 30 s. */
  ended(track) {
    if (track && !this.counted && this.listened >= 5) this.countPlay(track);
    this.last = null;
  }

  pause() { this.last = null; flush(); }

  countPlay(track) {
    entry(track).p += 1;
    this.counted = true;
    dirty = true;
  }
}

/* ---------- Agrégation ---------- */

function range(period, offset = 0) {
  const keys = new Set();
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const n = period === '7j' ? 7 : period === '30j' ? 30 : 365;
  for (let i = n * offset; i < n * (offset + 1); i++) {
    const d = new Date(today); d.setDate(d.getDate() - i);
    keys.add(dayKey(d));
  }
  return { keys, n };
}

function aggregate(period, offset = 0) {
  const { keys, n } = range(period, offset);
  const tracks = new Map();
  let total = 0, activeDays = 0;
  for (const [key, day] of Object.entries(data.days)) {
    if (!keys.has(key)) continue;
    let daySec = 0;
    for (const [id, e] of Object.entries(day)) {
      daySec += e.s; total += e.s;
      const agg = tracks.get(id) || { id, t: e.t, a: e.a, s: 0, p: 0 };
      agg.s += e.s; agg.p += e.p; agg.t = e.t; agg.a = e.a;
      tracks.set(id, agg);
    }
    if (daySec >= 60) activeDays++;
  }
  const artists = new Map();
  for (const t of tracks.values()) {
    const a = artists.get(t.a) || { a: t.a, s: 0, top: t };
    a.s += t.s;
    if (t.s > a.top.s) a.top = t;
    artists.set(t.a, a);
  }
  return {
    total, activeDays, n,
    topTracks: [...tracks.values()].filter((t) => t.s >= 1).sort((x, y) => y.s - x.s).slice(0, 3),
    topArtists: [...artists.values()].filter((a) => a.s >= 1).sort((x, y) => y.s - x.s).slice(0, 3),
  };
}

/** Données de la rétrospective d'une année. */
export function recapData(year = new Date().getFullYear()) {
  flush();
  sync();
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const tracks = new Map(), months = new Array(12).fill(0), weekdays = new Array(7).fill(0);
  let total = 0, plays = 0, bestDay = null, bestDaySec = 0, activeDays = 0;
  for (const [k, day] of Object.entries(data.days)) {
    if (!k.startsWith(`${year}-`)) continue;
    const d = new Date(`${k}T12:00:00`);
    let daySec = 0;
    for (const [id, e] of Object.entries(day)) {
      daySec += e.s; plays += e.p;
      const a = tracks.get(id) || { id, t: e.t, a: e.a, s: 0, p: 0 };
      a.s += e.s; a.p += e.p; tracks.set(id, a);
    }
    total += daySec;
    months[d.getMonth()] += daySec;
    weekdays[d.getDay()] += daySec;
    if (daySec >= 60) activeDays++;
    if (daySec > bestDaySec) { bestDaySec = daySec; bestDay = d; }
  }
  const artists = new Map();
  for (const t of tracks.values()) {
    const a = artists.get(t.a) || { a: t.a, s: 0, p: 0, top: t };
    a.s += t.s; a.p += t.p; if (t.s > a.top.s) a.top = t;
    artists.set(t.a, a);
  }
  const m = months.indexOf(Math.max(...months));
  const w = weekdays.indexOf(Math.max(...weekdays));
  return {
    year, total, plays, activeDays,
    distinct: [...tracks.values()].filter((t) => t.s >= 30).length,
    artistsCount: [...artists.values()].filter((a) => a.s >= 30).length,
    topTracks: [...tracks.values()].sort((x, y) => y.s - x.s).slice(0, 5),
    topArtists: [...artists.values()].sort((x, y) => y.s - x.s).slice(0, 5),
    bestMonth: total ? MONTHS[m] : null,
    bestWeekday: total ? DAYS[w] : null,
    bestDay: bestDay ? `${bestDay.getDate()} ${MONTHS[bestDay.getMonth()]}` : null,
    bestDaySec,
  };
}

/* ---------- Écran ---------- */

import { esc, fmtDur } from './util.js';
import { I } from './icons.js';

export class StatsView {
  /** @param {HTMLElement} root  @param {{ artFor: (id: string) => string, back: () => void, search: () => void, play: (id: string) => void }} api */
  constructor(root, api) {
    this.root = root;
    this.api = api;
    this.period = '7j';
    root.addEventListener('click', (e) => {
      const p = e.target.closest('[data-period]');
      if (p) { this.period = p.dataset.period; this.render(); return; }
      if (e.target.closest('[data-back]')) api.back();
      if (e.target.closest('[data-search]')) api.search();
      const t = e.target.closest('[data-play]');
      if (t) api.play(t.dataset.play);
      if (e.target.closest('[data-recap]')) api.recap?.();
    });
  }

  render() {
    flush();
    sync();
    const cur = aggregate(this.period);
    const prev = aggregate(this.period, 1);
    const change = prev.total >= 60 ? Math.round(((cur.total - prev.total) / prev.total) * 100) : null;
    const ratio = cur.n ? cur.activeDays / cur.n : 0;
    const R = 38, C = 2 * Math.PI * R;

    const row = (i, img, name, time, round, playId) => `
      <li class="st-row"${playId ? ` data-play="${esc(playId)}" role="button"` : ''}>
        <span class="st-rank">${i + 1}</span>
        <img class="st-img${round ? ' round' : ''}" src="${img}" alt="">
        <span class="st-name">${esc(name)}</span>
        <span class="st-time">${time}</span>
      </li>`;

    this.root.innerHTML = `
      <header class="bar-head">
        <button class="circle-btn" data-back aria-label="Retour">${I.back}</button>
        <h1>Mes Statistiques</h1>
        <button class="circle-btn" data-search aria-label="Rechercher">${I.search}</button>
      </header>

      <div class="seg3" role="tablist">
        ${['7j', '30j', '12m'].map((p) => `<button role="tab" aria-selected="${p === this.period}" class="${p === this.period ? 'on' : ''}" data-period="${p}">${p}</button>`).join('')}
      </div>

      <section class="card st-hero">
        <div>
          <p class="st-label">Temps d'écoute</p>
          <p class="st-big">${fmtDur(cur.total)}</p>
          ${change == null ? '<p class="st-trend flat">Commence à écouter pour suivre ton évolution</p>'
            : `<p class="st-trend ${change >= 0 ? 'up' : 'down'}">${change >= 0 ? '↑' : '↓'} ${change >= 0 ? '+' : ''}${change}%</p>`}
        </div>
        <svg class="st-ring" viewBox="0 0 100 100" role="img" aria-label="${cur.activeDays} jour(s) d'écoute sur ${cur.n}">
          <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" style="stop-color:var(--cyan)"/><stop offset="1" style="stop-color:var(--violet)"/>
          </linearGradient></defs>
          <circle cx="50" cy="50" r="${R}" class="ring-bg"/>
          <circle cx="50" cy="50" r="${R}" class="ring-fg" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - Math.max(ratio, cur.total ? 0.04 : 0))}"/>
        </svg>
      </section>

      <button class="recap-card" data-recap>
        <span class="rc-ic">${I.sparkles}</span>
        <span><strong>Ta rétrospective ${new Date().getFullYear()}</strong><small>Ton année en musique, en quelques écrans</small></span>
        <span class="chev">${I.chevron}</span>
      </button>

      ${timeCapsule(this.api.artFor)}

      <h2 class="st-title">Top Artistes</h2>
      <ol class="card st-list">
        ${cur.topArtists.length ? cur.topArtists.map((a, i) => row(i, this.api.artFor(a.top.id, a.a), a.a, fmtDur(a.s), true)).join('')
          : '<li class="st-empty">Aucune écoute sur cette période</li>'}
      </ol>

      <h2 class="st-title">Top Titres</h2>
      <ol class="card st-list">
        ${cur.topTracks.length ? cur.topTracks.map((t, i) => row(i, this.api.artFor(t.id, t.a), t.t, fmtDur(t.s), false, t.id)).join('')
          : '<li class="st-empty">Aucune écoute sur cette période</li>'}
      </ol>
    `;
  }
}

/** Time Capsule : ce que tu écoutais mois par mois (12 derniers mois avec des écoutes). */
function timeCapsule(artFor) {
  const months = new Map();
  for (const [k, day] of Object.entries(data.days)) {
    const m = k.slice(0, 7);
    if (!months.has(m)) months.set(m, { total: 0, tracks: new Map() });
    const e = months.get(m);
    for (const [id, x] of Object.entries(day)) {
      e.total += x.s;
      const cur = e.tracks.get(id) || { id, s: 0, t: x.t, a: x.a };
      cur.s += x.s; e.tracks.set(id, cur);
    }
  }
  const list = [...months.entries()].filter(([, e]) => e.total >= 60).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12);
  if (!list.length) return '';
  const fmt = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
  return `<h2 class="st-title">Time Capsule</h2>
    <div class="capsule-row">${list.map(([m, e]) => {
      const top = [...e.tracks.values()].sort((a, b) => b.s - a.s)[0];
      return `<div class="capsule" data-play="${esc(top.id)}" role="button">
        <img src="${artFor(top.id, top.a)}" alt="">
        <small>${esc(fmt.format(new Date(`${m}-15`)))}</small>
        <strong>${esc(top.t || 'Titre')}</strong><span>${esc(top.a || '')} · ${fmtDur(e.total)}</span></div>`;
    }).join('')}</div>`;
}

/** Fusion de statistiques (synchronisation) : on garde le maximum par jour et par titre. */
export function mergeStats(other) {
  if (!other?.days) return 0;
  sync();
  let n = 0;
  for (const [k, day] of Object.entries(other.days)) {
    const mine = data.days[k] || (data.days[k] = {});
    for (const [id, e] of Object.entries(day)) {
      const m = mine[id];
      if (!m) { mine[id] = e; n++; } else if (e.s > m.s) { mine[id] = { ...m, s: e.s, p: Math.max(m.p || 0, e.p || 0) }; n++; }
    }
  }
  dirty = true; flush();
  return n;
}
