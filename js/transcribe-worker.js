// Reconnaissance des paroles sur l'appareil (Whisper via Transformers.js), dans un thread à part.
// Le son reste sur l'appareil ; seul le modèle est téléchargé une fois (puis gardé par le navigateur).
// Messages : load {model} · audio {pcm} · detect · window {start} → segments à temps absolus.
import { pipeline, Tensor, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';

env.allowLocalModels = false;
const SR = 16000, WIN = 30 * SR;
let asr = null, loadedId = null, pcm = null, language = null;
// Textes que le modèle invente sur une instru sans voix (« [Musique] », « *Musique* », génériques de sous-titres…)
const NOISE = /^[\s[(*♪♫.-]*(music|musique|musik|música|musica|musica de fondo|applause|applaudissements|rires|silence|instrumental|sous-titr\S*.*|subtítulos.*|subtitles by.*|merci d'avoir regardé.*|thanks for watching.*|gracias por ver.*|amara\.org.*)?[\s\])*♪♫.!-]*$/i;

const send = (m) => self.postMessage(m);

self.onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'load') {
      if (asr && loadedId === m.model) { send({ type: 'ready' }); return; }
      asr = null;
      asr = await pipeline('automatic-speech-recognition', m.model, {
        device: 'wasm', dtype: 'q8',
        progress_callback: (p) => { if (p.status === 'progress' && p.total) send({ type: 'dl', file: p.file, loaded: p.loaded, total: p.total }); },
      });
      loadedId = m.model;
      send({ type: 'ready' });
    } else if (m.type === 'audio') {
      pcm = m.pcm; language = m.language && m.language !== 'auto' ? m.language : null;
      send({ type: 'audio-ok', seconds: pcm.length / SR });
    } else if (m.type === 'detect') {
      if (!language) language = await detectLanguage(m.at || 0);
      send({ type: 'lang', code: language });
    } else if (m.type === 'window') {
      const len = Math.min(30, m.len || 30);
      const a = Math.max(0, Math.floor(m.start * SR)), b = Math.min(pcm.length, a + Math.floor(len * SR));
      const last = b >= pcm.length;
      const audio = pcm.subarray(a, b);
      let out = await asr(audio, { task: 'transcribe', language, return_timestamps: true });
      // Boucle (le modèle répète une phrase, souvent inventée) : on réécoute le passage autrement, comme le fait
      // Whisper d'origine (tirage avec un peu de hasard), et on garde la version la moins répétitive.
      if (repetitive(out.text)) {
        for (const temperature of [0.4, 0.8]) {
          const alt = await asr(audio, { task: 'transcribe', language, return_timestamps: true, do_sample: true, temperature, top_k: 0 });
          if (repetitiveness(alt.text) < repetitiveness(out.text)) out = alt;
          if (!repetitive(out.text)) break;
        }
      }
      let chunks = collapseRuns((out.chunks || []).filter((c) => c.text.trim() && !NOISE.test(c.text.trim())));
      let next = (b - a) / SR;
      if (!last && chunks.length) {
        // Le dernier segment est peut-être coupé par la fin de la fenêtre : on le retranscrit dans la suivante
        const tail = chunks.at(-1);
        if (tail.timestamp[1] == null || tail.timestamp[1] > len - 2) { next = Math.max(1, tail.timestamp[0]); chunks = chunks.slice(0, -1); }
        else next = Math.max(1, tail.timestamp[1]);
      }
      send({
        type: 'segments', id: m.id, start: m.start, next: m.start + next, done: last,
        segments: chunks.flatMap((c) => splitLine(m.start + (c.timestamp[0] || 0), m.start + (c.timestamp[1] ?? (c.timestamp[0] || 0) + 2), c.text.trim())),
      });
    }
  } catch (e) {
    send({ type: 'error', text: String(e?.message || e), during: m.type });
  }
};

/** Langue la plus probable, écoutée sur 30 s à partir de la position de lecture (un seul passage : réponse rapide).
    Sans langue imposée, ce modèle supposerait l'anglais. */
async function detectLanguage(at) {
  const gc = asr.model.generation_config;
  const ids = Object.entries(gc.lang_to_id);
  const score = new Map(), n = pcm.length;
  const starts = [n <= WIN ? 0 : Math.max(0, Math.min(Math.floor(at * SR), n - WIN))];
  for (const st of [...new Set(starts)]) {
    const { input_features } = await asr.processor(pcm.subarray(st, st + WIN));
    const res = await asr.model({ input_features, decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(gc.decoder_start_token_id)]), [1, 1]) });
    const lg = res.logits.data, V = res.logits.dims.at(-1), base = lg.length - V;
    let mx = -Infinity; for (const [, id] of ids) mx = Math.max(mx, lg[base + id]);
    let sum = 0; const p = ids.map(([tok, id]) => { const e = Math.exp(lg[base + id] - mx); sum += e; return [tok, e]; });
    for (const [tok, e] of p) score.set(tok, (score.get(tok) || 0) + e / sum);
  }
  return [...score.entries()].sort((x, y) => y[1] - x[1])[0][0].replace(/[<|>]/g, '');
}

/** Un passage reconnu d'un bloc (plusieurs phrases) est découpé en lignes, minutées au prorata de leur longueur. */
function splitLine(s, e, text) {
  if (text.length < 56) return [{ s, e, text }];
  let parts = text.split(/(?<=[.!?…;])\s+/).filter(Boolean);
  // Phrases encore longues : coupe aux virgules
  parts = parts.flatMap((p) => (p.length > 70 ? p.split(/(?<=,)\s+/) : [p])).filter(Boolean);
  if (parts.length < 2) return [{ s, e, text }];
  const total = parts.reduce((n, p) => n + p.length, 0), out = [];
  let t = s;
  for (const p of parts) { const d = ((e - s) * p.length) / total; out.push({ s: t, e: t + d, text: p.trim() }); t += d; }
  return out;
}

/* ---------- Boucles de répétition ---------- */
const words = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').split(/\s+/).filter(Boolean);
/** 0 = aucune répétition, proche de 1 = le même groupe de mots revient sans arrêt. */
function repetitiveness(text) {
  const w = words(text);
  if (w.length < 12) return 0;
  const grams = new Set();
  for (let i = 0; i + 3 <= w.length; i++) grams.add(w.slice(i, i + 3).join(' '));
  return 1 - grams.size / (w.length - 2);
}
const repetitive = (text) => repetitiveness(text) > 0.5;
/** Une même ligne plus de 2 fois de suite dans un passage : on n'en garde que 2 (un refrain peut se répéter). */
function collapseRuns(chunks) {
  const out = [];
  let run = 0;
  for (const c of chunks) {
    const k = words(c.text).join(' ');
    const prev = out.at(-1);
    run = prev && words(prev.text).join(' ') === k ? run + 1 : 0;
    if (run < 2) out.push(c);
  }
  return out;
}
