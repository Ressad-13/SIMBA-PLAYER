// Couche commune « données audio » + boucle d'animation partagée.
//
// Tous les effets visuels (scène, spectre, brume, pochette, égaliseur visuel) lisent les mêmes
// valeurs, calculées une seule fois par image à partir de l'AnalyserNode du moteur SIMBA :
//   - spectre (getByteFrequencyData) et forme d'onde (getByteTimeDomainData) ;
//   - niveaux lissés des basses / médiums / aigus, énergie, niveau RMS en dB ;
//   - détection de beat par flux spectral sur les basses, avec seuil adaptatif ;
//   - niveaux mesurés autour des 9 fréquences de l'égaliseur.
// Quand l'analyse est impossible (moteur inactif ou suspendu, lecteur natif en arrière-plan),
// `live` vaut false et les valeurs retombent doucement vers zéro : aucun effet ne simule
// une réaction à la musique.

import { FREQS } from './audio.js';

/* ---------- Boucle d'animation unique ---------- */

export class FrameLoop {
  constructor() {
    this.subs = new Set();
    this.raf = 0;
    this.last = 0;
    this.lowPower = false;     // 30 i/s
    this.tick = this.tick.bind(this);
    document.addEventListener('visibilitychange', () => (document.hidden ? this.halt() : this.kick()));
  }

  add(fn) { this.subs.add(fn); this.kick(); return () => this.remove(fn); }
  remove(fn) { this.subs.delete(fn); if (!this.subs.size) this.halt(); }

  kick() {
    if (this.raf || !this.subs.size || document.hidden) return;
    this.last = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  halt() { cancelAnimationFrame(this.raf); this.raf = 0; }

  tick(now) {
    this.raf = requestAnimationFrame(this.tick);
    const min = this.lowPower ? 32 : 0;
    if (this.last && now - this.last < min) return;
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    for (const fn of this.subs) {
      try { fn(now / 1000, dt); } catch (e) { console.warn('Effet visuel', e); }
    }
  }
}

/* ---------- Analyse audio partagée ---------- */

export class AudioFeatures {
  /**
   * @param {{ engine: import('./audio.js').Engine, isPlaying: () => boolean, isNative: () => boolean }} src
   */
  constructor(src) {
    this.src = src;
    this.frame = -1;
    this.live = false;
    this.bass = 0; this.mid = 0; this.treble = 0;
    this.energy = 0; this.rms = 0; this.db = -90;
    this.beat = false; this.beatPulse = 0; this.lastBeat = 0;
    this.bands = new Float32Array(FREQS.length);
    this.fluxHist = new Float32Array(43);
    this.fluxPos = 0;
    this.prevLow = 0;
    this.freq = null; this.time = null;
  }

  /** À appeler à chaque image (plusieurs appels dans la même image ne recalculent pas). */
  update(t, dt = 1 / 60) {
    const f = Math.round(t * 1000);
    if (f === this.frame) return this;
    this.frame = f;
    const { engine } = this.src;
    const a = engine.analyser;
    this.live = !!(engine.active && a && engine.ctx.state === 'running' && this.src.isPlaying() && !this.src.isNative());
    this.beat = false;
    const k = 1 - Math.exp(-dt * 14);          // lissage dépendant du temps réel
    const fall = 1 - Math.exp(-dt * 3.5);

    if (!this.live) {
      // Retour progressif au calme
      this.bass += (0 - this.bass) * fall; this.mid += (0 - this.mid) * fall; this.treble += (0 - this.treble) * fall;
      this.energy += (0 - this.energy) * fall; this.rms += (0 - this.rms) * fall;
      this.db += (-90 - this.db) * fall;
      this.beatPulse *= Math.exp(-dt * 6);
      for (let i = 0; i < this.bands.length; i++) this.bands[i] += (0 - this.bands[i]) * fall;
      if (this.freq) this.freq.fill(0);
      if (this.time) this.time.fill(128);
      return this;
    }

    if (!this.freq || this.freq.length !== a.frequencyBinCount) {
      this.freq = new Uint8Array(a.frequencyBinCount);
      this.time = new Uint8Array(a.fftSize);
    }
    a.getByteFrequencyData(this.freq);
    a.getByteTimeDomainData(this.time);
    const hz = engine.ctx.sampleRate / 2 / this.freq.length;
    const avg = (lo, hi) => {
      const a0 = Math.max(1, Math.floor(lo / hz)), a1 = Math.min(this.freq.length - 1, Math.ceil(hi / hz));
      let s = 0;
      for (let i = a0; i <= a1; i++) s += this.freq[i];
      return s / ((a1 - a0 + 1) * 255);
    };
    const bass = avg(20, 160), mid = avg(250, 2000), treble = avg(4000, 14000);
    this.bass += (bass - this.bass) * k;
    this.mid += (mid - this.mid) * k;
    this.treble += (treble - this.treble) * k;
    this.energy += ((bass * 0.5 + mid * 0.35 + treble * 0.15) - this.energy) * k;

    // Niveau RMS (forme d'onde)
    let sq = 0;
    for (let i = 0; i < this.time.length; i++) { const v = (this.time[i] - 128) / 128; sq += v * v; }
    const rms = Math.sqrt(sq / this.time.length);
    this.rms += (rms - this.rms) * k;
    this.db = this.rms > 0.0001 ? 20 * Math.log10(this.rms) : -90;

    // Niveaux mesurés aux fréquences de l'égaliseur (± 1/3 d'octave)
    FREQS.forEach((fc, i) => {
      const v = avg(fc / 1.26, fc * 1.26);
      this.bands[i] += (v - this.bands[i]) * (v > this.bands[i] ? 0.5 : fall);
    });

    // Détection de beat : flux spectral des basses au-dessus d'un seuil adaptatif
    const low = avg(30, 140);
    const flux = Math.max(0, low - this.prevLow);
    this.prevLow = low;
    const h = this.fluxHist;
    let mean = 0;
    for (let i = 0; i < h.length; i++) mean += h[i];
    mean /= h.length;
    let sd = 0;
    for (let i = 0; i < h.length; i++) sd += (h[i] - mean) ** 2;
    sd = Math.sqrt(sd / h.length);
    h[this.fluxPos] = flux;
    this.fluxPos = (this.fluxPos + 1) % h.length;
    if (flux > mean + 1.6 * sd && flux > 0.025 && low > 0.25 && t - this.lastBeat > 0.28) {
      this.beat = true;
      this.lastBeat = t;
      this.beatPulse = 1;
    } else {
      this.beatPulse *= Math.exp(-dt * 6);
    }
    return this;
  }

  /** Spectre en échelle logarithmique sur `n` points (0–1). */
  spectrum(n, out = new Float32Array(n), minHz = 30, maxHz = 16000) {
    if (!this.freq) { out.fill(0); return out; }
    const hz = this.src.engine.ctx.sampleRate / 2 / this.freq.length;
    for (let i = 0; i < n; i++) {
      const f0 = minHz * (maxHz / minHz) ** (i / n), f1 = minHz * (maxHz / minHz) ** ((i + 1) / n);
      const a0 = Math.max(1, Math.floor(f0 / hz)), a1 = Math.max(a0, Math.min(this.freq.length - 1, Math.floor(f1 / hz)));
      let m = 0;
      for (let b = a0; b <= a1; b++) if (this.freq[b] > m) m = this.freq[b];
      // Légère compensation : les aigus ont naturellement moins d'énergie
      out[i] = Math.min(1, (m / 255) ** 1.25 * (1 + (i / n) * 0.6));
    }
    return out;
  }
}
