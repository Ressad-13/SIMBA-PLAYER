// SIMBA Karaoké : chanter sur ses titres, sans la voix.
// - Voix séparée par IA (modèle MDX-Net d'Ultimate Vocal Remover, sur l'appareil, préparée une fois par titre). L'instru et la voix sont jouées par
//   le moteur audio, calées sur le lecteur : curseur « voix originale » de 0 à 100 %, sans changer de fichier.
// - Paroles : celles du titre, sinon reconnues par SIMBA sur la voix séparée (sans l'instru), minutées mot par mot.
// - Micro dans le même moteur audio : niveau, écho, retour casque, enregistrement de la prestation.
// - Note de justesse : hauteur de ta voix comparée à celle de la voix séparée du titre.
// Rien ne quitte l'appareil : seuls les modèles sont téléchargés, une fois.

import { decodeFile, vocalToPcm16k, heavyStart, heavyEnd, crashedBefore } from './transcribe.js';

const STORE = 'simba:karaoke';
const CACHE = 'simba-karaoke';
const keyOf = (id, what) => `/karaoke/${encodeURIComponent(id)}/${what}`;
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function loadStore() {
  const base = { ready: {}, best: {}, level: 0.8, echo: 0.3, monitor: false, voice: 0 };
  try { return { ...base, ...JSON.parse(localStorage.getItem(STORE)) }; } catch { return base; }
}

/** WAV 16 bits (instru stéréo, voix mono), gardé sur l'appareil. */
function wavBlob(chs, sr) {
  const C = chs.length, n = chs[0].length, bytes = n * C * 2, dv = new DataView(new ArrayBuffer(44 + bytes));
  const s = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); dv.setUint32(4, 36 + bytes, true); s(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, C, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * C * 2, true); dv.setUint16(32, C * 2, true); dv.setUint16(34, 16, true); s(36, 'data'); dv.setUint32(40, bytes, true);
  for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < C; c++, o += 2) dv.setInt16(o, Math.max(-1, Math.min(1, chs[c][i])) * 32767, true);
  return new Blob([dv.buffer], { type: 'audio/wav' });
}

/** WAV 16 bits enregistré → AudioBuffer à son propre débit (lu directement : pas de décodage ni de copie en plus). */
function wavToBuffer(ctx, ab) {
  const dv = new DataView(ab), C = dv.getUint16(22, true), sr = dv.getUint32(24, true), n = Math.floor(dv.getUint32(40, true) / (2 * C));
  const buf = ctx.createBuffer(C, n, sr), pcm = new Int16Array(ab, 44, n * C);
  for (let c = 0; c < C; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) d[i] = pcm[i * C + c] / 32768; }
  return buf;
}

/** Voix séparée 44,1 kHz → 22,05 kHz (moitié moins de mémoire ; suffisant pour une voix guide). */
function half(x) { const y = new Float32Array(x.length >> 1); for (let i = 0; i < y.length; i++) y[i] = (x[2 * i] + x[2 * i + 1]) * 0.5; return y; }

const SEP = 'mdx1'; // version du modèle de séparation

/** Préréglages du curseur « voix originale ». */
const PRESETS = [[0, 'Sans la voix'], [0.35, 'Voix guide'], [1, 'Original']];

/** Hauteur (Hz) d'un extrait de micro (YIN), 0 si pas de voix. */
function yin(buf, sr) {
  const D = Math.max(1, Math.round(sr / 12000)), s = sr / D, n = Math.floor(buf.length / D), y = new Float32Array(n);
  let e = 0;
  for (let i = 0; i < n; i++) { let v = 0; for (let k = 0; k < D; k++) v += buf[i * D + k]; y[i] = v / D; e += y[i] * y[i]; }
  const rms = Math.sqrt(e / n);
  if (rms < 0.012) return { f: 0, rms };
  const tmin = Math.floor(s / 1000), tmax = Math.min(Math.ceil(s / 70), Math.floor(n / 2)), W = n - tmax;
  const d = new Float32Array(tmax + 1);
  for (let tau = 1; tau <= tmax; tau++) { let v = 0; for (let i = 0; i < W; i++) { const q = y[i] - y[i + tau]; v += q * q; } d[tau] = v; }
  let run = 0;
  for (let tau = 1; tau <= tmax; tau++) {
    run += d[tau];
    if (tau >= tmin && run && (d[tau] * tau) / run < 0.15) { let b = tau; while (b + 1 <= tmax && d[b + 1] < d[b]) b++; return { f: s / b, rms }; }
  }
  return { f: 0, rms };
}

export class KaraokeView {
  /**
   * @param {HTMLElement} el
   * @param {object} api { engine, audio, tracks, byId, current, load, play, objectUrl, artFor, recentIds, tx, txModel,
   *   parseLyrics, lineAt, I, esc, saveFile, toast, close, editTrack }
   */
  constructor(el, api) {
    this.el = el; this.api = api; this.S = loadStore();
    this.screen = 'home'; this.tab = 'recent'; this.q = '';
    this.track = null; this.prep = null; this.worker = null;
    this.rec = null; this.samples = []; this.recording = false; this.recBlob = null; this.replay = null;
    this.raf = 0; this.loop = this.loop.bind(this);
    el.karaoke = this; // accès pour les tests automatisés
    el.addEventListener('click', (e) => this.click(e));
    el.addEventListener('input', (e) => this.input(e));
    // Pause, lecture, saut : l'instru suit tout de suite
    // Écran verrouillé / autre app : le lecteur natif reprendrait le morceau d'origine par-dessus l'instru → pause
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.open && this.screen === 'sing' && this.stems) { this.api.engine.stemsStop(); this.api.audio.pause(); }
    });
    for (const ev of ['play', 'playing', 'pause', 'seeking', 'seeked']) api.audio.addEventListener?.(ev, () => { if (this.open && this.screen === 'sing') this.sync(true); });
  }

  save() { try { localStorage.setItem(STORE, JSON.stringify(this.S)); } catch { /* stockage indisponible */ } }

  show() { this.open = true; if (this.screen === 'home') this.renderHome(); else this.startLoop(); }

  hide() { this.open = false; this.endSession(); this.screen = 'home'; }

  /** Le karaoké garde la fin du morceau pour lui (pas de titre suivant automatique). */
  holdsEnd() { return this.open && this.screen === 'sing'; }

  onEnded() { if (this.screen === 'sing') this.finish(); }

  /* ================= Écran de choix ================= */

  /** Préparé avec le modèle actuel (MDX). Les préparations Spleeter (v67–v69) sont refaites : voix bien moins retirée. */
  ready(id) { return this.S.ready[id]?.m === SEP; }

  statusOf(t) {
    const lyr = t.lyrics && /\[\d+:\d+/.test(t.lyrics);
    if (this.ready(t.id) && lyr) return ['ready', 'Prêt à chanter'];
    if (this.ready(t.id)) return ['', 'Paroles à reconnaître'];
    return ['', lyr ? 'Voix à retirer' : 'Voix et paroles à préparer'];
  }

  listFor() {
    const { tracks, recentIds } = this.api;
    const all = tracks().filter((t) => t.blob);
    let list;
    if (this.tab === 'recent') {
      const ids = recentIds(40);
      list = ids.map((id) => all.find((t) => t.id === id)).filter(Boolean);
      if (list.length < 6) list = [...list, ...[...all].sort((a, b) => (b.added || 0) - (a.added || 0)).filter((t) => !list.includes(t))].slice(0, 40);
    } else if (this.tab === 'fav') list = all.filter((t) => t.favorite);
    else if (this.tab === 'ready') list = all.filter((t) => this.statusOf(t)[0] === 'ready');
    else list = [...all].sort((a, b) => (a.title || '').localeCompare(b.title || '', 'fr', { sensitivity: 'base' }));
    const q = this.q.trim().toLowerCase();
    if (q) list = all.filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(q));
    return list.slice(0, 200);
  }

  renderHome() {
    const { I, esc, artFor } = this.api;
    this.screen = 'home'; this.stopLoop();
    const list = this.listFor();
    const tabs = [['recent', 'Récents'], ['fav', 'Favoris'], ['ready', 'Prêts'], ['all', 'Tout']];
    this.el.className = 'overlay kk-ov in';
    this.el.innerHTML = `
      <div class="kk-home">
        <header class="kk-hd"><button class="kk-cb" data-kk="close" aria-label="Fermer SIMBA Karaoké">${I.back}</button><h1>Karaoké</h1></header>
        <p class="kk-lead">Choisis un titre, SIMBA retire la voix et affiche les paroles.</p>
        <label class="kk-search">${I.search}<input type="search" placeholder="Rechercher dans ta musique" value="${esc(this.q)}" data-kk-q aria-label="Rechercher dans ta musique"></label>
        ${this.q ? '' : `<div class="kk-pills" role="tablist">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${k === this.tab}" class="${k === this.tab ? 'on' : ''}" data-kk-tab="${k}">${l}</button>`).join('')}</div>`}
        <div class="kk-list">${list.length ? list.map((t) => {
          const [cls, txt] = this.statusOf(t);
          return `<div class="kk-row" data-kk-sing="${esc(t.id)}"><span class="kk-art" style="background-image:url('${artFor(t.id)}')"></span>
            <span class="kk-meta"><b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small><span class="kk-st ${cls}"><i></i>${txt}</span></span>
            <button class="kk-sing" aria-label="Chanter ${esc(t.title)}">${I.mic}</button></div>`;
        }).join('') : `<p class="kk-empty">${this.tab === 'ready' && !this.q ? 'Aucun titre préparé pour l’instant. Touche le micro d’un titre pour le préparer.' : this.tab === 'fav' && !this.q ? 'Aucun favori pour l’instant.' : 'Aucun titre.'}</p>`}</div>
        <p class="kk-note">La préparation se fait sur ton iPhone et reste enregistrée avec le titre. La première fois, un modèle de séparation de la voix se télécharge (30 Mo).</p>
      </div>`;
  }

  input(e) {
    if (e.target.matches('[data-kk-q]')) {
      this.q = e.target.value;
      const pos = e.target.selectionStart;
      this.renderHome();
      const inp = this.el.querySelector('[data-kk-q]'); inp.focus(); try { inp.setSelectionRange(pos, pos); } catch { /* type search */ }
      return;
    }
    const r = e.target.closest('[data-kk-range]');
    if (r) {
      const k = r.dataset.kkRange, v = Number(r.value) / 100;
      this.S[k] = v; this.save();
      const out = r.parentElement.querySelector('em'); if (out) out.textContent = Math.round(v * 100);
      if (k === 'voice') {
        this.applyVoice();
        this.el.querySelectorAll('[data-kk-mode]').forEach((x) => { const on = Number(x.dataset.kkMode) === v; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
        return;
      }
      this.api.engine.setMic({ [k]: v });
      // Sans retour casque, ta voix n'est pas jouée (sinon larsen sur le haut-parleur) : elle va dans l'enregistrement
      if (!this.S.monitor && !this.hintMon) { this.hintMon = true; this.api.toast(this.api.engine.mic ? 'Pour entendre ta voix, branche des écouteurs et active « M’entendre dans le casque »' : 'Touche le bouton rouge pour activer le micro'); }
    }
  }

  async click(e) {
    const b = e.target.closest('[data-kk],[data-kk-tab],[data-kk-sing],[data-kk-mode],[data-kk-menu]');
    if (!b) return;
    if (b.dataset.kkTab) { this.tab = b.dataset.kkTab; this.renderHome(); return; }
    if (b.dataset.kkSing) { this.openSing(b.dataset.kkSing); return; }
    if (b.dataset.kkMode) { this.S.voice = Number(b.dataset.kkMode); this.save(); this.applyVoice(); this.renderSing(); return; }
    if (b.dataset.kkMenu) { this.menuAction(b.dataset.kkMenu); return; }
    const a = b.dataset.kk;
    if (a === 'close') { this.api.close(); return; }
    if (a === 'back') { this.endSession(); this.renderHome(); return; }
    if (a === 'play') { this.togglePlay(); return; }
    if (a === 'restart') { this.api.audio.currentTime = 0; this.samples = []; return; }
    if (a === 'finish') { this.finish(); return; }
    if (a === 'rec') { this.toggleRec(); return; }
    if (a === 'monitor') { this.S.monitor = !this.S.monitor; this.save(); this.api.engine.setMic({ monitor: this.S.monitor }); this.renderSing(); return; }
    if (a === 'now') { this.skipWait = true; this.renderSing(); this.applyMode(); this.api.play(); return; }
    if (a === 'more') { this.el.querySelector('.kk-menu')?.toggleAttribute('hidden'); return; }
    if (a === 'replay') { this.toggleReplay(); return; }
    if (a === 'share') { this.share(); return; }
    if (a === 'again') { this.stopReplay(); this.screen = 'sing'; this.samples = []; this.recBlob = null; this.api.audio.currentTime = 0; this.renderSing(); this.startLoop(); return; }
  }

  /* ================= Préparation (voix + paroles) ================= */

  async openSing(id) {
    const t = this.api.byId(id);
    if (!t) return;
    this.endSession();
    this.track = t; this.screen = 'sing'; this.samples = []; this.recBlob = null; this.skipWait = false;
    this.pitch = null;
    if (this.api.current()?.id !== id) this.api.load(id);
    this.api.audio.pause();
    try { this.api.audio.currentTime = 0; } catch { /* pas encore chargé */ }
    // La préparation enregistrée existe-t-elle encore ?
    if (this.ready(id)) {
      const c = await caches.open(CACHE).catch(() => null);
      // Préparations d'avant la v69 : pas de voix séparée gardée → on refait (curseur voix + paroles sur la voix)
      const hit = c && await c.match(keyOf(id, 'instru.wav')) && await c.match(keyOf(id, 'vocal.wav'));
      if (!hit) { delete this.S.ready[id]; this.save(); }
    } else if (this.S.ready[id]) { delete this.S.ready[id]; this.save(); } // ancienne séparation : à refaire
    this.renderSing();
    this.startLoop();
    await this.loadPitch(id);
    this.prepare(t);
  }

  async loadPitch(id) {
    try {
      const c = await caches.open(CACHE), r = await c.match(keyOf(id, 'pitch.bin'));
      if (!r) return;
      const f = new Float32Array(await r.arrayBuffer());
      this.pitch = { hop: f[0], f0: f.subarray(1) };
    } catch { /* pas de courbe : pas de note de justesse */ }
  }

  async prepare(t) {
    const p = this.prep = { id: t.id, voice: this.ready(t.id) ? 'done' : 'todo', lyrics: 'todo', pct: 0, dl: null, err: null };
    const lyr = () => t.lyrics && /\[\d+:\d+/.test(t.lyrics);
    if (lyr()) p.lyrics = 'done';
    this.renderSing();
    let vocal16 = null;
    if (p.voice === 'todo') {
      p.voice = 'run'; this.renderSing();
      try { vocal16 = await this.separate(t, p); p.voice = 'done'; } catch (e) { p.voice = 'err'; p.err = e.message || String(e); }
      if (this.prep === p && p.voice === 'done' && this.skipWait) this.applyMode(); // on chante déjà : l'instru prend le relais
      if (this.prep !== p) return;
      this.renderSing();
    }
    // Paroles reconnues avant la v69 (sur le mix, sans minutage des mots) : refaites sur la voix séparée
    const oldAuto = t.lyricsAuto && !t.lyricsAuto.segments?.some((g) => g.words?.length);
    if (oldAuto && p.voice === 'done') { p.lyrics = 'todo'; t.lyricsAuto = null; t.lyrics = ''; }
    if (p.lyrics === 'todo' && !(t.lyrics && !t.lyricsAuto)) {
      p.lyrics = 'run'; this.renderSing();
      const tx = this.api.tx;
      if (!vocal16 && p.voice === 'done') vocal16 = await this.loadVocal16(t.id);
      // Pendant la reconnaissance, l'instru et la voix sortent de la mémoire (le modèle de paroles est gros),
      // sauf si l'on chante déjà : on garde alors l'instru propre plutôt que de revenir à l'original.
      if (!this.skipWait) { this.api.engine.stemsClear?.(); this.stems = null; }
      else this.applyMode();
      // Modèle Précis : sur du chant, le Rapide perd la plupart des mots (mesuré). Repli automatique sur le Rapide
      // si Précis a déjà fait fermer l'app sur cet appareil (voir LyricsTranscriber.start).
      tx.start(t, { model: 'precise', pcm: vocal16 || undefined, fresh: !!vocal16, vocal: !!vocal16, winLen: vocal16 ? 15 : 0 });
      vocal16 = null;
      await new Promise((ok) => {
        const tick = () => {
          if (this.prep !== p) { ok(); return; }
          const j = tx.job;
          if (!j || j.track.id !== t.id || ['done', 'error', 'stopped'].includes(j.status)) { ok(); return; }
          p.lpct = j.duration ? Math.round((j.covered.reduce((n, [a, b]) => n + b - a, 0) / j.duration) * 100) : 0;
          p.lstat = j.status;
          this.updatePrep();
          setTimeout(tick, 600);
        };
        tick();
      });
      if (this.prep !== p) return;
      p.lyrics = lyr() ? 'done' : 'err';
      this.renderSing();
    }
    if (p.voice === 'done') this.applyMode();
  }

  /** Voix séparée enregistrée → 16 kHz pour la reconnaissance des paroles. */
  async loadVocal16(id) {
    try {
      const r = await (await caches.open(CACHE)).match(keyOf(id, 'vocal.wav'));
      if (!r) return null;
      const off = new OfflineAudioContext(1, 1, 22050);
      const b = wavToBuffer(off, await r.arrayBuffer());
      return await vocalToPcm16k(b.getChannelData(0), b.sampleRate);
    } catch { return null; }
  }

  async separate(t, p) {
    const sr = 44100;
    if (crashedBefore('separate')) throw new Error('trop lourd pour cet appareil');
    this.api.tx.release?.(); // jamais deux modèles en mémoire en même temps
    heavyStart('separate');
    try { return await this.separateRun(t, p, sr); } finally {
      heavyEnd('separate');
      if (this.worker) { this.worker.terminate(); this.worker = null; } // modèle libéré dès la fin
    }
  }

  async separateRun(t, p, sr) {
    p.step = 'decode'; this.updatePrep();
    let buf = await decodeFile(t.blob, t.name, sr, 2);
    const pcm = [buf.getChannelData(0).slice(), buf.getChannelData(1).slice()];
    buf = null; // la copie part au thread de séparation ; l'original peut être libéré
    if (!this.worker) this.worker = new Worker(new URL('./separate-worker.js', import.meta.url), { type: 'module' });
    const res = await new Promise((ok, ko) => {
      this.worker.onmessage = ({ data: m }) => {
        if (m.type === 'dl') { p.step = 'dl'; (p.files ||= {})[m.label] = [m.loaded, m.total]; this.updatePrep(); }
        else if (m.type === 'status') { p.step = 'load'; this.updatePrep(); }
        else if (m.type === 'progress') {
          p.step = 'run'; p.pct = Math.round((m.done / m.total) * 100); p.gpu = m.ep === 'webgpu';
          p.left = m.done >= 2 ? (m.seconds / m.done) * (m.total - m.done) : null;
          this.updatePrep();
        }
        else if (m.type === 'done') ok(m);
        else if (m.type === 'error') ko(new Error(m.text));
      };
      this.worker.onerror = (e) => ko(new Error(e.message || 'séparation impossible'));
      this.worker.postMessage({ type: 'separate', pcm }, [pcm[0].buffer, pcm[1].buffer]);
    });
    p.step = 'save'; this.updatePrep();
    const c = await caches.open(CACHE);
    const voc = half(res.vocal);
    await c.put(keyOf(t.id, 'instru.wav'), new Response(wavBlob(res.instru, sr), { headers: { 'Content-Type': 'audio/wav' } }));
    await c.put(keyOf(t.id, 'vocal.wav'), new Response(wavBlob([voc], sr / 2), { headers: { 'Content-Type': 'audio/wav' } }));
    const pb = new Float32Array(res.pitch.length + 1); pb[0] = res.hop; pb.set(res.pitch, 1);
    await c.put(keyOf(t.id, 'pitch.bin'), new Response(pb.buffer));
    this.pitch = { hop: res.hop, f0: pb.subarray(1) };
    this.S.ready[t.id] = { m: SEP, at: Date.now() }; this.save();
    return vocalToPcm16k(voc, sr / 2); // pour les paroles, sans relire le fichier
  }

  prepText() {
    const p = this.prep; if (!p) return null;
    const mo = (x) => Math.round(x / 1e6);
    let voice;
    if (p.voice === 'done') voice = ['ok', 'Voix séparée'];
    else if (p.voice === 'err') voice = ['err', `Séparation de la voix impossible : ${p.err}. Le titre est joué avec sa voix.`];
    else if (p.voice === 'todo') voice = ['', 'Retrait de la voix'];
    else {
      const f = Object.values(p.files || {}); const a = f.reduce((n, [x]) => n + x, 0), b = f.reduce((n, [, y]) => n + y, 0);
      voice = ['run', { decode: 'Lecture du fichier…', dl: `Téléchargement du modèle : ${mo(a)} / ${Math.max(30, mo(b))} Mo (une seule fois)`, load: 'Chargement du modèle…', run: `Retrait de la voix · ${p.pct} %${p.left != null ? ` · encore ${p.left >= 90 ? `${Math.round(p.left / 60)} min` : `${Math.max(5, Math.round(p.left / 5) * 5)} s`}` : ''}`, save: 'Enregistrement…' }[p.step] || 'Retrait de la voix…'];
    }
    let lyr;
    if (p.lyrics === 'done') lyr = ['ok', 'Paroles prêtes'];
    else if (p.lyrics === 'err') lyr = ['err', 'Paroles non reconnues'];
    else if (p.lyrics === 'run') lyr = ['run', p.lstat === 'listen' ? `Reconnaissance des paroles · ${p.lpct || 0} %` : 'Reconnaissance des paroles…'];
    else lyr = ['', this.track?.lyrics && !this.track.lyricsAuto ? 'Paroles du titre' : 'Reconnaissance des paroles'];
    return [voice, lyr];
  }

  updatePrep() {
    const box = this.el.querySelector('.kk-prep'); if (!box) return;
    const r = this.prepText(); if (!r) return;
    box.querySelectorAll('[data-prep]').forEach((x, i) => { x.className = `kk-pl ${r[i][0]}`; x.lastElementChild.textContent = r[i][1]; });
    if (this.prep && this.prep.voice !== 'run' && this.prep.lyrics !== 'run' && !this.skipWait) this.renderSing();
  }

  /* ================= Écran pour chanter ================= */

  get preparing() { const p = this.prep; return !!p && (p.voice === 'run' || p.lyrics === 'run' || p.voice === 'todo' || p.lyrics === 'todo'); }

  renderSing() {
    if (this.screen !== 'sing' || !this.track) return;
    const { I, esc, artFor } = this.api, t = this.track;
    const v = this.S.voice, sep = this.ready(t.id);
    const waiting = this.preparing && !this.skipWait;
    const r = this.prepText();
    const micOn = !!this.api.engine.mic;
    this.el.className = 'overlay kk-ov kk-singing in';
    this.el.innerHTML = `
      <div class="kk-amb" style="background-image:url('${artFor(t.id)}')"></div>
      <div class="kk-k">
        <header class="kk-kt"><button class="kk-cb" data-kk="back" aria-label="Retour à la liste">${I.back}</button>
          <div class="kk-mid"><b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small></div>
          <button class="kk-cb" data-kk="more" aria-label="Plus d’options">${I.dots}</button>
          <div class="kk-menu" hidden><button data-kk-menu="edit">Corriger les paroles</button><button data-kk-menu="redo">Refaire le retrait de la voix</button><button data-kk-menu="drop">Supprimer la préparation de ce titre</button></div></header>
        <div class="kk-seg${sep ? '' : ' off'}" role="radiogroup" aria-label="Voix du titre">${PRESETS.map(([k, l]) => `<button role="radio" aria-checked="${k === v}" class="${k === v ? 'on' : ''}" data-kk-mode="${k}"${sep ? '' : ' disabled'}>${l}</button>`).join('')}</div>
        <label class="kk-sl kk-vo${sep ? '' : ' off'}"><span>${sep ? 'Voix originale' : 'Voix : après la séparation'}</span><input type="range" min="0" max="100" value="${Math.round(v * 100)}" data-kk-range="voice" aria-label="Volume de la voix originale"${sep ? '' : ' disabled'}><em>${sep ? Math.round(v * 100) : ''}</em></label>
        <div class="kk-lyr">${waiting && r ? `
          <div class="kk-prep">
            <p class="kk-prep-t">SIMBA prépare ce titre</p>
            <div data-prep class="kk-pl ${r[0][0]}"><i></i><span>${r[0][1]}</span></div>
            <div data-prep class="kk-pl ${r[1][0]}"><i></i><span>${r[1][1]}</span></div>
            <button class="kk-now" data-kk="now">Chanter sans attendre</button>
            <p class="kk-prep-n">Sans attendre, le titre est joué avec sa voix jusqu’à la fin de la séparation, puis l’instru prend le relais toute seule.</p>
          </div>` : `
          <div class="kk-l kk-prev" data-l="prev"></div><div class="kk-cue" data-l="cue"><i></i><i></i><i></i></div>
          <div class="kk-l kk-cur" data-l="cur"></div><div class="kk-l kk-nxt" data-l="next"></div>`}</div>
        <div class="kk-prog"><i data-l="bar"></i></div><div class="kk-tm"><span data-l="t1">0:00</span><span data-l="t2"></span></div>
        <div class="kk-mic">
          <div class="kk-mrow"><button class="kk-rec${this.recording ? ' on' : ''}" data-kk="rec" aria-label="${this.recording ? 'Arrêter l’enregistrement' : 'Enregistrer ma voix'}"><i></i></button>
            <div class="kk-sliders">
              <label class="kk-sl"><span>Ma voix</span><input type="range" min="0" max="100" value="${Math.round(this.S.level * 100)}" data-kk-range="level"><em>${Math.round(this.S.level * 100)}</em></label>
              <label class="kk-sl"><span>Écho</span><input type="range" min="0" max="100" value="${Math.round(this.S.echo * 100)}" data-kk-range="echo"><em>${Math.round(this.S.echo * 100)}</em></label>
            </div></div>
          <div class="kk-lvl"><button class="kk-mon${this.S.monitor ? ' on' : ''}" data-kk="monitor" aria-pressed="${this.S.monitor}">${I.headphones}<span>${this.S.monitor ? 'Je m’entends dans le casque' : 'M’entendre dans le casque'}</span></button><div class="kk-bars" data-l="bars">${'<i></i>'.repeat(24)}</div></div>
          ${micOn || this.S.monitor ? '<p class="kk-warn">Écouteurs filaires conseillés : en Bluetooth, ta voix revient avec du retard et le son passe en qualité « appel ».</p>' : ''}
        </div>
        <div class="kk-ctl"><button class="kk-sm" data-kk="restart" aria-label="Recommencer">${I.reset}</button>
          <button class="kk-pp" data-kk="play" aria-label="Lecture">${this.api.audio.paused ? I.play : I.pause}</button>
          <button class="kk-sm" data-kk="finish" aria-label="Terminer et voir ma note">${I.success}</button></div>
      </div>`;
    this.lastLine = null;
  }

  /**
   * Voix séparée prête : instru + voix jouées par le moteur (le lecteur reste l'horloge, rendu muet).
   * Sinon : morceau d'origine, voix atténuée en direct (centre du mix) selon le curseur.
   */
  async applyMode() {
    const t = this.track; if (!t) return;
    const { engine } = this.api;
    if (this.ready(t.id) && !this.stems && !this.loadingStems && !this.prepBusy()) {
      this.loadingStems = true;
      try {
        engine.ensure?.();
        const c = await caches.open(CACHE);
        const [ri, rv] = await Promise.all([c.match(keyOf(t.id, 'instru.wav')), c.match(keyOf(t.id, 'vocal.wav'))]);
        if (ri && rv && this.track === t && engine.ctx) {
          const instru = wavToBuffer(engine.ctx, await ri.arrayBuffer()), vocal = wavToBuffer(engine.ctx, await rv.arrayBuffer());
          if (this.track === t) { engine.karaokeStems(instru, vocal); this.stems = t.id; }
        }
      } catch (e) { this.api.toast(`Instru indisponible (${e.message || e}) : voix atténuée en direct`); }
      this.loadingStems = false;
    }
    this.applyVoice();
    this.sync(true);
  }

  prepBusy() { const p = this.prep; return !!p && (p.voice === 'run' || p.lyrics === 'run'); }

  applyVoice() {
    const { engine } = this.api, v = this.S.voice;
    // Pas d'effacement « en direct » (centre du mix) : il abîmait toute la musique. Sans séparation prête : original.
    if (this.stems) { engine.setKaraoke({ mute: true }); engine.stemsVoice(v); }
    else engine.setKaraoke({ remove: false });
  }

  /** Cale l'instru et la voix sur le lecteur (lecture, pause, saut, dérive). */
  sync(force) {
    if (!this.stems) return;
    const a = this.api.audio, now = performance.now();
    if (!force && now - (this.lastSync || 0) < 200) return;
    this.lastSync = now;
    this.api.engine.stemsSync(a.currentTime || 0, !a.paused && !a.seeking);
  }

  togglePlay() {
    const a = this.api.audio;
    if (a.paused) { if (!this.started) { this.started = true; this.applyMode(); } this.api.play(); } else a.pause();
    this.sync(true);
  }

  endSession() {
    this.stopLoop(); this.stopReplay();
    if (this.recording) this.stopRec(true);
    this.api.engine.micOff?.();
    this.api.engine.stemsClear?.(); this.stems = null; // mémoire de l'instru libérée
    this.api.engine.setKaraoke?.({ remove: false });
    this.prep = null; this.started = false;
  }

  async menuAction(k) {
    const t = this.track; if (!t) return;
    this.el.querySelector('.kk-menu')?.setAttribute('hidden', '');
    if (k === 'edit') { this.api.editTrack(t.id); return; }
    if (k === 'drop' || k === 'redo') {
      const c = await caches.open(CACHE);
      for (const f of ['instru.wav', 'vocal.wav', 'pitch.bin']) await c.delete(keyOf(t.id, f));
      delete this.S.ready[t.id]; this.save(); this.pitch = null;
      this.api.engine.stemsClear?.(); this.stems = null; this.applyMode();
      if (k === 'redo') this.prepare(t); else { this.api.toast('Préparation supprimée'); this.renderSing(); }
    }
  }

  /* ================= Boucle d'affichage ================= */

  startLoop() { if (!this.raf) this.raf = requestAnimationFrame(this.loop); }
  stopLoop() { cancelAnimationFrame(this.raf); this.raf = 0; clearInterval(this.pitchTimer); this.pitchTimer = 0; }

  loop() {
    this.raf = 0;
    if (!this.open || this.screen !== 'sing') return;
    this.raf = requestAnimationFrame(this.loop);
    const a = this.api.audio, now = a.currentTime || 0, dur = a.duration || this.track?.duration || 0;
    const q = (k) => this.el.querySelector(`[data-l="${k}"]`);
    const bar = q('bar'); if (bar) bar.style.width = `${dur ? (now / dur) * 100 : 0}%`;
    const t1 = q('t1'); if (t1) t1.textContent = fmt(now);
    const t2 = q('t2'); if (t2) t2.textContent = `-${fmt(dur - now)}`;
    const pp = this.el.querySelector('[data-kk="play"]');
    if (pp && pp.dataset.p !== String(a.paused)) { pp.dataset.p = String(a.paused); pp.innerHTML = a.paused ? this.api.I.play : this.api.I.pause; }
    this.sync();
    this.drawLyrics(now);
    this.drawLevel();
  }

  lyricsData() {
    const t = this.track;
    if (!t) return null;
    if (this.lyrFor !== t.lyrics) { this.lyrFor = t.lyrics; this.lyr = this.api.parseLyrics(t.lyrics); }
    return this.lyr;
  }

  drawLyrics(now) {
    const cur = this.el.querySelector('[data-l="cur"]'); if (!cur) return;
    const d = this.lyricsData();
    const prev = this.el.querySelector('[data-l="prev"]'), next = this.el.querySelector('[data-l="next"]'), cue = this.el.querySelector('[data-l="cue"]');
    const esc = this.api.esc;
    if (!d || !d.synced) {
      const msg = this.prep?.lyrics === 'run' ? 'Les paroles arrivent…' : d ? 'Paroles non synchronisées' : 'Pas de paroles pour ce titre';
      if (this.lastLine !== msg) { this.lastLine = msg; prev.textContent = ''; next.textContent = d ? d.lines.slice(0, 3).map((l) => l.text).join(' / ') : ''; cur.innerHTML = `<span class="kk-msg">${esc(msg)}</span>`; }
      cue.style.opacity = 0;
      return;
    }
    const off = Number(this.track.lyricsOffset) || 0, t = now - off;
    const lines = d.lines.filter((l) => l.t != null && l.text);
    let i = -1; for (let k = 0; k < lines.length; k++) { if (lines[k].t <= t) i = k; else break; }
    const show = Math.max(0, i), L = lines[show];
    if (!L) return;
    if (this.lastLine !== show) {
      this.lastLine = show;
      prev.textContent = i > 0 ? lines[i - 1].text : '';
      next.textContent = lines[show + 1]?.text || '';
      const words = L.words?.length ? L.words.map((w) => w.text.trim()) : L.text.split(/\s+/);
      cur.innerHTML = words.map((w) => `<span class="w">${esc(w)}</span>`).join(' ');
      this.wordEls = [...cur.children];
      // Minutage des mots : celui du fichier, sinon réparti selon leur longueur sur la durée de la ligne
      const start = L.t, end = Math.min(lines[show + 1]?.t ?? start + 5, start + Math.max(1.5, words.length * 0.55 + 0.8));
      if (L.words?.length) this.wordT = L.words.map((w) => w.t);
      else { const tot = words.reduce((n, w) => n + w.length + 1, 0); let acc = 0; this.wordT = words.map((w) => { const v = start + ((end - start) * 0.92 * acc) / tot; acc += w.length + 1; return v; }); }
    }
    if (this.wordEls) this.wordEls.forEach((w, k) => w.classList.toggle('done', i >= 0 && t >= this.wordT[k]));
    // Décompte avant une reprise du chant (silence de plus de 3 s)
    const nextT = i < 0 ? lines[0].t : lines[i + 1]?.t;
    const gapStart = i < 0 ? 0 : (lines[i].t + 4);
    const left = nextT != null ? nextT - t : Infinity;
    const showCue = nextT != null && left > 0 && left <= 3.2 && nextT - gapStart > 3;
    cue.style.opacity = showCue ? 1 : 0;
    if (showCue) [...cue.children].forEach((x, k) => { x.style.opacity = left > k ? 1 : 0.15; });
    cur.classList.toggle('kk-wait', i < 0);
  }

  drawLevel() {
    const bars = this.el.querySelector('[data-l="bars"]'), m = this.api.engine.mic;
    if (!bars) return;
    const v = this.lastRms || 0;
    this.lvl = [...(this.lvl || new Array(24).fill(0)).slice(1), m ? Math.min(1, v * 9) : 0];
    [...bars.children].forEach((b, k) => { b.style.height = `${2 + this.lvl[k] * 12}px`; });
  }

  /* ================= Micro, enregistrement, note ================= */

  async toggleRec() {
    if (this.recording) { this.stopRec(); this.renderSing(); return; }
    const { engine } = this.api;
    try {
      await engine.micOn();
    } catch (e) {
      this.api.toast(e?.name === 'NotAllowedError' ? 'Micro refusé : autorise-le dans Réglages › Safari › Micro' : `Micro indisponible (${e.message || e})`);
      return;
    }
    engine.setMic({ level: this.S.level, echo: this.S.echo, monitor: this.S.monitor });
    const stream = engine.recordStream();
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((x) => window.MediaRecorder?.isTypeSupported?.(x)) || '';
    try {
      this.rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    } catch { this.api.toast('Enregistrement indisponible sur cet appareil'); return; }
    const parts = [];
    this.rec.ondataavailable = (ev) => { if (ev.data?.size) parts.push(ev.data); };
    this.rec.onstop = () => { this.recBlob = new Blob(parts, { type: this.rec?.mimeType || type || 'audio/mp4' }); this.recType = this.recBlob.type; };
    this.rec.start(1000);
    this.recording = true;
    if (!this.started) { this.started = true; this.applyMode(); }
    if (this.api.audio.paused) this.api.play();
    // Hauteur de ta voix, 25 fois par seconde
    const an = engine.mic.analyser, buf = new Float32Array(an.fftSize), sr = engine.ctx.sampleRate;
    clearInterval(this.pitchTimer);
    this.pitchTimer = setInterval(() => {
      if (!engine.mic) return;
      an.getFloatTimeDomainData(buf);
      const { f, rms } = yin(buf, sr);
      this.lastRms = rms;
      if (!this.api.audio.paused) this.samples.push([this.api.audio.currentTime, f]);
    }, 40);
    this.renderSing();
  }

  stopRec(silent) {
    clearInterval(this.pitchTimer); this.pitchTimer = 0;
    try { if (this.rec && this.rec.state !== 'inactive') this.rec.stop(); } catch { /* déjà arrêté */ }
    this.api.engine.recordStop?.();
    this.recording = false;
    if (!silent) this.renderSing();
  }

  score() {
    const s = this.samples, P = this.pitch;
    if (s.length < 40) return null;
    const lines = (this.lyricsData()?.lines || []).filter((l) => l.t != null && l.text);
    const off = Number(this.track?.lyricsOffset) || 0;
    const refAt = (t) => {
      if (P) { const k = Math.round(t / P.hop); return P.f0[k] || P.f0[k - 1] || P.f0[k + 1] || 0; }
      // Sans voix séparée : « chant attendu » pendant les lignes de paroles (pas de hauteur de référence)
      const tt = t - off; return lines.some((l, i) => tt >= l.t && tt < Math.min(l.t + 6, lines[i + 1]?.t ?? l.t + 6)) ? -1 : 0;
    };
    let expected = 0, sung = 0, both = 0, acc = 0, signed = 0;
    const thirds = [[0, 0], [0, 0], [0, 0]], dur = this.api.audio.duration || 1;
    for (const [t, f] of s) {
      const r = refAt(t);
      if (!r) continue;
      expected++;
      if (f > 0) sung++;
      if (r > 0 && f > 0) {
        let c = 1200 * Math.log2(f / r); c = ((c + 600) % 1200 + 1200) % 1200 - 600; // à l'octave près
        const a = Math.max(0, 1 - Math.max(0, Math.abs(c) - 50) / 250);
        acc += a; both++; signed += c;
        const th = thirds[Math.min(2, Math.floor((t / dur) * 3))]; th[0] += a; th[1]++;
      }
    }
    if (!expected) return null;
    const rhythm = Math.round((sung / expected) * 100);
    const just = both >= 20 ? Math.round((acc / both) * 100) : null;
    const sungSec = s.filter(([, f]) => f > 0).length * 0.04;
    let verdict;
    const main = just == null ? 'Bien joué' : just >= 85 ? 'Superbe justesse' : just >= 70 ? 'Très bien chanté' : just >= 50 ? 'Bien, continue comme ça' : 'Bon début';
    const parts = thirds.map(([a, n]) => (n > 15 ? a / n : null));
    const names = ['le début', 'le milieu', 'la fin'];
    const valid = parts.map((v, i) => [v, i]).filter(([v]) => v != null);
    if (just != null && valid.length >= 2) {
      const best = valid.reduce((x, y) => (y[0] > x[0] ? y : x)), worst = valid.reduce((x, y) => (y[0] < x[0] ? y : x));
      const meanC = signed / both;
      const dir = meanC < -40 ? ', un peu bas' : meanC > 40 ? ', un peu haut' : '';
      verdict = best[0] - worst[0] > 0.12 ? `${main}, surtout sur ${names[best[1]]}${dir ? `${dir} sur ${names[worst[1]]}` : ''}.` : `${main}${dir}.`;
    } else if (just != null) verdict = `${main}.`;
    else verdict = P ? 'SIMBA t’a peu entendu : chante plus près du micro pour obtenir ta note de justesse.' : `${main} ! Prépare la voix par IA pour obtenir ta note de justesse.`;
    return { just, rhythm, sungSec, verdict };
  }

  finish() {
    if (this.screen !== 'sing') return;
    this.api.audio.pause();
    if (this.recording) this.stopRec(true);
    this.result = this.score();
    const id = this.track?.id;
    if (this.result?.just != null && id) {
      const prevBest = this.S.best[id];
      this.result.delta = prevBest != null ? this.result.just - prevBest : null;
      if (prevBest == null || this.result.just > prevBest) { this.S.best[id] = this.result.just; this.save(); }
    }
    this.screen = 'end'; this.stopLoop();
    setTimeout(() => this.renderEnd(), this.rec && this.rec.state !== 'inactive' ? 300 : 0);
    this.renderEnd();
  }

  renderEnd() {
    if (this.screen !== 'end') return;
    const { I, esc, artFor } = this.api, t = this.track, r = this.result;
    this.el.className = 'overlay kk-ov kk-singing in';
    this.el.innerHTML = `
      <div class="kk-amb" style="background-image:url('${artFor(t.id)}')"></div>
      <div class="kk-end">
        <header class="kk-kt"><button class="kk-cb" data-kk="back" aria-label="Retour à la liste">${I.back}</button><div class="kk-mid"><b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small></div><span class="kk-cb-sp"></span></header>
        ${r ? `
        <div class="kk-big"><b>${r.just ?? '—'}</b><span>${r.just != null ? 'justesse sur 100' : 'pas de note de justesse'}</span></div>
        <p class="kk-verdict">${esc(r.verdict)}</p>
        <div class="kk-stats"><div><b>${r.rhythm} %</b><small>dans le rythme</small></div><div><b>${fmt(r.sungSec)}</b><small>chanté</small></div><div><b>${r.delta == null ? '—' : `${r.delta > 0 ? '+' : ''}${r.delta}`}</b><small>${r.delta == null ? 'premier essai' : 'sur ton record'}</small></div></div>`
        : `<div class="kk-big"><b>—</b><span>pas de note</span></div><p class="kk-verdict">Touche le bouton rouge pendant la chanson : SIMBA t’écoute, enregistre ta prestation et te donne ta note.</p>`}
        <div class="kk-acts">
          ${this.recBlob || this.rec ? `<button class="kk-btn pri" data-kk="replay">${this.replay ? I.pause : I.play}<span>${this.replay ? 'Arrêter la réécoute' : 'Réécouter ma prestation'}</span></button>
          <button class="kk-btn" data-kk="share">${I.share}<span>Partager l’enregistrement</span></button>` : ''}
          <button class="kk-btn" data-kk="again">${I.reset}<span>Rechanter</span></button>
        </div>
        <p class="kk-priv">Ta voix et l’enregistrement restent sur ton iPhone.</p>
      </div>`;
  }

  async toggleReplay() {
    if (this.replay) { this.stopReplay(); this.renderEnd(); return; }
    const blob = this.recBlob; if (!blob) { this.api.toast('Enregistrement en cours de finalisation…'); return; }
    const { engine } = this.api;
    try {
      await engine.resumeAndWait?.(1500);
      const buf = await engine.ctx.decodeAudioData(await blob.arrayBuffer());
      const src = engine.ctx.createBufferSource(); src.buffer = buf; src.connect(engine.ctx.destination);
      src.onended = () => { if (this.replay === src) { this.replay = null; this.renderEnd(); } };
      this.api.audio.pause();
      src.start(); this.replay = src;
    } catch (e) { this.api.toast(`Réécoute impossible (${e.message || e})`); }
    this.renderEnd();
  }

  stopReplay() { try { this.replay?.stop(); } catch { /* déjà fini */ } this.replay = null; }

  share() {
    const blob = this.recBlob; if (!blob) return;
    const ext = /webm/.test(blob.type) ? 'webm' : 'm4a';
    const name = `${(this.track?.title || 'karaoke').replace(/[\\/:*?"<>|]/g, '')} - karaoké SIMBA.${ext}`;
    this.api.saveFile(name, blob, blob.type);
  }
}
