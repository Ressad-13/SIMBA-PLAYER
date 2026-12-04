// SIMBA DJ ENGINE + VOLUME INTELLIGENCE
// Analyse réelle des morceaux (décodage du fichier, sans réseau) :
//   - tempo (BPM) par autocorrélation de l'enveloppe des attaques ;
//   - niveau sonore intégré (RMS « fenêtré », en dBFS) et crête, pour le gain automatique ;
//   - empreinte audio compacte (profil d'énergie) pour le détecteur de doublons.
// Le décodage se fait à 11 025 Hz en mono (OfflineAudioContext) pour limiter mémoire et batterie.

const RATE = 11025;
const HOP = 128;              // ≈ 11,6 ms
const TARGET_DB = -16;        // niveau cible du gain automatique (RMS fenêtré)

/** Décode un fichier audio (Blob) en mono basse résolution. */
async function decodeLow(blob, maxSeconds = 150) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC) throw new Error('Analyse audio non prise en charge');
  // Pour les gros fichiers MP3, on n'analyse que le début (les trames MP3 sont indépendantes)
  let data = blob;
  const isMp3 = /mpeg|mp3/.test(blob.type) || (blob.name || '').toLowerCase().endsWith('.mp3');
  if (isMp3 && blob.size > 6e6) data = blob.slice(0, 6e6);
  const buf = await data.arrayBuffer();
  const ctx = new OAC(1, RATE * 2, RATE);
  const audio = await new Promise((res, rej) => {
    const p = ctx.decodeAudioData(buf, res, rej);
    if (p?.then) p.then(res, rej);
  });
  const n = Math.min(audio.length, Math.floor(maxSeconds * audio.sampleRate));
  const mono = new Float32Array(n);
  for (let ch = 0; ch < audio.numberOfChannels; ch++) {
    const d = audio.getChannelData(ch);
    for (let i = 0; i < n; i++) mono[i] += d[i] / audio.numberOfChannels;
  }
  return { mono, rate: audio.sampleRate, duration: audio.duration };
}

/** Tempo par autocorrélation du flux d'énergie (onsets). */
function detectBpm(mono, rate) {
  const frames = Math.floor(mono.length / HOP);
  if (frames < 400) return null;
  const env = new Float32Array(frames);
  let prev = 0;
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = f * HOP, end = i + HOP; i < end; i++) e += mono[i] * mono[i];
    const le = Math.log1p(e * 100);
    env[f] = Math.max(0, le - prev);
    prev = le;
  }
  // Moyenne glissante retirée (garde les attaques nettes)
  const out = new Float32Array(frames);
  const W = 32;
  let acc = 0;
  for (let f = 0; f < frames; f++) {
    acc += env[f] - (f >= W ? env[f - W] : 0);
    out[f] = Math.max(0, env[f] - acc / Math.min(W, f + 1));
  }
  const fps = rate / HOP;
  let best = 0, bestBpm = null;
  const scores = [];
  // Autocorrélation interpolée ; les multiples du battement (2, 4 temps) affinent la précision
  const ac = (lag) => {
    const l0 = Math.floor(lag), fr = lag - l0;
    let s = 0;
    for (let f = 0; f + l0 + 1 < frames; f++) s += out[f] * (out[f + l0] * (1 - fr) + out[f + l0 + 1] * fr);
    return s;
  };
  for (let bpm = 60; bpm <= 190; bpm += 0.25) {
    const lag = (60 / bpm) * fps;
    const s = ac(lag) + 0.6 * ac(lag * 2) + 0.4 * ac(lag * 4);
    // Préférence douce pour 85–150 BPM (zone la plus courante)
    const w = Math.exp(-0.5 * ((Math.log2(bpm / 118)) / 0.55) ** 2);
    const v = s * (0.55 + 0.45 * w);
    scores.push([bpm, v]);
    if (v > best) { best = v; bestBpm = bpm; }
  }
  if (!bestBpm) return null;
  const mean = scores.reduce((a, b) => a + b[1], 0) / scores.length;
  const confidence = Math.max(0, Math.min(1, (best / (mean || 1) - 1) / 2));
  return { bpm: Math.round(bestBpm), confidence: Math.round(confidence * 100) };
}

/** Niveau sonore intégré (blocs de 400 ms, porte à −50 dBFS) et crête. */
function loudness(mono, rate) {
  const block = Math.floor(rate * 0.4);
  const levels = [];
  let peak = 0;
  for (let i = 0; i + block <= mono.length; i += block) {
    let s = 0;
    for (let j = i; j < i + block; j++) { const v = mono[j]; s += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
    const db = 10 * Math.log10(s / block + 1e-12);
    if (db > -50) levels.push(db);
  }
  if (!levels.length) return { db: -60, peakDb: -60 };
  // Moyenne énergétique des blocs retenus
  const mean = 10 * Math.log10(levels.reduce((a, d) => a + 10 ** (d / 10), 0) / levels.length);
  return { db: Math.round(mean * 10) / 10, peakDb: Math.round(20 * Math.log10(peak + 1e-9) * 10) / 10 };
}

/** Empreinte : énergie moyenne sur 32 segments des 60 premières secondes (normalisée). */
function fingerprint(mono, rate) {
  const n = Math.min(mono.length, rate * 60), seg = Math.floor(n / 32);
  if (seg < 10) return null;
  const v = [];
  for (let k = 0; k < 32; k++) {
    let s = 0;
    for (let i = k * seg; i < (k + 1) * seg; i++) s += mono[i] * mono[i];
    v.push(Math.sqrt(s / seg));
  }
  const max = Math.max(...v) || 1;
  return v.map((x) => Math.round((x / max) * 99));
}

/** Analyse complète d'un titre. */
export async function analyzeTrack(track) {
  const { mono, rate, duration } = await decodeLow(track.blob);
  const tempo = detectBpm(mono, rate);
  const loud = loudness(mono, rate);
  return {
    bpm: tempo?.bpm ?? null,
    bpmConfidence: tempo?.confidence ?? 0,
    loudness: loud.db,
    peakDb: loud.peakDb,
    fingerprint: fingerprint(mono, rate),
    analyzedDuration: duration,
    analyzedAt: Date.now(),
  };
}

/** Gain automatique (dB) pour ramener le titre au niveau cible, sans dépasser la crête. */
export function autoGainFor(track) {
  if (!Number.isFinite(track?.loudness)) return null;
  let g = TARGET_DB - track.loudness;
  if (Number.isFinite(track.peakDb)) g = Math.min(g, -1 - track.peakDb + 3); // marge, le limiteur fait le reste
  return Math.max(-9, Math.min(6, Math.round(g * 10) / 10));
}

/* ---------- File d'analyse (une à la fois, en tâche de fond) ---------- */

export class Analyzer {
  /** @param {{ save: (track) => Promise<void>, onProgress?: (done, total, track) => void }} api */
  constructor(api) {
    this.api = api;
    this.queue = [];
    this.running = false;
    this.done = 0;
    this.total = 0;
  }

  // Vidéos exclues : les décoder entièrement en mémoire serait trop lourd pour l'iPhone
  needs(t) { return t && !t.analyzedAt && t.blob && t.kind !== 'video' && t.blob.size < 80e6; }

  enqueue(tracks, priority = false) {
    const add = tracks.filter((t) => this.needs(t) && !this.queue.includes(t));
    this.queue = priority ? [...add, ...this.queue] : [...this.queue, ...add];
    this.total = this.done + this.queue.length;
    this.run();
  }

  async run() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length) {
      const t = this.queue.shift();
      try {
        Object.assign(t, await analyzeTrack(t));
      } catch (e) {
        t.analyzedAt = Date.now(); t.analysisError = String(e.message || e);
      }
      try { await this.api.save(t); } catch { /* ignore */ }
      this.done++;
      this.api.onProgress?.(this.done, this.total, t);
      await new Promise((r) => setTimeout(r, 120)); // laisse respirer l'interface
    }
    this.running = false;
  }
}

/* ---------- Suggestions de transitions ---------- */

/** Écart de tempo en %, en tenant compte du demi / double tempo. */
export function tempoGap(a, b) {
  if (!a || !b) return null;
  const ratios = [b / a, (b * 2) / a, b / (a * 2)];
  return Math.min(...ratios.map((r) => Math.abs(r - 1))) * 100;
}

/** Conseil de transition entre deux titres analysés. */
export function transitionAdvice(cur, next) {
  const gap = tempoGap(cur?.bpm, next?.bpm);
  const dl = Number.isFinite(cur?.loudness) && Number.isFinite(next?.loudness) ? next.loudness - cur.loudness : null;
  if (gap == null) return { label: 'Tempo inconnu', fade: 6, tone: 'neutral' };
  if (gap <= 3) return { label: `Tempo très proche (${cur.bpm} → ${next.bpm} BPM) · fondu long conseillé`, fade: 10, tone: 'good' };
  if (gap <= 8) return { label: `Tempo compatible (${cur.bpm} → ${next.bpm} BPM) · fondu moyen`, fade: 6, tone: 'ok' };
  return { label: `Changement de tempo (${cur.bpm} → ${next.bpm} BPM) · fondu court${dl != null && Math.abs(dl) > 4 ? ', écart de volume' : ''}`, fade: 2, tone: 'warn' };
}

/** Titres qui s'enchaînent bien après `cur` (tempo, niveau, genre, artiste). */
export function suggestNext(cur, tracks, exclude = new Set(), limit = 8) {
  return tracks
    .filter((t) => t.id !== cur?.id && !exclude.has(t.id))
    .map((t) => {
      let score = 0;
      const gap = tempoGap(cur?.bpm, t.bpm);
      if (gap != null) score += Math.max(0, 10 - gap) * 1.5;
      if (cur?.genre && t.genre && cur.genre.toLowerCase() === t.genre.toLowerCase()) score += 6;
      if (cur?.artist && t.artist === cur.artist) score += 2;
      if (Number.isFinite(cur?.loudness) && Number.isFinite(t.loudness)) score += Math.max(0, 4 - Math.abs(cur.loudness - t.loudness));
      if (t.favorite) score += 2;
      return { t, score, gap };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** File « mode DJ » : enchaîne par proximité de tempo à partir du titre en cours. */
export function djOrder(start, tracks) {
  const rest = tracks.filter((t) => t.id !== start.id);
  const order = [start];
  let cur = start;
  while (rest.length) {
    rest.sort((a, b) => (tempoGap(cur.bpm, a.bpm) ?? 50) - (tempoGap(cur.bpm, b.bpm) ?? 50));
    cur = rest.shift();
    order.push(cur);
  }
  return order.map((t) => t.id);
}
