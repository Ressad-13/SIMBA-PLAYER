// Moteur audio (Web Audio API) + réglages sonores persistants.

export const FREQS = [32, 64, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const FREQ_LABELS = ['32', '64', '250', '500', '1k', '2k', '4k', '8k', '16k'];

export const PRESETS = {
  flat: { name: 'Neutre', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0] },
  hiphop: { name: 'Hip-Hop', bands: [6, 5, 1.5, -1, -0.5, 1, 2, 1.5, 2.5] },
  pop: { name: 'Pop', bands: [-1, 0.5, 2, 3, 2, 0.5, 1, 1.5, 2] },
  rock: { name: 'Rock', bands: [4.5, 3.5, -1, -2, -0.5, 1.5, 3, 3.5, 4] },
  electro: { name: 'Électro', bands: [5.5, 4.5, 1, -0.5, -1, 1, 2, 3.5, 4.5] },
  jazz: { name: 'Jazz', bands: [3, 2, 1, 2, -1, -1, 0, 1.5, 3] },
  classique: { name: 'Classique', bands: [3, 2, 0, 0, 0, 0, -1, 2, 3] },
  acoustique: { name: 'Acoustique', bands: [2, 1.5, 1, 2, 1, 1.5, 2.5, 2, 1.5] },
  vocal: { name: 'Voix', bands: [-2, -1.5, 0, 2, 3.5, 4, 3, 1, 0] },
  bassboost: { name: 'Bass Boost', bands: [8, 6.5, 3, 0.5, 0, 0, 0, 0, 0] },
};

const KEY = 'simba:sound';
const DEFAULTS = {
  mode: 'auto',              // auto | manual | pure
  profile: 'flat',           // clé de PRESETS ou 'custom'
  bands: [...PRESETS.flat.bands],
  bass: 0, treble: 0, balance: 0,
  chips: { bassBoost: false, vocal: false, dynamic: false },
  crossfade: true, replaygain: true, normalize: false,
  eqOn: true,                // interrupteur avant / après
  custom: [],                // profils enregistrés : { id, name, bands, bass, treble }
};

export const sound = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s) return { ...DEFAULTS, ...s, chips: { ...DEFAULTS.chips, ...s.chips }, bands: s.bands?.length === 9 ? s.bands : [...DEFAULTS.bands], custom: Array.isArray(s.custom) ? s.custom : [] };
  } catch { /* ignore */ }
  return structuredClone(DEFAULTS);
})();

export function saveSound() {
  try { localStorage.setItem(KEY, JSON.stringify(sound)); } catch { /* ignore */ }
}
export function resetSound() {
  const custom = sound.custom; // les profils enregistrés sont conservés
  Object.assign(sound, structuredClone(DEFAULTS), { custom });
  saveSound();
}

const dbToGain = (db) => 10 ** (db / 20);

export class Engine {
  constructor(audio) {
    this.audio = audio;
    this.ctx = null;
    this.enabled = true;
    this.trackGain = 0; // ReplayGain du titre en cours (dB)
  }

  get active() { return !!this.ctx; }

  /** Crée le graphe audio (à appeler pendant un geste utilisateur). */
  ensure() {
    if (this.ctx || !this.enabled) return !!this.ctx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    try {
      const ctx = new Ctx();
      const src = ctx.createMediaElementSource(this.audio);
      this.pre = ctx.createGain();
      this.bands = FREQS.map((f, i) => {
        const b = ctx.createBiquadFilter();
        b.type = i === 0 ? 'lowshelf' : i === FREQS.length - 1 ? 'highshelf' : 'peaking';
        b.frequency.value = f;
        b.Q.value = 1.1;
        return b;
      });
      this.bassF = Object.assign(ctx.createBiquadFilter(), { type: 'lowshelf' });
      this.bassF.frequency.value = 110;
      this.trebleF = Object.assign(ctx.createBiquadFilter(), { type: 'highshelf' });
      this.trebleF.frequency.value = 7000;
      this.boostF = Object.assign(ctx.createBiquadFilter(), { type: 'lowshelf' });
      this.boostF.frequency.value = 80;
      this.vocalF = Object.assign(ctx.createBiquadFilter(), { type: 'peaking' });
      this.vocalF.frequency.value = 2800; this.vocalF.Q.value = 0.9;
      this.comp = ctx.createDynamicsCompressor();
      this.makeup = ctx.createGain();
      this.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      this.fade = ctx.createGain();
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.78;

      const chain = [src, this.pre, ...this.bands, this.bassF, this.trebleF, this.boostF, this.vocalF, this.comp, this.makeup, this.pan, this.fade, this.analyser].filter(Boolean);
      chain.reduce((a, b) => (a.connect(b), b));
      this.analyser.connect(ctx.destination);
      this.ctx = ctx;
      ctx.onstatechange = () => this.onState?.(ctx.state);
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.apply();
      return true;
    } catch (e) {
      console.warn('Traitement audio indisponible', e);
      this.ctx = null;
      return false;
    }
  }

  resume() { if (this.ctx?.state === 'suspended') this.ctx.resume(); }

  set(param, value, t = 0.04) {
    if (!this.ctx) return;
    param.setTargetAtTime(value, this.ctx.currentTime, t);
  }

  /** Applique l'état `sound` au graphe. */
  apply() {
    if (!this.ctx) return;
    const pure = sound.mode === 'pure';
    const eq = !pure && sound.eqOn !== false;
    this.bands.forEach((b, i) => this.set(b.gain, eq ? sound.bands[i] : 0));
    this.set(this.bassF.gain, eq ? sound.bass : 0);
    this.set(this.trebleF.gain, eq ? sound.treble : 0);
    this.set(this.boostF.gain, !pure && sound.chips.bassBoost ? 6 : 0);
    this.set(this.vocalF.gain, !pure && sound.chips.vocal ? 4.5 : 0);
    if (this.pan) this.set(this.pan.pan, sound.balance);

    const dyn = !pure && sound.chips.dynamic;
    const norm = !pure && sound.normalize;
    const c = this.comp;
    if (dyn || norm) {
      this.set(c.threshold, dyn ? -30 : -22); this.set(c.ratio, dyn ? 6 : 3);
      this.set(c.knee, 24); c.attack.value = 0.005; c.release.value = 0.2;
      this.set(this.makeup.gain, dbToGain(dyn ? 7 : 4.5));
    } else {
      this.set(c.threshold, 0); this.set(c.ratio, 1);
      this.set(this.makeup.gain, 1);
    }
    // Marge pour éviter la saturation quand on booste
    const boost = (eq ? Math.max(0, ...sound.bands, sound.bass, sound.treble) : 0) + (!pure && sound.chips.bassBoost ? 3 : 0);
    const rg = !pure && sound.replaygain ? this.trackGain : 0;
    this.set(this.pre.gain, dbToGain(Math.min(rg, 6) - boost * 0.5));
  }

  setTrackGain(db) {
    this.trackGain = Number.isFinite(db) ? db : 0;
    this.apply();
  }

  fadeTo(v, sec) {
    if (!this.ctx) return;
    const g = this.fade.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(v, now + sec);
  }

  /** Spectre (0–255) ou null si le graphe n'est pas actif. */
  spectrum() {
    if (!this.ctx) return null;
    this.analyser.getByteFrequencyData(this.freqData);
    return this.freqData;
  }
}
