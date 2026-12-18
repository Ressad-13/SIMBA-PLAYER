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
  // --- Fonctionnalités avancées ---
  xfDur: 6,                  // Smart Crossfade : durée du fondu (s)
  autoGain: false,           // Volume Intelligence : gain automatique d'après l'analyse
  limiter: true,             // anti-saturation en sortie
  paramOn: false,            // égaliseur paramétrique
  param: [
    { on: true, type: 'peaking', f: 60, q: 0.9, g: 0 },
    { on: true, type: 'peaking', f: 250, q: 1, g: 0 },
    { on: true, type: 'peaking', f: 1000, q: 1, g: 0 },
    { on: true, type: 'peaking', f: 4000, q: 1.2, g: 0 },
    { on: true, type: 'highshelf', f: 12000, q: 0.7, g: 0 },
  ],
  paramPresets: [],          // { id, name, param }
  hp: { profile: 'none', amount: 1 },             // Headphone Intelligence
  spatial: { on: false, width: 1.35, crossfeed: 0.3, room: 0.18 }, // Spatial Audio SIMBA
  // SIMBA MASTERING ENGINE (voir mastering.js / master-worklet.js)
  master: {
    on: true, sim: 'auto', profile: 'pure', auto: true, genre: 'auto',  // sim : original | auto | hybrid | manual
    target: -14, ceiling: -1, preserve: true, light: false,
    mods: {},                      // { [module]: { on: true|false|null (auto), amt: 0–2 } }
    custom: { eq: [0, 0, 0, 0] },  // CUSTOM : basses, bas-médiums, présence, aigus (dB)
    hpDevices: [], hpActive: null, // profils d'écoute par appareil
  },
  // SIMBA GENRE IQ (voir genreiq.js)
  giq: {
    mode: 'auto',      // auto | hybrid | manual | original
    manual: null,      // profil choisi en mode MANUEL
    choice: {},        // morceau → profil accepté / choisi
    hybrid: {},        // profil → retouches (bandes, préampli, intensité)
    custom: [],        // profils personnalisés
    dna: { bass: 0, vocal: 0, bright: 0, width: 0, likes: {}, dislikes: {}, fam: {}, examples: [], edits: 0 },
  },
};

/** Profils d'écouteurs : courbes de correction génériques (approximatives, non mesurées sur ton modèle). */
export const HP_PROFILES = {
  none: { name: 'Aucun', curve: [] },
  airpods: { name: 'AirPods (2e/3e gén.)', curve: [['lowshelf', 90, 0.7, 2.5], ['peaking', 3200, 1.2, -1.5], ['highshelf', 9500, 0.7, 1.5]] },
  airpodspro: { name: 'AirPods Pro', curve: [['lowshelf', 80, 0.7, 1], ['peaking', 2600, 1, -1.2], ['highshelf', 10500, 0.7, 1.2]] },
  airpodsmax: { name: 'AirPods Max / casque fermé', curve: [['lowshelf', 100, 0.7, -1], ['peaking', 3500, 1.4, 1.5], ['highshelf', 10000, 0.7, 1.5]] },
  earbuds: { name: 'Écouteurs intra génériques', curve: [['lowshelf', 70, 0.7, 4], ['peaking', 6000, 2, -2.5], ['highshelf', 12000, 0.7, 1]] },
  openback: { name: 'Casque ouvert', curve: [['lowshelf', 60, 0.7, 3.5], ['peaking', 2000, 1, 0.5], ['highshelf', 9000, 0.7, -1]] },
  speaker: { name: 'Haut-parleur de l’iPhone', curve: [['highpass', 160, 0.7, 0], ['peaking', 2500, 1, 1.5], ['highshelf', 8000, 0.7, -1]] },
  car: { name: 'Voiture / enceinte Bluetooth', curve: [['lowshelf', 80, 0.7, -1.5], ['peaking', 1500, 1, 1], ['highshelf', 7000, 0.7, 2]] },
};

export const sound = (() => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s) {
      return {
        ...structuredClone(DEFAULTS), ...s,
        chips: { ...DEFAULTS.chips, ...s.chips },
        bands: s.bands?.length === 9 ? s.bands : [...DEFAULTS.bands],
        custom: Array.isArray(s.custom) ? s.custom : [],
        param: Array.isArray(s.param) && s.param.length === 5 ? s.param : structuredClone(DEFAULTS.param),
        paramPresets: Array.isArray(s.paramPresets) ? s.paramPresets : [],
        hp: { ...DEFAULTS.hp, ...s.hp },
        spatial: { ...DEFAULTS.spatial, ...s.spatial },
        master: { ...structuredClone(DEFAULTS.master), ...s.master, mods: { ...s.master?.mods }, custom: { ...DEFAULTS.master.custom, ...s.master?.custom } },
        giq: { ...structuredClone(DEFAULTS.giq), ...s.giq, dna: { ...structuredClone(DEFAULTS.giq.dna), ...s.giq?.dna } },
      };
    }
  } catch { /* ignore */ }
  return structuredClone(DEFAULTS);
})();

export function saveSound() {
  try { localStorage.setItem(KEY, JSON.stringify(sound)); } catch { /* ignore */ }
}
export function resetSound() {
  // Les profils enregistrés et les réglages avancés (studio audio) sont conservés
  const keep = { custom: sound.custom, paramPresets: sound.paramPresets, xfDur: sound.xfDur, autoGain: sound.autoGain, hp: sound.hp, spatial: sound.spatial, param: sound.param, paramOn: sound.paramOn, limiter: sound.limiter, master: sound.master, giq: sound.giq };
  Object.assign(sound, structuredClone(DEFAULTS), keep);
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
      this.mainGain = ctx.createGain();   // lecteur principal (Smart Crossfade)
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
      // Égaliseur paramétrique (5 filtres réels)
      this.param = sound.param.map(() => ctx.createBiquadFilter());
      // Headphone Intelligence (3 filtres de correction)
      this.hpF = [0, 1, 2].map(() => ctx.createBiquadFilter());
      // Spatial Audio SIMBA : élargissement M/S + crossfeed casque + salle virtuelle
      this.buildSpatial(ctx);
      this.comp = ctx.createDynamicsCompressor();
      this.makeup = ctx.createGain();
      this.limiter = ctx.createDynamicsCompressor();
      this.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      // Point d'insertion du SIMBA MASTERING ENGINE (relié directement tant qu'il n'est pas prêt)
      this.masterIn = ctx.createGain();
      this.masterOut = ctx.createGain();
      this.masterIn.connect(this.masterOut);
      this.fade = ctx.createGain();
      this.duck = ctx.createGain();   // coupe / rétablit le son SIMBA lors des relais avec le lecteur natif
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.78;

      // SIMBA Karaoké : étage d'effacement de la voix, au tout début (neutre tant que le karaoké est fermé)
      this.buildKaraoke(ctx);
      src.connect(this.kIn);
      const chain = [this.kOut, this.mainGain, this.pre, ...this.bands, this.bassF, this.trebleF, this.boostF, this.vocalF,
        ...this.param, ...this.hpF, this.spIn];
      chain.reduce((a, b) => (a.connect(b), b));
      [this.spOut, this.comp, this.makeup, this.limiter, this.pan, this.masterIn].filter(Boolean).reduce((a, b) => (a.connect(b), b));
      [this.masterOut, this.fade, this.duck, this.analyser].reduce((a, b) => (a.connect(b), b));
      // Entrée secondaire du Smart Crossfade (titre suivant), si déjà attachée
      if (this.secondEl) this.attachSecond(this.secondEl, ctx);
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

  resume() { if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {}); }

  /** Relance le moteur et attend qu'il tourne vraiment (iOS met parfois une seconde à le réveiller). */
  async resumeAndWait(timeout = 1500) {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return false;
    if (ctx.state === 'running') return true;
    ctx.resume().catch(() => {});
    const t0 = performance.now();
    while (performance.now() - t0 < timeout) {
      await new Promise((r) => setTimeout(r, 50));
      if (ctx.state === 'running') return true;
    }
    return ctx.state === 'running';
  }

  /** Étage de relais : 0 = son SIMBA coupé (le lecteur natif joue), 1 = son SIMBA audible. */
  duckTo(v, sec = 0) {
    if (!this.ctx || !this.duck) return;
    const g = this.duck.gain, now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    if (sec <= 0) { g.setValueAtTime(v, now); g.value = v; return; }
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(v, now + sec);
  }

  /**
   * Redémarre la sortie du moteur (suspend puis reprise) : iOS rouvre alors la sortie audio
   * sélectionnée par le système (AirPods, haut-parleur…). Court fondu pour éviter un clic.
   */
  async refreshOutput() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return false;
    this.refreshing = true;
    try {
      const g = this.fade.gain, v = g.value || 1;
      g.setTargetAtTime(0, ctx.currentTime, 0.01);
      await new Promise((r) => setTimeout(r, 40));
      await ctx.suspend();
      await ctx.resume();
      g.cancelScheduledValues(ctx.currentTime);
      g.setValueAtTime(0, ctx.currentTime);
      g.linearRampToValueAtTime(v, ctx.currentTime + 0.08);
      return ctx.state === 'running';
    } catch { return false; } finally { setTimeout(() => { this.refreshing = false; }, 100); }
  }

  /** Spatial Audio SIMBA : graphe M/S (largeur), crossfeed casque et salle (réverbération à convolution). */
  buildSpatial(ctx) {
    const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    this.spIn = g(); this.spOut = g();
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    this.spIn.connect(split);
    const mid = g(), side = g(), sideInv = g(-1);
    const mL = g(0.5), mR = g(0.5), sL = g(0.5), sR = g(-0.5);
    split.connect(mL, 0); split.connect(mR, 1); split.connect(sL, 0); split.connect(sR, 1);
    mL.connect(mid); mR.connect(mid); sL.connect(side); sR.connect(side);
    mid.connect(merge, 0, 0); mid.connect(merge, 0, 1);
    side.connect(merge, 0, 0); side.connect(sideInv); sideInv.connect(merge, 0, 1);
    this.spWidth = side;
    // Crossfeed : chaque oreille reçoit un peu de l'autre canal, filtré et retardé (écoute au casque plus naturelle)
    this.spCf = [];
    for (const [from, to] of [[0, 1], [1, 0]]) {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
      const d = ctx.createDelay(0.01); d.delayTime.value = 0.0003;
      const cg = g(0);
      split.connect(lp, from); lp.connect(d); d.connect(cg); cg.connect(merge, 0, to);
      this.spCf.push(cg);
    }
    this.spDry = g(1); this.spWet = g(0);
    merge.connect(this.spDry); this.spDry.connect(this.spOut);
    // Salle virtuelle : réponse impulsionnelle générée (bruit décroissant stéréo, ~1,6 s)
    const conv = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.6 * (i < ctx.sampleRate * 0.012 ? i / (ctx.sampleRate * 0.012) : 1);
    }
    conv.buffer = ir;
    merge.connect(conv); conv.connect(this.spWet); this.spWet.connect(this.spOut);
  }

  /* ---------------- SIMBA Karaoké ---------------- */

  /**
   * Effacement instantané de la voix : la voix principale est presque toujours au centre du mix. On garde la
   * différence gauche − droite (ce qui n'est pas au centre) et on rajoute le centre sous 150 Hz (basse et grosse
   * caisse, qui sont aussi au centre). « kDry » laisse passer le morceau d'origine (voix guide).
   */
  buildKaraoke(ctx) {
    const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    this.kIn = g(); this.kOut = g(); this.kDry = g(1); this.kWet = g(0);
    this.kIn.connect(this.kDry); this.kDry.connect(this.kOut);
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    this.kIn.connect(split);
    const side = g(), sideInv = g(-1), sL = g(0.7), sR = g(-0.7), mid = g(), mL = g(0.5), mR = g(0.5);
    split.connect(sL, 0); split.connect(sR, 1); sL.connect(side); sR.connect(side);
    split.connect(mL, 0); split.connect(mR, 1); mL.connect(mid); mR.connect(mid);
    const lp = [0, 1].map(() => Object.assign(ctx.createBiquadFilter(), { type: 'lowpass' }));
    lp.forEach((f) => { f.frequency.value = 150; f.Q.value = 0.7; });
    mid.connect(lp[0]); lp[0].connect(lp[1]);
    side.connect(merge, 0, 0); side.connect(sideInv); sideInv.connect(merge, 0, 1);
    lp[1].connect(merge, 0, 0); lp[1].connect(merge, 0, 1);
    merge.connect(this.kWet); this.kWet.connect(this.kOut);
  }

  /** remove : effacer la voix en direct ; guide : part du morceau d'origine gardée (0 à 1). */
  setKaraoke({ remove = false, guide = 0, mute = false } = {}) {
    if (!this.ctx || !this.kDry) return;
    // mute : le lecteur ne sert que d'horloge (instru et voix séparées jouées par le moteur)
    this.set(this.kDry.gain, mute ? 0 : remove ? guide : 1, 0.06);
    this.set(this.kWet.gain, mute ? 0 : remove ? 1 - guide : 0, 0.06);
  }

  /**
   * Instru et voix séparées jouées dans le moteur, calées sur le lecteur (qui reste l'horloge et la source pour l'écran
   * verrouillé) : pas de changement de fichier, donc pas d'erreur de format ni de coupure. Le lecteur est rendu muet
   * par l'étage karaoké ; l'égaliseur et le mastering s'appliquent comme d'habitude.
   */
  karaokeStems(instru, vocal) {
    const ctx = this.ctx; if (!ctx) return;
    this.stemsStop();
    if (!this.kStem) {
      this.kStem = { iG: ctx.createGain(), vG: ctx.createGain() };
      this.kStem.iG.connect(this.kOut); this.kStem.vG.connect(this.kOut);
      this.kStem.vG.gain.value = 0;
    }
    this.kStem.instru = instru; this.kStem.vocal = vocal;
  }

  /** Voix originale par-dessus l'instru (0 à 1). */
  stemsVoice(v) { if (this.kStem) this.set(this.kStem.vG.gain, v, 0.05); }

  /** (Re)lance l'instru et la voix à la position du lecteur ; recale si l'écart dépasse 120 ms (saut, reprise). */
  stemsSync(pos, playing) {
    const k = this.kStem, ctx = this.ctx; if (!k?.instru || !ctx) return;
    if (!playing) { this.stemsStop(); return; }
    if (k.src && Math.abs(this.stemsPos() - pos) < 0.12) return; // currentTime du lecteur bouge par à-coups
    this.stemsStop();
    const when = ctx.currentTime + 0.02, at = Math.max(0, pos + 0.02); // le lecteur aura avancé d'autant
    const mk = (buf, g) => { if (!buf || at >= buf.duration) return null; const s = ctx.createBufferSource(); s.buffer = buf; s.connect(g); s.start(when, at); return s; };
    k.src = mk(k.instru, k.iG); k.vsrc = mk(k.vocal, k.vG);
    k.t0 = when; k.off = at;
  }

  stemsPos() { const k = this.kStem; return k?.src ? k.off + (this.ctx.currentTime - k.t0) : 0; }

  stemsStop() {
    const k = this.kStem; if (!k) return;
    for (const s of [k.src, k.vsrc]) { try { s?.stop(); s?.disconnect(); } catch { /* déjà arrêté */ } }
    k.src = k.vsrc = null;
  }

  stemsClear() { this.stemsStop(); if (this.kStem) { this.kStem.instru = this.kStem.vocal = null; } }

  /** Micro (même moteur, pas de 2e contexte) : niveau, écho, retour casque ; branché à l'enregistrement si demandé. */
  async micOn() {
    if (!this.ctx) throw new Error('moteur audio indisponible');
    if (this.mic) return this.mic;
    try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch { /* Safari ancien */ }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const ctx = this.ctx, g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const src = ctx.createMediaStreamSource(stream);
    const hp = Object.assign(ctx.createBiquadFilter(), { type: 'highpass' }); hp.frequency.value = 90;
    const level = g(0.8), out = g(1), echo = g(0.3), fb = g(0.32), monitor = g(0);
    const delay = ctx.createDelay(1); delay.delayTime.value = 0.24;
    const tone = Object.assign(ctx.createBiquadFilter(), { type: 'lowpass' }); tone.frequency.value = 4500;
    src.connect(hp); hp.connect(level); level.connect(out);
    level.connect(delay); delay.connect(tone); tone.connect(fb); fb.connect(delay); tone.connect(echo); echo.connect(out);
    out.connect(monitor); monitor.connect(ctx.destination);
    const analyser = ctx.createAnalyser(); analyser.fftSize = 2048; hp.connect(analyser);
    this.mic = { stream, src, level, echo, monitor, out, analyser };
    return this.mic;
  }

  setMic({ level, echo, monitor } = {}) {
    const m = this.mic; if (!m) return;
    if (level != null) this.set(m.level.gain, level, 0.05);
    if (echo != null) this.set(m.echo.gain, echo * 0.8, 0.05);
    if (monitor != null) this.set(m.monitor.gain, monitor ? 1 : 0, 0.05);
  }

  micOff() {
    const m = this.mic; if (!m) return;
    this.recordStop();
    m.stream.getTracks().forEach((t) => t.stop());
    try { m.src.disconnect(); m.out.disconnect(); m.monitor.disconnect(); } catch { /* déjà débranché */ }
    this.mic = null;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* Safari ancien */ }
  }

  /** Flux à enregistrer : la musique telle qu'on l'entend + la voix du micro (avec son écho). */
  recordStream() {
    const ctx = this.ctx; if (!ctx || !this.mic) return null;
    if (!this.recDest) this.recDest = ctx.createMediaStreamDestination();
    this.analyser.connect(this.recDest); this.mic.out.connect(this.recDest);
    return this.recDest.stream;
  }

  recordStop() {
    if (!this.recDest) return;
    try { this.analyser.disconnect(this.recDest); } catch { /* déjà débranché */ }
    try { this.mic?.out.disconnect(this.recDest); } catch { /* déjà débranché */ }
  }

  /** Attache un 2e élément audio (titre suivant du Smart Crossfade) au même graphe — pas de 2e moteur. */
  attachSecond(el, ctx = this.ctx) {
    this.secondEl = el;
    if (!ctx || this.secondSrc) return;
    try {
      this.secondSrc = ctx.createMediaElementSource(el);
      this.secondGain = ctx.createGain();
      this.secondGain.gain.value = 0;
      this.secondSrc.connect(this.secondGain);
      this.secondGain.connect(this.pre);
    } catch (e) { console.warn('Crossfade : entrée secondaire indisponible', e); this.secondSrc = null; }
  }

  /** Réponse en fréquence réelle (dB) d'une liste de filtres du graphe, aux fréquences données. */
  response(nodes, freqs) {
    const f = new Float32Array(freqs), mag = new Float32Array(f.length), ph = new Float32Array(f.length);
    const total = new Float32Array(f.length).fill(1);
    for (const n of nodes) { n.getFrequencyResponse(f, mag, ph); for (let i = 0; i < f.length; i++) total[i] *= mag[i]; }
    return Array.from(total, (m) => 20 * Math.log10(Math.max(m, 1e-6)));
  }

  set(param, value, t = 0.04) {
    if (!this.ctx) return;
    param.setTargetAtTime(value, this.ctx.currentTime, t);
  }

  /** Applique l'état `sound` au graphe. */
  apply() {
    if (!this.ctx) return;
    const M = sound.master;
    // Profil ORIGINAL : signal strictement non traité (toute la chaîne neutre)
    // (MANUAL : le préréglage peut être enregistré pour le morceau en cours → this.manualProfile, fourni par le lecteur)
    const simOriginal = (M.sim || 'auto') === 'original' || (M.sim === 'manual' && (this.manualProfile?.() ?? M.profile) === 'original');
    const pure = sound.mode === 'pure' || (M.on && simOriginal);
    const mastering = !!this.masterReady && M.on && !simOriginal;
    const eq = !pure && sound.eqOn !== false;
    // SIMBA SOUND STUDIO en AUTO / HYBRID : l'égaliseur posé automatiquement par l'ancien détecteur de genre
    // (mode « auto » de Sound Intelligence) ne s'ajoute plus. Sinon le Studio corrigerait un son déjà modifié,
    // alors qu'il décide d'après le fichier d'origine. Un égaliseur réglé par l'utilisateur (mode manuel) reste appliqué.
    this.legacyAutoEqOff = mastering && ['auto', 'hybrid'].includes(M.sim || 'auto') && sound.mode === 'auto';
    const bandsOn = eq && !this.legacyAutoEqOff;
    this.bands.forEach((b, i) => this.set(b.gain, bandsOn ? sound.bands[i] : 0));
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
    // Égaliseur paramétrique
    this.param.forEach((n, i) => {
      const p = sound.param[i];
      n.type = p.type || 'peaking';
      this.set(n.frequency, p.f); this.set(n.Q, p.q);
      this.set(n.gain, !pure && sound.paramOn && p.on ? p.g : 0);
    });
    // Profil d'écouteurs
    const curve = pure ? [] : (HP_PROFILES[sound.hp.profile]?.curve || []);
    this.hpF.forEach((n, i) => {
      const c = curve[i];
      if (!c) { n.type = 'peaking'; this.set(n.gain, 0); return; }
      n.type = c[0]; this.set(n.frequency, c[1]); this.set(n.Q, c[2]);
      if (c[0] === 'highpass') this.set(n.frequency, 20 + (c[1] - 20) * sound.hp.amount);
      else this.set(n.gain, c[3] * sound.hp.amount);
    });
    // Spatialisation (transparente quand désactivée : largeur 1, sans crossfeed ni salle)
    const sp = !pure && sound.spatial.on ? sound.spatial : { width: 1, crossfeed: 0, room: 0 };
    this.set(this.spWidth.gain, sp.width);
    this.spCf.forEach((g) => this.set(g.gain, sp.crossfeed * 0.45));
    this.set(this.spWet.gain, sp.room * 0.6);
    this.set(this.spDry.gain, 1 - sp.room * 0.25);
    // Limiteur anti-saturation
    const L = this.limiter;
    // Le limiteur True Peak du mastering remplace ce limiteur quand il est actif
    if (sound.limiter && !pure && !mastering) { this.set(L.threshold, -1.5); this.set(L.ratio, 20); this.set(L.knee, 0); L.attack.value = 0.002; L.release.value = 0.12; } else { this.set(L.threshold, 0); this.set(L.ratio, 1); }
    // Marge pour éviter la saturation quand on booste
    const paramMax = !pure && sound.paramOn ? Math.max(0, ...sound.param.map((p) => (p.on ? p.g : 0))) : 0;
    const boost = (eq ? Math.max(0, ...sound.bands, sound.bass, sound.treble) : 0) + paramMax * 0.8 + (!pure && sound.chips.bassBoost ? 3 : 0);
    // Gain du titre : ReplayGain (tags) ou Volume Intelligence (analyse) — calculé par l'app
    // La normalisation du mastering (LUFS) remplace ReplayGain / gain automatique : pas de double gain
    const rg = !pure && (sound.replaygain || sound.autoGain) && !(mastering && M.target != null) ? this.trackGain : 0;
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
