// Essai SIMBA : reconnaissance des paroles sur l'appareil (Whisper, via Transformers.js).
// Le son reste sur l'appareil : seul le modèle est téléchargé (une fois, puis gardé par le navigateur).
import { pipeline, WhisperTextStreamer, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';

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
    const out = await asr(audio, {
      language, task: 'transcribe',
      chunk_length_s: 30, stride_length_s: 5,
      return_timestamps: true, streamer,
    });
    self.postMessage({ type: 'done', chunks: out.chunks || [], text: out.text, seconds: (performance.now() - t0) / 1000, device });
  } catch (e) {
    self.postMessage({ type: 'error', text: String(e?.message || e) });
  }
};
