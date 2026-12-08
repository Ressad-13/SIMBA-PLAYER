// SIMBA PLAYER — SIMBA LAB
// Smart Playlists, Music DNA, Live Visuals et ambiance.
// Ce module complète le lecteur existant : il ne remplace pas son moteur audio.

import { esc } from './util.js';
import { I } from './icons.js';
import { flush as flushStats } from './stats.js';

const MOODS = {
  energy: {
    label: 'Énergie',
    words: ['sport', 'energy', 'energetic', 'dance', 'electro', 'rock', 'rap', 'drill', 'techno', 'gym'],
    genres: ['electro', 'rock', 'rap', 'hip-hop', 'dance', 'techno', 'drill'],
  },
  chill: {
    label: 'Détente',
    words: ['chill', 'calm', 'relax', 'acoustic', 'ambient', 'slow', 'soft', 'lounge'],
    genres: ['ambient', 'acoustic', 'jazz', 'chill', 'soul'],
  },
  love: {
    label: 'Romantique',
    words: ['love', 'lover', 'romantic', 'heart', 'amour', 'romance', 'slow jam'],
    genres: ['rnb', 'r&b', 'soul', 'slow'],
  },
  focus: {
    label: 'Concentration',
    words: ['focus', 'instrumental', 'piano', 'classical', 'study', 'deep'],
    genres: ['classical', 'instrumental', 'ambient', 'piano'],
  },
  party: {
    label: 'Festif',
    words: ['party', 'club', 'afro', 'dance', 'reggaeton', 'house', 'summer'],
    genres: ['afro', 'reggaeton', 'house', 'dance', 'pop'],
  },
};

const textOf = (t) => [
  t.title, t.artist, t.album, t.genre, t.genreName, t.comment,
  ...(Array.isArray(t.genres) ? t.genres : []),
].filter(Boolean).join(' ').toLowerCase();

const safeRead = (key, fallback) => {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
};

export class ExperienceView {
  /**
   * @param {HTMLElement} root
   * @param {{ getTracks: () => any[], close: () => void, toast: (m: string) => void,
   *           playFrom: (ids: string[], start?: string) => void, getSpectrum: () => Uint8Array|null,
   *           isLive: () => boolean, nextTheme: () => string }} api
   */
  constructor(root, api) {
    this.root = root;
    this.api = api;
    this.activeTab = 'discover';
    this.visualMode = 'circle';
    this.running = false;
    this.frame = 0;
    this.lastFrame = 0;
    this.onClick = this.onClick.bind(this);
    this.draw = this.draw.bind(this);

    root.addEventListener('click', this.onClick);
  }

  show() {
    this.render();
    this.start();
  }

  hide() {
    this.stop();
  }

  tracks() {
    return (this.api.getTracks?.() || []).filter((t) => t && t.id);
  }

  onClick(event) {
    if (event.target.closest('[data-exp-back]')) { this.api.close?.(); return; }

    const tab = event.target.closest('[data-exp-tab]');
    if (tab) {
      this.activeTab = tab.dataset.expTab;
      this.render();
      return;
    }

    const mood = event.target.closest('[data-mood]');
    if (mood) {
      this.playMood(mood.dataset.mood);
      return;
    }

    const action = event.target.closest('[data-exp-action]');
    if (!action) return;

    const name = action.dataset.expAction;

    if (name === 'mix') this.playSmartMix();
    if (name === 'visual') {
      this.visualMode = this.visualMode === 'circle' ? 'wave' : 'circle';
      this.render();
      this.start();
    }
    if (name === 'theme') this.toggleTheme();
  }

  render() {
    const tracks = this.tracks();

    this.root.innerHTML = `
      <header class="bar-head">
        <button class="circle-btn" data-exp-back aria-label="Retour">${I.back}</button>
        <h1>SIMBA Lab</h1>
        <span class="head-spacer"></span>
      </header>

      <div class="sl-hero">
        <div class="sl-orbit sl-orbit-a"></div>
        <div class="sl-orbit sl-orbit-b"></div>
        <span class="sl-eyebrow">SIMBA SOUND INTELLIGENCE</span>
        <h2>Your music.<br><span>Your universe.</span></h2>
        <p>${tracks.length} titre${tracks.length > 1 ? 's' : ''} dans ta bibliothèque</p>
      </div>

      <nav class="sl-tabs">
        <button data-exp-tab="discover" class="${this.activeTab === 'discover' ? 'on' : ''}">Découvrir</button>
        <button data-exp-tab="dna" class="${this.activeTab === 'dna' ? 'on' : ''}">Music DNA</button>
        <button data-exp-tab="visuals" class="${this.activeTab === 'visuals' ? 'on' : ''}">Visuals</button>
      </nav>

      <div class="sl-content">
        ${this.activeTab === 'discover' ? this.discoverHTML(tracks) : ''}
        ${this.activeTab === 'dna' ? this.dnaHTML(tracks) : ''}
        ${this.activeTab === 'visuals' ? this.visualHTML() : ''}
      </div>
    `;

    if (this.activeTab === 'visuals') this.start();
    else this.stop();
  }

  discoverHTML(tracks) {
    if (!tracks.length) {
      return `
        <div class="sl-empty">
          <h3>Ta bibliothèque attend sa première playlist.</h3>
          <p>Importe des morceaux pour activer les recommandations SIMBA.</p>
        </div>`;
    }

    return `
      <section class="sl-section">
        <div class="sl-section-head">
          <div><small>SMART PLAYLISTS</small><h3>Choisis ton ambiance</h3></div>
        </div>
        <div class="sl-moods">
          ${Object.entries(MOODS).map(([key, mood]) => `
            <button class="sl-mood sl-mood-${key}" data-mood="${key}">
              <span>${mood.label}</span>
              <small>Créer une sélection</small>
              <b>↗</b>
            </button>
          `).join('')}
        </div>
      </section>

      <section class="sl-feature">
        <div>
          <small>PERSONAL MIX</small>
          <h3>SIMBA Smart Mix</h3>
          <p>Une sélection construite depuis tes favoris et tes habitudes d'écoute.</p>
          <button class="sl-primary" data-exp-action="mix">Lancer mon mix <span>→</span></button>
        </div>
        <div class="sl-feature-icon"><img src="icons/logo.svg" alt=""></div>
      </section>

      <p class="sl-note">Les recommandations sont calculées à partir des métadonnées et des statistiques locales disponibles.</p>
    `;
  }

  dnaHTML(tracks) {
    flushStats(); // secondes d'écoute en mémoire enregistrées avant lecture
    const stats = safeRead('simba:stats', { days: {} });
    const listening = new Map();

    for (const day of Object.values(stats.days || {})) {
      for (const [id, entry] of Object.entries(day || {})) {
        const old = listening.get(id) || { seconds: 0, plays: 0 };
        old.seconds += Number(entry.s) || 0;
        old.plays += Number(entry.p) || 0;
        listening.set(id, old);
      }
    }

    const genres = new Map();
    const artists = new Map();

    for (const track of tracks) {
      const genre = track.genre || track.genreName || 'Non classé';
      genres.set(genre, (genres.get(genre) || 0) + 1);
      if (track.artist) artists.set(track.artist, (artists.get(track.artist) || 0) + 1);
    }

    const topGenres = [...genres.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const topArtists = [...artists.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const totalSeconds = [...listening.values()].reduce((sum, x) => sum + x.seconds, 0);
    const totalPlays = [...listening.values()].reduce((sum, x) => sum + x.plays, 0);

    return `
      <section class="sl-dna">
        <small>TON IDENTITÉ MUSICALE</small>
        <h2>Music DNA</h2>
        <div class="sl-dna-core"><span>SIMBA</span><strong>DNA</strong></div>
        <div class="sl-metrics">
          <div><strong>${tracks.length}</strong><span>Titres</span></div>
          <div><strong>${totalPlays}</strong><span>Écoutes comptées</span></div>
          <div><strong>${Math.floor(totalSeconds / 3600)}h</strong><span>Temps d'écoute</span></div>
        </div>
      </section>

      <section class="sl-section">
        <small>TES UNIVERS</small><h3>Genres de ta bibliothèque</h3>
        ${topGenres.length ? topGenres.map(([name, count]) => `
          <div class="sl-bar-row">
            <span>${esc(name)}</span>
            <div><i style="width:${Math.max(4, count / tracks.length * 100)}%"></i></div>
            <b>${count}</b>
          </div>
        `).join('') : '<p class="sl-note">Aucun genre renseigné dans les métadonnées.</p>'}
      </section>

      <section class="sl-section">
        <small>ARTISTES</small><h3>Les plus présents</h3>
        ${topArtists.length ? topArtists.map(([name, count], i) => `
          <div class="sl-artist-row"><span>${String(i + 1).padStart(2, '0')}</span><strong>${esc(name)}</strong><small>${count} titre${count > 1 ? 's' : ''}</small></div>
        `).join('') : '<p class="sl-note">Ajoute des morceaux pour construire ton profil.</p>'}
      </section>

      <p class="sl-note">Music DNA décrit ta bibliothèque et les écoutes enregistrées sur cet appareil. Il ne représente pas une analyse psychologique.</p>
    `;
  }

  visualHTML() {
    return `
      <section class="sl-visual-card">
        <small>REAL-TIME AUDIO ANALYSIS</small>
        <h3>Live Visuals</h3>
        <p>Visualisation du signal audio analysé par le moteur SIMBA.</p>
        <canvas class="sl-canvas" id="slCanvas" aria-label="Visualiseur audio"></canvas>
        <div class="sl-visual-actions">
          <button class="sl-primary" data-exp-action="visual">Changer de visualiseur</button>
          <button class="sl-secondary" data-exp-action="theme">Changer l'ambiance</button>
        </div>
        <p class="sl-status" id="slStatus">En attente du signal audio…</p>
      </section>
      <p class="sl-note">L'analyse dépend de l'activation du moteur Web Audio. En lecture native iOS ou lorsque le navigateur bloque l'analyse, le visualiseur ne simule pas de signal.</p>
    `;
  }

  playMood(key) {
    const mood = MOODS[key];
    if (!mood) return;

    const selected = this.tracks().map((track) => {
      const value = textOf(track);
      let score = 0;
      for (const word of mood.words) if (value.includes(word)) score += 2;
      for (const genre of mood.genres) if (value.includes(genre)) score += 3;
      if (track.favorite) score += 1;
      return { track, score };
    }).filter((x) => x.score > 1) // un simple favori ne suffit pas à entrer dans une ambiance
      .sort((a, b) => b.score - a.score)
      .map((x) => x.track.id);

    if (!selected.length) {
      this.api.toast?.(`Pas assez de métadonnées pour créer une playlist ${mood.label}.`);
      return;
    }

    this.api.playFrom(selected, selected[0]);
    this.api.toast?.(`SIMBA ${mood.label} · ${selected.length} titre${selected.length > 1 ? 's' : ''}`);
  }

  playSmartMix() {
    const tracks = this.tracks();
    if (!tracks.length) return;

    flushStats(); // secondes d'écoute en mémoire enregistrées avant lecture
    const stats = safeRead('simba:stats', { days: {} });
    const score = new Map();

    for (const day of Object.values(stats.days || {})) {
      for (const [id, entry] of Object.entries(day || {})) {
        score.set(id, (score.get(id) || 0) + (Number(entry.s) || 0));
      }
    }

    const ranked = tracks.map((track) => ({
      id: track.id,
      score: (score.get(track.id) || 0) + (track.favorite ? 180 : 0) + Math.random() * 30,
    })).sort((a, b) => b.score - a.score).slice(0, 40);

    const ids = ranked.map((x) => x.id);
    this.api.playFrom(ids, ids[0]);
    this.api.toast?.('SIMBA Smart Mix lancé');
  }

  /** Change d'ambiance en passant au thème suivant de l'app (réglage mémorisé). */
  toggleTheme() {
    const name = this.api.nextTheme?.();
    if (name) this.api.toast?.(`Ambiance ${name} activée`);
  }

  start() {
    if (this.running || this.activeTab !== 'visuals') return;
    const canvas = this.root.querySelector('#slCanvas');
    if (!canvas) return;

    this.running = true;
    this.lastFrame = 0;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.frame = requestAnimationFrame(this.draw);
  }

  stop() {
    this.running = false;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  draw(now) {
    if (!this.running || !this.canvas || !this.ctx) return;
    this.frame = requestAnimationFrame(this.draw);
    if (document.hidden) return;

    if (now - this.lastFrame < 33) return;
    this.lastFrame = now;

    const canvas = this.canvas;
    const ctx = this.ctx;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);

    // Le spectre n'est utilisé que si l'analyse est réellement active (lecture + moteur SIMBA)
    const spectrum = this.api.isLive?.() ? this.api.getSpectrum?.() : null;
    const status = this.root.querySelector('#slStatus');

    if (!spectrum) {
      const msg = 'Analyse indisponible : active le traitement audio SIMBA et démarre la lecture.';
      if (status && status.textContent !== msg) status.textContent = msg;
      ctx.fillStyle = 'rgba(170,180,220,.7)';
      ctx.font = `${12 * dpr}px system-ui`;
      ctx.textAlign = 'center';
      ctx.fillText('SIGNAL AUDIO NON DISPONIBLE', w / 2, h / 2);
      return;
    }

    if (status && status.textContent !== 'Analyse audio réelle active') status.textContent = 'Analyse audio réelle active';

    const cx = w / 2;
    const cy = h / 2;
    const base = Math.min(w, h) * 0.20;
    const count = 100;
    const max = Math.min(spectrum.length, 700);

    if (this.visualMode === 'circle') {
      for (let i = 0; i < count; i++) {
        const bin = Math.floor((i / count) * max);
        const value = spectrum[bin] / 255;
        const angle = (i / count) * Math.PI * 2;
        const length = value * Math.min(w, h) * 0.22;
        const x1 = cx + Math.cos(angle) * base;
        const y1 = cy + Math.sin(angle) * base;
        const x2 = cx + Math.cos(angle) * (base + length);
        const y2 = cy + Math.sin(angle) * (base + length);

        const hue = 185 + (i / count) * 105;
        ctx.strokeStyle = `hsla(${hue}, 100%, 68%, .88)`;
        ctx.lineWidth = 2 * dpr;
        ctx.shadowBlur = 9 * dpr;
        ctx.shadowColor = `hsla(${hue}, 100%, 65%, .65)`;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    } else {
      const gap = 3 * dpr;
      const bw = w / count;
      for (let i = 0; i < count; i++) {
        const value = spectrum[Math.floor((i / count) * max)] / 255;
        const bh = Math.max(2 * dpr, value * h * .78);
        const x = i * bw;
        const hue = 185 + (i / count) * 105;
        ctx.fillStyle = `hsla(${hue}, 100%, 65%, .9)`;
        ctx.shadowBlur = 8 * dpr;
        ctx.shadowColor = `hsla(${hue}, 100%, 65%, .5)`;
        ctx.fillRect(x, h - bh, Math.max(1, bw - gap), bh);
      }
    }

    ctx.shadowBlur = 0;
    if (this.visualMode === 'circle') {
      ctx.beginPath();
      ctx.arc(cx, cy, base * .72, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(12,14,35,.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(115,130,255,.45)';
      ctx.lineWidth = dpr;
      ctx.stroke();

      ctx.fillStyle = '#f4f5ff';
      ctx.font = `700 ${10 * dpr}px system-ui`;
      ctx.textAlign = 'center';
      ctx.fillText('SIMBA', cx, cy + 4 * dpr);
    }
  }
}
