// SIMBA Karaoké : séparation voix / instru sur l'appareil (Spleeter 2 stems, Deezer, licence MIT ; export ONNX
// sherpa-onnx, Apache-2.0), dans un thread à part. Le son ne quitte pas l'appareil ; seuls les deux modèles
// (2 × 39 Mo) sont téléchargés une fois.
// Entrée : PCM stéréo 44,1 kHz. Sortie : instru stéréo + courbe de hauteur de la voix (pour la note de justesse).
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.wasm.min.mjs';

ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
ort.env.wasm.numThreads = 1;

const MODELS = {
  acc: 'https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems/resolve/main/accompaniment.onnx',
  voc: 'https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems/resolve/main/vocals.onnx',
};
const N = 4096, H = 1024, F = 1024, T = 512, SR = 44100;
let sess = null;

/* ---------- FFT complexe (radix 2, en place) ---------- */
const LOG = 12, rev = new Uint32Array(N), cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2);
for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < LOG; b++) r |= ((i >> b) & 1) << (LOG - 1 - b); rev[i] = r; }
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos((2 * Math.PI * i) / N); sinT[i] = -Math.sin((2 * Math.PI * i) / N); }
function fft(re, im, inverse) {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cosT[k], wi = inverse ? -sinT[k] : sinT[k];
        const a = i + j, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}
const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

/** Échantillon du signal prolongé par réflexion (trames centrées, comme librosa / Spleeter). */
const at = (x, i) => { const n = x.length; if (i < 0) i = -i; if (i >= n) i = 2 * n - 2 - i; return i < 0 || i >= n ? 0 : x[i]; };

async function cachedModel(url, label) {
  const cache = await caches.open('simba-models');
  let res = await cache.match(url);
  if (!res) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`téléchargement du modèle impossible (${r.status})`);
    const total = Number(r.headers.get('content-length')) || 39e6, rd = r.body.getReader(), parts = [];
    let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; self.postMessage({ type: 'dl', label, loaded: got, total }); }
    const blob = new Blob(parts);
    await cache.put(url, new Response(blob)).catch(() => {});
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Uint8Array(await res.arrayBuffer());
}

self.onmessage = async ({ data: m }) => {
  if (m.type !== 'separate') return;
  try {
    if (!sess) {
      const opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      const acc = await cachedModel(MODELS.acc, 'instru');
      const voc = await cachedModel(MODELS.voc, 'voix');
      self.postMessage({ type: 'status', text: 'Chargement du modèle…' });
      sess = { acc: await ort.InferenceSession.create(acc, opt), voc: await ort.InferenceSession.create(voc, opt) };
    }
    const [L, R] = m.pcm, n = L.length;
    const frames = 1 + Math.floor(n / H), chunks = Math.ceil(frames / T);
    const out = [new Float32Array(n), new Float32Array(n)], wsum = new Float32Array(n), vocal = new Float32Array(n);
    const B = N / 2 + 1; // demi-spectre suffisant (signal réel) : mémoire réduite de moitié
    const re = [new Float32Array(T * B), new Float32Array(T * B)], im = [new Float32Array(T * B), new Float32Array(T * B)];
    const mag = new Float32Array(2 * T * F);
    const fr = new Float64Array(N), fi = new Float64Array(N), vr = new Float64Array(N), vi = new Float64Array(N);
    const t0 = performance.now();
    for (let c = 0; c < chunks; c++) {
      const f0 = c * T, nf = Math.min(T, frames - f0);
      mag.fill(0);
      // Spectres de la tranche (gardés pour la reconstruction)
      for (let ch = 0; ch < 2; ch++) {
        const x = ch ? R : L;
        for (let k = 0; k < nf; k++) {
          const base = (f0 + k) * H - N / 2, o = k * B;
          for (let i = 0; i < N; i++) { fr[i] = at(x, base + i) * win[i]; fi[i] = 0; }
          fft(fr, fi, false);
          for (let b = 0; b < B; b++) { re[ch][o + b] = fr[b]; im[ch][o + b] = fi[b]; }
          const mo = (ch * T + k) * F;
          for (let b = 0; b < F; b++) mag[mo + b] = Math.hypot(fr[b], fi[b]);
        }
      }
      const feeds = { x: new ort.Tensor('float32', mag, [2, 1, T, F]) };
      const a = (await sess.acc.run(feeds)).y.data, v = (await sess.voc.run(feeds)).y.data;
      // Masque « instru » (rapport des énergies estimées) ; au-dessus de 11 kHz : moyenne des 64 dernières bandes
      for (let k = 0; k < nf; k++) {
        const pos = (f0 + k) * H - N / 2;
        vr.fill(0); vi.fill(0);
        for (let ch = 0; ch < 2; ch++) {
          const o = k * B, mo = (ch * T + k) * F;
          let hi = 0;
          for (let b = F - 64; b < F; b++) { const aa = a[mo + b] ** 2, vv = v[mo + b] ** 2; hi += (aa + 5e-11) / (aa + vv + 1e-10); }
          hi /= 64;
          for (let b = 0; b <= N / 2; b++) {
            let mk;
            if (b < F) { const aa = a[mo + b] ** 2, vv = v[mo + b] ** 2; mk = (aa + 5e-11) / (aa + vv + 1e-10); } else mk = hi;
            const xr = re[ch][o + b], xi = im[ch][o + b];
            fr[b] = xr * mk; fi[b] = xi * mk;
            vr[b] += xr * (1 - mk) * 0.5; vi[b] += xi * (1 - mk) * 0.5;
          }
          for (let b = 1; b < N / 2; b++) { fr[N - b] = fr[b]; fi[N - b] = -fi[b]; }
          fft(fr, fi, true);
          const y = out[ch];
          for (let i = 0; i < N; i++) { const j = pos + i; if (j >= 0 && j < n) { y[j] += (fr[i] / N) * win[i]; if (ch === 0) wsum[j] += win[i] * win[i]; } }
        }
        for (let b = 1; b < N / 2; b++) { vr[N - b] = vr[b]; vi[N - b] = -vi[b]; }
        fft(vr, vi, true);
        for (let i = 0; i < N; i++) { const j = pos + i; if (j >= 0 && j < n) vocal[j] += (vr[i] / N) * win[i]; }
      }
      self.postMessage({ type: 'progress', done: c + 1, total: chunks, seconds: (performance.now() - t0) / 1000 });
    }
    for (let i = 0; i < n; i++) { const w = wsum[i] > 1e-8 ? wsum[i] : 1; out[0][i] /= w; out[1][i] /= w; vocal[i] /= w; }
    const pitch = yinTrack(vocal);
    // La voix séparée (mono) part aussi : curseur « voix originale » et reconnaissance des paroles sans l'instru
    self.postMessage({ type: 'done', instru: out, vocal, pitch: pitch.f0, hop: pitch.hop, seconds: (performance.now() - t0) / 1000 }, [out[0].buffer, out[1].buffer, vocal.buffer, pitch.f0.buffer]);
  } catch (e) {
    self.postMessage({ type: 'error', text: String(e?.message || e) });
  }
};

/** Hauteur de la voix séparée (YIN), toutes les 23 ms ; 0 = pas de voix. Sert à la note de justesse. */
function yinTrack(x) {
  const D = 4, sr = SR / D, n = Math.floor(x.length / D), y = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < D; k++) s += x[i * D + k]; y[i] = s / D; }
  const W = 1024, hop = 256, tmin = Math.floor(sr / 1000), tmax = Math.ceil(sr / 70), frames = Math.max(0, Math.floor((n - W - tmax) / hop));
  const f0 = new Float32Array(frames), d = new Float32Array(tmax + 1), rms = new Float32Array(frames);
  let maxR = 0;
  for (let f = 0; f < frames; f++) { const o = f * hop; let s = 0; for (let i = 0; i < W; i++) s += y[o + i] ** 2; rms[f] = Math.sqrt(s / W); if (rms[f] > maxR) maxR = rms[f]; }
  for (let f = 0; f < frames; f++) {
    if (rms[f] < maxR * 0.06) continue;
    const o = f * hop;
    for (let tau = 1; tau <= tmax; tau++) { let s = 0; for (let i = 0; i < W; i++) { const dd = y[o + i] - y[o + i + tau]; s += dd * dd; } d[tau] = s; }
    let run = 0, best = -1;
    for (let tau = 1; tau <= tmax; tau++) { run += d[tau]; const cm = run ? (d[tau] * tau) / run : 1; if (tau >= tmin && cm < 0.15) { best = tau; while (best + 1 <= tmax && d[best + 1] < d[best]) best++; break; } }
    if (best > 0) f0[f] = sr / best;
  }
  return { f0, hop: hop / sr };
}
