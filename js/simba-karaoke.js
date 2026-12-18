// SIMBA Karaoké : chanter sur ses titres, sans la voix.
// - Voix retirée par IA (Spleeter, sur l'appareil, préparée une fois par titre) ou effacée en direct (centre du mix).
// - Paroles : celles du titre, sinon reconnues par SIMBA (même moteur que l'écran Paroles).
// - Micro dans le même moteur audio : niveau, écho, retour casque, enregistrement de la prestation.
// - Note de justesse : hauteur de ta voix comparée à celle de la voix séparée du titre.
// Rien ne quitte l'appareil : seuls les modèles sont téléchargés, une fois.

import { decodeFile, heavyStart, heavyEnd, crashedBefore } from './transcribe.js';

const STORE = 'simba:karaoke';
const CACHE = 'simba-karaoke';
const keyOf = (id, what) => `/karaoke/${encodeURIComponent(id)}/${what}`;
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function loadStore() {
  try { return { ready: {}, best: {}, level: 0.8, echo: 0.3, monitor: false, mode: 'clean', ...JSON.parse(localStorage.getItem(STORE)) }; } catch { return { ready: {}, best: {}, level: 0.8, echo: 0.3, monitor: false, mode: 'clean' }; }
}

/** WAV 16 bits stéréo (instru préparée, gardée sur l'appareil). */
function wavBlob([L, R], sr) {
  const n = L.length, dv = new DataView(new ArrayBuffer(44 + n * 4));
  const s = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); dv.setUint32(4, 36 + n * 4, true); s(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true); s(36, 'data'); dv.setUint32(40, n * 4, true);
  for (let i = 0, o = 44; i < n; i++, o += 4) {
    dv.setInt16(o, Math.max(-1, Math.min(1, L[i])) * 32767, true);
    dv.setInt16(o + 2, Math.max(-1, Math.min(1, R[i])) * 32767, true);
  }
  return new Blob([dv.buffer], { type: 'audio/wav' });
}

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
  }

  save() { try { localStorage.setItem(STORE, JSON.stringify(this.S)); } catch { /* stockage indisponible */ } }

  show() { this.open = true; if (this.screen === 'home') this.renderHome(); else this.startLoop(); }

  hide() { this.open = false; this.endSession(); this.screen = 'home'; }

  /** Le karaoké garde la fin du morceau pour lui (pas de titre suivant automatique). */
  holdsEnd() { return this.open && this.screen === 'sing'; }

  onEnded() { if (this.screen === 'sing') this.finish(); }

  /* ================= Écran de choix ================= */

  ready(id) { return !!this.S.ready[id]; }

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
        <p class="kk-note">La préparation se fait sur ton iPhone et reste enregistrée avec le titre. La première fois, un modèle de séparation de la voix se télécharge (78 Mo).</p>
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
      this.api.engine.setMic({ [k]: v });
      const out = r.parentElement.querySelector('em'); if (out) out.textContent = Math.round(v * 100);
    }
  }

  async click(e) {
    const b = e.target.closest('[data-kk],[data-kk-tab],[data-kk-sing],[data-kk-mode],[data-kk-menu]');
    if (!b) return;
    if (b.dataset.kkTab) { this.tab = b.dataset.kkTab; this.renderHome(); return; }
    if (b.dataset.kkSing) { this.openSing(b.dataset.kkSing); return; }
    if (b.dataset.kkMode) { this.S.mode = b.dataset.kkMode; this.save(); this.applyMode(); this.renderSing(); return; }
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
      const hit = c && await c.match(keyOf(id, 'instru.wav'));
      if (!hit) { delete this.S.ready[id]; this.save(); }
    }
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
    if (p.voice === 'todo') {
      p.voice = 'run'; this.renderSing();
      try { await this.separate(t, p); p.voice = 'done'; this.applyMode(); } catch (e) { p.voice = 'err'; p.err = e.message || String(e); }
      if (this.prep !== p) return;
      this.renderSing();
    }
    if (p.lyrics === 'todo' && !(t.lyrics && !t.lyricsAuto)) {
      p.lyrics = 'run'; this.renderSing();
      const tx = this.api.tx;
      tx.start(t, { model: t.lyricsAuto?.model || this.api.txModel() || 'precise' });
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
        else if (m.type === 'progress') { p.step = 'run'; p.pct = Math.round((m.done / m.total) * 100); this.updatePrep(); }
        else if (m.type === 'done') ok(m);
        else if (m.type === 'error') ko(new Error(m.text));
      };
      this.worker.onerror = (e) => ko(new Error(e.message || 'séparation impossible'));
      this.worker.postMessage({ type: 'separate', pcm }, [pcm[0].buffer, pcm[1].buffer]);
    });
    p.step = 'save'; this.updatePrep();
    const c = await caches.open(CACHE);
    await c.put(keyOf(t.id, 'instru.wav'), new Response(wavBlob(res.instru, sr), { headers: { 'Content-Type': 'audio/wav' } }));
    const pb = new Float32Array(res.pitch.length + 1); pb[0] = res.hop; pb.set(res.pitch, 1);
    await c.put(keyOf(t.id, 'pitch.bin'), new Response(pb.buffer));
    this.pitch = { hop: res.hop, f0: pb.subarray(1) };
    this.S.ready[t.id] = Date.now(); this.save();
  }

  prepText() {
    const p = this.prep; if (!p) return null;
    const mo = (x) => Math.round(x / 1e6);
    let voice;
    if (p.voice === 'done') voice = ['ok', 'Voix retirée'];
    else if (p.voice === 'err') voice = ['err', `Retrait de la voix impossible : ${p.err}. Elle sera effacée en direct.`];
    else if (p.voice === 'todo') voice = ['', 'Retrait de la voix'];
    else {
      const f = Object.values(p.files || {}); const a = f.reduce((n, [x]) => n + x, 0), b = f.reduce((n, [, y]) => n + y, 0);
      voice = ['run', { decode: 'Lecture du fichier…', dl: `Téléchargement du modèle : ${mo(a)} / ${Math.max(78, mo(b))} Mo (une seule fois)`, load: 'Chargement du modèle…', run: `Retrait de la voix · ${p.pct} %`, save: 'Enregistrement…' }[p.step] || 'Retrait de la voix…'];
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
    const modes = [['clean', 'Sans la voix'], ['guide', 'Voix guide'], ['orig', 'Original']];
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
        <div class="kk-seg" role="radiogroup" aria-label="Voix du titre">${modes.map(([k, l]) => `<button role="radio" aria-checked="${k === this.S.mode}" class="${k === this.S.mode ? 'on' : ''}" data-kk-mode="${k}">${l}</button>`).join('')}</div>
        <div class="kk-lyr">${waiting && r ? `
          <div class="kk-prep">
            <p class="kk-prep-t">SIMBA prépare ce titre</p>
            <div data-prep class="kk-pl ${r[0][0]}"><i></i><span>${r[0][1]}</span></div>
            <div data-prep class="kk-pl ${r[1][0]}"><i></i><span>${r[1][1]}</span></div>
            <button class="kk-now" data-kk="now">Chanter sans attendre</button>
            <p class="kk-prep-n">Sans attendre, la voix est effacée en direct et les paroles s’affichent au fur et à mesure.</p>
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

  /** Source et étage d'effacement selon le mode (et la préparation disponible). */
  async applyMode() {
    const t = this.track; if (!t) return;
    const { engine } = this.api;
    const mode = this.S.mode;
    if (mode === 'clean' && this.ready(t.id)) {
      if (!this.instruUrl) {
        const c = await caches.open(CACHE), r = await c.match(keyOf(t.id, 'instru.wav'));
        if (r) this.instruUrl = URL.createObjectURL(await r.blob());
      }
      if (this.instruUrl) { this.swap(this.instruUrl); engine.setKaraoke({ remove: false }); return; }
    }
    this.swap(this.api.objectUrl());
    engine.setKaraoke(mode === 'orig' ? { remove: false } : { remove: true, guide: mode === 'guide' ? 0.4 : 0 });
  }

  /** Change la source du lecteur (même lecteur, même moteur) en gardant la position et l'état lecture / pause. */
  swap(url) {
    const a = this.api.audio;
    if (!url || a.src === url) return;
    const at = a.currentTime || 0, playing = !a.paused;
    a.src = url;
    a.addEventListener('loadedmetadata', () => { try { a.currentTime = at; } catch { /* trop tôt */ } if (playing) this.api.play(); }, { once: true });
  }

  togglePlay() {
    const a = this.api.audio;
    if (a.paused) { if (!this.started) { this.started = true; this.applyMode(); } this.api.play(); } else a.pause();
  }

  endSession() {
    this.stopLoop(); this.stopReplay();
    if (this.recording) this.stopRec(true);
    this.api.engine.micOff?.();
    if (this.track) {
      const back = this.api.objectUrl();
      if (this.api.audio.src !== back && this.api.current()?.id === this.track.id) this.swap(back);
    }
    this.api.engine.setKaraoke?.({ remove: false });
    if (this.instruUrl) { setTimeout((u) => URL.revokeObjectURL(u), 3000, this.instruUrl); this.instruUrl = null; }
    this.prep = null; this.started = false;
  }

  async menuAction(k) {
    const t = this.track; if (!t) return;
    this.el.querySelector('.kk-menu')?.setAttribute('hidden', '');
    if (k === 'edit') { this.api.editTrack(t.id); return; }
    if (k === 'drop' || k === 'redo') {
      const c = await caches.open(CACHE);
      await c.delete(keyOf(t.id, 'instru.wav')); await c.delete(keyOf(t.id, 'pitch.bin'));
      delete this.S.ready[t.id]; this.save(); this.pitch = null;
      if (this.instruUrl) { URL.revokeObjectURL(this.instruUrl); this.instruUrl = null; }
      this.swap(this.api.objectUrl()); this.applyMode();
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
