// SIMBA Music Dance Engine — synchronisation de la danse sur le vrai signal audio.
//
// 1. MusicAnalyzer : lit le spectre réel de l'AnalyserNode SIMBA (via AudioFeatures, aucune 2e source audio),
//    détecte les attaques (kick, caisse claire, charleys) par flux spectral et seuils adaptatifs,
//    estime le BPM (histogramme des intervalles entre attaques + tempo de l'analyse Genre IQ quand il existe),
//    suit la phase du temps (boucle à verrouillage de phase) et l'intensité musicale (pauses, passages forts).
//    Sans analyse disponible (lecteur natif, arrière-plan, pause), `live` est faux : aucune donnée inventée.
// 2. classifyStyle : style musical à partir de Genre IQ (mesures audio réelles du fichier + tags + langue),
//    avec confiance et alternatives ; confiance faible = choix manuel proposé.
// 3. Choreographer : chorégraphies procédurales originales par style, enchaînées par phrases de 8 temps,
//    variations, transitions fondues, accents déclenchés par les vrais événements musicaux.

import { neutralPose, blendPose, scalePose } from './simba-avatar-animation.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const TAU = Math.PI * 2;

/* =========================== 1. Analyse ============================ */

class Onset {
  constructor(k, min, refractory, tau = 1.2) { this.k = k; this.min = min; this.ref = refractory; this.tau = tau; this.m = 0; this.v = 0; this.prev = 0; this.last = -9; this.n = 0; }
  /** @returns {number} force de l'attaque (0 si aucune) */
  step(x, t, dt) {
    const d = Math.max(0, x - this.prev); this.prev = x;
    const sd = Math.sqrt(this.v), thr = this.m + this.k * sd;
    let hit = 0;
    if (d > thr && d > this.min && t - this.last > this.ref) { hit = clamp((d - this.m) / (sd * 4 + this.min * 2), .3, 1); this.last = t; this.n++; }
    const a = 1 - Math.exp(-dt / this.tau);
    this.m += (d - this.m) * a; this.v += ((d - this.m) ** 2 - this.v) * a;
    return hit;
  }
}

export class MusicAnalyzer {
  /** @param {import('./features.js').AudioFeatures} features @param {() => number|null} bpmHint tempo de l'analyse du fichier */
  constructor(features, bpmHint = () => null, clock = null) {
    this.f = features; this.hint = bpmHint;
    this.clock = clock || (() => performance.now() / 1000);   // horloge de la musique (position de lecture réelle)
    this.anchor = 0; this.lastClock = null;
    this.live = false;
    this.kickD = new Onset(1.3, .012, .22); this.snareD = new Onset(1.6, .015, .14); this.hatD = new Onset(1.7, .012, .07);
    this.kick = 0; this.snare = 0; this.hat = 0;           // impulsions (0–1), décroissantes
    this.bass = 0; this.mid = 0; this.high = 0; this.energy = 0;
    this.eShort = 0; this.eLong = 0; this.intensity = .6; this.section = 'normal';
    this.onsets = [];                                       // [t, poids]
    this.bpm = 0; this.bpmConf = 0; this.bpmHist = []; this.pending = null; this.nextEst = 0;
    this.beat = 0; this.beatIndex = 0; this.beatFrac = 0; this.lockErr = 1; this.lastT = 0;
    this.counts = { kick: 0, snare: 0, hat: 0 };
  }

  band(lo, hi) {
    const fr = this.f.freq; if (!fr) return 0;
    const hz = this.f.src.engine.ctx.sampleRate / 2 / fr.length;
    const a = Math.max(1, Math.floor(lo / hz)), b = Math.min(fr.length - 1, Math.ceil(hi / hz));
    let s = 0; for (let i = a; i <= b; i++) s += fr[i];
    return s / ((b - a + 1) * 255);
  }

  update(t, dt) {
    if (t - this.lastT < .004) return this;
    const f = this.f.update(t, dt);
    this.live = !!f.live;
    const fall = Math.exp(-dt * 7);
    this.kick *= fall; this.snare *= Math.exp(-dt * 9); this.hat *= Math.exp(-dt * 14);
    if (!this.live) {
      const k = 1 - Math.exp(-dt * 2);
      this.bass -= this.bass * k; this.mid -= this.mid * k; this.high -= this.high * k; this.energy -= this.energy * k;
      this.lastT = t; return this;
    }
    const sub = this.band(45, 150), snLow = this.band(160, 340), snHigh = this.band(1800, 4500), hats = this.band(7000, 14000);
    this.bass = f.bass; this.mid = f.mid; this.high = f.treble; this.energy = f.energy;
    const kh = this.kickD.step(sub, t, dt), sh = this.snareD.step(snLow * .5 + snHigh * .5, t, dt), hh = this.hatD.step(hats, t, dt);
    if (kh) { this.kick = Math.max(this.kick, kh); this.onsets.push([t, kh]); this.counts.kick++; this.phaseLock(kh, 1); }
    if (sh) { this.snare = Math.max(this.snare, sh); this.onsets.push([t, sh * .6]); this.counts.snare++; if (!kh) this.phaseLock(sh, .5); }
    if (hh) { this.hat = Math.max(this.hat, hh); this.counts.hat++; }
    while (this.onsets.length && t - this.onsets[0][0] > 12) this.onsets.shift();
    // intensité : énergie courte / énergie longue (sections, pauses, passages forts)
    this.eShort += (this.energy - this.eShort) * (1 - Math.exp(-dt / .35));
    this.eLong += (this.energy - this.eLong) * (1 - Math.exp(-dt / 8));
    const ratio = this.eLong > .01 ? this.eShort / this.eLong : 1;
    this.section = ratio < .55 && this.bass < .3 ? 'break' : ratio > 1.18 && this.energy > .35 ? 'drop' : 'normal';
    const tgt = clamp(.35 + this.energy * 1.1 * clamp(ratio, .4, 1.6), .2, 1.3);
    this.intensity += (tgt - this.intensity) * (1 - Math.exp(-dt * 1.5));
    if (t > this.nextEst) { this.estimateTempo(); this.nextEst = t + .5; }
    // phase calculée sur l'horloge réelle de la lecture : exacte même si des images sont perdues
    const ct = this.clock();
    if (this.lastClock != null && Math.abs(ct - this.lastClock) > 1.5) this.lockErr = 1;   // saut dans le morceau : recalage
    this.lastClock = ct;
    if (this.bpm) { this.beat = (ct - this.anchor) * this.bpm / 60; this.beatIndex = Math.floor(this.beat); this.beatFrac = this.beat - this.beatIndex; }
    this.lastT = t;
    return this;
  }

  /** Boucle à verrouillage de phase : une attaque proche d'un temps recale doucement la phase. */
  phaseLock(strength, w) {
    if (!this.bpm) return;
    const err = this.beat - Math.round(this.beat);          // −0,5 … 0,5 temps
    this.lockErr += (Math.abs(err) - this.lockErr) * .2;
    let corr = 0;
    if (this.lockErr > .22 && w === 1) { corr = err; this.lockErr = .1; }                // calage franc (début, saut, changement de tempo)
    else if (Math.abs(err) < .35) corr = err * .35 * w * strength;                     // correction douce
    this.anchor += corr * 60 / this.bpm; this.beat -= corr;
  }

  /** Histogramme des intervalles entre attaques (et leurs multiples) → tempo le plus probable. */
  estimateTempo() {
    const on = this.onsets; const hint = this.hint();
    if (on.length < 6) { if (hint && !this.bpm) { this.bpm = hint; this.anchor = this.clock(); this.bpmConf = .3; } return; }
    const S = new Float32Array(221);                         // 70 … 180 BPM par pas de 0,5
    for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) {
      const dtv = on[j][0] - on[i][0]; if (dtv < .25) continue; if (dtv > 2.2) break;
      const w = on[i][1] * on[j][1];
      for (let n = 1; n <= 4; n++) {
        const b = 60 * n / dtv; if (b < 70 || b > 180) continue;
        const x = (b - 70) * 2;
        for (let q = Math.max(0, Math.floor(x - 4)); q <= Math.min(220, Math.ceil(x + 4)); q++) S[q] += w * Math.exp(-((q - x) ** 2) / 4) / n;
      }
    }
    if (hint) for (let q = 0; q <= 220; q++) { const b = 70 + q / 2; const r = Math.min(...[hint, hint * 2, hint / 2].map((h) => Math.abs(b - h) / h)); S[q] *= 1 + 1.2 * Math.exp(-((r / .03) ** 2)); }
    let best = 0, bi = 0, tot = 0;
    for (let q = 0; q <= 220; q++) { tot += S[q]; if (S[q] > best) { best = S[q]; bi = q; } }
    if (!best) return;
    const est = 70 + bi / 2, conf = clamp(best / (tot / 30 + 1e-6) / 6, 0, 1);
    // stabilité : un nouveau tempo doit se confirmer 3 fois avant de remplacer l'actuel
    const setBpm = (nb) => { const ct = this.clock(); const b = this.bpm ? (ct - this.anchor) * this.bpm / 60 : 0; this.bpm = nb; this.anchor = ct - b * 60 / nb; };
    if (!this.bpm || Math.abs(est - this.bpm) / this.bpm < .03) { setBpm(this.bpm ? this.bpm + (est - this.bpm) * .3 : est); this.pending = null; }
    else if (this.pending && Math.abs(est - this.pending.b) / est < .03) { if (++this.pending.n >= 3) { setBpm(est); this.pending = null; } }
    else this.pending = { b: est, n: 1 };
    this.bpmConf += (conf - this.bpmConf) * .3;
    this.bpmHist.push(this.bpm); if (this.bpmHist.length > 12) this.bpmHist.shift();
  }

  get bpmStable() {
    const h = this.bpmHist; if (h.length < 6) return false;
    const m = h.reduce((a, b) => a + b, 0) / h.length;
    return Math.sqrt(h.reduce((a, b) => a + (b - m) ** 2, 0) / h.length) < 1.5;
  }
}

/* ======================= 2. Style musical ========================== */

export const STYLES = {
  'rap-fr': 'Rap français', 'rap-dz': 'Rap algérien', 'hiphop-us': 'Hip-hop US', 'drill-uk': 'Drill UK', trap: 'Trap', drill: 'Drill', boombap: 'Boom bap',
  'rap-melo': 'Rap mélodique', afrobeat: 'Afrobeat', 'afro-trap': 'Afro trap', amapiano: 'Amapiano', dancehall: 'Dancehall', reggaeton: 'Reggaeton',
  rnb: 'R&B', soul: 'Soul', rai: 'Raï', chaabi: 'Chaâbi', kabyle: 'Musique kabyle', electro: 'Électro', house: 'House', techno: 'Techno', pop: 'Pop', rock: 'Rock',
};
/** Style → chorégraphie. */
export const STYLE_DANCE = {
  'rap-fr': 'hiphop', 'rap-dz': 'hiphop', 'hiphop-us': 'hiphop', 'drill-uk': 'drill', trap: 'trap', drill: 'drill', boombap: 'hiphop', 'rap-melo': 'hiphop',
  afrobeat: 'afro', 'afro-trap': 'afro', amapiano: 'afro', dancehall: 'reggaeton', reggaeton: 'reggaeton', rnb: 'reggaeton', soul: 'reggaeton',
  rai: 'rai', chaabi: 'rai', kabyle: 'rai', electro: 'house', house: 'house', techno: 'house', pop: 'hiphop', rock: 'house',
};
export const DANCES = { hiphop: 'Hip-hop', drill: 'Drill', trap: 'Trap', afro: 'Afrobeat', reggaeton: 'Reggaeton', rai: 'Raï / Chaâbi', house: 'House' };

/** Profil Genre IQ → style. */
function profileToStyle(id = '', fam = '') {
  if (/^fr-drill|^dz-drill/.test(id)) return 'drill';
  if (/^fr-trap|^dz-trap/.test(id)) return 'trap';
  if (/^fr-afro/.test(id)) return 'afro-trap';
  if (/melodic/.test(id) && /^(fr|dz|us)-/.test(id)) return 'rap-melo';
  if (/^fr-boombap|^fr-oldschool|^us-boombap/.test(id)) return 'boombap';
  if (/^fr-/.test(id)) return 'rap-fr';
  if (/^dz-rai/.test(id) || /^rai-/.test(id) || /^dz-(maghreb|oriental)/.test(id)) return 'rai';
  if (/^dz-chaabi|^chaabi-|andalou|gnawa|staifi|khaleeji|mahraganat/.test(id)) return 'chaabi';
  if (/^dz-kabyle|^kabyle-/.test(id)) return 'kabyle';
  if (/^dz-/.test(id)) return 'rap-dz';
  if (/^uk-drill/.test(id)) return 'drill-uk';
  if (/^us-(chidrill|bkdrill)/.test(id)) return 'drill';
  if (/^us-(trap|atl|memphis|southern|rage)/.test(id)) return 'trap';
  if (/^us-/.test(id)) return 'hiphop-us';
  if (/amapiano/.test(id)) return 'amapiano';
  if (/afro-house/.test(id)) return 'house';
  if (/^afro-|afroswing/.test(id)) return 'afrobeat';
  if (/dancehall|reggae|kompa/.test(id)) return 'dancehall';
  if (/reggaeton/.test(id)) return 'reggaeton';
  if (/^rnb/.test(id)) return 'rnb';
  if (/soul|funk|gospel/.test(id)) return 'soul';
  if (/house/.test(id)) return 'house';
  if (/techno|trance/.test(id)) return 'techno';
  if (/dnb|dubstep|edm|synthwave/.test(id)) return 'electro';
  if (/rock|metal|punk|grunge/.test(id)) return 'rock';
  if (fam === 'trap') return 'trap'; if (fam === 'drill') return 'drill';
  return 'pop';
}
const META_RE = [[/drill/i, 'drill'], [/trap/i, 'trap'], [/ra[iï]\b/i, 'rai'], [/cha[aâ]bi/i, 'chaabi'], [/kabyl/i, 'kabyle'], [/amapiano/i, 'amapiano'], [/afro/i, 'afrobeat'],
  [/dancehall/i, 'dancehall'], [/reggaeton/i, 'reggaeton'], [/r&b|rnb/i, 'rnb'], [/soul/i, 'soul'], [/house/i, 'house'], [/techno/i, 'techno'], [/electr/i, 'electro'], [/rock|metal/i, 'rock'], [/hip.?hop|rap/i, 'hiphop-us'], [/pop/i, 'pop']];

/**
 * Style d'un morceau. Basé sur Genre IQ (mesures audio réelles du fichier : tempo, 808, triolets, dembow,
 * voix… + tags + langue). Sans analyse : tags seuls, confiance faible. Jamais sur le seul BPM.
 */
export function classifyStyle(track, giq, live = null) {
  const r = track && giq ? giq.rec(track) : null;
  const energy = live ? (live.energy > .45 ? 'élevée' : live.energy > .25 ? 'moyenne' : 'calme') : '—';
  if (r) {
    const style = profileToStyle(r.profile.id, r.profile.fam);
    const conf = clamp(r.profileConf * .5 + r.famConf * .5, 0, 1);
    const alts = []; const seen = new Set([style]);
    for (const a of r.alternatives) { const s = profileToStyle(a.prof.id, a.prof.fam); if (!seen.has(s)) { seen.add(s); alts.push({ style: s, label: STYLES[s], conf: +a.conf.toFixed(2) }); } }
    return { style, label: STYLES[style], dance: STYLE_DANCE[style], conf: +conf.toFixed(2), alternatives: alts, energy, source: `Genre IQ · ${r.profile.name}`, low: conf < .45 || r.hesitant };
  }
  const meta = [track?.genre, track?.title, track?.artist, track?.album].filter(Boolean).join(' ');
  for (const [re, s] of META_RE) if (re.test(meta)) return { style: s, label: STYLES[s], dance: STYLE_DANCE[s], conf: .3, alternatives: [], energy, source: 'tags du fichier (analyse audio pas encore faite)', low: true };
  return { style: null, label: 'Inconnu', dance: 'hiphop', conf: 0, alternatives: [], energy, source: 'aucune information : choisis le style', low: true };
}

/* ======================== 3. Chorégraphies ========================= */
// Chaque mouvement : fonction (b = temps écoulés dans la phrase, flottant ; m = mesures musicales) → pose.
// Mouvements originaux, construits à partir de principes (groove, rebond, appuis, oppositions).

const dip = (b, A) => -A * (.5 + .5 * Math.cos(TAU * b));            // plus bas sur le temps
const sw = (b, per = 2) => Math.sin(TAU * b / per);                   // balancier
const pulse = (b, sharp = 6) => Math.exp(-(b - Math.floor(b)) * sharp); // impulsion sur le temps
const tri = (b, per = 2) => { const x = (b / per) % 1; return x < .5 ? x * 4 - 1 : 3 - x * 4; };
const ease = (x) => x * x * (3 - 2 * x);
function base() { return neutralPose(); }
function stepSide(p, b, w = .14, per = 2) {        // pas de côté alterné, pied levé en arc
  const ph = (b / per) % 1, side = Math.floor(b / per) % 2 ? -1 : 1;
  const u = ease(clamp(ph / .5, 0, 1)), lift = Math.sin(Math.PI * clamp(ph / .5, 0, 1)) * .07;
  const mv = side > 0 ? 'L' : 'R', st = side > 0 ? 'R' : 'L';
  p.foot[mv].x = (side > 0 ? 1 : -1) * w * u; p.foot[mv].lift = lift;
  p.foot[st].x = 0;
  p.hips.x = side * w * .5 * u; p.hips.roll = -side * .07 * u; p.hips.yaw = side * .08 * u;
  p.torso.side = side * .05 * u; p.torso.twist = -side * .12 * u;
  return side;
}
function armsBent(p, b, swing = .3, elbow = 1.25) {
  for (const [n, s] of [['L', 1], ['R', -1]]) { p.arm[n].flex = .35 + swing * s * sw(b, 2); p.arm[n].elbow = elbow + .15 * s * sw(b, 2); p.arm[n].abd = .22; }
}

export const MOVES = {
  hiphop: {
    groove(b) { const p = base(); p.hips.y = dip(b, .05); p.torso.lean = .14 + .07 * pulse(b); p.torso.twist = .14 * sw(b, 2); p.neck.nod = .12 * pulse(b, 5) - .04; armsBent(p, b, .3); p.clav.L = .1 * Math.max(0, sw(b, 2)); p.clav.R = .1 * Math.max(0, -sw(b, 2)); return p; },
    stepTouch(b) { const p = base(); const s = stepSide(p, b, .15, 2); p.hips.y = dip(b, .045); armsBent(p, b, .2, 1.4); const clap = pulse(b - .5 + 1, 8) * ((Math.floor(b) % 2) ? 1 : 0); p.arm.L.flex += .6 * clap; p.arm.R.flex += .6 * clap; p.neck.turn = s * .15; return p; },
    armCombo(b) {
      const p = base(); p.hips.y = dip(b, .04); p.torso.lean = .1; const i = Math.floor(b) % 4, f = b - Math.floor(b), k = ease(clamp(f * 2.2, 0, 1));
      const pose = [{ R: [.15, 1.45, .15], L: [.25, .4, 1.4] }, { L: [.15, 1.45, .15], R: [.25, .4, 1.4] }, { L: [.4, 2.2, .5], R: [.4, 2.2, .5] }, { L: [.2, .3, 1.2], R: [.2, .3, 1.2] }][i];
      for (const n of ['L', 'R']) { const [a, fl, e] = pose[n]; p.arm[n].abd = a; p.arm[n].flex = .3 + (fl - .3) * k; p.arm[n].elbow = 1.2 + (e - 1.2) * k; }
      p.torso.twist = [-.25, .25, 0, 0][i] * k; stepSide(p, b, .06, 4); return p;
    },
    shoulderBounce(b) { const p = base(); p.foot.L.x = .07; p.foot.R.x = -.07; p.hips.y = dip(b * 2, .025) - .02; const s = Math.floor(b * 2) % 2 ? 1 : -1; p.clav.L = s > 0 ? .3 * pulse(b * 2, 7) : 0; p.clav.R = s < 0 ? .3 * pulse(b * 2, 7) : 0; p.torso.side = .07 * sw(b, 2); p.torso.lean = .12; armsBent(p, b, .15, 1.5); p.neck.nod = .1 * pulse(b, 5); return p; },
  },
  drill: {
    sway(b) { const p = base(); stepSide(p, b, .1, 4); p.hips.y = dip(b, .025) - .03; p.torso.lean = .1; const s = Math.floor(b / 4) % 2 ? 1 : -1; const pt = s > 0 ? 'R' : 'L', o = s > 0 ? 'L' : 'R'; p.arm[pt].flex = .9 + .25 * sw(b, 4); p.arm[pt].elbow = .4; p.arm[pt].abd = .25; p.arm[o].flex = .3; p.arm[o].elbow = 1.5; p.neck.turn = s * .1; return p; },
    shuffle(b) { const p = base(); const ph = (b * 2) % 1, s = Math.floor(b * 2) % 2 ? 1 : -1; const mv = s > 0 ? 'L' : 'R'; p.foot[mv].z = .12 * Math.sin(TAU * ph); p.foot[mv].lift = .05 * Math.max(0, Math.sin(Math.PI * ph)); p.foot[mv === 'L' ? 'R' : 'L'].z = -.03; p.hips.y = -.04 + dip(b * 2, .015); p.torso.lean = .16; p.arm.L.flex = .7; p.arm.L.elbow = 1.7; p.arm.R.flex = .7; p.arm.R.elbow = 1.7; p.arm.L.abd = .4; p.arm.R.abd = .4; return p; },
    point(b) { const p = base(); p.hips.y = dip(b, .03) - .02; p.torso.lean = .12; const i = Math.floor(b) % 4; const k = (i === 1 || i === 3) ? ease(clamp((b % 1) * 3, 0, 1)) : 1 - ease(clamp((b % 1) * 2, 0, 1)); const n = i < 2 ? 'R' : 'L', o = n === 'R' ? 'L' : 'R'; p.arm[n].flex = .4 + 1.0 * k; p.arm[n].elbow = 1.3 - 1.1 * k; p.arm[n].abd = .2 + .3 * k; p.arm[o].flex = .4; p.arm[o].elbow = 1.4; p.torso.twist = (n === 'R' ? -1 : 1) * .2 * k; p.foot.L.x = .06; p.foot.R.x = -.06; return p; },
  },
  trap: {
    bassBounce(b) { const p = base(); p.hips.y = dip(b, .085); p.torso.lean = .2 + .1 * pulse(b, 5); p.neck.nod = .22 * pulse(b, 4) - .05; p.foot.L.x = .08; p.foot.R.x = -.08; for (const n of ['L', 'R']) { p.arm[n].abd = .3; p.arm[n].flex = .5 + .2 * pulse(b, 5); p.arm[n].elbow = 1.1 + .3 * pulse(b, 5); } return p; },
    gesture(b) { const p = base(); p.hips.y = dip(b, .05); p.torso.lean = .15; stepSide(p, b, .07, 4); const s = Math.floor(b) % 2 ? 1 : -1; const n = s > 0 ? 'L' : 'R', o = s > 0 ? 'R' : 'L'; p.arm[n].flex = 1.0 + .2 * pulse(b, 6); p.arm[n].elbow = 1.5; p.arm[n].wflex = -.4 * pulse(b, 8); p.arm[o].flex = .3; p.arm[o].elbow = 1.0; p.neck.turn = -s * .18; return p; },
    headbob(b) { const p = base(); p.hips.y = dip(b, .045); p.torso.lean = -.05 + .06 * pulse(b); p.neck.nod = .28 * pulse(b, 4) - .08; p.torso.side = .08 * sw(b, 4); p.arm.R.abd = 2.1 + .2 * sw(b, 2); p.arm.R.elbow = .9; p.arm.L.flex = .3; p.arm.L.elbow = .8; p.foot.L.x = .06; p.foot.R.x = -.06; return p; },
  },
  afro: {
    footwork(b) { const p = base(); const ph = (b * 2) % 1, s = Math.floor(b * 2) % 2 ? 1 : -1; const mv = s > 0 ? 'L' : 'R'; p.foot[mv].z = .1 * Math.sin(Math.PI * ph); p.foot[mv].x = s * .06 * Math.sin(Math.PI * ph); p.foot[mv].lift = .06 * Math.sin(Math.PI * ph); p.foot[mv].toe = .35 * Math.sin(Math.PI * ph); p.hips.y = -.05 + dip(b * 2, .02); p.hips.roll = s * .07; p.torso.lean = .22; p.torso.twist = s * .14; for (const [n, q] of [['L', 1], ['R', -1]]) { p.arm[n].flex = .5 - .35 * q * s; p.arm[n].elbow = 1.4; p.arm[n].abd = .3; } return p; },
    hipRoll(b) { const p = base(); const a = TAU * b / 2; p.hips.x = .05 * Math.sin(a); p.hips.z = .035 * Math.cos(a); p.hips.roll = -.1 * Math.sin(a); p.hips.y = -.06 + dip(b, .015); p.foot.L.x = .1; p.foot.R.x = -.1; p.torso.side = .08 * Math.sin(a); p.torso.lean = .14; for (const n of ['L', 'R']) { p.arm[n].abd = .9; p.arm[n].elbow = .9; p.arm[n].flex = .3; } p.neck.tilt = -.08 * Math.sin(a); return p; },
    armWave(b) { const p = base(); stepSide(p, b, .12, 2); p.hips.y = dip(b, .05); p.torso.lean = .16; const s = Math.floor(b) % 2 ? 1 : -1; p.arm.L.abd = s > 0 ? 1.6 : .4; p.arm.R.abd = s < 0 ? 1.6 : .4; p.arm.L.elbow = s > 0 ? .7 : 1.3; p.arm.R.elbow = s < 0 ? .7 : 1.3; p.arm.L.wflex = .5 * sw(b * 2, 1); p.arm.R.wflex = -.5 * sw(b * 2, 1); return p; },
  },
  reggaeton: {
    dembowSway(b) { const p = base(); const ph = b % 1; const acc = Math.exp(-((ph - .75 + 1) % 1) * 6); const s = Math.floor(b) % 2 ? 1 : -1; p.hips.x = s * .045 * ease(clamp(ph * 1.5, 0, 1)); p.hips.roll = -s * .1 * acc; p.hips.y = dip(b, .035) - .02; p.foot.L.x = .09; p.foot.R.x = -.09; p.torso.side = s * .05; p.torso.lean = .1; armsBent(p, b, .2, 1.3); p.neck.tilt = s * .06; return p; },
    twoStep(b) { const p = base(); stepSide(p, b, .1, 2); p.hips.y = dip(b, .04); p.torso.lean = .1; for (const n of ['L', 'R']) { p.arm[n].flex = .8; p.arm[n].elbow = 1.5; p.arm[n].abd = .3; } p.torso.twist = .15 * sw(b, 2); return p; },
    upperGroove(b) { const p = base(); p.foot.L.x = .08; p.foot.R.x = -.08; p.hips.y = dip(b, .03) - .02; p.torso.twist = .18 * sw(b, 2); p.torso.side = .06 * sw(b, 1); p.clav.L = .12 * pulse(b, 6); p.clav.R = .12 * pulse(b + .5, 6); p.arm.L.abd = 1.1; p.arm.L.elbow = 1.0; p.arm.R.abd = .3; p.arm.R.flex = .6; p.arm.R.elbow = 1.4; return p; },
  },
  rai: {
    shimmy(b) { const p = base(); const q = sw(b * 2, 1); p.clav.L = Math.max(0, q) * .25; p.clav.R = Math.max(0, -q) * .25; p.torso.twist = .1 * q; stepSide(p, b, .08, 4); p.hips.y = -.02 + dip(b, .02); for (const n of ['L', 'R']) { p.arm[n].abd = 1.5; p.arm[n].elbow = 1.25; p.arm[n].flex = .2; p.arm[n].wflex = .3 * q; } return p; },
    handsUp(b) { const p = base(); p.foot.L.x = .07; p.foot.R.x = -.07; p.hips.y = dip(b, .03) - .02; p.torso.side = .07 * sw(b, 4); p.hips.roll = -.05 * sw(b, 4); for (const [n, s] of [['L', 1], ['R', -1]]) { p.arm[n].abd = 2.45 + .15 * s * sw(b, 2); p.arm[n].elbow = .7; p.arm[n].wdev = .2 * sw(b * 2, 1); p.arm[n].rot = .4; } p.neck.tilt = .07 * sw(b, 4); stepSide(p, b, .05, 4); return p; },
    clapStep(b) { const p = base(); stepSide(p, b, .1, 2); p.hips.y = dip(b, .035); const clap = (Math.floor(b) % 2) ? pulse(b, 9) : 0; for (const n of ['L', 'R']) { p.arm[n].flex = 1.0 + .25 * clap; p.arm[n].elbow = 1.3 - .3 * clap; p.arm[n].abd = .3 - .25 * clap; } p.torso.lean = .06; return p; },
  },
  house: {
    jack(b) { const p = base(); p.torso.lean = .1 + .18 * pulse(b, 4); p.hips.y = dip(b, .05); p.hips.z = -.03 * pulse(b, 4); p.foot.L.x = .07; p.foot.R.x = -.07; armsBent(p, b, .25, 1.2); p.neck.nod = .15 * pulse(b, 4); return p; },
    shuffle(b) { const p = base(); const ph = b % 1, s = Math.floor(b) % 2 ? 1 : -1; const up = s > 0 ? 'L' : 'R', sl = s > 0 ? 'R' : 'L'; p.foot[up].lift = .1 * Math.sin(Math.PI * ph); p.foot[up].z = .06 * Math.sin(Math.PI * ph); p.foot[sl].z = -.08 * ease(ph); p.hips.y = -.03 + dip(b, .02); p.torso.lean = .1; for (const [n, q] of [['L', 1], ['R', -1]]) { p.arm[n].flex = .6 - .4 * q * s; p.arm[n].elbow = 1.3; } return p; },
  },
};
const IDLE = (t) => { const p = neutralPose(); p.hips.x = .015 * Math.sin(t * 1.2); p.torso.side = .02 * Math.sin(t * 1.2); p.neck.turn = .08 * Math.sin(t * .4); p.hips.y = -.005 * (1 + Math.sin(t * 2.4)); return p; };

export class Choreographer {
  constructor(seed = 1) {
    this.dance = 'hiphop'; this.move = null; this.prevMove = null; this.phraseStart = 0; this.len = 8; this.history = [];
    this.random = false; this.userIntensity = .8; this.fade = 1; this.seed = seed; this.offset = 0;
  }
  rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
  setDance(d) { if (MOVES[d] && d !== this.dance) { this.dance = d; this.move = null; } }
  pick(beat) {
    const names = Object.keys(MOVES[this.dance]);
    const avoid = this.random ? this.history.slice(-1) : this.history.slice(-2);
    let opts = names.filter((n) => !avoid.includes(n)); if (!opts.length) opts = names;
    const n = opts[Math.floor(this.rnd() * opts.length)];
    this.prevMove = this.move; this.move = n; this.history.push(n); if (this.history.length > 6) this.history.shift();
    this.phraseStart = Math.floor(beat); this.len = this.random ? (this.rnd() < .5 ? 4 : 8) : 8; this.fade = 0;
  }
  /**
   * Pose cible pour l'instant présent.
   * @param {MusicAnalyzer} m analyse réelle @param {number} t temps (s) @param {number} dt
   */
  pose(m, t, dt) {
    if (!m.live || !m.bpm) return { pose: IDLE(t), synced: false, move: 'repos' };
    const beat = m.beat + this.offset;
    if (!this.move || beat - this.phraseStart >= this.len || beat < this.phraseStart) this.pick(beat);
    const b = beat - this.phraseStart;
    const lib = MOVES[this.dance];
    let p = lib[this.move](b);
    // transition fondue sur un temps depuis le mouvement précédent
    this.fade = Math.min(1, this.fade + dt * m.bpm / 60);
    if (this.prevMove && this.fade < 1 && lib[this.prevMove]) p = blendPose(lib[this.prevMove](b + this.len), p, ease(this.fade));
    // intensité : énergie musicale réelle × réglage ; pause musicale = mouvement réduit
    let I = this.userIntensity * m.intensity * (m.section === 'break' ? .4 : m.section === 'drop' ? 1.2 : 1);
    I = clamp(I, .15, 1.6);
    p = scalePose(p, I);
    // accents sur les vrais événements : kick = bassin et appuis, caisse claire = épaules et bras, charleys = mains
    p.hips.y -= .035 * m.kick * I; p.torso.lean += .07 * m.kick * I;
    p.clav.L += .14 * m.snare * I; p.clav.R += .14 * m.snare * I;
    p.arm.L.elbow += .2 * m.snare * I; p.arm.R.elbow += .2 * m.snare * I;
    p.arm.L.wdev += .25 * m.hat * Math.min(1, m.high * 3); p.arm.R.wdev -= .25 * m.hat * Math.min(1, m.high * 3);
    p.neck.nod += .06 * m.kick * I;
    return { pose: p, synced: true, move: this.move, intensity: I };
  }
}
