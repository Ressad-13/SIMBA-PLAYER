// Essai SIMBA : reconnaissance des paroles sur l'appareil (Whisper, via Transformers.js).
// Le son reste sur l'appareil : seul le modèle est téléchargé (une fois, puis gardé par le navigateur).
import { pipeline, WhisperTextStreamer, Tensor, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';

env.allowLocalModels = false;
let asr = null, loadedId = null;

self.onmessage = async ({ data }) => {
  if (data.type !== 'run') return;
  const { model, audio, language, gpu } = data;
  try {
    const webgpu = gpu && !!self.navigator?.gpu && !!(await self.navigator.gpu.requestAdapter().catch(() => null));
    const device = webgpu ? 'webgpu' : 'wasm';
    const id = `${model}|${device}`;
    if (!asr || loadedId !== id) {
      asr = null;
      self.postMessage({ type: 'status', text: `Téléchargement du modèle (${device === 'webgpu' ? 'puce graphique' : 'processeur'})…` });
      asr = await pipeline('automatic-speech-recognition', model, {
        device,
        dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
        progress_callback: (p) => { if (p.status === 'progress' && p.total) self.postMessage({ type: 'dl', file: p.file, loaded: p.loaded, total: p.total }); },
      });
      loadedId = id;
    }
    self.postMessage({ type: 'status', text: 'Écoute du morceau…' });
    const t0 = performance.now();
    let live = '';
    const streamer = new WhisperTextStreamer(asr.tokenizer, {
      callback_function: (txt) => { live += txt; self.postMessage({ type: 'live', text: live }); },
    });
    const opts = { task: 'transcribe' };
    if (language && language !== 'auto') opts.language = language;
    else {
      // Détection de la langue : sans langue imposée, ce modèle suppose l'anglais. On lui fait écouter jusqu'à
      // 3 passages de 30 s (début, tiers, deux tiers) et on retient la langue la plus probable.
      self.postMessage({ type: 'status', text: 'Reconnaissance de la langue…' });
      const lang = await detectLanguage(audio);
      opts.language = lang;
      self.postMessage({ type: 'lang', code: lang });
    }
    const out = await asr(audio, {
      ...opts,
      chunk_length_s: 30, stride_length_s: 5,
      return_timestamps: true, streamer,
    });
    self.postMessage({ type: 'done', chunks: out.chunks || [], text: out.text, seconds: (performance.now() - t0) / 1000, device });
  } catch (e) {
    self.postMessage({ type: 'error', text: String(e?.message || e) });
  }
};

async function detectLanguage(audio) {
  const gc = asr.model.generation_config;
  const ids = Object.entries(gc.lang_to_id);
  const score = new Map();
  const W = 16000 * 30, n = audio.length;
  const starts = n <= W ? [0] : [0, Math.floor(n / 3), Math.floor((2 * n) / 3)].map((x) => Math.min(x, n - W));
  for (const st of [...new Set(starts)]) {
    const { input_features } = await asr.processor(audio.subarray(st, st + W));
    const res = await asr.model({ input_features, decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(gc.decoder_start_token_id)]), [1, 1]) });
    const lg = res.logits.data, V = res.logits.dims.at(-1), base = lg.length - V;
    let mx = -Infinity; for (const [, id] of ids) mx = Math.max(mx, lg[base + id]);
    let sum = 0; const p = ids.map(([tok, id]) => { const e = Math.exp(lg[base + id] - mx); sum += e; return [tok, e]; });
    for (const [tok, e] of p) score.set(tok, (score.get(tok) || 0) + e / sum);
  }
  const best = [...score.entries()].sort((a, b) => b[1] - a[1])[0][0]; // ex. « <|es|> »
  return best.replace(/[<|>]/g, '');
}
