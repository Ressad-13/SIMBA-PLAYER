// Reconnaissance des paroles sur l'appareil (Whisper via Transformers.js), dans un thread à part.
// Le son reste sur l'appareil ; seul le modèle est téléchargé une fois (puis gardé par le navigateur).
// Messages : load {model} · audio {pcm} · detect · window {start} → segments à temps absolus.
import { pipeline, Tensor, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';

env.allowLocalModels = false;
const SR = 16000, WIN = 30 * SR;
let asr = null, loadedId = null, pcm = null, language = null, WORDS = false, VAD = false;
// Textes que le modèle invente sur une instru sans voix (« [Musique] », « *Musique* », génériques de sous-titres…)
const NOISE = /^[\s[(*♪♫.-]*(music|musique|musik|música|musica|musica de fondo|applause|applaudissements|rires|silence|instrumental|sous-titr\S*.*|subtítulos.*|subtitles by.*|merci d'avoir regardé.*|thanks for watching.*|gracias por ver.*|amara\.org.*)?[\s\])*♪♫.!-]*$/i;

// Ligne entière entre crochets, parenthèses ou astérisques : bruitage inventé (« *Bruit de la porte* »)
const ENCLOSED = /^\s*[[(*].*[\])*]\s*$/;

const send = (m) => self.postMessage(m);

self.onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'load') {
      WORDS = /_timestamped$/.test(m.model);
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
      VAD = !!m.vocal; // voix séparée (karaoké) : son énergie dit où l'on chante
      send({ type: 'audio-ok', seconds: pcm.length / SR });
    } else if (m.type === 'detect') {
      if (!language) language = await detectLanguage(m.at || 0);
      send({ type: 'lang', code: language });
    } else if (m.type === 'window') {
      const len = Math.min(30, m.len || 30);
      const a = Math.max(0, Math.floor(m.start * SR)), b = Math.min(pcm.length, a + Math.floor(len * SR));
      const last = b >= pcm.length;
      const audio = pcm.subarray(a, b);
      const ts = WORDS ? 'word' : true;
      let out = await asr(audio, { task: 'transcribe', language, return_timestamps: ts });
      // Boucle (le modèle répète une phrase, souvent inventée) : on réécoute le passage autrement, comme le fait
      // Whisper d'origine (tirage avec un peu de hasard), et on garde la version la moins répétitive.
      if (repetitive(out.text)) {
        for (const temperature of [0.4, 0.8]) {
          const alt = await asr(audio, { task: 'transcribe', language, return_timestamps: ts, do_sample: true, temperature, top_k: 0 });
          if (repetitiveness(alt.text) < repetitiveness(out.text)) out = alt;
          if (!repetitive(out.text)) break;
        }
      }
      if (WORDS) {
        let chunks = out.chunks || [];
        // Sur la voix séparée : on chante beaucoup mais peu de mots sont sortis (le modèle a « décroché » sur une
        // partie du passage) → on réécoute en deux moitiés coupées dans un silence, et on garde la version la plus complète.
        if (VAD && len >= 8) {
          const voiced = voicedSeconds(audio), n0 = wordCount(chunks);
          if (voiced > 2 && n0 < voiced * 0.7) {
            const mid = quietPoint(audio), off = mid / SR;
            const A = await asr(audio.subarray(0, mid), { task: 'transcribe', language, return_timestamps: 'word' });
            const B = await asr(audio.subarray(mid), { task: 'transcribe', language, return_timestamps: 'word' });
            const both = [...(A.chunks || []), ...(B.chunks || []).map((c) => ({ ...c, timestamp: [c.timestamp[0] + off, (c.timestamp[1] ?? c.timestamp[0]) + off] }))];
            if (wordCount(both) > n0 * 1.15 && !repetitive(`${A.text} ${B.text}`)) chunks = both;
          }
        }
        // Minutage mot par mot (modèle « timestamped ») : les mots sont regroupés en lignes aux pauses et à la ponctuation
        let lines = collapseRuns(groupWords(chunks)).filter((l) => !NOISE.test(l.text) && !ENCLOSED.test(l.text));
        let next = (b - a) / SR;
        if (!last && lines.length) {
          const tail = lines.at(-1);
          if (tail.e > len - 2) { next = Math.max(1, tail.s); lines = lines.slice(0, -1); } else next = Math.max(1, tail.e);
        }
        const sh = (x) => x + m.start;
        send({ type: 'segments', id: m.id, start: m.start, next: m.start + next, done: last,
          segments: lines.map((l) => ({ s: sh(l.s), e: sh(l.e), text: l.text, words: l.words.map((w) => ({ t: sh(w.t), text: w.text })) })) });
        return;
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

/** Langue la plus probable : position de lecture + passages les plus forts (4 × 30 s, quelques secondes).
    Sans langue imposée, ce modèle supposerait l'anglais. */
async function detectLanguage(at) {
  const gc = asr.model.generation_config;
  const ids = Object.entries(gc.lang_to_id);
  const score = new Map(), n = pcm.length;
  // Une intro sans voix fait deviner n'importe quelle langue (japonais sur un rap français) : on écoute aussi
  // les 3 passages les plus forts du morceau (sur la voix séparée du karaoké, ce sont ceux où l'on chante).
  const starts = [n <= WIN ? 0 : Math.max(0, Math.min(Math.floor(at * SR), n - WIN))];
  if (n > WIN * 1.5) {
    const step = 15 * SR, cand = [];
    for (let st = 0; st + WIN <= n; st += step) { let e = 0; for (let i = st; i < st + WIN; i += 8) e += pcm[i] * pcm[i]; cand.push([st, e]); }
    cand.sort((x, y) => y[1] - x[1]);
    for (const [st] of cand) { if (starts.length >= 4) break; if (starts.every((o) => Math.abs(o - st) >= WIN / 2)) starts.push(st); }
  }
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

/** Mots minutés → lignes : nouvelle ligne après une pause (> 0,45 s), une fin de phrase, ou une ligne déjà longue. */
function groupWords(chunks) {
  const lines = [];
  let cur = null;
  for (const c of chunks) {
    const text = c.text.replace(/[♪♫]/g, '').trim(); // notes de musique ajoutées par le modèle
    if (!text) continue;
    let s = c.timestamp[0] ?? 0;
    const e = c.timestamp[1] ?? s + 0.3;
    // Mot « étiré » sur le silence qui le précède (fréquent en début de passage) : il commence juste avant sa fin
    if (e - s > 1.5) s = e - 0.5;
    const gap = cur ? s - cur.e : 0;
    const full = cur && (cur.words.length >= 8 || cur.text.length > 40 || (/[.!?…]$/.test(cur.text) && cur.words.length >= 2) || (/[,;:]$/.test(cur.text) && cur.words.length >= 5));
    // Élision coupée par le modèle (« j » + « 'ai », « qu » + « 'on ») : un seul mot
    if (cur && (/^['’]/.test(text) || /['’]$/.test(cur.words.at(-1).text) || (/^\p{L}{1,2}$/u.test(cur.words.at(-1).text) && /^['’]/.test(text)))) {
      cur.words.at(-1).text += text; cur.text += text; cur.e = e; continue;
    }
    // Majuscule en début de mot = début de phrase pour le modèle (sauf « I » anglais, et l'allemand où les noms en ont)
    const sentence = cur && cur.words.length >= 3 && language !== 'de' && /^\p{Lu}/u.test(text) && !/^I(['’]|$)/.test(text);
    if (!cur || gap > 0.45 || full || sentence) { cur = { s, e, text, words: [{ t: s, text }] }; lines.push(cur); }
    else { cur.text += ` ${text}`; cur.e = e; cur.words.push({ t: s, text }); }
  }
  return lines;
}

const wordCount = (chunks) => chunks.filter((c) => /[\p{L}\p{N}]/u.test(c.text)).length;

/** Secondes où la voix séparée chante (trames de 0,1 s au-dessus de 8 % du maximum ; le son est normalisé). */
function voicedSeconds(x) {
  const F = SR / 10; let n = 0;
  for (let o = 0; o + F <= x.length; o += F) { let e = 0; for (let i = o; i < o + F; i += 4) e += x[i] * x[i]; if (Math.sqrt(e / (F / 4)) > 0.08) n++; }
  return n / 10;
}

/** Échantillon le plus calme (trame de 0,2 s) entre 35 % et 65 % du passage : coupure sans couper un mot. */
function quietPoint(x) {
  const F = SR / 5, a = Math.floor((x.length * 0.35) / F) * F, b = x.length * 0.65;
  let best = Math.floor(x.length / 2), low = Infinity;
  for (let o = a; o + F <= b; o += F / 2) { let e = 0; for (let i = o; i < o + F; i += 4) e += x[i] * x[i]; if (e < low) { low = e; best = o + F / 2; } }
  return best;
}
