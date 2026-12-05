// SIMBA MASTERING ENGINE — intelligence (thread principal) : analyse, profils, adaptation, rendu hors ligne.
// Le traitement du son lui-même est fait dans master-worklet.js (thread audio) et par des filtres natifs.
//
// Règles :
//  - aucune mesure inventée : si une valeur n'est pas mesurée, elle vaut null et n'est pas utilisée ;
//  - corrections bornées (EQ ±3 dB, largeur ≤ 1,4, compression douce) et lissées (pas de saut audible) ;
//  - jamais de volume obtenu au prix de la qualité : le gain montant est limité par la crête mesurée ;
//  - ORIGINAL = signal non traité ; A/B = original au même loudness que le traitement.

import { sound, saveSound } from './audio.js';
import { extractFeatures, GX_VERSION } from './genreiq.js';
import { curve as bandsCurve } from './genre-profiles.js';

export const MASTER_PROFILES = {
  original: { name: 'ORIGINAL', sub: 'Son strictement non traité' },
  pure: { name: 'PURE', sub: 'Correction légère et naturelle', eq: 0.35, comp: 0, trans: 0, exc: 0, sat: 0, bass: 0, width: 1, space: 0, dyn: false, deess: false },
  studio: { name: 'STUDIO', sub: 'Équilibré et détaillé', eq: 0.5, comp: 0.6, trans: 0, exc: 0.12, sat: 0.08, bass: 0, width: 1.05, space: 0, dyn: true, deess: 'auto' },
  studiopro: { name: 'STUDIO PRO', sub: 'Traitement dynamique élaboré', eq: 0.6, comp: 1.1, trans: 0.15, exc: 0.18, sat: 0.12, bass: 0.1, width: 1.1, space: 0, dyn: true, deess: 'auto' },
  deepbass: { name: 'DEEP BASS', sub: 'Basses renforcées, sans saturation', eq: 0.45, comp: 0.7, trans: 0.05, exc: 0.05, sat: 0.05, bass: 0.35, width: 1, space: 0, dyn: true, deess: false, bias: { low: 3 } },
  vocals: { name: 'CRYSTAL VOCALS', sub: 'Présence et intelligibilité des voix', eq: 0.55, comp: 0.6, trans: 0, exc: 0.12, sat: 0.04, bass: 0, width: 1, space: 0, dyn: true, deess: true, bias: { lowmid: -1.5, presence: 1.5 }, mudBoost: true },
  wide: { name: 'WIDE STEREO', sub: 'Largeur stéréo maîtrisée', eq: 0.45, comp: 0.5, trans: 0, exc: 0.1, sat: 0.06, bass: 0, width: 1.35, space: 0, dyn: true, deess: 'auto' },
  live: { name: 'LIVE', sub: 'Sensation d’espace contrôlée', eq: 0.4, comp: 0.3, trans: 0.2, exc: 0.08, sat: 0.05, bass: 0, width: 1.15, space: 0.12, dyn: true, deess: 'auto' },
  custom: { name: 'CUSTOM', sub: 'Tous les réglages à toi', eq: 0.6, comp: 1, trans: 0.1, exc: 0.15, sat: 0.1, bass: 0.1, width: 1.1, space: 0, dyn: true, deess: 'auto' },
};

/** Modes de SIMBA SOUND INTELLIGENCE (morceau par morceau). */
export const SIM_MODES = {
  original: { name: 'ORIGINAL', sub: 'Source intacte, aucun traitement' },
  auto: { name: 'AUTO', sub: 'Optimisation propre à chaque morceau, uniquement si elle est utile' },
  hybrid: { name: 'HYBRID', sub: 'Recommandations de l’IA, que tu ajustes (aussi morceau par morceau)' },
  manual: { name: 'MANUAL', sub: 'Contrôle manuel complet de la chaîne DSP' },
};
/** Mode effectif (les anciens réglages sans mode passent en AUTO). */
export const simMode = () => sound.master.sim || 'auto';

/* MANUAL : réglages enregistrés pour un morceau précis (préréglage, modules, EQ CUSTOM, corrections, genre).
   Les réglages globaux (moteur, cible de loudness, plafond, mode léger) restent communs à tous les morceaux. */
export const MANUAL_KEYS = ['profile', 'mods', 'custom', 'auto', 'genre'];
let curTrack = () => null;
/** Le lecteur indique le morceau en cours (pour les réglages MANUAL propres au morceau). */
export function bindCurrentTrack(fn) { curTrack = fn; }
export function manualOf(t = curTrack()) { return simMode() === 'manual' && t?.sip?.user?.manual ? t.sip.user.manual : null; }
/** Réglages effectifs : globaux, remplacés en MANUAL par ceux enregistrés pour le morceau. */
export function settingsFor(t = curTrack()) { const o = manualOf(t); return o ? { ...sound.master, ...o } : sound.master; }

/** Profil de traitement effectif : ORIGINAL → original, AUTO / HYBRID → décisions par morceau, MANUAL → préréglage choisi. */
export function effProfile(t = curTrack()) {
  const m = simMode();
  if (m === 'original') return 'original';
  if (m === 'auto' || m === 'hybrid') return 'smart';
  const p = settingsFor(t).profile;
  return p === 'smart' ? 'custom' : p;
}

/** Profils de genre : points de départ (équilibre tonal visé, dynamique), pas des règles rigides. */
export const GENRES = {
  neutral: { name: 'Neutre', tilt: {} , comp: 1 },
  rap: { name: 'Rap / Hip-Hop', re: /rap|hip.?hop|trap|drill|grime/i, tilt: { sub: 3, low: 2, air: -0.5 }, comp: 1 },
  afro: { name: 'Afro / Amapiano', re: /afro|amapiano|ndombolo|coup[eé].?d[eé]cal[eé]|kompa|zouk|dancehall|reggaeton/i, tilt: { sub: 2.5, low: 1.5, presence: 0.5 }, comp: 0.9 },
  rnb: { name: 'R&B / Soul', re: /r.?n.?b|soul|funk|neo.?soul/i, tilt: { low: 1, presence: -0.5 }, comp: 0.9 },
  pop: { name: 'Pop', re: /pop|vari[eé]t[eé]|chanson/i, tilt: { presence: 0.5, air: 0.5 }, comp: 1 },
  rock: { name: 'Rock', re: /rock|metal|punk|grunge|indie/i, tilt: { lowmid: 0.5, presence: 1 }, comp: 0.9 },
  electro: { name: 'Électro', re: /electro|edm|house|techno|trance|dubstep|dance|drum.?n.?bass/i, tilt: { sub: 3, air: 1 }, comp: 1 },
  jazz: { name: 'Jazz', re: /jazz|blues|swing/i, tilt: {}, comp: 0.3 },
  classical: { name: 'Classique', re: /classi|baroque|orchestr|opera|symphon/i, tilt: { low: -1, air: -0.5 }, comp: 0 },
  rai: { name: 'Raï', re: /ra[iï]\b|ra[iï] /i, tilt: { presence: 1, lowmid: -0.5 }, comp: 0.9 },
  chaabi: { name: 'Chaâbi', re: /cha[aâ]bi|andalou|gnaou?a|malouf|kabyle/i, tilt: { mid: 1 }, comp: 0.7 },
  acoustic: { name: 'Acoustique', re: /acousti|folk|unplugged|guitare/i, tilt: { lowmid: -0.5, air: 0.5 }, comp: 0.5 },
  voice: { name: 'Podcasts et voix', re: /podcast|speech|spoken|voix|parl[eé]|audiobook|livre audio|conf[eé]rence/i, tilt: { sub: -6, low: -3, presence: 2 }, comp: 1.2, voice: true },
};

/** Cibles de loudness pour l'écoute musicale (EBU R128 : −23 LUFS est une cible de diffusion, proposée à part). */
export const TARGETS = [
  { v: -16, name: '−16 LUFS', sub: 'Dynamique' },
  { v: -14, name: '−14 LUFS', sub: 'Standard musique' },
  { v: -11, name: '−11 LUFS', sub: 'Fort' },
  { v: -23, name: '−23 LUFS', sub: 'Diffusion EBU R128' },
  { v: null, name: 'Désactivée', sub: 'Pas de normalisation' },
];

export const MODULES = [
  ['hpf', 'Filtres passe-haut / passe-bas'], ['eq', 'Égaliseur paramétrique (tonal)'], ['dyn', 'Égaliseur dynamique'],
  ['mb', 'Compresseur multibande'], ['trans', 'Contrôle des transitoires'], ['exc', 'Excitateur d’harmoniques'],
  ['sat', 'Saturation douce'], ['img', 'Image stéréo'], ['bass', 'Renfort de basses'], ['deess', 'De-esser'],
  ['norm', 'Normalisation du loudness'], ['lim', 'Limiteur True Peak'],
];

// Bandes d'analyse : sub, basses, bas-médiums, médiums, présence, air
const BANDS = ['sub', 'low', 'lowmid', 'mid', 'presence', 'air'];
// Équilibre de référence (dB, relatif à l'énergie totale) MESURÉ avec les filtres d'analyse du processeur
// sur un bruit rose incliné de −1,5 dB/octave (≈ −4,5 dB/oct, pente moyenne d'un mix équilibré).
// Deux jeux : mesure en direct (48 kHz) et analyse rapide (22 kHz, bande « air » limitée à 11 kHz).
export const REF = { sub: -4.3, low: -5.2, lowmid: -8.0, mid: -10.5, presence: -13.1, air: -15.5 };
export const REF22 = { sub: -4.2, low: -5.1, lowmid: -7.9, mid: -10.5, presence: -13.7, air: -18.0 };

export function genreOf(track) {
  const g = track?.genre || '';
  if (!g) return null;
  return Object.keys(GENRES).find((k) => GENRES[k].re?.test(g)) || null;
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r1 = (x) => Math.round(x * 10) / 10;

/**
 * Calcule les paramètres du moteur à partir de la mesure du morceau (ou sans mesure).
 * @returns {{ params, eq: { hp, lp, low, lowmid, presence, air }, decisions: string[], issues: string[], genre }}
 */
/**
 * Crête vraie retenue : la mesure en direct (fréquence native, exacte) seulement si elle a déjà atteint la crête
 * de l'analyse du fichier ; une écoute partielle (intro calme) ne peut que sous-estimer la crête du morceau.
 */
function liveTp(m, live) {
  const a = live?.tp ?? null;
  if (a != null && (m.peak == null || a >= m.peak)) return a;
  return m.tp ?? null;
}

export function adapt(mx, track, live = null, gp = null) {
  const S = settingsFor(track);
  const eff = effProfile(track);
  if (eff === 'smart') return adaptSmart(mx, track, live, gp);
  const P = MASTER_PROFILES[eff] || MASTER_PROFILES.pure;
  const mods = S.mods || {};
  const on = (k, def) => (mods[k]?.on == null ? def : mods[k].on);
  const amt = (k) => (mods[k]?.amt == null ? 1 : mods[k].amt);
  const decisions = [], issues = [];
  const gKey = S.genre !== 'auto' ? S.genre : (gp ? gp.genreKey : null) || genreOf(track) || 'neutral';
  const giqOriginal = sound.giq?.mode === 'original';
  // Intensité des modules selon le mode de mastering (le profil Genre IQ fournit les valeurs de départ)
  const MODE_K = { pure: 0.35, studio: 1, studiopro: 1.2, deepbass: 1, vocals: 0.9, wide: 1, live: 1.1, custom: 1 };
  const mk = MODE_K[eff] ?? 1;
  // Gains du profil Genre IQ par zone (pour ne pas cumuler corrections automatiques et profil)
  const prof = gp ? bandsCurve(gp.bands, [60, 350, 3200, 9000], gp.pre || 0) : [0, 0, 0, 0];
  const G = GENRES[gKey] || GENRES.neutral;
  const auto = S.auto !== false;
  const m = mx || {};
  const lufs = m.lufs ?? live?.lufs ?? null; // analyse du fichier prioritaire (voir adaptSmart)
  const tp = liveTp(m, live);                   // True Peak mesuré en direct (fréquence native), s'il est significatif
  const peak = m.peak ?? null;                  // crête de l'analyse rapide (22 kHz)
  const lra = m.lra ?? null;

  if (eff === 'original') {
    return { params: { off: true, bypass: false }, eq: flatEq(), decisions: ['Signal non traité (aucun filtre, aucun gain)'], issues: [], genre: gKey };
  }

  // --- Diagnostic (seulement à partir de mesures réelles) ---
  const dev = {};
  if (Array.isArray(m.bands) && m.bands.length === 6) {
    const R = /22/.test(m.src || '') ? REF22 : REF;
    BANDS.forEach((b, i) => { dev[b] = m.bands[i] - m.bands[3] - (R[b] - R.mid) - (G.tilt[b] || 0) + (G.tilt.mid || 0); });
    if (dev.sub + dev.low > 6) issues.push(`Basses excessives (+${r1((dev.sub + dev.low) / 2)} dB)`);
    if (dev.low < -4) issues.push(`Basses faibles (${r1(dev.low)} dB)`);
    if (dev.lowmid > 3) issues.push(`Bas-médiums chargés (+${r1(dev.lowmid)} dB)`);
    if (dev.presence > 3) issues.push(`Médiums aigus agressifs (+${r1(dev.presence)} dB)`);
    if (dev.air > 3.5) issues.push(`Aigus agressifs (+${r1(dev.air)} dB)`);
  }
  const plr = lufs != null && (tp ?? peak) != null ? (tp ?? peak) - lufs : null;
  if (lufs != null && lufs < -22) issues.push(`Faible volume (${r1(lufs)} LUFS)`);
  if (plr != null && plr < 8) issues.push(`Déjà très compressé (PLR ${r1(plr)} dB)`);
  if ((tp ?? peak) != null && (tp ?? peak) > -0.3) issues.push(`Crêtes au maximum (${r1(tp ?? peak)} dB${tp != null ? 'TP' : 'FS'}) : risque d’écrêtage`);
  if (m.corr != null && m.corr < 0.3) issues.push(`Stéréo très large / phase (corrélation ${m.corr})`);
  if (m.width != null && m.width < 0.01) issues.push('Quasi mono');
  if (lra != null && lra > 14) issues.push(`Grande dynamique (LRA ${r1(lra)} LU) : préservée`);

  // --- Égalisation tonale (filtres natifs) ---
  const eq = flatEq();
  const k = P.eq * amt('eq');
  if (giqOriginal) decisions.push('Genre IQ ORIGINAL : aucune correction d’égalisation');
  if (gp) decisions.push(`Profil Genre IQ : ${gp.name} (intensité ${Math.round(gp.intensity * 100)} %)`);
  if (on('eq', true) && !giqOriginal) {
    const corr = (d, dead = 1) => (d == null || !auto ? 0 : Math.abs(d) < dead ? 0 : -(d - Math.sign(d) * dead) * k);
    const lowDev = dev.sub != null ? dev.sub * 0.4 + dev.low * 0.6 : null;
    // Coupes jusqu'à −3 dB ; renforts limités à +1,5 dB (éviter basses excessives et aigus agressifs)
    let low = corr(lowDev);
    if (low > 0 && !(dev.sub < -2 && dev.low < -2)) low = 0;   // pas de renfort grave si seul le sub manque (voix, filtrage)
    eq.low = clamp(Math.min(low, 1.5) + (P.bias?.low || 0) * amt('eq') * (lowDev != null && lowDev > 2 ? 0.3 : 1), -3, 4);
    eq.lowmid = clamp(Math.min(corr(dev.lowmid), 1.5) + (P.bias?.lowmid || 0) * amt('eq'), -3, 2);
    eq.presence = clamp(Math.min(corr(dev.presence), 1.5) + (P.bias?.presence || 0) * amt('eq') * (dev.presence > 2 ? 0 : 1), -3, 2.5);
    // Aigus très en retrait (souvent un fichier compressé avec pertes) : on ne « remonte » pas ce qui n'existe plus
    const dull = dev.air != null && dev.air < -4;
    eq.air = clamp(Math.min(corr(dev.air, 1.5), dull ? 1 : 1.5), -3, 1.5);
    if (dull && auto) decisions.push('Aigus très en retrait (fichier compressé ?) : non compensés, l’information absente ne peut pas être restaurée');
    if (eff === 'custom') { const c = S.custom.eq; eq.low += c[0]; eq.lowmid += c[1]; eq.presence += c[2]; eq.air += c[3]; }
    // Le profil Genre IQ ajoute déjà sa couleur : correction auto + profil bornées ensemble (−4 / +3 dB)
    ['low', 'lowmid', 'presence', 'air'].forEach((b, i) => { eq[b] = clamp(eq[b], -4 - Math.min(0, prof[i]), 3 - Math.max(0, prof[i])); });
    for (const b of ['low', 'lowmid', 'presence', 'air']) eq[b] = r1(eq[b]);
    if (eq.low) decisions.push(`Basses ${eq.low > 0 ? '+' : ''}${eq.low} dB (plateau 90 Hz)`);
    if (eq.lowmid) decisions.push(`Bas-médiums ${eq.lowmid > 0 ? '+' : ''}${eq.lowmid} dB (350 Hz)`);
    if (eq.presence) decisions.push(`Présence ${eq.presence > 0 ? '+' : ''}${eq.presence} dB (3,2 kHz)`);
    if (eq.air) decisions.push(`Aigus ${eq.air > 0 ? '+' : ''}${eq.air} dB (plateau 9 kHz)`);
  }
  if (on('hpf', true)) {
    eq.hp = G.voice ? 75 : 25;
    eq.lp = G.voice ? 15000 : 0;
    decisions.push(`Passe-haut ${eq.hp} Hz${eq.lp ? `, passe-bas ${eq.lp / 1000} kHz` : ''}`);
  }

  // --- Dynamique ---
  const compF = P.comp * amt('mb') * (gp ? gp.comp : auto ? G.comp : 1);
  let ratio = 1;
  if (on('mb', compF > 0)) {
    if (!auto || plr == null) ratio = 1 + 0.4 * compF;
    else if (plr < 9) ratio = 1;
    else ratio = 1 + clamp((plr - 9) / 8, 0, 1) * 0.9 * compF;
    ratio = r1(clamp(ratio, 1, 3));
    if (ratio > 1.05) decisions.push(`Compression multibande ${ratio}:1 (douce)`);
    else if (plr != null && plr < 9) decisions.push('Pas de compression ajoutée : morceau déjà compressé');
  }
  const base = lufs != null ? lufs : -16;
  const mbBands = [
    { thr: r1(base + 7), ratio, att: 30, rel: 260, makeup: 0 },
    { thr: r1(base + 5), ratio, att: 15, rel: 180, makeup: 0 },
    { thr: r1(base + 3), ratio: r1(1 + (ratio - 1) * 0.8), att: 6, rel: 120, makeup: 0 },
  ];
  let trans = on('trans', (gp ? gp.trans : P.trans) > 0) ? (gp ? gp.trans * mk : P.trans) * amt('trans') : 0;
  if (plr != null && plr < 8 && trans > 0 && auto) { trans = 0; decisions.push('Transitoires inchangées (compression d’origine trop forte pour être corrigée)'); }
  else if (trans) decisions.push(`Transitoires +${Math.round(trans * 100)} %`);

  let exc = on('exc', (gp ? gp.exc : P.exc) > 0) ? (gp ? gp.exc * mk : P.exc) * amt('exc') : 0;
  if (auto && dev.air != null && (dev.air > 1.5 || dev.air < -4)) exc = 0;
  if (auto && (gKey === 'classical' || gKey === 'jazz')) exc *= 0.3;
  if (exc) decisions.push(`Excitateur ${Math.round(exc * 100)} % (harmoniques ajoutées, rien n’est « restauré »)`);
  let sat = on('sat', (gp ? gp.sat : P.sat) > 0) ? (gp ? gp.sat * mk : P.sat) * amt('sat') : 0;
  if (auto && ['classical', 'jazz', 'acoustic', 'voice'].includes(gKey)) sat = 0;
  if (auto && plr != null && plr < 9 && sat > 0) { sat = 0; decisions.push('Pas de saturation : morceau déjà compressé'); }
  if (sat) decisions.push(`Saturation douce ${Math.round(sat * 100)} %`);
  let bass = on('bass', (gp ? gp.bass + P.bass : P.bass) > 0) ? (gp ? gp.bass * mk + P.bass : P.bass) * amt('bass') : 0;
  if (auto && dev.low != null && dev.low > 2) bass = 0;
  if (bass) decisions.push(`Renfort de basses ${Math.round(bass * 100)} % (harmoniques)`);
  const wBase = gp ? 1 + (gp.width - 1) * mk + Math.max(0, P.width - 1.15) : P.width;
  let width = on('img', wBase !== 1) ? 1 + (wBase - 1) * amt('img') : 1;
  if (auto && m.corr != null && m.corr < 0.4 && width > 1) { width = 1; decisions.push('Pas d’élargissement : corrélation stéréo faible'); }
  width = r1(clamp(width, 0.6, 1.6));
  if (width !== 1) decisions.push(`Largeur stéréo ×${width}, basses mono sous 120 Hz`);
  const autoDe = auto && ((dev.presence ?? 0) > 1.5 || (dev.air ?? 0) > 2 || gKey === 'voice');
  const deess = on('deess', P.deess === true || (gp ? gp.deess === 'on' || (gp.deess === 'auto' && autoDe) : P.deess === 'auto' && autoDe));
  if (deess) decisions.push('De-esser actif');
  const dyn = on('dyn', !!P.dyn);
  if (dyn) decisions.push('Égaliseur dynamique (boue 300 Hz, dureté 3,5 kHz)');

  // --- Loudness Intelligence ---
  let gain = 0;
  const target = S.target;
  if (on('norm', target != null) && target != null) {
    if (lufs == null) decisions.push('Normalisation : en attente de la mesure du loudness');
    else {
      gain = target - lufs - (live?.delta || 0);
      // Préservation de la dynamique et de la qualité : pas plus de ~2 dB de limitation pour gagner du volume
      const pk = tp ?? (peak != null ? peak + 1.5 : null); // crête à 22 kHz : sous-estime le True Peak (jusqu'à ~2 dB mesurés)
      if (gain > 0 && pk != null) {
        const maxUp = S.ceiling - pk + (S.preserve ? 1 : 2.5);
        if (gain > maxUp) { decisions.push(`Gain limité à ${r1(Math.max(0, maxUp))} dB pour préserver la dynamique (crête ${r1(pk)} dB)`); gain = Math.max(0, maxUp); }
      }
      if (S.preserve && lra != null && lra > 14 && gain > 0) gain *= 0.6;
      // Mesure en direct seulement (morceau pas encore analysé) : une intro calme ferait viser un gain excessif
      if (m.lufs == null && gain > 6) { gain = 6; decisions.push('Gain montant limité à +6 dB en attendant l’analyse complète du morceau'); }
      gain = r1(clamp(gain, -15, 18));
      if (gain > 12) decisions.push('Fort relèvement du volume : le bruit de fond de l’enregistrement est relevé aussi');
      decisions.push(`Loudness ${r1(lufs)} → ${target} LUFS : gain ${gain > 0 ? '+' : ''}${gain} dB`);
    }
  }
  const lim = on('lim', true);
  if (lim) decisions.push(`Limiteur True Peak ${S.ceiling} dBTP`);

  const params = {
    off: false, light: !!S.light, match: true,
    dyn: { on: dyn, mud: { f: 300, thr: P.mudBoost ? -8 : -6, max: P.mudBoost ? 4 : 3 }, harsh: { f: 3500, thr: -10, max: 3 } },
    deess: { on: deess, f: 6500, thr: gKey === 'voice' || P.deess === true ? -16 : -14, max: 6 },
    mb: { on: ratio > 1.05, f1: 120, f2: 3500, bands: mbBands },
    trans: { on: trans !== 0, amount: trans },
    bass: { on: bass > 0, amount: bass },
    exc: { on: exc > 0, amount: exc, freq: 3500 },
    sat: { on: sat > 0, drive: 1.6, mix: sat },
    img: { on: width !== 1, width, monoBelow: 120 },
    space: { on: P.space > 0, mix: P.space * amt('img') },
    gain,
    lim: { on: lim, ceiling: S.ceiling, release: 80 },
  };
  return { params, eq, decisions, issues, genre: gKey, gp };
}

function flatEq() { return { hp: 0, lp: 0, low: 0, lowmid: 0, presence: 0, air: 0 }; }

/* =====================================================================
   SIMBA SOUND INTELLIGENCE — moteur de décision « qualité d'abord » (AUTO / HYBRID)
   Priorités : fidélité, équilibre naturel, voix intelligible, graves maîtrisés, aigus sans dureté,
   dynamique préservée, image stable, aucune saturation. Chaque module ne s'active que si une mesure
   montre un bénéfice ; les améliorations subjectives restent désactivées en AUTO.
   Types : « mesurable » (corrige un écart mesuré), « protection » (n'agit que si un risque survient),
   « subjectif » (goût personnel, jamais présenté comme une amélioration objective).
   ===================================================================== */

export const SMART_MODULES = [
  ['hpf', 'Filtre passe-haut', 'protection'], ['eq', 'Égalisation corrective', 'mesurable'], ['bass', 'Correction des graves', 'mesurable'],
  ['vocal', 'Clarté vocale', 'mesurable'], ['dyn', 'EQ dynamique anti-dureté', 'protection'], ['deess', 'De-esser', 'protection'],
  ['mb', 'Compression multibande (écoute en milieu bruyant)', 'subjectif'], ['img', 'Image stéréo / compatibilité mono', 'protection'], ['norm', 'Gestion du loudness', 'mesurable'],
  ['lim', 'Limiteur True Peak', 'protection'], ['trans', 'Transitoires (punch)', 'subjectif'], ['exc', 'Excitateur d’harmoniques', 'subjectif'],
  ['sat', 'Saturation douce', 'subjectif'], ['wide', 'Élargissement stéréo', 'subjectif'],
];

/** Empreinte rapide du fichier (taille | durée | nom) ; l'empreinte du contenu (SHA-256) la complète. */
export const fpKey = (t) => `${t?.blob?.size || 0}|${Math.round(t?.duration || 0)}|${(t?.name || '').slice(-40)}`;

/**
 * Configuration dont dépend un contrôle qualité : si elle change (cible, plafond, profil Genre IQ, réglages du morceau),
 * le contrôle est refait ; les mesures faites avec d'autres réglages ne sont jamais réutilisées.
 */
export function qcKey(track, gp) {
  const S = sound.master, hybrid = simMode() === 'hybrid';
  return [S.target, S.ceiling, S.preserve ? 1 : 0, S.light ? 1 : 0, gp?.prof?.id || gp?.genreKey || '-', sound.giq?.mode || '-',
    hybrid ? `h${JSON.stringify({ m: track?.sip?.user?.mods || {}, e: track?.sip?.user?.eq || [] })}` : 'a'].join('|');
}

/** Écart de chaque bande à la cible tonale (référence neutre inclinée par le genre), en dB, relatif aux médiums. */
export function tonalDev(bands, src, gKey, gp) {
  const G = GENRES[gKey] || GENRES.neutral;
  const tilt = { ...G.tilt };
  if (gp?.prof) { const t = gp.prof.eq10; tilt.sub = (tilt.sub || 0) + t[0] * 0.5; tilt.low = (tilt.low || 0) + t[1] * 0.5; tilt.presence = (tilt.presence || 0) + t[7] * 0.4; tilt.air = (tilt.air || 0) + t[8] * 0.4; }
  const dev = {};
  if (Array.isArray(bands) && bands.length === 6) {
    const R = /22/.test(src || '') ? REF22 : REF;
    BANDS.forEach((b, i) => { dev[b] = bands[i] - bands[3] - (R[b] - R.mid) - (tilt[b] || 0) + (tilt.mid || 0); });
  }
  return dev;
}

/** Contrôle qualité valable pour ce morceau et ces réglages (sinon null). */
export function validQc(track, gp) {
  const q = track?.sip?.qc;
  return q && q.v === 1 && q.fp === fpKey(track) && q.cfg === qcKey(track, gp) ? q : null;
}

export function adaptSmart(mx, track, live = null, gp = null, opt = {}) {
  const S = sound.master, hybrid = simMode() === 'hybrid';
  // Contrôle qualité : traitements désactivés / gain plafonné après mesure (ignoré pendant le contrôle lui-même)
  const qc = opt.noQc ? null : validQc(track, gp);
  const qcLive = opt.noQc ? null : track?.sip?.qcLive?.fp === fpKey(track) && track.sip.qcLive.cfg === qcKey(track, gp) ? track.sip.qcLive : null;
  const gx = track?.gx && !track.gx.failed ? track.gx : null;
  // Réglages utilisateur (HYBRID) : globaux, puis propres au morceau
  const user = hybrid ? { ...(S.mods || {}), ...(track?.sip?.user?.mods || {}) } : {};
  const trim = hybrid ? track?.sip?.user?.eq || [0, 0, 0, 0] : [0, 0, 0, 0];
  const mods = {};
  const decide = (k, on, why, amount = null) => {
    const u = user[k];
    const forced = u?.on != null;
    const test = opt.force?.[k];                 // contrôle qualité : module retiré pour mesurer son effet
    // Désactivé par le contrôle qualité (dégradation mesurée ou aucun bénéfice) — sauf choix explicite de l'utilisateur
    const qcOff = !forced && on && !!qc?.disabled?.[k];
    const fin = test != null ? test : forced ? u.on : qcOff ? false : on;
    const amt = u?.amt != null ? u.amt : 1;
    const label = forced ? `${why} — ${u.on ? 'activé' : 'désactivé'} par toi` : qcOff ? `Désactivé par le contrôle qualité : ${qc.disabled[k]}` : why;
    mods[k] = { on: fin, why: label, amount: amount != null ? amount * amt : null, forced, qc: qcOff, kind: SMART_MODULES.find((x) => x[0] === k)[2] };
    return fin;
  };
  const decisions = [], issues = [];
  const m = mx || {};
  // Loudness : l’analyse du fichier entier fait foi ; la mesure en direct ne sert que si le morceau n’est pas analysé
  // (sinon une mesure de la première seconde, intro calme, pouvait l’emporter quelques secondes après l’analyse).
  const lufs = m.lufs ?? live?.lufs ?? null, tp = liveTp(m, live), peak = m.peak ?? null, lra = m.lra ?? null;
  const plr = lufs != null && (tp ?? peak) != null ? (tp ?? peak) - lufs : null;
  const corr = m.corr ?? null, width = m.width ?? null;
  const monoLoss = corr != null ? -10 * Math.log10(Math.max(0.02, (1 + corr) / 2)) : null;
  const hf = live?.hf ?? m.hf ?? null, clips = live?.clips ?? m.clips ?? 0;
  const gKey = (gp ? gp.genreKey : null) || genreOf(track) || 'neutral';
  const G = GENRES[gKey] || GENRES.neutral;
  // Cible tonale : neutre, inclinée par le genre (Genre IQ = référence, pas une couleur imposée)
  const dev = tonalDev(m.bands, m.src, gKey, gp);
  const has = (x) => x != null && !Number.isNaN(x);
  const vocalPresent = gx ? gx.vocal >= 0.35 || gKey === 'voice' : gKey === 'voice';

  // --- Diagnostic ---
  if (has(dev.sub) && dev.sub + dev.low > 5) issues.push(`Graves en excès (+${r1((dev.sub + dev.low) / 2)} dB par rapport à la cible)`);
  if (has(dev.lowmid) && dev.lowmid > 2) issues.push(`Bas-médiums chargés (+${r1(dev.lowmid)} dB) : masquent la voix`);
  if (has(dev.presence) && dev.presence > 2) issues.push(`Médiums aigus durs (+${r1(dev.presence)} dB)`);
  if (has(dev.air) && dev.air > 3) issues.push(`Aigus agressifs (+${r1(dev.air)} dB)`);
  if (lufs != null && lufs < -22) issues.push(`Faible volume (${r1(lufs)} LUFS)`);
  if (plr != null && plr < 8) issues.push(`Déjà très compressé (PLR ${r1(plr)} dB) : la dynamique perdue ne se restaure pas`);
  if (clips > 2) issues.push(`Écrêtage présent dans la source (${clips} zones) : non réparable, aucun gain ajouté au-dessus`);
  if (hf != null && hf < -42) issues.push('Aigus au-delà de 15 kHz quasi absents : fichier compressé avec pertes probable (information non récupérable)');
  if (monoLoss != null && monoLoss > 3) issues.push(`Compatibilité mono faible (perte ${r1(monoLoss)} dB en mono)`);
  if (gx?.sib >= 0.05 && vocalPresent) issues.push(`Sibilances marquées (indice ${Math.round(gx.sib * 100)} %)`);
  if (lra != null && lra > 14) issues.push(`Grande dynamique (LRA ${r1(lra)} LU) : préservée`);

  // --- Décisions ---
  const eq = flatEq();
  const giqOriginal = sound.giq?.mode === 'original';
  decide('hpf', true, G.voice ? 'Voix : graves parasites sous 75 Hz retirés' : 'Infra-graves inaudibles (< 25 Hz) retirés : marge et graves plus nets');
  eq.hp = mods.hpf.on ? (G.voice ? 75 : 25) : 0;
  // Égalisation corrective : seulement au-delà d'une zone morte de 1,5 dB, coupes ≤ 3 dB, renforts ≤ 1,5 dB
  const corrF = (d, dead = 1.5, k = 0.5) => (!has(d) || Math.abs(d) < dead ? 0 : -(d - Math.sign(d) * dead) * k);
  const eqNeed = !giqOriginal && (Math.abs(corrF(dev.presence)) > 0.2 || Math.abs(corrF(dev.air, 2)) > 0.2);
  if (decide('eq', eqNeed, eqNeed ? 'Écart tonal mesuré dans les médiums aigus / aigus' : giqOriginal ? 'Genre IQ ORIGINAL : aucune égalisation' : has(dev.mid) ? 'Équilibre tonal déjà proche de la cible' : 'Équilibre tonal non mesuré')) {
    eq.presence = clamp(Math.min(corrF(dev.presence), 1.5), -3, 1.5);
    const dull = has(dev.air) && dev.air < -4;
    eq.air = dull ? 0 : clamp(Math.min(corrF(dev.air, 2), 1.5), -3, 1.5);
    if (dull) decisions.push('Aigus en retrait non compensés : rien à restaurer dans un fichier compressé');
  }
  const lowDev = has(dev.sub) ? dev.sub * 0.4 + dev.low * 0.6 : null;
  const bassNeed = !giqOriginal && has(lowDev) && (lowDev > 2 || (dev.sub < -3 && dev.low < -3));
  if (decide('bass', bassNeed, bassNeed ? (lowDev > 2 ? `Graves en excès de ${r1(lowDev)} dB` : 'Graves nettement en retrait') : 'Graves équilibrés')) {
    eq.low = clamp(lowDev > 2 ? -(lowDev - 1.5) * 0.5 : 1.2, -3, 1.5);
  }
  const vocNeed = !giqOriginal && vocalPresent && has(dev.lowmid) && (dev.lowmid > 1.5 || dev.presence < -1.5);
  if (decide('vocal', vocNeed, vocNeed ? (dev.lowmid > 1.5 ? 'Bas-médiums qui masquent la voix' : 'Voix en retrait') : vocalPresent ? 'Voix déjà intelligible' : 'Pas de voix dominante')) {
    if (dev.lowmid > 1.5) eq.lowmid = clamp(-(dev.lowmid - 1) * 0.5, -2.5, 0);
    if (dev.presence < -1.5) eq.presence = clamp(eq.presence + 1, -3, 1.5);
  }
  eq.low += trim[0]; eq.lowmid += trim[1]; eq.presence += trim[2]; eq.air += trim[3];
  for (const b of ['low', 'lowmid', 'presence', 'air']) eq[b] = r1(clamp(eq[b], -6, 6));
  // EQ dynamique : n'agit que pendant les passages durs ou boueux
  const harsh = (has(dev.presence) && dev.presence > 1.5) || (has(dev.air) && dev.air > 2) || (has(dev.lowmid) && dev.lowmid > 2);
  decide('dyn', harsh, harsh ? 'Dureté / boue mesurée : correction seulement aux moments concernés' : 'Pas de dureté mesurée');
  const sibNeed = vocalPresent && (gx?.sib ?? 0) >= 0.05;
  decide('deess', sibNeed, sibNeed ? 'Sibilances mesurées sur la voix' : vocalPresent ? 'Sibilances discrètes' : 'Pas de voix');
  // Compression : la dynamique fait partie de la musique ; elle n'est réduite que par choix (écoute dans le bruit)
  decide('mb', false, plr != null && plr < 9 ? 'Déjà compressé : aucune compression ajoutée' : lra != null && lra > 12 ? `Dynamique large (LRA ${r1(lra)} LU) préservée — compression possible pour une écoute dans le bruit` : 'Dynamique naturelle préservée');
  // Image : protection mono si la phase est problématique ; élargissement = subjectif
  const monoProt = monoLoss != null && monoLoss > 3;
  decide('img', monoProt, monoProt ? 'Phase problématique : image resserrée pour la compatibilité mono' : 'Image stable');
  const wideOk = width != null && width < 0.05 && corr != null && corr > 0.8 && !['voice', 'classical'].includes(gKey);
  decide('wide', false, wideOk ? 'Mix très étroit et compatible mono : élargissement possible (goût personnel)' : 'Élargissement non conseillé');
  decide('trans', false, plr != null && plr < 8 ? 'Compression d’origine : transitoires perdues non restaurables' : 'Goût personnel (non activé en AUTO)');
  decide('exc', false, hf != null && hf < -42 ? 'Déconseillé : accentuerait les artefacts de compression' : 'Goût personnel : harmoniques ajoutées, pas d’information restaurée');
  decide('sat', false, plr != null && plr < 9 ? 'Déconseillé sur un morceau déjà compressé' : 'Goût personnel (non activé en AUTO)');
  // Loudness
  let gain = 0;
  if (decide('norm', S.target != null, S.target != null ? 'Volume homogène entre les morceaux' : 'Normalisation désactivée')) {
    if (lufs == null) decisions.push('Loudness : en attente de la mesure');
    else {
      gain = S.target - lufs - (live?.delta || 0);
      const pk = tp ?? (peak != null ? peak + 1.5 : null);
      if (gain > 0 && pk != null) { const maxUp = S.ceiling - pk + (S.preserve ? 1 : 2.5); if (gain > maxUp) { decisions.push(`Gain limité à ${r1(Math.max(0, maxUp))} dB : dynamique préservée plutôt que volume`); gain = Math.max(0, maxUp); } }
      if (clips > 2 && gain > 0) { gain = 0; decisions.push('Source écrêtée : pas de gain montant'); }
      if (S.preserve && lra != null && lra > 14 && gain > 0) gain *= 0.6;
      // Contrôle qualité : au-delà de ce niveau, le limiteur écrasait la dynamique → gain plafonné
      if (qc?.maxOut != null && lufs + gain > qc.maxOut + 0.05) { gain = qc.maxOut - lufs; decisions.push(`Contrôle qualité : gain plafonné (au-delà de ${r1(qc.maxOut)} LUFS, le limiteur écrasait la dynamique)`); }
      if (qcLive?.trim) { gain += qcLive.trim; decisions.push(`Contrôle en écoute : ${r1(qcLive.trim)} dB (limiteur trop sollicité pendant la lecture)`); }
      // Mesure en direct seulement (morceau pas encore analysé) : une intro calme ferait viser un gain excessif
      if (m.lufs == null && gain > 6) { gain = 6; decisions.push('Gain montant limité à +6 dB en attendant l’analyse complète du morceau'); }
      gain = r1(clamp(gain, -15, 18));
      mods.norm.amount = gain;
    }
  }
  decide('lim', true, `Sécurité : n’agit que si une crête dépasse ${S.ceiling} dBTP`);
  const amt = (k, base) => (mods[k].on ? base * (mods[k].amount ?? 1) : 0);
  const params = {
    off: false, light: !!S.light, match: true,
    dyn: { on: mods.dyn.on || mods.vocal.on, mud: { f: 300, thr: mods.vocal.on ? -8 : -6, max: mods.vocal.on ? 4 : 3 }, harsh: { f: 3500, thr: -10, max: 3 } },
    deess: { on: mods.deess.on, f: 6500, thr: gKey === 'voice' ? -16 : -14, max: 6 },
    mb: { on: mods.mb.on, f1: 120, f2: 3500, bands: [{ thr: r1((lufs ?? -16) + 7), ratio: 1.25, att: 30, rel: 260, makeup: 0 }, { thr: r1((lufs ?? -16) + 5), ratio: 1.25, att: 15, rel: 180, makeup: 0 }, { thr: r1((lufs ?? -16) + 3), ratio: 1.2, att: 6, rel: 120, makeup: 0 }] },
    trans: { on: mods.trans.on, amount: amt('trans', 0.15) },
    bass: { on: false, amount: 0 },
    exc: { on: mods.exc.on, amount: amt('exc', 0.12), freq: 3500 },
    sat: { on: mods.sat.on, drive: 1.6, mix: amt('sat', 0.08) },
    img: { on: mods.img.on || mods.wide.on, width: mods.img.on ? 0.85 : r1(1 + amt('wide', 0.15)), monoBelow: 120 },
    space: { on: false, mix: 0 },
    gain,
    lim: { on: mods.lim.on, ceiling: S.ceiling, release: 80 },
  };
  const active = Object.entries(mods).filter(([, v]) => v.on);
  decisions.unshift(active.length ? `Actifs : ${active.map(([k]) => SMART_MODULES.find((x) => x[0] === k)[1]).join(', ')}` : 'Aucun traitement utile : le morceau est restitué tel quel (hors volume)');
  if (gp && hybrid) decisions.push(`Genre IQ : ${gp.name} sert de cible tonale${gp.src !== 'auto' ? ' (choisi par toi)' : ''}`);
  if (qc?.preserved) decisions.push('Contrôle qualité : aucune correction tonale n’améliorait la mesure, l’équilibre d’origine est conservé');
  return { params, eq, decisions, issues, genre: gKey, gp: hybrid && gp?.src !== 'auto' ? gp : null, modules: mods, smart: true, qc, dev };
}

/* =====================================================================
   Moteur (graphe Web Audio) : filtres natifs + AudioWorklet, entre engine.masterIn et engine.masterOut
   ===================================================================== */

export class Mastering {
  /** @param {{ engine, getTrack: () => object, save: (t) => Promise<void>, onMeter?: (m) => void }} api */
  constructor(api) {
    this.api = api;
    this.ready = false;
    this.reason = 'Le moteur démarre à la première lecture';
    this.meter = null;
    this.state = null;     // dernier résultat d'adapt()
    this.live = null;      // mesures en direct du morceau en cours
    this.deltaAcc = null;
  }

  async init() {
    const { engine } = this.api;
    if (this.ready || this.initing || !engine.active) return;
    this.initing = true;
    const ctx = engine.ctx;
    const mk = (type, f, q = 0.707) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = 0; return b; };
    // Filtres neutres tant qu'ils ne sont pas réglés (« peaking » à 0 dB = transparent)
    this.hp = mk('peaking', 25); this.lp = mk('peaking', 18000);
    this.eqLow = mk('lowshelf', 90); this.eqLowmid = mk('peaking', 350, 0.9); this.eqPres = mk('peaking', 3200, 0.9); this.eqAir = mk('highshelf', 9000);
    // Banque d'égalisation SIMBA GENRE IQ : préampli + 34 filtres (EQ graphique jusqu'à 31 bandes + préférences)
    this.giqPre = ctx.createGain();
    this.bank = Array.from({ length: 34 }, () => mk('peaking', 1000, 1));
    this.nodes = [this.hp, this.lp, this.giqPre, ...this.bank, this.eqLow, this.eqLowmid, this.eqPres, this.eqAir];
    try {
      if (!ctx.audioWorklet) throw new Error('AudioWorklet non pris en charge par ce navigateur');
      await ctx.audioWorklet.addModule('js/master-worklet.js');
      this.node = new AudioWorkletNode(ctx, 'simba-master', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      this.node.port.onmessage = (e) => this.message(e.data);
      this.node.onprocessorerror = () => { this.fail('erreur du processeur audio'); };
      engine.masterIn.disconnect();
      [engine.masterIn, ...this.nodes, this.node, engine.masterOut].reduce((a, b) => (a.connect(b), b));
      this.ready = true;
      this.reason = '';
      engine.masterReady = true;
      engine.apply();
      this.setTrack(this.api.getTrack());
    } catch (e) {
      this.fail(e.message || String(e));
    } finally { this.initing = false; }
  }

  /** En cas d'échec : liaison directe (aucun traitement annoncé à tort). */
  fail(why) {
    const { engine } = this.api;
    this.ready = false;
    engine.masterReady = false;
    this.reason = `Moteur de mastering indisponible : ${why}`;
    try { engine.masterIn.disconnect(); this.node?.disconnect(); this.nodes?.forEach((n) => n.disconnect()); engine.masterIn.connect(engine.masterOut); } catch { /* ignore */ }
    engine.apply();
  }

  get active() { return this.ready && sound.master.on && effProfile() !== 'original'; }

  /** Nouveau morceau : réglages issus de son analyse (gain appliqué directement, avant le son). */
  setTrack(t) {
    this.live = null; this.deltaAcc = null; this.liveAt = 0;
    if (!this.ready) return;
    const st = this.compute(t);
    // Numéro de remise à zéro : les mesures émises avant (morceau précédent) seront ignorées
    this.seq = (this.seq || 0) + 1;
    this.meter = null;
    this.node.port.postMessage({ type: 'reset', gain: st.params.gain, seq: this.seq });
  }

  /** Le nouveau morceau sonne réellement : mesures remises à zéro (l'ancien signal tamponné est écarté). */
  markStart() {
    if (!this.ready || !this.state) return;
    this.seq = (this.seq || 0) + 1;
    this.meter = null; this.live = null; this.deltaAcc = null; this.liveAt = 0;
    this.node.port.postMessage({ type: 'reset', gain: this.state.params.gain, seq: this.seq });
  }

  compute(t = this.api.getTrack()) {
    const S = sound.master;
    const gp = S.on && effProfile(t) !== 'original' && !this.genreBypass ? this.api.genreProfile?.(t) || null : null;
    const st = S.on ? adapt(t?.mx, t, this.liveFor(t), gp) : { params: { off: true }, eq: flatEq(), decisions: ['Moteur de mastering désactivé'], issues: [], genre: null };
    // Sécurité : un gain invalide (NaN) rendrait le processeur muet jusqu'au rechargement
    if (st.params && st.params.gain != null && !Number.isFinite(st.params.gain)) st.params.gain = 0;
    this.state = st;
    if (this.ready) {
      this.node.port.postMessage({ type: 'params', p: st.params });
      this.baseEq = st.eq; this.section = null;
      this.applyEq(st.eq);
      // AUTO : le profil Genre IQ est une cible (pas de courbe imposée) ; HYBRID : courbe appliquée si tu l'as choisie
      this.applyGenre(st.smart ? st.gp : gp);
      // Section en cours réévaluée tout de suite (sinon elle attendrait la prochaine mise à jour de position)
      if (st.smart && this.lastTrack === t && this.lastTime != null) this.onTime(t, this.lastTime);
    }
    return st;
  }

  update() { this.compute(); }

  liveFor(t) {
    if (!this.live || this.live.id !== t?.id) return null;
    return this.live;
  }

  /**
   * Adaptation continue par section (intro, couplet, refrain…) : petites corrections de protection seulement
   * (dureté ou graves nettement au-dessus du reste du morceau), jamais de gain par section (dynamique préservée).
   * Transitions lentes (~2,5 s) pour éviter tout effet de pompage.
   */
  onTime(t, time) {
    this.lastTrack = t; this.lastTime = time;
    if (!this.ready || !this.state?.smart || !this.baseEq || !t?.gx?.sections?.length) return;
    const sec = t.gx.sections.find((x) => time >= x.start && time < x.end);
    if (!sec || sec === this.section) return;
    this.section = sec;
    const adj = { low: 0, presence: 0, air: 0 };
    if (sec.H > 2.5 && sec.L >= -1) { adj.presence = -0.75; adj.air = -0.5; }
    if (sec.B > 3) adj.low = -0.75;
    this.sectionAdj = adj;
    this.applyEq({ ...this.baseEq, low: this.baseEq.low + adj.low, presence: this.baseEq.presence + adj.presence, air: this.baseEq.air + adj.air }, 0.8);
  }

  applyEq(eq, T = 0.25) {
    const ctx = this.api.engine.ctx, now = ctx.currentTime; // T = constante de temps (0,25 s ≈ 1 s de transition)
    const setF = (n, type, f, g) => {
      if (n.type !== type) n.type = type;
      n.frequency.setTargetAtTime(f, now, T);
      n.gain.setTargetAtTime(g, now, T);
    };
    if (eq.hp) setF(this.hp, 'highpass', eq.hp, 0); else setF(this.hp, 'peaking', 25, 0);
    if (eq.lp) setF(this.lp, 'lowpass', eq.lp, 0); else setF(this.lp, 'peaking', 18000, 0);
    setF(this.eqLow, 'lowshelf', 90, eq.low);
    setF(this.eqLowmid, 'peaking', 350, eq.lowmid);
    setF(this.eqPres, 'peaking', 3200, eq.presence);
    setF(this.eqAir, 'highshelf', 9000, eq.air);
  }

  /** Profil Genre IQ → banque de filtres natifs (transitions progressives, ~1 s). */
  applyGenre(gp) {
    if (!this.ready) return;
    const ctx = this.api.engine.ctx, now = ctx.currentTime, T = 0.3;
    const bands = gp?.bands || [];
    this.giqPre.gain.setTargetAtTime(10 ** ((gp?.pre || 0) / 20), now, T);
    this.bank.forEach((n, i) => {
      const b = bands[i];
      if (!b) { n.gain.setTargetAtTime(0, now, T); return; }
      if (n.type !== b.type) n.type = b.type;
      n.frequency.setTargetAtTime(b.f, now, T);
      n.Q.setTargetAtTime(b.q || 1, now, T);
      n.gain.setTargetAtTime(b.g, now, T);
    });
  }

  /** Comparaison A/B : l'original, ramené au même loudness que le traitement. */
  ab(original) { if (this.ready) this.node.port.postMessage({ type: 'params', p: { bypass: !!original } }); this.abOn = !!original; }

  message(d) {
    if (d.type !== 'meter') return;
    if ((d.seq || 0) !== (this.seq || 0)) return; // mesure du morceau précédent, arrivée en retard
    this.meter = d;
    this.api.onMeter?.(d);
    const t = this.api.getTrack();
    if (!t || d.off) return;
    // Différence de loudness ajoutée par le traitement (hors gain de normalisation), lissée sur ~10 s
    if (d.out.s > -60 && d.in.s > -60 && !d.ab) {
      const delta = d.out.s - d.gain - d.in.s;
      this.deltaAcc = this.deltaAcc == null ? delta : this.deltaAcc * 0.98 + delta * 0.02;
    }
    // Mesure en direct (fréquence native) : True Peak réel, et loudness si le morceau n'est pas analysé
    const now = Date.now();
    if (now - (this.liveAt || 0) > 4000 && d.in.i > -70) {
      this.liveAt = now;
      const prev = this.live?.id === t.id ? this.live : null;
      // Cohérence : l'analyse du fichier ne sous-estime la crête vraie que d'environ 2 dB (mesuré) ; une crête en direct
      // bien plus haute vient d'un reste du morceau précédent dans le tampon du lecteur → ignorée (le limiteur protège).
      let liveTp = d.in.tpMax > -100 ? d.in.tpMax : null;
      if (liveTp != null && t.mx?.peak != null && liveTp > t.mx.peak + 4) liveTp = null;
      this.live = { id: t.id, lufs: t.mx?.lufs == null ? d.in.i : null, tp: liveTp, delta: this.deltaAcc || 0,
        hf: d.in.hf != null && d.in.s > -50 ? d.in.hf : prev?.hf ?? null, clips: d.in.clips || 0 };
      // Ajustement progressif (le worklet limite la vitesse de variation du gain)
      if (!prev || Math.abs((prev.lufs ?? 0) - (this.live.lufs ?? 0)) > 0.3 || Math.abs((prev.delta || 0) - this.live.delta) > 0.3
        || (prev.hf == null) !== (this.live.hf == null) || (prev.clips <= 2 && this.live.clips > 2)) this.compute(t);
    }
  }

  /** Profil de mesure en direct (BS.1770 à la fréquence native) pour le morceau en cours. */
  requestProfile() {
    return new Promise((resolve) => {
      if (!this.ready) { resolve(null); return; }
      const id = Math.random();
      const h = (e) => { if (e.data.type === 'profile' && e.data.id === id) { this.node.port.removeEventListener('message', h); resolve(e.data.profile); } };
      this.node.port.addEventListener('message', h);
      this.node.port.postMessage({ type: 'profile', id });
      setTimeout(() => resolve(null), 1000);
    });
  }

  /** Réponse en fréquence réelle de l'EQ du mastering (filtres natifs + EQ dynamique en cours). */
  response(freqs) {
    if (!this.ready) return null;
    const { engine } = this.api;
    const nodes = this.nodes.filter((n) => n.getFrequencyResponse); // filtres seulement (le préampli est ajouté à part)
    const cuts = this.meter?.gr.dyn || [0, 0, 0];
    const ctx = engine.ctx;
    const dynNodes = [['peaking', 300, 1.0, -cuts[0]], ['peaking', 3500, 1.2, -cuts[1]], ['highshelf', 5200, 0.7, -cuts[2]]].map(([type, f, q, g]) => {
      const b = this._tmp?.shift() || ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = g; return b;
    });
    const r = engine.response([...nodes, ...dynNodes], freqs);
    this._tmp = dynNodes;
    const preDb = 20 * Math.log10(Math.max(1e-6, this.giqPre.gain.value));
    return r.map((v) => v + preDb);
  }
}

/* =====================================================================
   Analyse avant lecture (hors ligne, sans bloquer l'interface)
   Décodage à 22 050 Hz stéréo puis passage dans le même processeur (rendu hors ligne, autre thread).
   Le True Peak exact est mesuré en direct à la fréquence native pendant la lecture.
   ===================================================================== */

const ANALYSIS_RATE = 22050;

/** Décodage pour l'analyse et le contrôle qualité (22 050 Hz stéréo ; MP3 > 12 Mo : début du fichier). */
export async function decodeForAnalysis(track) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC || !('AudioWorkletNode' in window)) throw new Error('Analyse non prise en charge');
  let data = track.blob;
  const isMp3 = /mpeg|mp3/.test(data.type) || /\.mp3$/i.test(track.name || '');
  if (isMp3 && data.size > 12e6) data = data.slice(0, 12e6);
  const buf = await data.arrayBuffer();
  return new OAC(2, ANALYSIS_RATE, ANALYSIS_RATE).decodeAudioData(buf);
}
export { ANALYSIS_RATE };

export async function analyzeMastering(track, maxSeconds = 420) {
  const dec = await decodeForAnalysis(track);
  const len = Math.min(dec.length, Math.floor(maxSeconds * ANALYSIS_RATE));
  const res = await renderThrough(dec, len, ANALYSIS_RATE, { off: true, light: false }, null);
  const p = res.profile;
  // Caractéristiques de style (SIMBA GENRE IQ) sur le même décodage : aucun calcul en double
  let gx = null;
  try { gx = await extractFeatures(dec, { bands: p.bands, lra: p.lra, crest: p.peak != null && p.lufs != null ? p.peak - p.lufs : null, corr: p.corr, width: p.width }, track.bpm || null); } catch (e) { console.warn('Genre IQ', e); }
  return {
    gx,
    v: 1, src: 'analyse 22 kHz', at: Date.now(),
    lufs: p.lufs, lra: p.lra, peak: p.peak, corr: p.corr, width: p.width, bands: p.bands,
    crest: p.peak != null && p.lufs != null ? r1(p.peak - p.lufs) : null,
    seconds: p.seconds,
  };
}

/** Rendu hors ligne à travers la chaîne (EQ natifs + processeur). Retourne le rendu et le profil d'entrée / sortie. */
export async function renderThrough(buffer, len, rate, params, eq, channels = 1, gp = null, qc = false) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const extra = Math.ceil(rate * 0.004);
  const ctx = new OAC(channels, len + extra, rate);
  await ctx.audioWorklet.addModule('js/master-worklet.js');
  const node = new AudioWorkletNode(ctx, 'simba-master', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { params, qc } });
  let last = null;
  node.port.onmessage = (e) => { if (e.data.type === 'meter') last = e.data; };
  node.port.postMessage({ type: 'params', p: params });
  // Le gain initial est déjà transmis à la création (processorOptions). En rendu hors ligne, un message « reset »
  // peut n'arriver qu'après la fin du rendu et effacer toutes les mesures : jamais envoyé pour le contrôle qualité.
  if (params.gain != null && !qc) node.port.postMessage({ type: 'reset', gain: params.gain });
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  let head = src;
  if (eq) {
    const mk = (type, f, q, g) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = g; return b; };
    const chain = [];
    if (gp) {
      const pre = ctx.createGain(); pre.gain.value = 10 ** ((gp.pre || 0) / 20); chain.push(pre);
      for (const b of gp.bands) chain.push(mk(b.type, b.f, b.q || 1, b.g));
    }
    if (eq.hp) chain.push(mk('highpass', eq.hp, 0.707, 0));
    if (eq.lp) chain.push(mk('lowpass', eq.lp, 0.707, 0));
    chain.push(mk('lowshelf', 90, 0.707, eq.low), mk('peaking', 350, 0.9, eq.lowmid), mk('peaking', 3200, 0.9, eq.presence), mk('highshelf', 9000, 0.707, eq.air));
    for (const n of chain) { head.connect(n); head = n; }
  }
  head.connect(node);
  node.connect(ctx.destination);
  src.start();
  const t0 = performance.now();
  const rendered = await ctx.startRendering();
  const ms = performance.now() - t0;
  // Profil complet demandé au processeur (si le navigateur relaie encore les messages), sinon dernière mesure
  const profile = await new Promise((resolve) => {
    const to = setTimeout(() => resolve(null), 400);
    node.port.onmessage = (e) => { if (e.data.type === 'profile') { clearTimeout(to); resolve(e.data.profile); } else if (e.data.type === 'meter') last = e.data; };
    node.port.postMessage({ type: 'profile', id: 1 });
  });
  const fallback = last ? { lufs: last.in.i > -70 ? r1(last.in.i) : null, lra: r1(last.in.lra), peak: r1(last.in.tpMax), tp: r1(last.in.tpMax), corr: null, width: null, bands: null, seconds: Math.round(len / rate) } : {};
  return { rendered, profile: profile || fallback, out: last?.out, ms, latency: last?.latency ?? (Math.max(16, Math.round(rate * 0.0015)) + 6) / rate };
}

/* =====================================================================
   Mastering hors ligne (bêta) : rendu réel du fichier entier, export WAV. Le fichier original est conservé.
   ===================================================================== */

export async function renderMastered(track, { rate = 44100, bits = 24, onStep, gp = null } = {}) {
  if (track.kind === 'video') throw new Error('Le mastering hors ligne des vidéos n’est pas proposé.');
  if ((track.duration || 0) > 12 * 60) throw new Error('Morceau trop long pour le rendu sur iPhone (12 min maximum).');
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  onStep?.('Décodage du fichier…');
  const dec = await new OAC(2, rate, rate).decodeAudioData(await track.blob.arrayBuffer());
  onStep?.('Analyse complète (fréquence native)…');
  const a = await renderThrough(dec, dec.length, rate, { off: true }, null);
  const mx = { ...track.mx, ...a.profile, tp: a.profile.tp ?? a.profile.peak };
  const st = adapt(mx, track, { lufs: mx.lufs, tp: mx.tp, delta: 0 }, gp);
  onStep?.('Rendu du mastering…');
  let r = await renderThrough(dec, dec.length, rate, st.params, st.eq, 2, gp);
  // L'égalisation et la dynamique changent elles-mêmes le loudness : 2e passe corrigée si la cible est manquée
  const target = sound.master.target;
  if (target != null && r.out && mx.lufs != null && Math.abs(r.out.i - target) > 0.3) {
    onStep?.('Ajustement du loudness (2e passe)…');
    const delta = r.out.i - st.params.gain - mx.lufs;
    const st2 = adapt(mx, track, { lufs: mx.lufs, tp: mx.tp, delta }, gp);
    if (Math.abs(st2.params.gain - st.params.gain) > 0.1) { r = await renderThrough(dec, dec.length, rate, st2.params, st2.eq, 2, gp); st.decisions = st2.decisions; }
  }
  const skip = Math.round(r.latency * rate);
  onStep?.('Écriture du fichier WAV…');
  const wav = encodeWav(r.rendered, skip, dec.length, bits);
  return { wav, before: { lufs: mx.lufs, tp: mx.tp }, after: { lufs: r.out ? r1(r.out.i) : null, tp: r.out ? r1(r.out.tpMax) : null }, decisions: st.decisions, speed: (dec.length / rate) / (r.ms / 1000) };
}

/** WAV PCM 16 bits (dither TPDF) ou 24 bits. */
function encodeWav(buffer, start, length, bits) {
  const ch = buffer.numberOfChannels, n = Math.min(length, buffer.length - start), bps = bits / 8;
  const out = new ArrayBuffer(44 + n * ch * bps), v = new DataView(out);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * ch * bps, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, buffer.sampleRate, true);
  v.setUint32(28, buffer.sampleRate * ch * bps, true); v.setUint16(32, ch * bps, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, n * ch * bps, true);
  const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      let x = data[c][start + i];
      if (bits === 16) {
        x = x * 32767 + (Math.random() - Math.random()); // dither TPDF ±1 LSB
        v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(x))), true); o += 2;
      } else {
        const s = Math.max(-8388608, Math.min(8388607, Math.round(x * 8388607)));
        v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); o += 3;
      }
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

/** Test de performance : temps de calcul réel du traitement complet sur 20 s de signal. */
export async function benchmark(light) {
  const rate = 48000, len = rate * 20;
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const b = new OAC(2, len, rate).createBuffer(2, len, rate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = 0.3 * Math.sin(i * 0.05 + c) + 0.2 * (Math.random() * 2 - 1); }
  const all = { light, dyn: { on: true }, deess: { on: true }, mb: { on: true, bands: [{ ratio: 2 }, { ratio: 2 }, { ratio: 2 }] }, trans: { on: true, amount: 0.2 }, bass: { on: true, amount: 0.2 }, exc: { on: true, amount: 0.15 }, sat: { on: true, mix: 0.1 }, img: { on: true, width: 1.2 }, space: { on: true, mix: 0.1 }, gain: 0 };
  const r = await renderThrough(b, len, rate, all, { hp: 25, lp: 0, low: 1, lowmid: -1, presence: 1, air: 1 }, 2);
  return { speed: 20 / (r.ms / 1000) };
}

export function saveMasterSettings() { saveSound(); }
