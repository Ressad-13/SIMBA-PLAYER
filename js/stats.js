// Statistiques d'écoute : enregistrement local (localStorage) + rendu de l'écran.
// Format : { days: { 'AAAA-MM-JJ': { [trackId]: { s: secondes, p: écoutes, t: titre, a: artiste } } } }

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

export function flush() {
  if (!dirty) return;
  try { localStorage.setItem(KEY, JSON.stringify(data)); dirty = false; } catch { /* stockage plein */ }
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
      entry(track).s += delta;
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

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const DAYS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];

function buckets(period, offset = 0) {
  const out = [];
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  if (period === '12m') {
    for (let i = 11 + offset * 12; i >= offset * 12; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const prefix = d.toLocaleDateString('sv').slice(0, 7);
      out.push({
        match: (k) => k.startsWith(prefix),
        short: MONTHS[d.getMonth()][0].toUpperCase(),
        long: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
      });
    }
  } else {
    const n = period === '30j' ? 30 : 7;
    for (let i = n - 1 + offset * n; i >= offset * n; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = dayKey(d);
      out.push({
        match: (k) => k === key,
        short: n === 7 ? DAYS[d.getDay()][0].toUpperCase() : String(d.getDate()),
        long: `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`,
      });
    }
  }
  return out;
}

function aggregate(period, offset = 0) {
  const bs = buckets(period, offset).map((b) => ({ ...b, s: 0 }));
  const tracks = new Map();
  let total = 0, plays = 0, activeDays = 0;
  for (const [key, day] of Object.entries(data.days)) {
    const b = bs.find((x) => x.match(key));
    if (!b) continue;
    let daySec = 0;
    for (const [id, e] of Object.entries(day)) {
      b.s += e.s;
      daySec += e.s;
      total += e.s;
      plays += e.p;
      const agg = tracks.get(id) || { id, t: e.t, a: e.a, s: 0, p: 0 };
      agg.s += e.s; agg.p += e.p; agg.t = e.t; agg.a = e.a;
      tracks.set(id, agg);
    }
    if (daySec >= 1) activeDays++;
  }
  const artists = new Map();
  for (const t of tracks.values()) {
    const a = artists.get(t.a) || { a: t.a, s: 0, p: 0 };
    a.s += t.s; a.p += t.p;
    artists.set(t.a, a);
  }
  return {
    buckets: bs, total, plays, activeDays,
    distinct: [...tracks.values()].filter((t) => t.s >= 1).length,
    topTracks: [...tracks.values()].filter((t) => t.s >= 1).sort((x, y) => y.s - x.s).slice(0, 5),
    topArtists: [...artists.values()].filter((a) => a.s >= 1).sort((x, y) => y.s - x.s).slice(0, 5),
  };
}

/* ---------- Rendu ---------- */

export function formatDuration(sec) {
  sec = Math.round(sec);
  if (sec < 60) return `${sec} s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`;
}

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initial = (s = '') => (s.match(/[\p{L}\p{N}]/u)?.[0] || '♪').toUpperCase();
const PERIOD_LABEL = { '7j': '7 derniers jours', '30j': '30 derniers jours', '12m': '12 derniers mois' };

export class StatsView {
  constructor(root) {
    this.root = root;
    this.period = '7j';
    root.addEventListener('click', (e) => {
      const p = e.target.closest('[data-period]');
      if (p) { this.period = p.dataset.period; this.render(); }
    });
  }

  render() {
    flush();
    data = load(); // relit le stockage (autre onglet, effacement…)
    const cur = aggregate(this.period);
    const prev = aggregate(this.period, 1);
    const change = prev.total >= 60 ? Math.round(((cur.total - prev.total) / prev.total) * 100) : null;
    const nDays = this.period === '7j' ? 7 : this.period === '30j' ? 30 : 365;
    const max = Math.max(...cur.buckets.map((b) => b.s), 1);
    const labelEvery = this.period === '30j' ? 5 : 1;

    const trendHtml = change == null ? `<span class="trend flat">${PERIOD_LABEL[this.period]}</span>`
      : `<span class="trend ${change >= 0 ? 'up' : 'down'}">${change >= 0 ? '↑' : '↓'} ${change >= 0 ? '+' : ''}${change}% <em>vs période précédente</em></span>`;

    const rankList = (items, kind) => items.length ? items.map((x, i) => {
      const name = kind === 'artist' ? x.a : x.t;
      const sub = kind === 'artist' ? `${x.p} écoute${x.p > 1 ? 's' : ''}` : `${esc(x.a)} · ${x.p} écoute${x.p > 1 ? 's' : ''}`;
      return `
        <li class="rank-row">
          <span class="rank-n">${i + 1}</span>
          <span class="rank-art${kind === 'artist' ? ' round' : ''}">${esc(initial(name))}</span>
          <span class="rank-meta"><strong>${esc(name)}</strong><span>${kind === 'artist' ? sub : sub}</span>
            <i class="rank-bar" style="--w:${(x.s / items[0].s) * 100}%"></i></span>
          <span class="rank-time">${formatDuration(x.s)}</span>
        </li>`;
    }).join('') : '<li class="rank-empty">Rien pour cette période</li>';

    this.root.innerHTML = `
      <div class="view-head">
        <p class="eyebrow">TON ACTIVITÉ</p>
        <h2>Mes statistiques</h2>
      </div>

      <div class="segmented" role="tablist">
        ${['7j', '30j', '12m'].map((p) => `<button role="tab" aria-selected="${p === this.period}" class="${p === this.period ? 'on' : ''}" data-period="${p}">${p}</button>`).join('')}
      </div>

      <section class="glass stat-hero">
        <p class="stat-label">Temps d'écoute</p>
        <p class="stat-big">${formatDuration(cur.total)}</p>
        ${trendHtml}

        <div class="chart" aria-label="Temps d'écoute par ${this.period === '12m' ? 'mois' : 'jour'}">
          <p class="chart-readout" aria-live="polite"><span>${PERIOD_LABEL[this.period]}</span><b>${formatDuration(cur.total)}</b></p>
          <div class="chart-plot">
            <span class="chart-max">${formatDuration(max)}</span>
            <div class="bars bars-${cur.buckets.length}">
              ${cur.buckets.map((b, i) => `
                <button class="bar-col" data-long="${esc(b.long)}" data-val="${formatDuration(b.s)}"
                  aria-label="${esc(b.long)} : ${formatDuration(b.s)}">
                  <span class="bar" style="height:${b.s ? Math.max((b.s / max) * 100, 3) : 0}%"></span>
                </button>`).join('')}
            </div>
          </div>
          <div class="bar-labels bars-${cur.buckets.length}">
            ${cur.buckets.map((b, i) => `<span>${i % labelEvery === 0 || i === cur.buckets.length - 1 ? esc(b.short) : ''}</span>`).join('')}
          </div>
        </div>
      </section>

      <div class="tiles">
        <div class="glass tile"><b>${cur.plays}</b><span>écoutes</span></div>
        <div class="glass tile"><b>${cur.distinct}</b><span>titres différents</span></div>
        <div class="glass tile"><b>${formatDuration(cur.total / nDays)}</b><span>par jour en moyenne</span></div>
      </div>

      ${cur.total < 1 ? `
        <div class="empty stats-empty">
          <div class="empty-icon">▮▮▮</div>
          <h3>Pas encore de statistiques</h3>
          <p>Écoute ta musique : ton temps d'écoute, tes artistes et tes titres préférés apparaîtront ici.</p>
        </div>` : `
        <h3 class="list-title">Top artistes</h3>
        <ol class="glass rank">${rankList(cur.topArtists, 'artist')}</ol>
        <h3 class="list-title">Top titres</h3>
        <ol class="glass rank">${rankList(cur.topTracks, 'track')}</ol>`}
    `;

    // Survol / toucher d'une barre : la valeur s'affiche dans la ligne de lecture.
    const readout = this.root.querySelector('.chart-readout');
    const reset = () => { readout.innerHTML = `<span>${PERIOD_LABEL[this.period]}</span><b>${formatDuration(cur.total)}</b>`; };
    const show = (col) => {
      this.root.querySelectorAll('.bar-col.hover').forEach((c) => c.classList.remove('hover'));
      col.classList.add('hover');
      readout.innerHTML = `<span>${col.dataset.long}</span><b>${col.dataset.val}</b>`;
    };
    this.root.querySelectorAll('.bar-col').forEach((col) => {
      col.addEventListener('pointerenter', () => show(col));
      col.addEventListener('focus', () => show(col));
      col.addEventListener('click', () => show(col));
    });
    this.root.querySelector('.chart-plot').addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') { this.root.querySelectorAll('.bar-col.hover').forEach((c) => c.classList.remove('hover')); reset(); }
    });
  }
}
