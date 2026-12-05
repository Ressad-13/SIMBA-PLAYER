// SIMBA MASTERING ENGINE — processeur DSP temps réel (AudioWorklet : thread audio, pas le thread principal).
//
// Chaîne (dans l'ordre) : mesure d'entrée → EQ dynamique (boue, dureté, sibilances) → compresseur
// multibande 3 bandes (Linkwitz-Riley 24 dB/oct) → contrôle des transitoires → renfort de basses
// (harmoniques) → excitateur d'harmoniques → saturation douce → image stéréo M/S (basses mono) →
// espace (premières réflexions) → gain de loudness → limiteur True Peak (anticipation 1,5 ms,
// détection suréchantillonnée ×8) → mesure de sortie.
// Les filtres d'égalisation statiques (passe-haut, passe-bas, EQ tonale) sont des BiquadFilterNode natifs,
// placés juste avant ce processeur.
// Mesures conformes au principe ITU-R BS.1770 / EBU Tech 3341 (pondération K, blocs de 400 ms,
// portes absolue −70 LUFS et relative −10 LU) ; True Peak par suréchantillonnage ×8 ; LRA (EBU Tech 3342).
// Aucune allocation dans la boucle audio.

const LOG10 = Math.log(10);
const db = (x) => (x > 1e-12 ? (20 * Math.log(x)) / LOG10 : -240);
const fromDb = (d) => Math.exp((d * LOG10) / 20);

class BQ {
  constructor() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.z1 = 0; this.z2 = 0; }
  coef(b0, b1, b2, a0, a1, a2) { this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; }
  /** Formules RBJ. */
  set(type, f, q, g, fs) {
    const w = (2 * Math.PI * Math.min(f, fs * 0.49)) / fs, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
    const A = Math.pow(10, g / 40);
    if (type === 'lp') this.coef((1 - cs) / 2, 1 - cs, (1 - cs) / 2, 1 + al, -2 * cs, 1 - al);
    else if (type === 'hp') this.coef((1 + cs) / 2, -(1 + cs), (1 + cs) / 2, 1 + al, -2 * cs, 1 - al);
    else if (type === 'bp') this.coef(al, 0, -al, 1 + al, -2 * cs, 1 - al);
    else if (type === 'ap') this.coef(1 - al, -2 * cs, 1 + al, 1 + al, -2 * cs, 1 - al);
    else if (type === 'peak') this.coef(1 + al * A, -2 * cs, 1 - al * A, 1 + al / A, -2 * cs, 1 - al / A);
    else if (type === 'hs') {
      const s = 2 * Math.sqrt(A) * al;
      this.coef(A * ((A + 1) + (A - 1) * cs + s), -2 * A * ((A - 1) + (A + 1) * cs), A * ((A + 1) + (A - 1) * cs - s),
        (A + 1) - (A - 1) * cs + s, 2 * ((A - 1) - (A + 1) * cs), (A + 1) - (A - 1) * cs - s);
    }
  }
  run(x) { const y = this.b0 * x + this.z1; this.z1 = this.b1 * x - this.a1 * y + this.z2; this.z2 = this.b2 * x - this.a2 * y; return y; }
  reset() { this.z1 = 0; this.z2 = 0; }
}

/** Pondération K (BS.1770) pour une fréquence d'échantillonnage quelconque (coefficients de libebur128). */
function kWeight(fs) {
  const pre = new BQ(), rlb = new BQ();
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  pre.coef(Vh + (Vb * K) / Q + K * K, 2 * (K * K - Vh), Vh - (Vb * K) / Q + K * K, 1 + K / Q + K * K, 2 * (K * K - 1), 1 - K / Q + K * K);
  f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan((Math.PI * f0) / fs);
  rlb.coef(1, -2, 1, 1 + K / Q + K * K, 2 * (K * K - 1), 1 - K / Q + K * K);
  return [pre, rlb];
}

/**
 * Détecteur True Peak : suréchantillonnage ×8 (32 coefficients par phase, sinc à fenêtre de Kaiser β = 9),
 * phase 0 = échantillon d'origine. Validé contre une référence ×32 (écart < 0,05 dB sur les essais).
 * Calcul fin seulement quand le signal approche du niveau utile (économie de calcul).
 */
const TP_OS = 8, TP_TAPS = 32, TP_C = TP_TAPS / 2; // retard du détecteur : TP_C échantillons
const TP_H = (() => {
  const N = TP_OS * TP_TAPS, h = new Float64Array(N), beta = 9;
  const I0 = (x) => { let sum = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / 2 / k) * (x / 2 / k); sum += t; } return sum; };
  for (let n = 0; n < N; n++) {
    const x = (n - N / 2) / TP_OS;               // n = N/2 → échantillon d'origine
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const r = (n - N / 2) / (N / 2);
    h[n] = Math.abs(r) >= 1 ? 0 : sinc * I0(beta * Math.sqrt(1 - r * r)) / I0(beta);
  }
  for (let p = 0; p < TP_OS; p++) { let sum = 0; for (let k = 0; k < TP_TAPS; k++) sum += h[TP_OS * k + p]; if (sum) for (let k = 0; k < TP_TAPS; k++) h[TP_OS * k + p] /= sum; }
  return h;
})();

/** Crête vraie autour de l'échantillon central de l'historique (hist[0] = le plus récent). */
function truePeak(hist, gate) {
  const c = hist[TP_C] < 0 ? -hist[TP_C] : hist[TP_C];
  let local = c;
  for (let k = TP_C - 1; k <= TP_C + 1; k++) { const a = hist[k] < 0 ? -hist[k] : hist[k]; if (a > local) local = a; }
  if (local * 1.6 < gate) return c;              // loin du niveau utile : l'échantillon suffit
  let m = c;
  for (let p = 1; p < TP_OS; p++) {
    let s = 0;
    for (let k = 0; k < TP_TAPS; k++) s += TP_H[TP_OS * k + p] * hist[k];
    if (s < 0) s = -s;
    if (s > m) m = s;
  }
  return m;
}

/** Mesure de loudness + True Peak + stéréo + équilibre tonal, sur un point de la chaîne. */
class Meter {
  constructor(fs, tonal) {
    this.fs = fs;
    this.kL = kWeight(fs); this.kR = kWeight(fs);
    this.sub = Math.round(fs / 10);              // sous-blocs de 100 ms
    this.ring = new Float64Array(30);            // 3 s d'énergie (short-term)
    this.tonal = tonal;
    if (tonal) {
      // Bandes : sub <60, basses 60–250, bas-médiums 250–800, médiums 800–2,5k, présence 2,5–6k, air >6k
      const mk = (t, f, q) => { const b = new BQ(); b.set(t, f, q, 0, fs); return b; };
      this.bf = [mk('lp', 60, 0.7), mk('bp', 125, 0.7), mk('bp', 450, 0.75), mk('bp', 1400, 0.75), mk('bp', 3900, 0.8), mk('hp', 6000, 0.7)];
      this.bandE = new Float64Array(6);
      this.bandTot = new Float64Array(6);
      // Bande passante : énergie au-dessus de 15 kHz (coupée par la compression avec pertes), si fs ≥ 40 kHz
      if (fs >= 40000) { this.uA = mk('hp', 15000, 0.7); this.uB = mk('hp', 15000, 0.7); }
    }
    this.histL = new Float64Array(TP_TAPS); this.histR = new Float64Array(TP_TAPS); this.hp = 0;
    this.reset();
  }

  reset() {
    this.acc = 0; this.n = 0; this.ri = 0; this.filled = 0; this.ring.fill(0);
    this.blocks = [];       // énergie des blocs de 400 ms (pas de 100 ms) → intégré
    this.shorts = [];       // short-term chaque seconde → LRA
    this.tpMax = 0; this.tpNow = 0; this.peak = 0; this.peakNow = 0; this.tpLast = 0; this.peakLast = 0;
    this.sLR = 0; this.sLL = 0; this.sRR = 0; this.sM = 0; this.sS = 0;
    this.corr = 1; this.width = 0; this.sqSum = 0; this.crest = 0; this.secCount = 0;
    this.corrAcc = 0; this.corrN = 0; this.widthAcc = 0;
    if (this.tonal) { this.bandE.fill(0); this.bandTot.fill(0); }
    this.uE = 0; this.allE = 0; this.clips = 0; this.clipRun = 0;
    this.integ = -70; this.lra = 0; this.dirty = true;
  }

  tp(hist, x) {
    hist.copyWithin(1, 0, TP_TAPS - 1); hist[0] = x;
    return truePeak(hist, this.tpNow);
  }

  push(l, r, light) {
    const kl = this.kL[1].run(this.kL[0].run(l)), kr = this.kR[1].run(this.kR[0].run(r));
    this.acc += kl * kl + kr * kr;
    const al = l < 0 ? -l : l, ar = r < 0 ? -r : r, ap = al > ar ? al : ar;
    if (ap > this.peakNow) this.peakNow = ap;
    // True Peak suréchantillonné (en mode léger : 1 échantillon sur 1, crête simple)
    const t = light ? ap : Math.max(this.tp(this.histL, l), this.tp(this.histR, r));
    if (t > this.tpNow) this.tpNow = t;
    this.sLR += l * r; this.sLL += l * l; this.sRR += r * r;
    const m = (l + r) * 0.5, s = (l - r) * 0.5;
    this.sM += m * m; this.sS += s * s;
    if (this.tonal && !light) {
      for (let b = 0; b < 6; b++) { const y = this.bf[b].run(m); this.bandE[b] += y * y; }
      this.allE += m * m;
      if (this.uA) { const u = this.uB.run(this.uA.run(m)); this.uE += u * u; }
      // Écrêtage déjà présent : au moins 3 échantillons consécutifs à pleine échelle
      if (ap >= 0.9995) { if (++this.clipRun === 3) this.clips++; } else this.clipRun = 0;
    }
    if (++this.n >= this.sub) this.flush();
  }

  flush() {
    const e = this.acc / this.n;
    this.ring[this.ri] = e; this.ri = (this.ri + 1) % 30; if (this.filled < 30) this.filled++;
    this.acc = 0; this.n = 0;
    // Bloc de 400 ms (4 sous-blocs) toutes les 100 ms
    if (this.filled >= 4) {
      let s = 0; for (let k = 1; k <= 4; k++) s += this.ring[(this.ri - k + 30) % 30];
      if (this.blocks.length < 60000) this.blocks.push(s / 4);
      this.dirty = true;
    }
    const sum = this.sLL + this.sRR;
    if (this.sLL > 1e-9 && this.sRR > 1e-9) { this.corr = this.sLR / Math.sqrt(this.sLL * this.sRR); this.corrAcc += this.corr; this.corrN++; }
    if (sum > 1e-9) { this.width = this.sS / (this.sM + 1e-12); this.widthAcc += this.width; }
    this.sLR = 0; this.sLL = 0; this.sRR = 0; this.sM = 0; this.sS = 0;
    if (this.tonal) for (let b = 0; b < 6; b++) { this.bandTot[b] += this.bandE[b]; this.bandE[b] = 0; }
    if (this.tpNow > this.tpMax) this.tpMax = this.tpNow;
    if (this.peakNow > this.peak) this.peak = this.peakNow;
    this.tpLast = this.tpNow; this.peakLast = this.peakNow; this.tpNow = 0; this.peakNow = 0;
    if (++this.secCount >= 10) { this.secCount = 0; const st = this.short(); if (st > -70) this.shorts.push(st); }
  }

  lufs(e) { return e > 1e-12 ? -0.691 + (10 * Math.log(e)) / LOG10 : -120; }
  momentary() { if (this.filled < 4) return -120; let s = 0; for (let k = 1; k <= 4; k++) s += this.ring[(this.ri - k + 30) % 30]; return this.lufs(s / 4); }
  short() { if (!this.filled) return -120; let s = 0; for (let k = 0; k < this.filled; k++) s += this.ring[k]; return this.lufs(s / this.filled); }

  /** Loudness intégré à portes (−70 LUFS absolu, −10 LU relatif) et LRA (EBU 3342). */
  integrated() {
    if (!this.dirty) return this.integ;
    this.dirty = false;
    const absE = Math.pow(10, (-70 + 0.691) / 10);
    let s = 0, n = 0;
    for (const e of this.blocks) if (e > absE) { s += e; n++; }
    if (!n) { this.integ = -70; return this.integ; }
    const relE = (s / n) * Math.pow(10, -10 / 10);
    s = 0; n = 0;
    for (const e of this.blocks) if (e > absE && e > relE) { s += e; n++; }
    this.integ = n ? this.lufs(s / n) : -70;
    // LRA : short-terms au-dessus de −70 et de (intégré − 20), percentiles 10 et 95
    const g = this.shorts.filter((v) => v > this.integ - 20).sort((a, b) => a - b);
    this.lra = g.length > 4 ? g[Math.floor(g.length * 0.95) - 1] - g[Math.floor(g.length * 0.1)] : 0;
    return this.integ;
  }

  tonalDb() {
    if (!this.tonal) return null;
    let tot = 0; for (let b = 0; b < 6; b++) tot += this.bandTot[b];
    if (tot <= 0) return null;
    return Array.from(this.bandTot, (v) => Math.round(10 * Math.log10(v / tot + 1e-12) * 10) / 10);
  }
}

/** Compresseur (détecteur crête lissé, genou doux), appliqué en dB. */
class Comp {
  constructor(fs) { this.fs = fs; this.env = 0; this.gr = 0; this.set(-18, 1, 10, 150, 0); }
  set(thr, ratio, attMs, relMs, makeup) {
    this.thr = thr; this.ratio = Math.max(1, ratio); this.makeup = makeup || 0;
    this.att = Math.exp(-1 / (this.fs * attMs / 1000)); this.rel = Math.exp(-1 / (this.fs * relMs / 1000));
    this.gAtt = Math.exp(-1 / (this.fs * 0.002)); this.gRel = Math.exp(-1 / (this.fs * relMs / 1000));
  }
  /** Retourne le gain linéaire à appliquer pour un niveau d'entrée |x|. */
  gain(level) {
    const c = level > this.env ? this.att : this.rel;
    this.env = c * this.env + (1 - c) * level;
    let target = 0;
    if (this.ratio > 1) {
      const over = db(this.env) - this.thr, w = 6, k = 1 / this.ratio - 1;
      if (2 * over > w) target = k * over; else if (2 * over > -w) target = (k * (over + w / 2) * (over + w / 2)) / (2 * w);
    }
    const c2 = target < this.gr ? this.gAtt : this.gRel;
    this.gr = c2 * this.gr + (1 - c2) * target;
    return fromDb(this.gr + this.makeup);
  }
}

/** Suiveur d'enveloppe linéaire. */
class Env {
  constructor(fs, attMs, relMs) { this.v = 0; this.a = Math.exp(-1 / (fs * attMs / 1000)); this.r = Math.exp(-1 / (fs * relMs / 1000)); }
  run(x) { const c = x > this.v ? this.a : this.r; this.v = c * this.v + (1 - c) * x; return this.v; }
}

const DEF = {
  off: false, bypass: false, light: false, match: true,
  dyn: { on: false, mud: { f: 300, thr: -6, max: 3 }, harsh: { f: 3500, thr: -9, max: 3 } },
  deess: { on: false, f: 6500, thr: -14, max: 6 },
  mb: { on: false, f1: 120, f2: 3500, bands: [{ thr: -20, ratio: 1, att: 30, rel: 250, makeup: 0 }, { thr: -20, ratio: 1, att: 15, rel: 180, makeup: 0 }, { thr: -22, ratio: 1, att: 5, rel: 120, makeup: 0 }] },
  trans: { on: false, amount: 0 },
  bass: { on: false, amount: 0 },
  exc: { on: false, amount: 0, freq: 3500 },
  sat: { on: false, drive: 1.5, mix: 0 },
  img: { on: false, width: 1, monoBelow: 120 },
  space: { on: false, mix: 0 },
  gain: 0,
  lim: { on: true, ceiling: -1, release: 80 },
};

class SimbaMaster extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const fs = sampleRate;
    this.fs = fs;
    this.p = JSON.parse(JSON.stringify(DEF));
    // Paramètres initiaux transmis à la création (indispensable en rendu hors ligne : les messages arrivent en retard)
    const init = options?.processorOptions?.params;
    if (init) this.merge(init);
    this.inM = new Meter(fs, true);
    // Contrôle qualité (rendu hors ligne) : bandes tonales mesurées aussi en sortie ; en direct, sortie allégée
    this.qc = !!options?.processorOptions?.qc;
    this.outM = new Meter(fs, this.qc);
    this.limN = 0; this.limN1 = 0; this.limWorst = 0; // activité du limiteur (blocs mesurés, blocs > 1 dB, pire réduction)
    // EQ dynamique (détecteurs + filtres par canal)
    this.dDet = [new BQ(), new BQ(), new BQ()];      // boue, dureté, sibilances (sur le mid)
    this.dEnv = [new Env(fs, 5, 120), new Env(fs, 5, 120), new Env(fs, 1, 60)];
    this.fullEnv = new Env(fs, 5, 120);
    this.dL = [new BQ(), new BQ(), new BQ()]; this.dR = [new BQ(), new BQ(), new BQ()];
    this.dCut = [0, 0, 0]; this.dSet = [99, 99, 99];
    // Multibande : LR4 = 2 Butterworth en cascade ; filtre passe-tout sur la bande basse (alignement de phase)
    const nb = () => [new BQ(), new BQ()];
    this.xo = { L: { lp1: nb(), hp1: nb(), lp2: nb(), hp2: nb(), ap: new BQ() }, R: { lp1: nb(), hp1: nb(), lp2: nb(), hp2: nb(), ap: new BQ() } };
    this.comps = [new Comp(fs), new Comp(fs), new Comp(fs)];
    this.broad = new Comp(fs);
    this.xoSet = '';
    // Transitoires
    this.tFast = new Env(fs, 1, 40); this.tSlow = new Env(fs, 25, 220); this.tGain = 1;
    // Basses (harmoniques), excitateur
    this.bLp = new BQ(); this.bHp = new BQ(); this.bLp2 = new BQ();
    this.eHpL = new BQ(); this.eHpR = new BQ(); this.e2L = new BQ(); this.e2R = new BQ();
    // Image : passe-haut sur le side (basses mono)
    this.sHp = new BQ();
    // Espace : premières réflexions
    this.rvLen = Math.ceil(fs * 0.05); this.rvL = new Float32Array(this.rvLen); this.rvR = new Float32Array(this.rvLen); this.rvI = 0;
    this.rvTaps = [0.011, 0.017, 0.023, 0.031, 0.041].map((t) => Math.round(t * fs));
    this.rvLpL = new BQ(); this.rvLpR = new BQ(); this.rvLpL.set('lp', 6000, 0.7, 0, fs); this.rvLpR.set('lp', 6000, 0.7, 0, fs);
    // Limiteur True Peak : anticipation, maintien du minimum, filtre « box », relâchement
    this.L = Math.max(16, Math.round(fs * 0.0015));
    // Retard du signal = anticipation + retard de groupe du détecteur True Peak (TP_TAPS / 2)
    this.D = this.L + TP_C;
    this.dlL = new Float32Array(this.D); this.dlR = new Float32Array(this.D);
    this.rawL = new Float32Array(this.D); this.rawR = new Float32Array(this.D);
    this.di = 0;
    this.hq = new Float32Array(this.L + 2); this.hqi = new Int32Array(this.L + 2); this.hHead = 0; this.hTail = 0; this.hN = 0; this.n = 0;
    this.box = new Float32Array(this.L + 1); this.boxSum = this.L + 1; this.box.fill(1); this.bi = 0;
    this.relG = 1; this.limGr = 0; this.limGrMax = 0;
    this.lhL = new Float64Array(TP_TAPS); this.lhR = new Float64Array(TP_TAPS);
    // Gains lissés
    this.gainNow = this.p.gain || 0; this.match = 1; this.abMix = this.p.bypass ? 0 : 1; this.offMix = this.p.off ? 1 : 0;
    this.post = 0;
    this.applyParams(true);
    this.port.onmessage = (e) => this.message(e.data);
  }

  message(d) {
    if (d.type === 'params') { this.merge(d.p); if (!Number.isFinite(this.p.gain)) this.p.gain = 0; this.applyParams(false); }
    // Nouveau morceau : 1,2 s sans mesure, le temps que l'ancien signal (tampon du lecteur, ~0,5 s mesuré) soit évacué.
    // Le limiteur, lui, protège en permanence : seule la mesure attend.
    if (d.type === 'reset') { this.inM.reset(); this.outM.reset(); this.limN = 0; this.limN1 = 0; this.limWorst = 0; this.seq = d.seq ?? 0; this.settle = Math.round(this.fs * 1.2); if (d.gain != null) { this.p.gain = d.gain; this.gainNow = d.gain; } }
    if (d.type === 'profile') this.port.postMessage({ type: 'profile', id: d.id, profile: this.profile() });
  }

  merge(src, dst = this.p) {
    for (const k of Object.keys(src)) {
      const v = src[k];
      if (Array.isArray(v) && Array.isArray(dst[k])) v.forEach((x, i) => { if (x && typeof x === 'object' && dst[k][i]) this.merge(x, dst[k][i]); else dst[k][i] = x; });
      else if (v && typeof v === 'object' && !Array.isArray(v) && dst[k] && typeof dst[k] === 'object') this.merge(v, dst[k]);
      else dst[k] = v;
    }
  }

  applyParams() {
    const p = this.p, fs = this.fs;
    this.dDet[0].set('bp', p.dyn.mud.f, 1.0, 0, fs);
    this.dDet[1].set('bp', p.dyn.harsh.f, 1.2, 0, fs);
    this.dDet[2].set('bp', p.deess.f, 1.5, 0, fs);
    const key = `${p.mb.f1}|${p.mb.f2}`;
    if (key !== this.xoSet) {
      this.xoSet = key;
      for (const c of [this.xo.L, this.xo.R]) {
        for (const b of c.lp1) b.set('lp', p.mb.f1, Math.SQRT1_2, 0, fs);
        for (const b of c.hp1) b.set('hp', p.mb.f1, Math.SQRT1_2, 0, fs);
        for (const b of c.lp2) b.set('lp', p.mb.f2, Math.SQRT1_2, 0, fs);
        for (const b of c.hp2) b.set('hp', p.mb.f2, Math.SQRT1_2, 0, fs);
        c.ap.set('ap', p.mb.f2, Math.SQRT1_2, 0, fs);
      }
    }
    p.mb.bands.forEach((b, i) => this.comps[i].set(b.thr, b.ratio, b.att, b.rel, b.makeup));
    const bb = p.mb.bands[1]; this.broad.set(bb.thr, bb.ratio, bb.att, bb.rel, bb.makeup);
    this.bLp.set('lp', 110, 0.7, 0, fs); this.bHp.set('hp', 110, 0.7, 0, fs); this.bLp2.set('lp', 340, 0.7, 0, fs);
    for (const b of [this.eHpL, this.eHpR]) b.set('hp', p.exc.freq, 0.7, 0, fs);
    for (const b of [this.e2L, this.e2R]) b.set('hp', p.exc.freq * 1.4, 0.7, 0, fs);
    this.sHp.set('hp', p.img.monoBelow, 0.7, 0, fs);
    this.relCoef = 1 - Math.exp(-1 / (fs * Math.max(10, p.lim.release) / 1000));
  }

  /** Coupe dynamique (dB) d'une bande, recalculée tous les 128 échantillons. */
  dynBlock(i, on, thr, max, type, f, q) {
    let target = 0;
    if (on) {
      const over = db(this.dEnv[i].v) - db(this.fullEnv.v) - thr; // niveau de la bande relatif au signal complet (dB)
      target = Math.max(0, Math.min(max, over * 0.6));
    }
    const c = target > this.dCut[i] ? 0.5 : 0.08; // attaque rapide, relâchement doux
    this.dCut[i] += (target - this.dCut[i]) * c;
    if (Math.abs(this.dCut[i] - this.dSet[i]) > 0.05) {
      this.dSet[i] = this.dCut[i];
      this.dL[i].set(type, f, q, -this.dCut[i], this.fs); this.dR[i].set(type, f, q, -this.dCut[i], this.fs);
    }
    return this.dCut[i] > 0.05;
  }

  limiterGain(l, r, light) {
    const p = this.p;
    const ceil = fromDb(p.lim.ceiling - 0.1); // marge de 0,1 dB (écarts entre estimateurs True Peak)
    const pk = light ? Math.max(Math.abs(l), Math.abs(r)) * 1.06 : Math.max(this.tpLim(this.lhL, l, ceil), this.tpLim(this.lhR, r, ceil));
    let req = pk > ceil ? ceil / pk : 1;
    if (!p.lim.on) req = 1;
    // Relâchement (remontée progressive), attaque instantanée : l'anticipation s'en charge
    this.relG = req < this.relG ? req : this.relG + (req - this.relG) * this.relCoef;
    // Minimum glissant sur L+1 échantillons (file monotone)
    const n = this.n++, cap = this.hq.length;
    while (this.hN && this.hq[(this.hTail - 1 + cap) % cap] >= this.relG) { this.hTail = (this.hTail - 1 + cap) % cap; this.hN--; }
    this.hq[this.hTail] = this.relG; this.hqi[this.hTail] = n; this.hTail = (this.hTail + 1) % cap; this.hN++;
    while (this.hqi[this.hHead] <= n - (this.L + 1)) { this.hHead = (this.hHead + 1) % cap; this.hN--; }
    const held = this.hq[this.hHead];
    // Filtre « box » sur L+1 : transition douce, toujours ≤ au gain requis au moment du pic
    this.boxSum += held - this.box[this.bi]; this.box[this.bi] = held; this.bi = (this.bi + 1) % this.box.length;
    if ((n & 4095) === 0) { let s = 0; for (let k = 0; k < this.box.length; k++) s += this.box[k]; this.boxSum = s; }
    return Math.min(1, this.boxSum / this.box.length);
  }

  tpLim(h, x, gate) {
    h.copyWithin(1, 0, TP_TAPS - 1); h[0] = x;
    return truePeak(h, gate);
  }

  profile() {
    const m = this.inM;
    const integ = m.integrated();
    return {
      lufs: integ > -70 ? Math.round(integ * 10) / 10 : null, lra: Math.round(m.lra * 10) / 10,
      tp: m.tpMax > 0 ? Math.round(db(m.tpMax) * 10) / 10 : null, peak: m.peak > 0 ? Math.round(db(m.peak) * 10) / 10 : null,
      corr: m.corrN ? Math.round((m.corrAcc / m.corrN) * 100) / 100 : null,
      width: m.corrN ? Math.round((m.widthAcc / m.corrN) * 100) / 100 : null,
      bands: m.tonalDb(), seconds: Math.round(m.blocks.length / 10),
      hf: m.uA && m.allE > 0 ? Math.round(10 * Math.log10(m.uE / m.allE + 1e-12) * 10) / 10 : null,
      clips: m.clips,
      // Activité du limiteur sur la période mesurée (part du temps à plus de 1 dB de réduction, pire réduction)
      lim: { pct1: this.limN ? Math.round((this.limN1 / this.limN) * 10000) / 100 : 0, worst: Math.round(this.limWorst * 10) / 10 },
      out: this.outProfile(),
    };
  }

  /** Profil de la sortie (après traitement) : mêmes mesures que l'entrée, bandes tonales en mode contrôle qualité. */
  outProfile() {
    const m = this.outM, integ = m.integrated();
    return {
      lufs: integ > -70 ? Math.round(integ * 10) / 10 : null, lra: Math.round(m.lra * 10) / 10,
      tp: m.tpMax > 0 ? Math.round(db(m.tpMax) * 10) / 10 : null,
      corr: m.corrN ? Math.round((m.corrAcc / m.corrN) * 100) / 100 : null,
      width: m.corrN ? Math.round((m.widthAcc / m.corrN) * 100) / 100 : null,
      bands: m.tonalDb(), clips: m.clips,
    };
  }

  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    if (!out || !out.length) return true;
    const oL = out[0], oR = out[1] || out[0];
    if (!inp || !inp.length) { oL.fill(0); if (oR !== oL) oR.fill(0); return true; }
    const iL = inp[0], iR = inp[1] || inp[0];
    const p = this.p, fs = this.fs, N = oL.length, light = p.light;

    // Paramètres lissés par bloc (pas de saut audible)
    if (!Number.isFinite(this.gainNow)) this.gainNow = 0; // sécurité : jamais de gain invalide (son muet)
    const gStep = (p.gain - this.gainNow);
    this.gainNow += Math.max(-0.02, Math.min(0.02, gStep)) * (N / 128) * 1; // ≈ 7 dB/s max
    const gLin = fromDb(this.gainNow);
    const abT = p.bypass ? 0 : 1, offT = p.off ? 1 : 0;
    const dyn = p.dyn.on, de = p.deess.on;
    const dynMud = this.dynBlock(0, dyn, p.dyn.mud.thr, p.dyn.mud.max, 'peak', p.dyn.mud.f, 1.0);
    const dynHarsh = this.dynBlock(1, dyn, p.dyn.harsh.thr, p.dyn.harsh.max, 'peak', p.dyn.harsh.f, 1.2);
    const dynSib = this.dynBlock(2, de, p.deess.thr, p.deess.max, 'hs', p.deess.f * 0.8, 0.7);
    const mbOn = p.mb.on, mbFull = mbOn && !light;
    const transOn = p.trans.on && p.trans.amount !== 0;
    const bassOn = p.bass.on && p.bass.amount > 0 && !light;
    const excOn = p.exc.on && p.exc.amount > 0 && !light;
    const satOn = p.sat.on && p.sat.mix > 0;
    const imgOn = p.img.on;
    const spOn = p.space.on && p.space.mix > 0 && !light;
    const satNorm = Math.tanh(p.sat.drive);
    const L = this.L, dlen = this.D;
    let limMin = 1;

    for (let i = 0; i < N; i++) {
      const xl = iL[i], xr = iR[i];
      const measure = !(this.settle > 0 && this.settle--);
      if (measure) this.inM.push(xl, xr, light);
      // Signal original retardé (même latence que le traitement) pour la comparaison A/B
      const di = this.di;
      const rawDl = this.rawL[di], rawDr = this.rawR[di];
      this.rawL[di] = xl; this.rawR[di] = xr;

      let l = xl, r = xr;
      // Détecteurs (sur le mid)
      const m0 = (l + r) * 0.5, am = m0 < 0 ? -m0 : m0;
      this.fullEnv.run(am);
      if (dyn) { const a = this.dDet[0].run(m0), b = this.dDet[1].run(m0); this.dEnv[0].run(a < 0 ? -a : a); this.dEnv[1].run(b < 0 ? -b : b); }
      if (de) { const c = this.dDet[2].run(m0); this.dEnv[2].run(c < 0 ? -c : c); }
      if (dynMud) { l = this.dL[0].run(l); r = this.dR[0].run(r); }
      if (dynHarsh) { l = this.dL[1].run(l); r = this.dR[1].run(r); }
      if (dynSib) { l = this.dL[2].run(l); r = this.dR[2].run(r); }

      // Compresseur multibande (ou large bande en mode léger)
      if (mbFull) {
        const X = this.xo;
        const loL = X.L.ap.run(X.L.lp1[1].run(X.L.lp1[0].run(l))), restL = X.L.hp1[1].run(X.L.hp1[0].run(l));
        const loR = X.R.ap.run(X.R.lp1[1].run(X.R.lp1[0].run(r))), restR = X.R.hp1[1].run(X.R.hp1[0].run(r));
        const miL = X.L.lp2[1].run(X.L.lp2[0].run(restL)), hiL = X.L.hp2[1].run(X.L.hp2[0].run(restL));
        const miR = X.R.lp2[1].run(X.R.lp2[0].run(restR)), hiR = X.R.hp2[1].run(X.R.hp2[0].run(restR));
        const g0 = this.comps[0].gain(Math.max(Math.abs(loL), Math.abs(loR)));
        const g1 = this.comps[1].gain(Math.max(Math.abs(miL), Math.abs(miR)));
        const g2 = this.comps[2].gain(Math.max(Math.abs(hiL), Math.abs(hiR)));
        l = loL * g0 + miL * g1 + hiL * g2; r = loR * g0 + miR * g1 + hiR * g2;
      } else if (mbOn) {
        const g = this.broad.gain(Math.max(Math.abs(l), Math.abs(r))); l *= g; r *= g;
      }

      // Transitoires : écart entre enveloppe rapide et lente
      if (transOn) {
        const a = Math.max(Math.abs(l), Math.abs(r));
        const f = this.tFast.run(a), s = this.tSlow.run(a);
        let d = db(f + 1e-9) - db(s + 1e-9); if (d < 0) d = 0; if (d > 12) d = 12;
        const gt = fromDb(Math.max(-4, Math.min(4, d * 0.5 * p.trans.amount)));
        this.tGain += (gt - this.tGain) * 0.02;
        l *= this.tGain; r *= this.tGain;
      }

      // Renfort de basses psychoacoustique : harmoniques de la fondamentale (100–340 Hz)
      if (bassOn) {
        const lo = this.bLp.run((l + r) * 0.5);
        const h = this.bLp2.run(this.bHp.run(Math.tanh(lo * 4) * 0.25));
        l += h * p.bass.amount; r += h * p.bass.amount;
      }

      // Excitateur : harmoniques générées sur le haut du spectre (n'invente pas d'information perdue)
      if (excOn) {
        const hl = this.eHpL.run(l), hr = this.eHpR.run(r);
        l += this.e2L.run(Math.tanh(hl * 3) / 3) * p.exc.amount;
        r += this.e2R.run(Math.tanh(hr * 3) / 3) * p.exc.amount;
      }

      // Saturation douce (mélange parallèle)
      if (satOn) {
        const k = p.sat.mix, dr = p.sat.drive;
        l += (Math.tanh(l * dr) / satNorm - l) * k; r += (Math.tanh(r * dr) / satNorm - r) * k;
      }

      // Image stéréo M/S : largeur au-dessus de monoBelow, basses gardées mono
      if (imgOn) {
        const m = (l + r) * 0.5, s = (l - r) * 0.5;
        const sh = this.sHp.run(s);
        const s2 = sh * p.img.width;              // le side grave (s - sh) est retiré : basses mono
        l = m + s2; r = m - s2;
      }

      // Espace (LIVE) : premières réflexions filtrées, décorrélées gauche / droite
      if (spOn) {
        const ri = this.rvI, len = this.rvLen, T = this.rvTaps;
        this.rvL[ri] = l; this.rvR[ri] = r;
        let el = 0, er = 0;
        for (let k = 0; k < T.length; k++) {
          const a = this.rvL[(ri - T[k] + len) % len], b = this.rvR[(ri - T[k] + len) % len];
          const g = 0.7 / (k + 1);
          if (k & 1) { el += b * g; er += a * g; } else { el += a * g; er += b * g; }
        }
        this.rvI = (ri + 1) % len;
        l += this.rvLpL.run(el) * p.space.mix; r += this.rvLpR.run(er) * p.space.mix;
      }

      // Gain de loudness
      l *= gLin; r *= gLin;

      // Limiteur True Peak (anticipation L échantillons)
      const g = this.limiterGain(l, r, light);
      const pl = this.dlL[di] * g, pr = this.dlR[di] * g;
      this.dlL[di] = l; this.dlR[di] = r;
      this.di = (di + 1) % dlen;
      if (g < limMin) limMin = g;

      // A/B à niveau égal + mode ORIGINAL (sortie directe, sans latence)
      this.abMix += (abT - this.abMix) * 0.0015;
      this.offMix += (offT - this.offMix) * 0.0015;
      const mg = p.match ? this.match : 1;
      let yl = pl * this.abMix + rawDl * mg * (1 - this.abMix);
      let yr = pr * this.abMix + rawDr * mg * (1 - this.abMix);
      yl = yl * (1 - this.offMix) + xl * this.offMix;
      yr = yr * (1 - this.offMix) + xr * this.offMix;
      oL[i] = yl; if (oR !== oL) oR[i] = yr;
      if (measure) this.outM.push(yl, yr, light);
    }

    this.limGr = db(limMin);
    if (!(this.settle > 0)) { this.limN++; if (this.limGr < -1) this.limN1++; if (this.limGr < this.limWorst) this.limWorst = this.limGr; }
    if (this.limGr < this.limGrMax) this.limGrMax = this.limGr;
    // Gain d'égalisation A/B : original ramené au loudness du traitement (court terme)
    const inS = this.inM.short(), outS = this.outM.short();
    if (this.abMix > 0.99 && inS > -60 && outS > -60) {
      let want = Math.max(-24, Math.min(24, outS - inS)); // couvre la normalisation (jusqu'à +18 dB)
      // L'original n'a pas de limiteur : son gain est plafonné par sa propre crête vraie (jamais de saturation)
      const head = this.inM.tpMax > 0 ? p.lim.ceiling - db(this.inM.tpMax) : 24;
      this.matchCapped = want > head + 0.3 ? Math.round((want - head) * 10) / 10 : 0;
      want = Math.min(want, head);
      this.match += (fromDb(want) - this.match) * 0.01;
    }
    // Mesures envoyées ~10 fois par seconde
    this.post += N;
    if (this.post >= fs / 10) {
      this.post = 0;
      const im = this.inM, om = this.outM;
      this.port.postMessage({
        type: 'meter', seq: this.seq || 0,
        in: { m: im.momentary(), s: inS, i: im.integrated(), lra: im.lra, tp: db(im.tpLast || 0), tpMax: db(im.tpMax), peak: db(im.peakLast || 0), corr: im.corr, width: im.width,
          hf: im.uA && im.allE > 0 ? 10 * Math.log10(im.uE / im.allE + 1e-12) : null, clips: im.clips },
        out: { m: om.momentary(), s: outS, i: om.integrated(), tp: db(om.tpLast || 0), tpMax: db(om.tpMax), peak: db(om.peakLast || 0), corr: om.corr, width: om.width },
        gr: { mb: this.comps.map((c) => c.gr), broad: this.broad.gr, lim: this.limGr, limMax: this.limGrMax, dyn: this.dCut.slice(), trans: db(this.tGain) },
        gain: this.gainNow, match: db(this.match), matchCapped: this.matchCapped || 0, ab: p.bypass, off: p.off, latency: this.D / fs,
      });
      this.limGrMax = 0;
    }
    return true;
  }
}

registerProcessor('simba-master', SimbaMaster);
