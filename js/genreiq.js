// SIMBA GENRE IQ — reconnaissance du style par analyse du son, recommandation de profils, Personal Sound DNA.
//
// CE QUE FAIT RÉELLEMENT CE MODULE
//  1. Mesure des caractéristiques acoustiques sur le signal décodé (tempo, 808 tenues, charleys et roulements,
//     triolets, swing, kick à chaque temps, dembow, backbeat, voix, équilibre tonal, dynamique, largeur).
//  2. Classification locale par prototypes au niveau de la « famille de production » (drill, trap, boom bap,
//     amapiano, raï moderne, house…) avec un niveau de confiance. Ce n'est PAS un réseau de neurones entraîné.
//  3. Apprentissage personnel réel : k plus proches voisins sur les morceaux que l'utilisateur a confirmés.
//  4. Scène / pays : impossibles à déduire du son seul de façon fiable (les scènes partagent les mêmes
//     productions). Ils sont proposés parmi les profils compatibles, à partir d'indices affichés comme tels
//     (tags, langue du titre, préférences apprises). Langue des paroles : non détectable sans modèle vocal.

import { PROFILES, PROFILE_BY_ID, FAMILIES, profileBands, traits } from './genre-profiles.js';

export const GX_VERSION = 1;

/* =====================================================================
   1. Caractéristiques acoustiques
   ===================================================================== */

class BQ {
  constructor(type, f, q, fs) {
    const w = (2 * Math.PI * f) / fs, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
    let b0, b1, b2; const a0 = 1 + al;
    if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; } else { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = (-2 * cs) / a0; this.a2 = (1 - al) / a0;
    this.z1 = 0; this.z2 = 0;
  }
  run(x) { const y = this.b0 * x + this.z1; this.z1 = this.b1 * x - this.a1 * y + this.z2; this.z2 = this.b2 * x - this.a2 * y; return y; }
}

const pause = () => new Promise((r) => setTimeout(r, 0));

/** Autocorrélation normalisée d'un signal d'onsets à un retard fractionnaire. */
function acorr(o, lag, norm) {
  const l0 = Math.floor(lag), fr = lag - l0;
  if (l0 + 1 >= o.length) return 0;
  let s = 0;
  for (let i = 0; i + l0 + 1 < o.length; i++) s += o[i] * (o[i + l0] * (1 - fr) + o[i + l0 + 1] * fr);
  return s / (norm || 1);
}

function onsets(env) {
  const o = new Float32Array(env.length);
  for (let i = 1; i < env.length; i++) { const d = env[i] - env[i - 1]; o[i] = d > 0 ? d : 0; }
  // Moyenne locale retirée (garde les attaques franches)
  const W = 16, out = new Float32Array(o.length); let acc = 0;
  for (let i = 0; i < o.length; i++) { acc += o[i] - (i >= W ? o[i - W] : 0); out[i] = Math.max(0, o[i] - acc / Math.min(W, i + 1)); }
  return out;
}

function tempoFrom(o, fps) {
  // Peigne : battement + 2 et 4 battements (précision), préférence douce pour 70–150 BPM
  let best = 0, bpm = null; const n0 = acorr(o, 0) || 1, scores = [];
  for (let b = 60; b <= 190; b += 0.5) {
    const lag = (60 / b) * fps;
    const s = acorr(o, lag, n0) + 0.6 * acorr(o, lag * 2, n0) + 0.4 * acorr(o, lag * 4, n0);
    const w = Math.exp(-0.5 * (Math.log2(b / 110) / 0.7) ** 2);
    const v = s * (0.55 + 0.45 * w);
    scores.push(v);
    if (v > best) { best = v; bpm = b; }
  }
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length || 1;
  return { bpm, conf: Math.max(0, Math.min(1, (best / mean - 1) / 2)) };
}

const interp = (o, x) => { const i = Math.floor(x), f = x - i; return i < 0 || i + 1 >= o.length ? 0 : o[i] * (1 - f) + o[i + 1] * f; };

/**
 * Histogrammes synchronisés sur le battement : 48 cases sur 2 temps, pour chaque bande.
 * La phase du temps est recalée toutes les 16 battues (tolère une petite erreur de tempo).
 */
function beatHists(bands, guide, P) {
  const H = bands.map(() => new Float64Array(48));
  const win = 16 * P, total = guide.length;
  for (let s = 0; s + win < total; s += win) {
    let bestPh = 0, bestV = -1;
    for (let k = 0; k < 48; k++) {
      const ph = (k / 48) * P; let v = 0;
      for (let b = 0; b < 16; b++) v += interp(guide, s + ph + b * P);
      if (v > bestV) { bestV = v; bestPh = ph; }
    }
    for (let c = 0; c < 8; c++) {
      const base = s + bestPh + c * 2 * P;
      for (let j = 0; j < 48; j++) { const x = base + (j / 48) * 2 * P; bands.forEach((o, i) => { H[i][j] += interp(o, x); }); }
    }
  }
  return H;
}
const E = (h, c, w = 1) => { let s = 0; for (let d = -w; d <= w; d++) s += h[(c + d + h.length) % h.length]; return s; };
const fold = (h2) => Float64Array.from({ length: 24 }, (_, j) => h2[j] + h2[j + 24]);
const sum = (h) => h.reduce((a, b) => a + b, 0) || 1e-9;

function peaks(o, minGap) {
  let m = 0, s = 0; for (const v of o) { m += v; s += v * v; } m /= o.length; const sd = Math.sqrt(Math.max(0, s / o.length - m * m));
  const th = m + 1.2 * sd, out = [];
  for (let i = 1; i < o.length - 1; i++) if (o[i] > th && o[i] >= o[i - 1] && o[i] >= o[i + 1] && (!out.length || i - out[out.length - 1] >= minGap)) out.push(i);
  return out;
}

/**
 * Extrait les caractéristiques d'un AudioBuffer (ou objet { sampleRate, numberOfChannels, getChannelData }).
 * @param {object} buf  signal décodé (22 050 Hz conseillé)
 * @param {object} mx   analyse du mastering (bandes, LRA, crête, corrélation) si disponible
 * @param {number} bpmHint  tempo déjà mesuré (DJ Engine), sinon estimé ici
 */
export async function extractFeatures(buf, mx = null, bpmHint = null) {
  const fs = buf.sampleRate, L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  // Enveloppes sur tout le morceau (sections) ; rythme mesuré sur la partie centrale (150 s maximum)
  const total = L.length;
  const HOP = Math.round(fs / 86), fps = fs / HOP, framesAll = Math.floor(total / HOP);
  if (framesAll < fps * 8) return null;
  const cLen = Math.min(framesAll, Math.round(fps * 150));
  const c0 = Math.max(0, Math.min(Math.round(framesAll * 0.15), framesAll - cLen));
  const frames = framesAll, start = 0;
  const f = {
    sub: new BQ('lp', 60, 0.7, fs), lowA: new BQ('hp', 60, 0.7, fs), lowB: new BQ('lp', 160, 0.7, fs),
    vocA: new BQ('hp', 300, 0.7, fs), vocB: new BQ('lp', 3400, 0.7, fs), midA: new BQ('hp', 150, 0.7, fs), midB: new BQ('lp', 2500, 0.7, fs),
    hiA: new BQ('hp', 6000, 0.7, fs), hiB: new BQ('hp', 6000, 0.7, fs),
  };
  const eSub = new Float32Array(frames), eLow = new Float32Array(frames), eVoc = new Float32Array(frames), eMid = new Float32Array(frames), eHi = new Float32Array(frames), eAll = new Float32Array(frames);
  for (let k = 0; k < frames; k++) {
    let a = 0, b = 0, c = 0, d = 0, e = 0, g = 0;
    for (let i = start + k * HOP, end = i + HOP; i < end; i++) {
      const x = (L[i] + R[i]) * 0.5;
      const s = f.sub.run(x), lo = f.lowB.run(f.lowA.run(x)), v = f.vocB.run(f.vocA.run(x)), m = f.midB.run(f.midA.run(x)), h = f.hiB.run(f.hiA.run(x));
      a += s * s; b += lo * lo; c += v * v; d += h * h; e += x * x; g += m * m;
    }
    eSub[k] = a; eLow[k] = b; eVoc[k] = c; eHi[k] = d; eAll[k] = e; eMid[k] = g;
    if ((k & 4095) === 4095) await pause();
  }
  const lg = (arr) => Float32Array.from(arr, (v) => Math.log10(v + 1e-9) * 10);
  const sections = findSections({ eSub, eLow, eVoc, eHi, eAll }, fps);
  const sib = sibilance(eVoc, eHi);
  // Analyse rythmique : partie centrale uniquement
  const cut = (a) => a.subarray(c0, c0 + cLen);
  const oLow = onsets(lg(cut(eLow))), oMid = onsets(lg(cut(eMid))), oHi = onsets(lg(cut(eHi))), oAll = onsets(lg(cut(eAll)));
  await pause();

  // Tempo
  const oSum = Float32Array.from(oAll, (v, i) => oLow[i] + oMid[i] + 0.5 * oHi[i]);
  let bpm = bpmHint, tconf = 0.5;
  const t = tempoFrom(oSum, fps);
  if (!bpm) { bpm = t.bpm; } tconf = t.conf;
  if (!bpm) return null;
  const P = (60 / bpm) * fps;

  // Charleys : densité et roulements
  const hp = peaks(oHi, 3);
  const secs = cLen / fps;
  const hats = hp.length / secs;
  let fast = 0; for (let i = 1; i < hp.length; i++) if (hp[i] - hp[i - 1] < P / 5) fast++;
  const roll = hp.length > 4 ? fast / (hp.length - 1) : 0;

  // Placement rythmique (histogrammes synchronisés sur le temps)
  const guide = Float32Array.from(oLow, (v, i) => v + oMid[i]);
  const [hLow, hMid, hHi] = beatHists([oLow, oMid, oHi], guide, P);
  const bLow = fold(hLow), bHi = fold(hHi);
  // Triolets : charleys sur 1/3 et 2/3 du temps plutôt que sur les doubles croches
  const t3 = E(bHi, 8) + E(bHi, 16), t4 = E(bHi, 6) + E(bHi, 12) + E(bHi, 18);
  const trip = t3 / (t3 + t4 + 1e-9);
  // Swing : croche jouée aux 2/3 du temps plutôt qu'à la moitié
  const swing = E(bHi, 16) / (E(bHi, 12) + E(bHi, 16) + 1e-9);
  // Grosse caisse sur chaque temps, régulière (four-on-the-floor) / grosse caisse décalée (syncopes)
  const onBeat = E(bLow, 0, 2) / sum(bLow);
  const even = Math.min(E(hLow, 0, 2), E(hLow, 24, 2)) / (Math.max(E(hLow, 0, 2), E(hLow, 24, 2)) + 1e-9);
  const floor = onBeat * even;
  const offKick = 1 - onBeat;
  // Caisse claire sur 2 et 4 (asymétrie entre les deux temps du cycle) ; motif dembow (0,75 et 1,5 temps)
  const m0 = E(hMid, 0, 2), m24 = E(hMid, 24, 2);
  const backbeat = (Math.abs(m0 - m24) / (m0 + m24 + 1e-9)) * ((m0 + m24) / sum(hMid));
  const dembow = Math.max(E(hMid, 18) + E(hMid, 36), E(hMid, 42) + E(hMid, 12)) / sum(hMid);

  // Basses tenues (808) : part du temps où le sub reste proche de son niveau fort
  const sorted = Float32Array.from(eSub).sort();
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 1e-9;
  let held = 0; for (const v of eSub) if (v > p95 * 0.25) held++;
  const subSus = held / frames;
  // Caractère des frappes : force moyenne des attaques de grosse caisse (graves) et de caisse claire (médiums)
  let kick = 0, snare = 0; for (let i = 0; i < oLow.length; i++) { kick += oLow[i]; snare += oMid[i]; }
  kick /= oLow.length; snare /= oMid.length;
  let subShare = 0, allSum = 0; for (let k = 0; k < frames; k++) { subShare += eSub[k]; allSum += eAll[k]; }
  subShare = 10 * Math.log10((subShare + 1e-12) / (allSum + 1e-12));

  // Voix : modulation syllabique (3–8 Hz) de l'enveloppe 300–3400 Hz, rapportée à 0,5–20 Hz
  const env = Float32Array.from(eVoc, (v) => Math.sqrt(v));
  const goertzel = (x, hz) => { const w = (2 * Math.PI * hz) / fps, c = 2 * Math.cos(w); let s1 = 0, s2 = 0; for (let i = 0; i < x.length; i++) { const s0 = x[i] + c * s1 - s2; s2 = s1; s1 = s0; } return s1 * s1 + s2 * s2 - c * s1 * s2; };
  const seg = Math.round(fps * 6); let syl = 0, tot = 0;
  for (let s0 = 0; s0 + seg <= env.length; s0 += seg) {
    const x = env.subarray(s0, s0 + seg); let m = 0; for (const v of x) m += v; m /= x.length;
    const y = Float32Array.from(x, (v) => v - m);
    for (const hz of [3, 4, 5, 6, 7, 8]) syl += goertzel(y, hz);
    for (const hz of [0.5, 1, 1.5, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20]) tot += goertzel(y, hz);
  }
  const vocal = tot ? syl / tot : 0;
  let vocShare = 0; for (let k = 0; k < frames; k++) vocShare += eVoc[k];
  vocShare = vocShare / (allSum + 1e-12);
  // Caractère percussif : force moyenne des attaques
  let perc = 0; for (const v of oAll) perc += v; perc /= oAll.length;

  const b = mx?.bands;
  const rel = (i) => (b ? Math.round((b[i] - b[3]) * 10) / 10 : null);
  return {
    v: GX_VERSION, at: Date.now(), rate: fs,
    bpm: Math.round(bpm * 10) / 10, tempoConf: Math.round(tconf * 100) / 100,
    hats: Math.round(hats * 10) / 10, roll: r2(roll), trip: r2(trip), swing: r2(swing),
    floor: r2(floor), offKick: r2(offKick), backbeat: r2(backbeat), dembow: r2(dembow),
    subSus: r2(subSus), subShare: Math.round(subShare * 10) / 10, vocal: r2(vocal), vocShare: r2(vocShare), perc: r2(perc),
    sub: rel(0), bass: rel(1), lowmid: rel(2), pres: rel(4), air: rel(5),
    lra: mx?.lra ?? null, plr: mx?.crest ?? null, corr: mx?.corr ?? null, width: mx?.width ?? null,
    kick: r2(kick), snare: r2(snare), sib: r2(sib),
    duration: Math.round(framesAll / fps), sections,
  };
}

/**
 * Sibilances : part des instants où l'aigu (> 6 kHz) jaillit brièvement par rapport à la voix (300–3400 Hz),
 * pendant que la voix est présente. Indicateur (les charleys peuvent y contribuer), pas une mesure absolue.
 */
function sibilance(eVoc, eHi) {
  const n = eVoc.length; if (n < 50) return 0;
  const vs = Float32Array.from(eVoc).sort(), vMed = vs[Math.floor(n * 0.5)];
  let hits = 0, voiced = 0;
  for (let i = 10; i < n - 10; i++) {
    if (eVoc[i] < vMed) continue;
    voiced++;
    let loc = 0; for (let j = i - 10; j <= i + 10; j++) loc += eHi[j]; loc /= 21;
    if (eHi[i] > 0.35 * eVoc[i] && eHi[i] > 2.5 * loc) hits++;
  }
  return voiced ? hits / voiced : 0;
}

/**
 * Sections musicales (estimation) : courbe de nouveauté sur le loudness, la part de voix, des graves et des aigus
 * (résolution 1 s, fenêtres de 4 s), frontières ≥ 8 s, puis étiquetage selon l'énergie, la voix et la position.
 */
export function findSections(E, fps) {
  const per = Math.round(fps), S = Math.floor(E.eAll.length / per);
  if (S < 24) return [];
  const L = [], V = [], B = [], H = [];
  for (let s = 0; s < S; s++) {
    let a = 0, v = 0, b = 0, h = 0;
    for (let k = s * per; k < (s + 1) * per; k++) { a += E.eAll[k]; v += E.eVoc[k]; b += E.eSub[k] + E.eLow[k]; h += E.eHi[k]; }
    L.push(10 * Math.log10(a / per + 1e-12)); V.push(v / (a + 1e-12)); B.push(10 * Math.log10(b / (a + 1e-12) + 1e-9)); H.push(10 * Math.log10(h / (a + 1e-12) + 1e-9));
  }
  // Indicateurs standardisés (aucun ne domine), nouveauté = écart entre fenêtres de 4 s avant / après
  const z = (arr) => { let m0 = 0, q0 = 0; for (const x of arr) { m0 += x; q0 += x * x; } m0 /= arr.length; const sd0 = Math.sqrt(Math.max(1e-9, q0 / arr.length - m0 * m0)); return arr.map((x) => (x - m0) / sd0); };
  const zL = z(L), zV = z(V), zB = z(B), zH = z(H);
  const W = 4, nov = new Float64Array(S);
  const mean = (arr, a0, b0) => { let t = 0; for (let i = a0; i < b0; i++) t += arr[i]; return t / (b0 - a0); };
  for (let s = W; s < S - W; s++) {
    nov[s] = Math.abs(mean(zL, s, s + W) - mean(zL, s - W, s)) + Math.abs(mean(zV, s, s + W) - mean(zV, s - W, s))
      + Math.abs(mean(zB, s, s + W) - mean(zB, s - W, s)) + Math.abs(mean(zH, s, s + W) - mean(zH, s - W, s));
  }
  // Seuil robuste (médiane + écart absolu médian) ; frontières choisies par force décroissante, espacées de ≥ 8 s
  const sortedN = Array.from(nov).sort((x, y) => x - y), medN = sortedN[Math.floor(S / 2)];
  const mad = Array.from(nov, (x) => Math.abs(x - medN)).sort((x, y) => x - y)[Math.floor(S / 2)] * 1.4826;
  const cand = [];
  for (let s = W; s < S - W; s++) if (nov[s] > medN + 2 * mad && nov[s] > 0.6 && nov[s] >= nov[s - 1] && nov[s] >= nov[s + 1]) cand.push(s);
  cand.sort((x, y) => nov[y] - nov[x]);
  const cuts = [0];
  for (const c of cand) { if (cuts.length >= 12) break; if (cuts.every((k) => Math.abs(k - c) >= 8) && S - c >= 6) cuts.push(c); }
  cuts.sort((x, y) => x - y);
  cuts.push(S);
  const segs = [];
  for (let i = 0; i < cuts.length - 1; i++) { const a = cuts[i], b = cuts[i + 1]; segs.push({ start: a, end: b, L: mean(L, a, b), V: mean(V, a, b), B: mean(B, a, b), H: mean(H, a, b) }); }
  const sorted = [...L].sort((x, y) => x - y), med = sorted[Math.floor(S / 2)], p75 = sorted[Math.floor(S * 0.75)];
  // Référence de voix : médiane des sections intérieures (intro / outro calmes exclues)
  const inner = segs.filter((g, i) => !((i === 0 || i === segs.length - 1) && g.L < med - 2.5));
  const vs = (inner.length ? inner : segs).map((g) => g.V).sort((x, y) => x - y), vMed = vs[Math.floor(vs.length / 2)];
  // Références : médianes (une intro / outro calme ne doit pas faire paraître tout le reste « trop aigu »)
  const medOf = (arr) => [...arr].sort((x, y) => x - y)[Math.floor(arr.length / 2)];
  const Bm = medOf(B), Hm = medOf(H);
  segs.forEach((g, i) => {
    let label = 'couplet';
    if (g.V < vMed * 0.75) label = 'instrumental';
    else if (g.L >= p75 - 0.5) label = 'refrain';
    if (i === 0 && g.L < med - 2.5) label = 'intro';
    if (i === segs.length - 1 && segs.length > 1 && g.L < med - 2.5) label = 'outro';
    g.label = label;
    g.L = Math.round((g.L - med) * 10) / 10; g.V = Math.round(g.V * 100) / 100;
    g.B = Math.round((g.B - Bm) * 10) / 10; g.H = Math.round((g.H - Hm) * 10) / 10;
  });
  // Pont : section unique de la seconde moitié, différente de toutes les autres (ni refrain ni couplet répétés)
  const late = segs.filter((g, i) => i > 0 && i < segs.length - 1 && g.start > S * 0.5 && g.label === 'couplet');
  for (const g of late) { const close = segs.filter((o) => o !== g && Math.abs(o.L - g.L) < 1.5 && Math.abs(o.B - g.B) < 1.5 && Math.abs(o.H - g.H) < 1.5); if (!close.length) { g.label = 'pont'; break; } }
  return segs;
}
const r2 = (x) => Math.round(x * 100) / 100;

/* =====================================================================
   2. Classification par prototypes (familles de production)
   Chaque critère : [caractéristique, min, max, tolérance, poids]. Score = moyenne pondérée des appartenances.
   Valeurs calibrées sur des signaux de test synthétiques et sur les ordres de grandeur connus des styles.
   ===================================================================== */

const T = (lo, hi) => ['bpmT', lo, hi]; // tempo : accepte aussi la moitié / le double (avec pénalité)
export const PROTOTYPES = {
  trap: [T(130, 165), ['subSus', 0.45, 1, 0.15, 2], ['offKick', 0.55, 1, 0.15, 1.2], ['trip', 0, 0.3, 0.15, 1.2], ['floor', 0, 0.25, 0.12, 0.8], ['dembow', 0, 0.25, 0.1, 0.6]],
  drill: [T(136, 148), ['trip', 0.4, 0.9, 0.15, 2.2], ['subSus', 0.4, 1, 0.15, 1.5], ['offKick', 0.4, 1, 0.15, 1], ['floor', 0, 0.3, 0.12, 0.6]],
  boombap: [T(80, 100), ['subSus', 0, 0.3, 0.12, 1.5], ['trip', 0, 0.3, 0.15, 1], ['dembow', 0, 0.25, 0.08, 0.8], ['perc', 0.5, 3, 0.2, 0.8], ['tempoConf', 0.5, 1, 0.2, 0.6]],
  melodic: [T(120, 160), ['subSus', 0.35, 1, 0.15, 1.2], ['vocal', 0.45, 1, 0.12, 1.4], ['perc', 0, 0.7, 0.25, 0.8], ['trip', 0, 0.35, 0.15, 0.8], ['dembow', 0, 0.25, 0.1, 0.5]],
  cloud: [T(60, 90), ['air', -40, -9, 2, 1], ['perc', 0, 0.5, 0.2, 1.2], ['subSus', 0.25, 1, 0.15, 0.8], ['tempoConf', 0.4, 1, 0.2, 0.5]],
  afro: [T(95, 118), ['offKick', 0.5, 1, 0.12, 1.2], ['dembow', 0.15, 0.32, 0.08, 1], ['subSus', 0.25, 0.6, 0.15, 0.8], ['trip', 0, 0.35, 0.15, 0.6], ['floor', 0, 0.4, 0.15, 0.5]],
  amapiano: [T(106, 118), ['bass', 12, 40, 4, 1.4], ['hats', 7, 40, 2, 1.2], ['subSus', 0.3, 1, 0.15, 1], ['dembow', 0.15, 0.4, 0.1, 0.8], ['trip', 0, 0.3, 0.15, 0.6]],
  dembow: [T(85, 105), ['dembow', 0.3, 1, 0.08, 2.8], ['trip', 0, 0.3, 0.15, 0.8], ['subSus', 0.2, 1, 0.15, 0.6]],
  reggae: [T(60, 85), ['bass', 8, 40, 3, 1], ['perc', 0, 0.6, 0.2, 0.8], ['trip', 0, 0.4, 0.15, 0.5], ['offKick', 0.4, 1, 0.15, 0.6], ['tempoConf', 0.4, 1, 0.2, 0.5]],
  garage: [T(128, 142), ['swing', 0.5, 1, 0.15, 1.4], ['offKick', 0.5, 1, 0.12, 1], ['subSus', 0.35, 1, 0.15, 0.8], ['trip', 0, 0.5, 0.15, 0.6]],
  rnb: [T(60, 100), ['vocal', 0.4, 1, 0.12, 1.4], ['perc', 0, 0.4, 0.2, 1.2], ['subSus', 0.35, 1, 0.15, 1], ['dembow', 0, 0.25, 0.1, 0.5]],
  soul: [T(85, 125), ['subSus', 0, 0.35, 0.15, 1], ['backbeat', 0.08, 1, 0.06, 0.8], ['vocal', 0.3, 1, 0.12, 0.8], ['perc', 0.3, 0.9, 0.2, 0.6], ['lra', 4, 30, 2, 0.8]],
  'maghreb-pop': [T(90, 140), ['trip', 0.6, 1, 0.15, 2.2], ['subSus', 0.15, 0.6, 0.15, 0.6], ['vocal', 0.3, 1, 0.12, 0.5], ['plr', 0, 14, 3, 0.4]],
  'maghreb-trad': [T(70, 140), ['trip', 0.6, 1, 0.15, 2], ['subSus', 0, 0.25, 0.1, 1.2], ['lra', 5, 30, 2, 1], ['plr', 12, 40, 3, 0.8]],
  pop: [T(95, 130), ['vocal', 0.35, 1, 0.12, 1.2], ['floor', 0.1, 0.5, 0.15, 0.6], ['subSus', 0.15, 0.5, 0.15, 0.6], ['perc', 0.4, 1, 0.25, 0.5], ['trip', 0, 0.3, 0.15, 0.6], ['dembow', 0, 0.25, 0.1, 0.5]],
  rock: [T(95, 175), ['subSus', 0, 0.25, 0.1, 1.5], ['pres', -1, 15, 2, 0.8], ['perc', 0.4, 3, 0.2, 0.8], ['trip', 0, 0.2, 0.1, 0.8], ['dembow', 0, 0.15, 0.08, 0.6], ['vocal', 0, 0.5, 0.2, 0.4]],
  metal: [T(100, 200), ['pres', 2, 15, 2, 1.2], ['subSus', 0, 0.25, 0.1, 1], ['hats', 6, 40, 3, 1], ['perc', 0.6, 3, 0.2, 0.8], ['plr', 0, 12, 3, 0.6]],
  house: [T(118, 132), ['floor', 0.3, 1, 0.1, 1.8], ['vocal', 0, 0.4, 0.15, 0.8], ['trip', 0, 0.2, 0.1, 0.8], ['subSus', 0.2, 1, 0.15, 0.6], ['dembow', 0, 0.25, 0.1, 0.6]],
  dnb: [['bpmT', 160, 180], ['subSus', 0.35, 1, 0.15, 1.2], ['hats', 6, 40, 2, 1], ['perc', 0.5, 3, 0.2, 0.8]],
  ambient: [['perc', 0, 0.3, 0.15, 2], ['tempoConf', 0, 0.3, 0.15, 1.2], ['hats', 0, 2, 1.5, 1], ['vocal', 0, 0.35, 0.1, 0.6]],
  jazz: [T(60, 200), ['swing', 0.5, 1, 0.15, 1.2], ['subSus', 0, 0.25, 0.12, 1], ['lra', 6, 30, 2, 1], ['plr', 12, 40, 3, 0.8], ['floor', 0, 0.3, 0.1, 0.6]],
  classical: [['tempoConf', 0, 0.35, 0.15, 1.5], ['lra', 8, 40, 3, 1.8], ['subSus', 0, 0.3, 0.12, 1], ['vocal', 0, 0.35, 0.15, 0.8], ['hats', 0, 4, 2, 0.6]],
  acoustic: [T(60, 140), ['subSus', 0, 0.2, 0.1, 1.2], ['vocal', 0.3, 1, 0.12, 1], ['perc', 0, 0.6, 0.25, 0.8], ['lra', 4, 30, 2, 0.6], ['hats', 0, 5, 2, 0.6]],
  voice: [['vocal', 0.5, 1, 0.12, 2], ['tempoConf', 0, 0.3, 0.15, 1.5], ['sub', -40, 0, 3, 1.2], ['floor', 0, 0.2, 0.1, 0.6]],
};

function member(x, lo, hi, tol) {
  if (x == null || Number.isNaN(x)) return null;
  if (x >= lo && x <= hi) return 1;
  const d = x < lo ? lo - x : x - hi;
  return Math.max(0, 1 - d / (tol || 1e-9));
}

function tempoMember(bpm, lo, hi) {
  const tol = 6;
  return Math.max(member(bpm, lo, hi, tol) ?? 0, 0.85 * (member(bpm * 2, lo, hi, tol) ?? 0), 0.85 * (member(bpm / 2, lo, hi, tol) ?? 0));
}

/** Probabilités des familles (somme = 1) à partir des caractéristiques mesurées. */
export function classifyFamilies(gx) {
  const raw = {};
  for (const [fam, rules] of Object.entries(PROTOTYPES)) {
    let s = 0, w = 0;
    for (const r of rules) {
      if (r[0] === 'bpmT') { s += tempoMember(gx.bpm, r[1], r[2]) * 1.5 * (0.5 + gx.tempoConf); w += 1.5 * (0.5 + gx.tempoConf); continue; }
      const m = member(gx[r[0]], r[1], r[2], r[3]);
      if (m == null) continue; // caractéristique non mesurée : ignorée (pas inventée)
      s += m * r[4]; w += r[4];
    }
    raw[fam] = w ? s / w : 0;
  }
  // Softmax à température : une famille ne gagne nettement que si elle se détache vraiment
  const temp = 0.08, mx = Math.max(...Object.values(raw));
  let z = 0; const p = {};
  for (const [k, v] of Object.entries(raw)) { p[k] = Math.exp((v - mx) / temp); z += p[k]; }
  for (const k of Object.keys(p)) p[k] /= z;
  return { p, raw };
}

/* =====================================================================
   3. Indices de métadonnées (affichés comme tels, jamais seuls)
   ===================================================================== */

const LANG_RE = {
  ar: /[؀-ۿ]/, kab: /[ⴰ-⵿]|\b(azul|tamurt|tayri|a yemma|leqbayel|imazighen)\b/i,
  // Darija / arabizi : mots courants ou chiffres-lettres (3, 7, 9) au milieu de lettres (« 9albi », « 3la »)
  dz: /\b(wesh|bladi|khoya|zahri|rani|nti|ntiya|galbi|habibi|dzair|dz|wlid|bnat|sahbi|yemma|chaba|cheb|cheba)\b|\b[a-z]+[379][a-z]*\b|\b[379][a-z]{2,}\b/i,
  fr: /\b(le|la|les|des|je|tu|pas|mon|ma|mes|toi|moi|c'est|j'|avec|sans|pour|dans|nuit|coeur|cœur|vie|amour)\b/i,
  en: /\b(the|my|you|your|love|i'm|don't|baby|night|girl|money|feat)\b/i,
  es: /\b(el|mi|tu|amor|que|corazón|corazon|noche|bailar|contigo|mami|papi)\b/i,
};

export function metaHints(track) {
  const text = [track?.title, track?.artist, track?.album].filter(Boolean).join(' ');
  const genre = track?.genre || '';
  const langs = Object.entries(LANG_RE).filter(([, re]) => re.test(text)).map(([k]) => k);
  return { genre, langs, text };
}

/* =====================================================================
   4. Recommandation (famille → profils compatibles, scène par indices et apprentissage)
   ===================================================================== */

/** Profil de référence de chaque famille (quand rien n'indique la scène). */
const FAMILY_DEFAULT = { trap: 'us-trap', drill: 'uk-drill', boombap: 'us-boombap', melodic: 'us-melodic', cloud: 'fr-cloud', afro: 'afro-afrobeats', amapiano: 'afro-amapiano', dembow: 'car-reggaeton', reggae: 'car-reggae', garage: 'uk-garage', rnb: 'rnb-contemp', soul: 'soul-classic', 'maghreb-pop': 'rai-modern', 'maghreb-trad': 'chaabi-dz', pop: 'pop-modern', rock: 'rock-classic', metal: 'metal', house: 'house', dnb: 'dnb', ambient: 'ambient', jazz: 'jazz-acoustic', classical: 'symph', acoustic: 'guitvoice', voice: 'podcast' };

const FEATS = ['bpmN', 'hats', 'roll', 'trip', 'swing', 'floor', 'offKick', 'backbeat', 'dembow', 'subSus', 'vocal', 'perc', 'sub', 'bass', 'lowmid', 'pres', 'air', 'lra'];
const SCALE = { bpmN: 40, hats: 8, roll: 0.3, trip: 1, swing: 1, floor: 0.4, offKick: 0.4, backbeat: 0.4, dembow: 0.3, subSus: 0.3, vocal: 0.3, perc: 0.5, sub: 6, bass: 6, lowmid: 4, pres: 4, air: 6, lra: 6 };
/** Vecteur normalisé pour l'apprentissage personnel (tempo ramené à 70–140). */
export function featVec(gx) {
  let b = gx.bpm; while (b > 140) b /= 2; while (b < 70) b *= 2;
  const g = { ...gx, bpmN: b };
  return FEATS.map((k) => (g[k] == null ? null : g[k] / SCALE[k]));
}
function dist(a, b) { let s = 0, n = 0; for (let i = 0; i < a.length; i++) if (a[i] != null && b[i] != null) { s += (a[i] - b[i]) ** 2; n++; } return n ? Math.sqrt(s / n) : 9; }

/**
 * @param {object} track  morceau (avec track.gx)
 * @param {object} dna    préférences personnelles (sound.giq.dna)
 * @param {Array} custom  profils personnalisés
 */
export function recommend(track, dna, custom = []) {
  const gx = track?.gx;
  if (!gx) return null;
  const { p: famP } = classifyFamilies(gx);
  const famRank = Object.entries(famP).sort((a, b) => b[1] - a[1]);
  const hints = metaHints(track);
  const all = [...PROFILES, ...custom.filter((c) => c.fam)];
  // Apprentissage personnel : k plus proches voisins parmi les morceaux confirmés
  const knn = {};
  const ex = dna?.examples || [];
  if (ex.length) {
    const v = featVec(gx);
    const near = ex.map((e) => ({ id: e.id, d: dist(v, e.v) })).sort((a, b) => a.d - b.d).slice(0, 5).filter((e) => e.d < 0.9);
    for (const e of near) knn[e.id] = (knn[e.id] || 0) + (1 - e.d / 0.9);
  }
  // Régions que l'utilisateur choisit le plus souvent (appris)
  const regionPref = {};
  for (const [id, n] of Object.entries(dna?.likes || {})) { const r = PROFILE_BY_ID.get(id)?.region; if (r) regionPref[r] = (regionPref[r] || 0) + n; }
  const regTotal = Object.values(regionPref).reduce((a, b) => a + b, 0);
  const scored = all.map((prof) => {
    let s = famP[prof.fam] || 0;
    const why = [];
    let boost = 1;
    if (prof.meta && hints.genre && prof.meta.test(hints.genre)) { boost += 0.6; why.push('tag du fichier'); }
    else if (prof.meta && prof.meta.test(hints.text)) { boost += 0.25; why.push('titre / artiste'); }
    if (prof.lang && hints.langs.includes(prof.lang)) { boost += 0.35; why.push(`langue du titre (${prof.lang})`); }
    const likes = dna?.likes?.[prof.id] || 0, dislikes = dna?.dislikes?.[prof.id] || 0;
    if (likes) { boost += 0.15 * Math.log1p(likes); why.push('souvent choisi'); }
    if (dislikes) boost -= 0.25 * Math.log1p(dislikes);
    const famTime = dna?.fam?.[prof.fam] || 0;
    if (famTime > 1800) boost += 0.05 * Math.log10(famTime / 1800 + 1);
    if (knn[prof.id]) { boost += 1.2 * knn[prof.id]; why.push('appris de tes choix'); }
    if (regTotal >= 3 && prof.region && regionPref[prof.region]) { const share = regionPref[prof.region] / regTotal; if (share > 0.25) { boost += 0.3 * share; why.push('tes scènes préférées'); } }
    // Sans indice : profil de référence de la famille
    if (FAMILY_DEFAULT[prof.fam] === prof.id) boost += 0.08;
    s *= Math.max(0.05, boost);
    return { prof, s, why };
  }).sort((a, b) => b.s - a.s);
  const z = scored.reduce((a, x) => a + x.s, 0) || 1;
  const top = scored[0];
  const alts = [];
  for (const x of scored.slice(1)) { if (alts.length >= 2) break; alts.push(x); }
  const famConf = famRank[0][1];
  const hesitant = famConf < 0.5 || famRank[0][1] - famRank[1][1] < 0.15;
  return {
    families: famRank.slice(0, 4).map(([k, v]) => ({ fam: k, name: FAMILIES[k], p: v })),
    famConf, hesitant,
    profile: top.prof, profileConf: top.s / z, why: top.why,
    alternatives: alts.map((a) => ({ prof: a.prof, conf: a.s / z, why: a.why })),
    explanation: explain(gx, famRank[0][0], top, hints),
    hints,
  };
}

/** Explication courte, à partir des mesures réelles. */
export function explain(gx, fam, top, hints) {
  const bits = [];
  if (gx.bpm) bits.push(`${Math.round(gx.bpm)} BPM`);
  if (gx.subSus >= 0.35) bits.push(`basses tenues ${Math.round(gx.subSus * 100)} % du temps (808)`);
  else if (gx.subSus <= 0.2) bits.push('peu de basses tenues');
  if (gx.hats >= 6) bits.push(`charleys rapides (${gx.hats}/s)${gx.roll >= 0.08 ? ' avec roulements' : ''}`);
  if (gx.trip >= 1.1) bits.push('rythmique en triolets');
  if (gx.floor >= 0.3) bits.push('grosse caisse sur chaque temps');
  if (gx.dembow >= 0.15) bits.push('motif dembow');
  if (gx.backbeat >= 0.12) bits.push('caisse claire sur 2 et 4');
  if (gx.vocal >= 0.45) bits.push('voix très présente');
  if (gx.lra != null && gx.lra >= 10) bits.push(`grande dynamique (LRA ${gx.lra})`);
  const scene = top.why.length ? `Scène choisie d’après : ${top.why.join(', ')}.` : 'Scène : non déterminable par le son seul — profil le plus général de la famille.';
  return `${bits.slice(0, 4).join(' · ')} → famille ${FAMILIES[fam] || fam}. ${scene}`;
}

/* =====================================================================
   5. Profil effectif (mode, édition HYBRID, Sound DNA) → paramètres du moteur
   ===================================================================== */

export function personalize(prof, giq, { conf = 1, hybrid = null, useDna = true } = {}) {
  if (!prof) return null;
  const base = prof.bands ? prof.bands.map((b) => ({ ...b })) : profileBands(prof);
  const edit = hybrid || null;
  // Intensité : celle du profil, tempérée quand la classification hésite (pas de correction excessive)
  const k = (edit?.intensity ?? prof.intensity ?? 0.8) * (0.55 + 0.45 * Math.min(1, conf * 1.6));
  let bands = (edit?.bands || base).map((b) => ({ ...b, g: b.g * (edit?.bands ? 1 : k) }));
  let pre = edit?.pre ?? prof.pre ?? 0;
  let width = prof.width;
  const dna = giq?.dna;
  if (useDna && dna) {
    // Préférences personnelles : zones graves / voix / aigus (±3 dB max), largeur
    bands = bands.concat([
      { type: 'lowshelf', f: 110, q: 0.7, g: clamp(dna.bass || 0, -3, 3) * 0.6, dna: true },
      { type: 'peaking', f: 2500, q: 0.9, g: clamp(dna.vocal || 0, -3, 3) * 0.6, dna: true },
      { type: 'highshelf', f: 8000, q: 0.7, g: clamp(dna.bright || 0, -3, 3) * 0.6, dna: true },
    ]);
    width = clamp(width + (dna.width || 0) * 0.5, 0.8, 1.4);
  }
  return {
    id: prof.id, name: prof.name, fam: prof.fam, bands, pre,
    comp: prof.comp, width, exc: prof.exc * k, sat: prof.sat * k, deess: prof.deess, trans: prof.trans * k, bass: prof.bass * k,
    intensity: k,
  };
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/* =====================================================================
   6. Personal Sound DNA (apprentissage)
   ===================================================================== */

export function newDna() { return { bass: 0, vocal: 0, bright: 0, width: 0, likes: {}, dislikes: {}, fam: {}, examples: [], edits: 0 }; }

/** L'utilisateur accepte (ou choisit) un profil pour ce morceau : exemple d'apprentissage. */
export function learnAccept(dna, track, profId) {
  dna.likes[profId] = (dna.likes[profId] || 0) + 1;
  if (track?.gx) {
    dna.examples = dna.examples.filter((e) => e.t !== track.id);
    dna.examples.push({ t: track.id, id: profId, v: featVec(track.gx) });
    if (dna.examples.length > 500) dna.examples.splice(0, dna.examples.length - 500);
  }
}
export function learnRefuse(dna, track, profId) {
  dna.dislikes[profId] = (dna.dislikes[profId] || 0) + 1;
  dna.examples = dna.examples.filter((e) => !(e.t === track?.id && e.id === profId));
}
/** Réglages manuels : les préférences graves / voix / aigus suivent lentement les retouches. */
export function learnEdit(dna, prof, bands) {
  const t0 = traits(prof);
  const avg = (lo, hi) => { const sel = bands.filter((b) => b.f >= lo && b.f <= hi && !b.dna); return sel.length ? sel.reduce((s, b) => s + b.g, 0) / sel.length : 0; };
  const d = { bass: avg(20, 200) - t0.bass, vocal: avg(800, 5000) - t0.vocal, bright: avg(6000, 20000) - t0.bright };
  for (const key of ['bass', 'vocal', 'bright']) dna[key] = clamp((dna[key] || 0) * 0.8 + d[key] * 0.2, -3, 3);
  dna.edits = (dna.edits || 0) + 1;
}

export { PROFILES, PROFILE_BY_ID, FAMILIES };
