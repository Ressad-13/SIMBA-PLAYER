// Paroles reconnues par l'app elle-même, en suivant la lecture (Whisper, sur l'appareil, toutes les langues).
// L'écoute commence là où en est la lecture et avance par passages de 30 s ; chaque passage terminé ajoute
// ses lignes (synchronisées) aux paroles du titre, enregistrées au fur et à mesure. Rien n'est envoyé :
// seul le modèle de reconnaissance est téléchargé, une fois.

export const TX_MODELS = {
  // Variantes « timestamped » : même taille, mais minutage de chaque mot (paroles calées mot par mot)
  precise: { id: 'onnx-community/whisper-small_timestamped', label: 'Précis', size: 249 },
  fast: { id: 'onnx-community/whisper-base_timestamped', label: 'Rapide', size: 77 },
};

const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;

/** Paroles LRC à partir des segments reconnus (triés, doublons de bord de passage retirés). */
export function segmentsToLrc(segs) {
  const out = [];
  const norm = (x) => x.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
  for (const g0 of [...segs].sort((a, b) => a.s - b.s)) {
    const g = { ...g0 }, prev = out.at(-1);
    if (prev) {
      // Doublons de bord de passage : même ligne, ou fin de la ligne précédente réentendue juste après
      if (g.s < prev.e + 1 && (norm(prev.text) === norm(g.text) || norm(prev.text).endsWith(norm(g.text)))) continue;
      // Phrase coupée entre deux passages : on la recolle
      if (!/[.!?…,;:]$/.test(prev.text) && g.s - prev.e < 0.8 && /^\p{Ll}/u.test(g.text) && prev.text.length + g.text.length < 70) {
        prev.text = `${prev.text} ${g.text}`; prev.e = g.e;
        if (prev.words || g.words) prev.words = [...(prev.words || []), ...(g.words || [])];
        continue;
      }
    }
    out.push(g);
  }
  // Mots minutés : LRC enrichi « [mm:ss.xx] <mm:ss.xx>mot <mm:ss.xx>mot » (karaoké mot par mot)
  return out.map((g) => `[${fmt(g.s)}] ${g.words?.length ? g.words.map((w) => `<${fmt(w.t)}>${w.text}`).join(' ') : g.text}`).join('\n');
}

/* ---------- Son du titre → 16 kHz mono ---------- */

let mp4boxReady = null;
const loadMp4Box = () => mp4boxReady || (mp4boxReady = new Promise((ok, ko) => {
  const sc = document.createElement('script');
  sc.src = 'https://cdn.jsdelivr.net/npm/mp4box@0.5.3/dist/mp4box.all.min.js';
  sc.onload = () => ok(window.MP4Box); sc.onerror = () => { mp4boxReady = null; ko(new Error('extracteur vidéo indisponible')); };
  document.head.append(sc);
}));

/** Vidéos .mov / .mp4 : Safari ne décode pas leur son directement ; on extrait la piste AAC (flux ADTS). */
async function aacFromMp4(buf) {
  const MP4Box = await loadMp4Box();
  return new Promise((ok, ko) => {
    const mp4 = MP4Box.createFile();
    const parts = []; let total = 0, cfg = null, want = 0, got = 0;
    mp4.onError = (e) => ko(new Error(String(e)));
    mp4.onReady = (info) => {
      const tr = info.audioTracks?.[0];
      if (!tr) { ko(new Error('aucune piste audio')); return; }
      if (!/^mp4a/.test(tr.codec)) { ko(new Error(`format audio ${tr.codec} non pris en charge`)); return; }
      const dsi = mp4.getTrackById(tr.id).mdia.minf.stbl.stsd.entries[0].esds?.esd?.descs?.[0]?.descs?.[0]?.data;
      const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
      cfg = dsi && dsi.length >= 2
        ? { obj: dsi[0] >> 3, fi: ((dsi[0] & 7) << 1) | (dsi[1] >> 7), ch: (dsi[1] >> 3) & 15 }
        : { obj: 2, fi: Math.max(0, rates.indexOf(tr.audio.sample_rate)), ch: tr.audio.channel_count };
      if (cfg.obj === 5 || cfg.obj === 29) cfg.obj = 2;
      want = tr.nb_samples;
      mp4.setExtractionOptions(tr.id, null, { nbSamples: 1000 });
      mp4.start();
    };
    mp4.onSamples = (id, user, samples) => {
      for (const sm of samples) {
        const len = sm.data.length + 7, h = new Uint8Array(7);
        h[0] = 0xff; h[1] = 0xf1; h[2] = ((cfg.obj - 1) << 6) | (cfg.fi << 2) | (cfg.ch >> 2);
        h[3] = ((cfg.ch & 3) << 6) | (len >> 11); h[4] = (len >> 3) & 0xff; h[5] = ((len & 7) << 5) | 0x1f; h[6] = 0xfc;
        parts.push(h, sm.data); total += len;
      }
      got += samples.length;
      if (got >= want) { const out = new Uint8Array(total); let o = 0; for (const x of parts) { out.set(x, o); o += x.length; } ok(out.buffer); }
    };
    const b = buf.slice(0); b.fileStart = 0;
    mp4.appendBuffer(b); mp4.flush();
  });
}

/**
 * Décode un fichier (audio, ou son d'une vidéo .mov/.mp4) et le rééchantillonne, hors du moteur de lecture
 * (contexte hors ligne : la lecture n'est pas touchée). Option : passe-haut (Hz) avant le rééchantillonnage.
 */
export async function decodeFile(blob, name = '', sampleRate = 16000, channels = 1, highpass = 0) {
  const buf = await blob.arrayBuffer();
  const dctx = new OfflineAudioContext(1, 1, 44100);
  const decode = (b) => new Promise((ok, ko) => dctx.decodeAudioData(b, ok, (e) => ko(e || new Error('format non lisible'))));
  let src;
  try { src = await decode(buf.slice(0)); } catch (e) {
    const isMp4 = /\.(mov|mp4|m4v)$/i.test(name) || /^video\//.test(blob.type) || new TextDecoder().decode(new Uint8Array(buf, 4, 4)) === 'ftyp';
    if (!isMp4) throw e;
    src = await decode(await aacFromMp4(buf));
  }
  const off = new OfflineAudioContext(channels, Math.ceil(src.duration * sampleRate), sampleRate);
  const node = off.createBufferSource(); node.buffer = src;
  let last = node;
  if (highpass) { const hp = off.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = highpass; node.connect(hp); last = hp; }
  last.connect(off.destination); node.start();
  return off.startRendering();
}

async function toPcm16k(blob, name = '') {
  const pcm = (await decodeFile(blob, name, 16000, 1, 100)).getChannelData(0); // passe-haut : grosse caisse et sub-basses
  let peak = 0; for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  if (peak > 0) for (let i = 0; i < pcm.length; i++) pcm[i] /= peak;
  return pcm;
}

/** Voix séparée (mono 44,1 kHz, karaoké) → 16 kHz normalisé pour la reconnaissance : sans l'instru, moins de mots perdus. */
export async function vocalToPcm16k(vocal, rate = 44100) {
  const off = new OfflineAudioContext(1, Math.ceil((vocal.length / rate) * 16000), 16000);
  const b = off.createBuffer(1, vocal.length, rate); b.copyToChannel(vocal, 0);
  const node = off.createBufferSource(); node.buffer = b; node.connect(off.destination); node.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  let peak = 0; for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  if (peak > 0) for (let i = 0; i < pcm.length; i++) pcm[i] /= peak;
  return pcm;
}

/* ---------- Garde mémoire (iPhone) ----------
   Safari ferme l'app quand un gros modèle dépasse la mémoire permise : la page repart de zéro, sans erreur.
   On note « travail lourd en cours » avant de charger un modèle et on l'efface à la fin ; si la note est
   encore là au démarrage suivant, c'est que l'app a été fermée pendant ce travail. */
const HEAVY = 'simba:heavy';
export const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export function heavyStart(kind) { try { localStorage.setItem(HEAVY, JSON.stringify({ kind, at: Date.now() })); } catch { /* stockage indisponible */ } }
export function heavyEnd(kind) { try { const h = JSON.parse(localStorage.getItem(HEAVY)); if (!h || h.kind === kind) localStorage.removeItem(HEAVY); } catch { /* idem */ } }
/** Au démarrage : le travail lourd interrompu par une fermeture de l'app (moins de 20 min), ou null. */
export function heavyCrashed() {
  try {
    const h = JSON.parse(localStorage.getItem(HEAVY));
    localStorage.removeItem(HEAVY);
    if (!h || Date.now() - h.at > 20 * 60e3) return null;
    const c = JSON.parse(localStorage.getItem('simba:crashed') || '{}'); c[h.kind] = Date.now();
    localStorage.setItem('simba:crashed', JSON.stringify(c));
    return h.kind;
  } catch { return null; }
}
export const crashedBefore = (kind) => { try { return !!JSON.parse(localStorage.getItem('simba:crashed') || '{}')[kind]; } catch { return false; } };

/* ---------- Pilote ---------- */

export class LyricsTranscriber {
  /**
   * @param {{ onChange: (job) => void, save: (track) => Promise<void>, position: () => number }} api
   */
  constructor(api) {
    this.api = api;
    this.worker = null;
    this.job = null;       // { track, status, segments, covered: [[a,b]], cursor, lang, duration, dl, error }
    this.modelReady = null;
  }

  get busy() { return !!this.job && !['done', 'error', 'stopped'].includes(this.job.status); }

  ensureWorker() {
    if (this.worker) return;
    this.worker = new Worker(new URL('./transcribe-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => this.onMessage(data);
    this.worker.onerror = (e) => this.fail(e.message || 'erreur du module de reconnaissance');
  }

  /** Lance (ou reprend) la reconnaissance des paroles de ce titre à partir de la position de lecture. */
  async start(track, opts = {}) {
    let { model = 'precise' } = opts;
    const { language = 'auto' } = opts;
    if (this.job?.track === track && this.busy) return;
    this.stop(true);
    // fresh : on repart de zéro (ex. karaoké : paroles refaites sur la voix séparée)
    const auto = (!opts.fresh && track.lyricsAuto) || {};
    this.winLen = opts.winLen || 0;
    const job = this.job = {
      track, status: 'prepare', lang: auto.lang || null, model,
      segments: [...(auto.segments || [])], covered: [...(auto.covered || [])],
      duration: track.duration || 0, dl: null, error: null, token: Symbol('job'),
    };
    this.changed();
    try {
      this.ensureWorker();
      // Le modèle Précis a déjà fait fermer l'app sur cet appareil : on prend le Rapide
      if (model === 'precise' && crashedBefore('tx-precise')) { model = 'fast'; job.model = 'fast'; job.downgraded = true; }
      job.status = 'model'; this.changed();
      heavyStart(`tx-${model}`);
      await this.call('load', { model: TX_MODELS[model]?.id || TX_MODELS.precise.id }, 'ready', job);
      job.status = 'decode'; this.changed();
      const pcm = opts.pcm || await toPcm16k(track.blob, track.name);
      if (this.job !== job) return;
      job.duration = pcm.length / 16000;
      await this.call('audio', { pcm, language: job.lang || language, vocal: !!opts.vocal }, 'audio-ok', job, [pcm.buffer]);
      job.status = 'detect'; this.changed();
      const l = await this.call('detect', { at: this.api.position() }, 'lang', job);
      job.lang = l.code;
      job.status = 'listen'; this.changed();
      this.persist();
      this.pump();
    } catch (e) { if (this.job === job) this.fail(e?.message || String(e)); }
  }

  /** La lecture a sauté ailleurs : on écoute d'abord à partir de là. */
  seek() { if (this.job && this.job.status === 'listen' && !this.inflight) this.pump(); }

  stop(silent = false) {
    const j = this.job;
    if (!j) return;
    if (this.busy) j.status = 'stopped';
    this.persist();
    this.job = null; this.inflight = false;
    if (j && j.status === 'stopped') this.release();
    if (!silent) this.changed(j);
  }

  /** Prochain passage à écouter : d'abord à partir de la lecture, puis les trous restants depuis le début. */
  nextStart() {
    const j = this.job, end = j.duration;
    const inCov = (t) => j.covered.find(([a, b]) => t >= a - 0.01 && t < b - 0.5);
    let t = Math.max(0, Math.min(end, this.api.position() - 1));
    for (let guard = 0; guard < 400 && t < end - 0.5; guard++) { const c = inCov(t); if (!c) return t; t = c[1]; }
    t = 0;
    for (let guard = 0; guard < 400 && t < end - 0.5; guard++) { const c = inCov(t); if (!c) return t; t = c[1]; }
    return null;
  }

  pump() {
    const j = this.job;
    if (!j || j.status !== 'listen' || this.inflight) return;
    const start = this.nextStart();
    if (start == null) { j.status = 'done'; this.persist(); this.release(); this.changed(); return; }
    this.inflight = true;
    j.cursor = start;
    // Juste à la position de lecture : passage court (12 s) pour que les lignes arrivent vite ;
    // en avance sur la lecture : passages de 30 s (plus de contexte, plus juste).
    const len = start - this.api.position() < 4 ? 12 : (this.winLen || 30);
    this.worker.postMessage({ type: 'window', id: j.token.description, start, len });
  }

  onMessage(m) {
    const j = this.job;
    if (!j) return;
    if (m.type === 'dl') {
      (j.files ||= new Map()).set(m.file, [m.loaded, m.total]);
      let a = 0, b = 0; for (const [x, y] of j.files.values()) { a += x; b += y; }
      j.dl = { loaded: a, total: b }; this.changed(); return;
    }
    if (m.type === 'error') { this.inflight = false; this.fail(m.text); return; }
    if (this.waiter && this.waiter.type === m.type) { const w = this.waiter; this.waiter = null; w.ok(m); return; }
    if (m.type === 'segments' && j.status === 'listen') {
      this.inflight = false;
      // Remplace ce qui avait été reconnu sur ce passage (évite les doublons en bord de passage)
      j.segments = j.segments.filter((g) => g.s < m.start - 0.2 || g.s >= m.next - 0.2).concat(m.segments);
      j.covered = mergeRanges([...j.covered, [m.start, m.done ? j.duration : m.next]]);
      this.persist();
      this.changed();
      this.pump();
    }
  }

  call(type, payload, answer, job, transfer) {
    return new Promise((ok, ko) => {
      if (this.job !== job) { ko(new Error('annulé')); return; }
      this.waiter = { type: answer, ok, ko };
      const prevFail = this.failHook;
      this.failHook = (msg) => { this.failHook = prevFail; ko(new Error(msg)); };
      this.worker.postMessage({ type, ...payload }, transfer || []);
    });
  }

  /** Libère la mémoire du modèle (il se recharge depuis l'appareil en quelques secondes la fois suivante). */
  release() {
    if (this.busy) return;
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.modelReady = null;
    heavyEnd(`tx-${this.job?.model || 'precise'}`); heavyEnd('tx-fast'); heavyEnd('tx-precise');
  }

  fail(text) {
    const j = this.job;
    if (this.waiter) { const w = this.waiter; this.waiter = null; w.ko(new Error(text)); return; }
    if (!j) return;
    j.status = 'error'; j.error = text;
    this.persist(); this.release(); this.changed();
  }

  /** Paroles enregistrées avec le titre au fur et à mesure (jamais à la place de paroles ajoutées à la main). */
  persist() {
    const j = this.job;
    if (!j) return;
    const t = j.track;
    if (t.lyrics && !t.lyricsAuto) return;
    const done = j.status === 'done';
    t.lyricsAuto = { v: 1, model: j.model, lang: j.lang, segments: j.segments, covered: j.covered, done, at: Date.now() };
    t.lyrics = segmentsToLrc(j.segments) || '';
    // Fin, pause ou erreur : enregistré tout de suite ; pendant l'écoute, au rythme habituel de l'app
    this.api.save(t, j.status !== 'listen').catch(() => {});
  }

  changed(j = this.job) { this.api.onChange(j); }
}

function mergeRanges(list) {
  const r = list.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of r) { const l = out.at(-1); if (l && a <= l[1] + 0.3) l[1] = Math.max(l[1], b); else out.push([a, b]); }
  return out;
}
