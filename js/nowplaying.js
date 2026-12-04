// « Lecture en cours » : teinte d'ambiance, gestes, minuteur de sommeil, vitesse, AirPlay,
// et position de lecture sur l'écran verrouillé.

import { I } from './icons.js';

const SPEEDS = [0.75, 1, 1.25, 1.5];

export class NowPlaying {
  /**
   * @param {object} api { audio, engine, root, art, stage, next, previous, close, sheet, toast, hasTrack, trackMenu, onBadge }
   */
  constructor(api) {
    this.api = api;
    this.sleepAt = null;     // horodatage (ms) ou 'end' (fin du titre)
    this.sleeping = false;
    this.airplay = false;
    this.tintCache = new Map();
    this.lastPos = 0;
    const { audio } = api;

    if ('WebKitPlaybackTargetAvailabilityEvent' in window) {
      audio.addEventListener('webkitplaybacktargetavailabilitychanged', (e) => { this.airplay = e.availability === 'available'; });
    }
    audio.addEventListener('ratechange', () => this.position(true));
    setInterval(() => this.checkSleep(), 1000);
    this.bindGestures();
  }

  /* ---------- Teinte d'ambiance tirée de la pochette ---------- */

  tint(url) {
    if (!url) return;
    const apply = (c) => this.api.root.style.setProperty('--tint', c);
    if (this.tintCache.has(url)) { apply(this.tintCache.get(url)); return; }
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 24;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        // Moyenne pondérée par la saturation : on garde la couleur dominante « vive »
        let r = 0, gr = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const k = ((mx - mn) / 255) ** 2 * (mx / 255) + 0.01;
          r += d[i] * k; gr += d[i + 1] * k; b += d[i + 2] * k; w += k;
        }
        const col = `rgb(${Math.round(r / w)}, ${Math.round(gr / w)}, ${Math.round(b / w)})`;
        this.tintCache.set(url, col);
        apply(col);
      } catch { /* image non lisible */ }
    };
    img.src = url;
  }

  /* ---------- Gestes ---------- */

  bindGestures() {
    const { root, stage, art } = this.api;
    let x0 = 0, y0 = 0, t0 = 0, tracking = false;
    root.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('.seek, button, canvas')) { tracking = false; return; }
      tracking = true;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
    }, { passive: true });
    root.addEventListener('touchend', (e) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - x0, dy = t.clientY - y0;
      const fast = Date.now() - t0 < 600;
      // Glisser vers le bas (en haut de l'écran) : fermer
      if (dy > 110 && Math.abs(dy) > Math.abs(dx) * 1.5 && root.scrollTop <= 0 && fast) { this.api.close(); return; }
      // Glisser horizontalement sur la pochette : titre suivant / précédent
      if (stage.contains(e.target) && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && fast && this.api.hasTrack()) {
        const dir = dx < 0 ? 'left' : 'right';
        art.classList.remove('swipe-left', 'swipe-right');
        void art.offsetWidth;
        art.classList.add(`swipe-${dir}`);
        setTimeout(() => art.classList.remove(`swipe-${dir}`), 420);
        if (dir === 'left') this.api.next(); else this.api.previous();
      }
    }, { passive: true });
  }

  /* ---------- Menu ⋮ ---------- */

  menu() {
    const { audio } = this.api;
    const items = [
      { id: 'sleep', label: 'Minuteur de sommeil', sub: this.sleepLabel() || 'Désactivé', icon: 'moon' },
      { id: 'speed', label: 'Vitesse de lecture', sub: `${String(audio.playbackRate).replace('.', ',')}×`, icon: 'gauge' },
    ];
    if (this.airplay) items.push({ id: 'airplay', label: 'AirPlay', sub: 'Diffuser sur une enceinte ou une TV', icon: 'airplay' });
    if (this.api.hasTrack()) items.push({ id: 'track', label: 'Options du titre', sub: 'Playlist, favori, file d’attente…', icon: 'dots' });
    this.api.sheet({
      title: 'Lecture',
      items,
      onPick: (id) => {
        if (id === 'sleep') this.sleepMenu();
        if (id === 'speed') this.speedMenu();
        if (id === 'airplay') { try { audio.webkitShowPlaybackTargetPicker(); } catch { this.api.toast('AirPlay indisponible'); } }
        if (id === 'track') this.api.trackMenu();
      },
    });
  }

  speedMenu() {
    const { audio } = this.api;
    this.api.sheet({
      title: 'Vitesse de lecture',
      items: SPEEDS.map((s) => ({ id: String(s), label: `${String(s).replace('.', ',')}×${s === 1 ? ' (normale)' : ''}`, active: audio.playbackRate === s })),
      onPick: (v) => {
        audio.playbackRate = Number(v);
        audio.preservesPitch = true; audio.webkitPreservesPitch = true;
        this.api.onBadge();
        this.api.toast(`Vitesse ${v.replace('.', ',')}×`);
      },
    });
  }

  sleepMenu() {
    const opts = [['off', 'Désactivé'], ['15', '15 minutes'], ['30', '30 minutes'], ['45', '45 minutes'], ['60', '1 heure'], ['end', 'Fin du titre en cours']];
    const cur = this.sleepAt == null ? 'off' : this.sleepAt === 'end' ? 'end' : null;
    this.api.sheet({
      title: `Minuteur de sommeil${this.sleepLabel() ? ` · ${this.sleepLabel()}` : ''}`,
      items: opts.map(([id, label]) => ({ id, label, active: id === cur })),
      onPick: (id) => {
        if (id === 'off') this.sleepAt = null;
        else if (id === 'end') this.sleepAt = 'end';
        else this.sleepAt = Date.now() + Number(id) * 60000;
        this.api.onBadge();
        this.api.toast(id === 'off' ? 'Minuteur désactivé' : id === 'end' ? 'Arrêt à la fin du titre' : `Arrêt dans ${opts.find((o) => o[0] === id)[1]}`);
      },
    });
  }

  sleepLabel() {
    if (this.sleepAt == null) return '';
    if (this.sleepAt === 'end') return 'fin du titre';
    const m = Math.max(0, Math.ceil((this.sleepAt - Date.now()) / 60000));
    return `${m} min`;
  }

  checkSleep() {
    if (typeof this.sleepAt === 'number') {
      if (Date.now() >= this.sleepAt) this.stopForSleep(false);
      else if (Math.floor((this.sleepAt - Date.now()) / 1000) % 60 === 0) this.api.onBadge();
    }
  }

  stopForSleep(atEnd) {
    const { audio, engine } = this.api;
    this.sleepAt = null;
    this.api.onBadge();
    if (atEnd) { audio.pause(); return; }
    if (audio.paused) return;
    // Fondu de 5 s puis pause
    if (engine.active) {
      engine.fadeTo(0, 5);
      setTimeout(() => { audio.pause(); engine.fadeTo(1, 0.05); }, 5000);
    } else audio.pause();
    this.api.toast('Minuteur de sommeil : bonne nuit 🌙');
  }

  /** Arrêter avant d'enchaîner si le minuteur vise la fin du titre. */
  get stopAtEnd() { return this.sleepAt === 'end'; }

  badge() {
    const parts = [];
    const rate = this.api.audio.playbackRate;
    if (rate !== 1) parts.push(`${String(rate).replace('.', ',')}×`);
    const s = this.sleepLabel();
    if (s) parts.push(`${I.moonSmall}${this.sleepAt === 'end' ? 'fin' : s}`);
    return parts.length ? ` · ${parts.join(' · ')}` : '';
  }

  /* ---------- Écran verrouillé : barre de progression ---------- */

  position(force) {
    const { audio } = this.api;
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    if (!force && Date.now() - this.lastPos < 4000) return;
    this.lastPos = Date.now();
    const d = audio.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    try {
      navigator.mediaSession.setPositionState({ duration: d, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime, d) });
    } catch { /* ignore */ }
  }
}
