/**
 * SIMBA SOUND INTELLIGENCE — contrôleur morceau par morceau.
 *
 * Ce module ne crée AUCUN nœud audio et ne se connecte jamais à la sortie : il pilote la chaîne existante
 * (une seule source MediaElement, un seul AudioContext, SIMBA MASTERING ENGINE entre engine.masterIn et
 * engine.masterOut). Le signal ne peut donc pas être doublé, quel que soit le mode.
 *
 * Rôles :
 *  - modes ORIGINAL / AUTO / HYBRID / MANUAL (changement immédiat, même graphe) ;
 *  - profil sonore propre à chaque morceau (track.sip, IndexedDB) : empreinte du fichier et du contenu (SHA-256),
 *    analyse, paramètres DSP, mode, réglages manuels, dates ; réutilisé tant que le fichier ne change pas ;
 *  - contrôle qualité : rendu réel d'un extrait à travers la chaîne (original, traité, puis chaque traitement retiré
 *    tour à tour), comparaison des mesures ; un traitement sans bénéfice mesuré ou qui dégrade est désactivé,
 *    le gain est plafonné si le limiteur écrase la dynamique ;
 *  - contrôle en écoute : activité du limiteur mesurée en direct, gain réduit si elle reste excessive.
 *
 * Les réglages choisis par l'utilisateur ne sont jamais remplacés automatiquement.
 */

import { sound, saveSound } from './audio.js';
import {
  simMode, effProfile, SIM_MODES, SMART_MODULES, MANUAL_KEYS, manualOf, fpKey, qcKey, validQc, tonalDev, adaptSmart,
  renderThrough, decodeForAnalysis,
} from './mastering.js';

const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const MODES = { ORIGINAL: 'original', AUTO: 'auto', HYBRID: 'hybrid', MANUAL: 'manual' };
const EQ_KEYS = ['low', 'lowmid', 'presence', 'air'];
const TONAL_BANDS = ['sub', 'low', 'lowmid', 'presence', 'air'];

/* =====================================================================
   Empreinte du contenu : SHA-256 de (taille + 256 premiers Ko + 256 derniers Ko).
   Détecte un fichier remplacé même s'il garde le même nom, la même taille et la même durée.
   ===================================================================== */
export async function contentHash(blob) {
  if (!blob || !globalThis.crypto?.subtle) return null;
  const K = 256 * 1024;
  const head = await blob.slice(0, K).arrayBuffer();
  const tail = blob.size > 2 * K ? await blob.slice(blob.size - K).arrayBuffer() : new ArrayBuffer(0);
  const size = new TextEncoder().encode(String(blob.size));
  const all = new Uint8Array(size.length + head.byteLength + tail.byteLength);
  all.set(size, 0); all.set(new Uint8Array(head), size.length); all.set(new Uint8Array(tail), size.length + head.byteLength);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return Array.from(h.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

/* =====================================================================
   Mesures de qualité d'un rendu (toutes indépendantes du volume : bandes relatives aux médiums, PLR, LRA,
   compatibilité mono, activité du limiteur, crête vraie par rapport au plafond).
   ===================================================================== */
export function qcMetrics(profile, gKey, gp) {
  const o = profile?.out || profile || {};
  const dev = tonalDev(o.bands, 'contrôle 22 kHz', gKey, gp);
  const ks = TONAL_BANDS.filter((k) => dev[k] != null && Number.isFinite(dev[k]));
  // Écart à la cible au-delà d'une tolérance de 1,5 dB, moyenné sur les 6 bandes (0 = dans la cible partout).
  // Indépendant du niveau global et de la bande de référence : on retire le décalage moyen des 6 bandes,
  // sinon une coupe de présence qui effleure les médiums décalerait toutes les autres bandes.
  let tonal = null;
  if (ks.length === TONAL_BANDS.length) {
    const vals = [0, ...ks.map((k) => dev[k])];
    const c = vals.reduce((a, v) => a + v, 0) / vals.length;
    tonal = vals.reduce((a, v) => a + Math.max(0, Math.abs(v - c) - 1.5), 0) / vals.length;
  }
  const corr = o.corr;
  return {
    tonal: r2(tonal),
    dev: Object.fromEntries(ks.map((k) => [k, r1(dev[k])])),
    lufs: r1(o.lufs), tp: r1(o.tp), lra: r1(o.lra),
    plr: o.tp != null && o.lufs != null ? r1(o.tp - o.lufs) : null,
    monoLoss: corr != null ? r1(-10 * Math.log10(Math.max(0.02, (1 + corr) / 2))) : null,
    lim: profile?.lim ? { pct1: profile.lim.pct1, worst: profile.lim.worst } : null,
    clips: o.clips ?? 0,
  };
}

/** Extrait de 20 s : passage le plus fort (sections Genre IQ), sinon milieu du morceau. */
function pickExcerpt(dec, track, seconds = 20) {
  const rate = dec.sampleRate, len = Math.min(dec.length, Math.round(seconds * rate));
  let start = Math.max(0, Math.floor((dec.length - len) / 2));
  const secs = (track.gx?.sections || []).filter((x) => x.end - x.start >= 6 && x.end * rate <= dec.length + rate);
  if (secs.length) {
    const best = secs.slice().sort((a, b) => (b.L ?? 0) - (a.L ?? 0))[0];
    start = Math.round(((best.start + best.end) / 2 - seconds / 2) * rate);
  }
  start = Math.max(0, Math.min(dec.length - len, start));
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ex = new OAC(2, len, rate).createBuffer(2, len, rate);
  for (let c = 0; c < 2; c++) ex.copyToChannel(dec.getChannelData(Math.min(c, dec.numberOfChannels - 1)).subarray(start, start + len), c);
  return { ex, len, rate, start };
}

/**
 * CONTRÔLE QUALITÉ hors ligne.
 * 1. Rendu de l'original et du traitement décidé (même extrait, même chaîne que la lecture : filtres natifs + processeur).
 * 2. Chaque traitement actif est retiré à son tour et son effet est mesuré :
 *    - corrections tonales (EQ, graves, clarté vocale) : gardées seulement si elles rapprochent réellement de la cible ;
 *    - protections dynamiques (EQ dynamique, de-esser) : gardées si elles ne dégradent rien de mesurable ;
 *    - image (compatibilité mono) : gardée seulement si la perte en mono diminue réellement.
 *    Une réduction de dynamique de plus de 1 dB imputable à un traitement le désactive.
 * 3. Loudness : si le limiteur travaille trop (plus de 1 % du temps au-delà de 1 dB, ou plus de 3 dB de réduction,
 *    ou dynamique réduite de plus de 1,5 dB), le gain est réduit par paliers et plafonné.
 * 4. Vérification finale contre l'original ; si l'équilibre tonal reste moins bon, les corrections tonales sont retirées.
 * Les traitements choisis explicitement par l'utilisateur (HYBRID) ne sont pas modifiés.
 */
export async function qualityCheck(track, { gp = null, live = null, dec = null, onStep = null } = {}) {
  const t0 = performance.now();
  const S = sound.master;
  onStep?.('Décodage…');
  dec = dec || await decodeForAnalysis(track);
  const { ex, len, rate, start } = pickExcerpt(dec, track);
  let renders = 0;
  const st0 = adaptSmart(track.mx, track, live, gp, { noQc: true });
  const gKey = st0.genre;
  const render = async (st) => {
    // Courte pause entre deux rendus : le calcul hors ligne ne concurrence pas la lecture en cours
    if (renders) await new Promise((r) => setTimeout(r, 120));
    renders++;
    const p = st ? { ...st.params, off: false, bypass: false } : { off: true, gain: 0 };
    const r = await renderThrough(ex, len, rate, p, st ? st.eq : null, 2, st ? st.gp : null, true);
    return qcMetrics(r.profile, gKey, gp);
  };
  onStep?.('Rendu de l’original…');
  const O = await render(null);
  onStep?.('Rendu du traitement…');
  const A = await render(st0);
  const modules = {}, disabled = {}, checks = [];
  const force = {};
  // 2. Effet de chaque traitement (retiré à son tour)
  for (const k of ['eq', 'bass', 'vocal', 'dyn', 'deess', 'img']) {
    const m = st0.modules?.[k];
    if (!m?.on) continue;
    if (m.forced) { modules[k] = { verdict: 'user', why: 'Choisi par toi : conservé tel quel' }; continue; }
    onStep?.(`Mesure de l’effet : ${SMART_MODULES.find((x) => x[0] === k)[1]}…`);
    const B = await render(adaptSmart(track.mx, track, live, gp, { noQc: true, force: { [k]: false } }));
    const plrCost = B.plr != null && A.plr != null ? r1(B.plr - A.plr) : 0; // > 0 : le traitement réduit la dynamique
    let keep = true, why = '';
    if (k === 'eq' || k === 'bass' || k === 'vocal') {
      const gain = A.tonal != null && B.tonal != null ? r2(B.tonal - A.tonal) : null;
      if (gain == null) { keep = false; why = 'effet non mesurable'; }
      else if (gain < -0.1) { keep = false; why = `éloignait de la cible tonale (écart ${B.tonal} → ${A.tonal} dB)`; }
      else if (gain < 0.1) { keep = false; why = `aucun bénéfice mesuré (écart ${B.tonal} → ${A.tonal} dB)`; }
      else if (plrCost > 1) { keep = false; why = `réduisait la dynamique de ${plrCost} dB`; }
      else why = `rapproche de la cible : écart ${B.tonal} → ${A.tonal} dB`;
    } else if (k === 'img') {
      const gain = A.monoLoss != null && B.monoLoss != null ? r1(B.monoLoss - A.monoLoss) : null;
      if (gain == null || gain < 0.2) { keep = false; why = `aucune amélioration mono mesurée (perte ${B.monoLoss} → ${A.monoLoss} dB)`; }
      else why = `perte en mono ${B.monoLoss} → ${A.monoLoss} dB`;
    } else {
      const worse = A.tonal != null && B.tonal != null ? r2(A.tonal - B.tonal) : 0;
      if (plrCost > 1) { keep = false; why = `réduisait la dynamique de ${plrCost} dB`; }
      else if (worse > 0.3) { keep = false; why = `éloignait de la cible tonale (+${worse} dB)`; }
      else why = `protection sans dégradation mesurée (${!plrCost ? 'dynamique inchangée' : `dynamique ${plrCost > 0 ? '−' : '+'}${Math.abs(plrCost)} dB`})`;
    }
    modules[k] = { verdict: keep ? 'kept' : 'disabled', why, without: { tonal: B.tonal, plr: B.plr, monoLoss: B.monoLoss } };
    if (!keep) { disabled[k] = why; force[k] = false; }
  }
  // 3. Configuration retenue, puis contrôle du limiteur
  let st = Object.keys(force).length ? adaptSmart(track.mx, track, live, gp, { noQc: true, force }) : st0;
  onStep?.('Vérification de la configuration retenue…');
  let C = Object.keys(force).length ? await render(st) : A;
  const heavy = (M) => M.lim && (M.lim.pct1 > 1 || M.lim.worst < -3 || (O.plr != null && M.plr != null && O.plr - M.plr > 1.5));
  let maxOut = null, cut = 0;
  const baseLufs = track.mx?.lufs ?? live?.lufs ?? null; // même référence que le moteur (analyse du fichier prioritaire)
  while (heavy(C) && st.params.gain > -6 && cut < 6 && renders < 14) {
    const step = Math.max(1, Math.min(3, Math.round(-(C.lim?.worst ?? -1) - 1)));
    cut += step;
    st = { ...st, params: { ...st.params, gain: r1(st.params.gain - step) } };
    onStep?.(`Limiteur trop sollicité : essai avec ${-cut} dB…`);
    C = await render(st);
  }
  if (cut && baseLufs != null) {
    maxOut = r1(baseLufs + st.params.gain);
    checks.push(`Limiteur trop sollicité : gain réduit de ${cut} dB (plafond ${maxOut} LUFS)`);
  }
  // 4. Vérification finale contre l'original
  let preserved = false;
  const tonalOn = ['eq', 'bass', 'vocal'].filter((k) => st0.modules?.[k]?.on && !st0.modules[k].forced && !disabled[k]);
  if (tonalOn.length && O.tonal != null && C.tonal != null && C.tonal > O.tonal + 0.15) {
    for (const k of tonalOn) { disabled[k] = `l’ensemble des corrections éloignait de la cible (écart ${O.tonal} → ${C.tonal} dB)`; force[k] = false; modules[k] = { ...modules[k], verdict: 'disabled', why: disabled[k] }; }
    st = adaptSmart(track.mx, track, live, gp, { noQc: true, force });
    if (cut) st = { ...st, params: { ...st.params, gain: r1(st.params.gain - cut) } };
    C = await render(st);
    preserved = true;
  }
  if (C.tp != null && C.tp > S.ceiling + 0.3) checks.push(`Crête ${C.tp} dBTP au-dessus du plafond ${S.ceiling} (mesure à 22 kHz : le limiteur en direct, à la fréquence native, reste la référence)`);
  if (C.clips > O.clips) checks.push('Écrêtage ajouté par le traitement détecté');
  const tonalGain = O.tonal != null && C.tonal != null ? r2(O.tonal - C.tonal) : null;
  const monoGain = O.monoLoss != null && C.monoLoss != null ? r1(O.monoLoss - C.monoLoss) : null;
  const dynLoss = O.plr != null && C.plr != null ? r1(O.plr - C.plr) : null;
  // « Amélioration » seulement au-delà d'un écart net (0,25 dB d'écart tonal moyen ou 0,5 dB de perte mono en moins)
  const verdict = (tonalGain != null && tonalGain >= 0.25) || (monoGain != null && monoGain >= 0.5) ? 'improved'
    : (tonalGain != null && tonalGain < -0.1) || (dynLoss != null && dynLoss > 1.5) ? 'worse' : 'neutral';
  return {
    v: 1, at: Date.now(), fp: fpKey(track), hash: track.sip?.hash || null, cfg: qcKey(track, gp), mode: simMode(),
    excerpt: { start: r1(start / rate), len: r1(len / rate), rate },
    before: O, after: C, modules, disabled, maxOut, preserved, verdict, checks,
    tonalGain, monoGain, dynLoss, renders, ms: Math.round(performance.now() - t0),
  };
}

/* =====================================================================
   Contrôleur
   ===================================================================== */
export class SimbaSoundIntelligence {
  /**
   * @param {object} api { mastering, engine, getTrack, getTracks, putTrack, giq, isBusy, onChange }
   * Aucun nœud audio n'est créé ici : le contrôleur agit uniquement sur le moteur existant.
   */
  constructor(api) {
    if (!api?.mastering || !api?.engine) throw new Error('SIMBA: moteur audio existant requis.');
    this.api = api;
    this.mastering = api.mastering;
    this.trackId = null;
    this.qcBusy = false;
    this.qcTimer = 0;
    this.qcStep = '';
    this.qcError = null;
    this.win = null;          // fenêtre de contrôle en écoute
    this.destroyed = false;
  }

  /* ---------- Modes ---------- */
  getMode() { return Object.keys(MODES).find((k) => MODES[k] === simMode()) || 'AUTO'; }

  /** Changement immédiat : même graphe audio, aucun second chemin (le signal n'est jamais doublé). */
  setMode(mode) {
    const m = MODES[String(mode).toUpperCase()] || (Object.values(MODES).includes(mode) ? mode : null);
    if (!m) throw new Error('SIMBA: mode inconnu.');
    sound.master.sim = m;
    this.mastering.ab(false);
    saveSound();
    this.api.engine.apply();
    this.mastering.update();
    this.api.onChange?.();
    this.schedule();
    return m;
  }

  /* ---------- Morceau en cours ---------- */
  setTrack(t) {
    this.trackId = t?.id ?? null;
    this.win = null;
    clearTimeout(this.qcTimer);
    if (!t) return;
    this.ensureHash(t);
    this.schedule();
  }

  /** Empreinte du contenu : calculée une fois ; si le fichier a changé, l'analyse et le contrôle sont refaits. */
  async ensureHash(t) {
    if (!t?.blob || (t.sip?.hash && t.sip.hashFp === fpKey(t))) return t?.sip?.hash || null;
    let h = null;
    try { h = await contentHash(t.blob); } catch { /* ignore */ }
    if (!h) return null;
    const changed = t.sip?.hash && t.sip.hash !== h;
    t.sip = { ...(t.sip || {}), hash: h, hashFp: fpKey(t) };
    if (changed) {
      // Fichier modifié : mesures périmées retirées ; les réglages de l'utilisateur sont conservés (jamais écrasés)
      t.mx = null; t.gx = null; delete t.sip.qc; delete t.sip.qcLive; delete t.sip.compare;
      t.sip.changedAt = Date.now();
      this.api.reanalyze?.(t);
    }
    this.api.putTrack(t).catch(() => {});
    return h;
  }

  /* ---------- Profil sonore du morceau (track.sip) ---------- */
  /** Met à jour le profil (sans écraser les réglages de l'utilisateur, le contrôle qualité ni l'empreinte). */
  updateProfile(t, extra = {}) {
    if (!t) return;
    const st = this.mastering.state, rec = this.api.giq?.rec(t), m = t.mx || {}, gx = t.gx || {};
    const cur = t.id === this.api.getTrack()?.id;
    t.sip = {
      ...(t.sip || {}), v: 2, id: fpKey(t), at: Date.now(),
      analyzedAt: m.at || t.sip?.analyzedAt || null,
      genre: rec ? { fam: rec.families[0].fam, conf: Math.round(rec.famConf * 100) / 100, profile: rec.profile.id } : t.sip?.genre || null,
      analysis: { lufs: m.lufs ?? null, peak: m.peak ?? null, lra: m.lra ?? null, plr: m.crest ?? null, corr: m.corr ?? null, width: m.width ?? null, bands: m.bands ?? null,
        hf: m.hf ?? null, bpm: gx.bpm ?? null, vocal: gx.vocal ?? null, sib: gx.sib ?? null, kick: gx.kick ?? null, snare: gx.snare ?? null, sections: gx.sections?.length ?? 0, src: m.src || null },
      params: cur && st && !st.params?.off ? {
        mode: simMode(), profile: effProfile(t), at: Date.now(),
        active: st.modules ? Object.entries(st.modules).filter(([, v]) => v.on).map(([k]) => k) : null,
        eq: st.eq, gain: st.params.gain, ceiling: st.params.lim?.ceiling ?? null,
        dyn: st.params.dyn?.on || false, deess: st.params.deess?.on || false, mb: st.params.mb?.on || false, img: st.params.img?.on ? st.params.img.width : null,
      } : t.sip?.params || null,
      user: t.sip?.user || {},
      ...extra,
    };
  }

  saveProfile(t = this.api.getTrack(), extra) {
    if (!t) return;
    this.updateProfile(t, extra);
    this.api.putTrack(t).catch(() => {});
  }

  getSavedProfile(id) { return this.api.getTracks().find((t) => String(t.id) === String(id))?.sip || null; }
  getAllProfiles() { return Object.fromEntries(this.api.getTracks().filter((t) => t.sip).map((t) => [t.id, t.sip])); }

  /* ---------- Réglages manuels ---------- */
  /**
   * HYBRID : ajustements EQ propres au morceau ({ low, lowmid, presence, air }, ±4 dB).
   * MANUAL : EQ CUSTOM (±6 dB) du morceau s'il a des réglages enregistrés, sinon EQ CUSTOM global.
   */
  setManualEQ(settings = {}) {
    const t = this.api.getTrack();
    const mode = simMode();
    if (mode === 'hybrid') {
      if (!t) return;
      const u = this.userOf(t);
      u.eq = EQ_KEYS.map((k, i) => Math.max(-4, Math.min(4, Number(settings[k] ?? u.eq?.[i] ?? 0))));
    } else if (mode === 'manual') {
      const target = manualOf(t) || sound.master;
      target.profile = 'custom';
      target.custom = { ...(target.custom || sound.master.custom), eq: EQ_KEYS.map((k, i) => Math.max(-6, Math.min(6, Number(settings[k] ?? target.custom?.eq?.[i] ?? 0)))) };
    } else throw new Error('SIMBA: choisis HYBRID ou MANUAL pour régler l’EQ.');
    this.commit(t);
  }

  resetEQ() {
    const t = this.api.getTrack();
    if (simMode() === 'hybrid' && t) this.userOf(t).eq = [0, 0, 0, 0];
    else if (simMode() === 'manual') { const target = manualOf(t) || sound.master; target.custom = { ...(target.custom || {}), eq: [0, 0, 0, 0] }; }
    this.commit(t);
  }

  /** MANUAL : enregistre les réglages actuels pour ce morceau (préréglage, modules, EQ, corrections, genre). */
  saveManualForTrack(t = this.api.getTrack()) {
    if (!t) return;
    const src = manualOf(t) || sound.master;
    this.userOf(t).manual = JSON.parse(JSON.stringify(Object.fromEntries(MANUAL_KEYS.map((k) => [k, src[k]]))));
    this.userOf(t).manual.at = Date.now();
    this.commit(t);
  }

  /** MANUAL : le morceau reprend les réglages globaux (suppression demandée explicitement par l'utilisateur). */
  clearManualForTrack(t = this.api.getTrack()) {
    if (!t?.sip?.user?.manual) return;
    delete t.sip.user.manual;
    this.commit(t);
  }

  userOf(t) { t.sip = t.sip || {}; t.sip.user = t.sip.user || {}; return t.sip.user; }

  commit(t) {
    saveSound();
    this.api.engine.apply();
    this.mastering.update();
    if (t) this.saveProfile(t);
    this.api.onChange?.();
    this.schedule();
  }

  /* ---------- Analyse et recommandations (moteur existant) ---------- */
  analyze(t = this.api.getTrack()) {
    const st = this.mastering.state || {};
    return {
      trackId: t?.id ?? null, analyzed: !!t?.mx?.bands, analysis: t?.sip?.analysis || null,
      issues: st.issues || [], decisions: st.decisions || [], modules: st.modules || null, dev: st.dev || null,
      qc: t ? validQc(t, this.gpFor(t)) : null,
    };
  }

  getRecommendations(t = this.api.getTrack()) {
    const st = this.mastering.state;
    if (!st?.modules) return [];
    return SMART_MODULES.filter(([k]) => st.modules[k]).map(([k, label, kind]) => ({ id: k, label, kind, on: st.modules[k].on, why: st.modules[k].why, qc: !!st.modules[k].qc, user: !!st.modules[k].forced }));
  }

  gpFor(t) {
    const M = this.mastering;
    return sound.master.on && effProfile(t) !== 'original' && !M.genreBypass ? M.api.genreProfile?.(t) || null : null;
  }

  /* ---------- Contrôle qualité ---------- */
  needsQc(t) {
    const S = sound.master;
    if (!t || !S.on || S.qc === false || !['auto', 'hybrid'].includes(simMode())) return false;
    if (!t.blob || t.kind === 'video' || !t.mx?.bands || t.mx.error || !this.mastering.ready) return false;
    return !validQc(t, this.gpFor(t));
  }

  /** Lance le contrôle quelques secondes après le début du morceau, si nécessaire et si rien d'autre ne calcule. */
  schedule(delay = 8000) { // laisse le début de la lecture se stabiliser (mise en mémoire tampon sur iPhone)
    clearTimeout(this.qcTimer);
    if (this.destroyed) return;
    this.qcTimer = setTimeout(() => {
      const t = this.api.getTrack();
      if (!this.needsQc(t) || this.qcBusy) return;
      if (this.api.isBusy?.() || document.hidden) { this.schedule(5000); return; }
      this.runQualityCheck(t).catch(() => {});
    }, delay);
  }

  async runQualityCheck(t = this.api.getTrack(), { force = false } = {}) {
    if (!t || this.qcBusy) return null;
    if (!force && !this.needsQc(t)) return validQc(t, this.gpFor(t));
    if (!t.mx?.bands) throw new Error('Analyse du morceau nécessaire avant le contrôle qualité');
    this.qcBusy = true; this.qcError = null; this.qcFor = t.id;
    const step = (s) => { this.qcStep = s; this.api.onQcStep?.(s); };
    try {
      const qc = await qualityCheck(t, { gp: this.gpFor(t), live: this.mastering.liveFor(t), onStep: step });
      t.sip = t.sip || {};
      t.sip.qc = qc;
      this.saveProfile(t);
      if (t.id === this.api.getTrack()?.id) this.mastering.update();
      this.api.onChange?.();
      return qc;
    } catch (e) {
      this.qcError = e.message || String(e);
      this.api.onChange?.();
      throw e;
    } finally { this.qcBusy = false; this.qcStep = ''; this.qcFor = null; }
  }

  /**
   * Contrôle en écoute (mesures réelles du processeur, ~10 par seconde) : si le limiteur réduit de plus de 1 dB
   * pendant plus de 3 % du temps sur 20 s, le gain du morceau est réduit de 1 dB (jusqu'à −4 dB), progressivement.
   */
  onMeter(d) {
    if (this.destroyed || !d || d.off || d.ab || !['auto', 'hybrid'].includes(simMode())) return;
    const t = this.api.getTrack();
    if (!t || d.in.s < -50) return;
    const w = this.win && this.win.id === t.id ? this.win : (this.win = { id: t.id, n: 0, n1: 0, overs: 0 });
    w.n++;
    if ((d.gr?.limMax ?? 0) < -1) w.n1++;
    if (d.out.tpMax > sound.master.ceiling + 0.5) w.overs++;
    if (w.n < 200) return;
    const pct = (w.n1 / w.n) * 100;
    this.win = { id: t.id, n: 0, n1: 0, overs: 0 };
    const cfg = qcKey(t, this.gpFor(t));
    const prev = t.sip?.qcLive?.fp === fpKey(t) && t.sip.qcLive.cfg === cfg ? t.sip.qcLive : null;
    const trim = prev?.trim || 0;
    if (pct > 3 && trim > -4) {
      t.sip = t.sip || {};
      t.sip.qcLive = { fp: fpKey(t), cfg, trim: trim - 1, at: Date.now(), pct: r1(pct), events: [...(prev?.events || []).slice(-4), `${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} : limiteur actif ${r1(pct)} % du temps → −1 dB`] };
      this.saveProfile(t);
      this.mastering.update();
      this.api.onChange?.();
    }
  }

  /* ---------- État ---------- */
  getStatus() {
    const t = this.api.getTrack();
    const st = this.mastering.state;
    const qc = t ? validQc(t, this.gpFor(t)) : null;
    let analysis = 'aucun titre';
    if (t) {
      if (t.kind === 'video') analysis = 'vidéo : mesures en direct uniquement';
      else if (t.mx?.error) analysis = `analyse impossible : ${t.mx.error}`;
      else if (!t.mx) analysis = this.api.isBusy?.() ? 'analyse en cours' : 'en attente d’analyse';
      else analysis = t.mx.bands ? 'analysé' : 'mesure partielle (en direct)';
    }
    return {
      mode: this.getMode(), modeName: SIM_MODES[simMode()]?.name, trackId: t?.id ?? null,
      engine: !this.api.engine.active ? 'moteur non démarré' : !this.mastering.ready ? this.mastering.reason : sound.master.on ? 'actif' : 'désactivé',
      analysis, analyzedAt: t?.mx?.at || null,
      qc: this.qcBusy && this.qcFor === t?.id ? `en cours : ${this.qcStep}` : qc ? 'vérifié' : this.qcError ? `échec : ${this.qcError}` : this.needsQc(t) ? 'à faire' : 'non applicable',
      active: st?.modules ? Object.entries(st.modules).filter(([, v]) => v.on).map(([k]) => k) : [],
      manualForTrack: !!t?.sip?.user?.manual,
    };
  }

  destroy() { this.destroyed = true; clearTimeout(this.qcTimer); }
}
