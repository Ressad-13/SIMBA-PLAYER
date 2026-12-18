// SIMBA Karaoké : séparation voix / instru sur l'appareil, dans un thread à part.
// Modèle : UVR-MDX-NET-Inst_HQ_4 (Ultimate Vocal Remover, Anjok07 & aufr33, licence MIT), même réseau que le
// fichier officiel ; seule la durée de bloc est rendue libre et les poids sont gardés en demi-précision (30 Mo).
// Mesuré sur MUSDB18 (vraies pistes séparées) : instru à ~16 dB de la vraie, contre ~12 dB pour Spleeter.
// Le son ne quitte pas l'appareil ; seul le modèle est téléchargé, une fois.
// Entrée : PCM stéréo 44,1 kHz. Sortie : instru stéréo, voix (mono, = mix − instru), courbe de hauteur de la voix.
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
let ort = null, ortGpu = false, ep = 'wasm';

const MODEL = new URL('../models/uvr-mdx-inst-hq4.onnx', import.meta.url).href;
// STFT du modèle : n_fft 5120, pas 1024, 2560 premières bandes (jusqu'à ~11 kHz ; au-dessus : rien, comme UVR).
// Blocs de 64 trames (au lieu de 256) : ~4 fois moins de mémoire, même qualité (mesuré : −0,3 dB).
const N = 5120, H = 1024, DF = 2560, T = 64, SR = 44100;
const TRIM = N / 2, CHUNK = H * (T - 1), GEN = CHUNK - 2 * TRIM;
let sess = null, bytes = null;

/**
 * Carte graphique (WebGPU : Safari iOS 26+, Chrome) quand elle est là : bien plus rapide. Sinon processeur (wasm).
 * Même résultat dans les deux cas (vérifié : écart −94 dB).
 */
async function open(forceCpu) {
  const gpu = !forceCpu && self.navigator?.gpu && await self.navigator.gpu.requestAdapter().catch(() => null);
  if (!ort || (gpu && !ortGpu)) {
    ort = await import(`${ORT}${gpu ? 'ort.webgpu.min.mjs' : 'ort.wasm.min.mjs'}`); // le paquet WebGPU sait aussi faire wasm
    ortGpu = !!gpu;
    ort.env.wasm.wasmPaths = ORT; ort.env.wasm.numThreads = 1;
  }
  const opt = { graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false };
  if (gpu) {
    try { sess = await ort.InferenceSession.create(bytes, { ...opt, executionProviders: ['webgpu'] }); ep = 'webgpu'; return; } catch { /* repli processeur */ }
  }
  sess = await ort.InferenceSession.create(bytes, { ...opt, executionProviders: ['wasm'] }); ep = 'wasm';
}

/* ---------- FFT 5120 points = 5 × 1024 (radix 2 puis combinaison radix 5) ---------- */
const M = 1024, LOG = 10, rev = new Uint32Array(M), cM = new Float64Array(M / 2), sM = new Float64Array(M / 2);
for (let i = 0; i < M; i++) { let r = 0; for (let b = 0; b < LOG; b++) r |= ((i >> b) & 1) << (LOG - 1 - b); rev[i] = r; }
for (let i = 0; i < M / 2; i++) { cM[i] = Math.cos((2 * Math.PI * i) / M); sM[i] = -Math.sin((2 * Math.PI * i) / M); }
function fft1024(re, im) {
  for (let i = 0; i < M; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= M; size <<= 1) {
    const half = size >> 1, step = M / size;
    for (let i = 0; i < M; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cM[k], wi = sM[k], a = i + j, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}
const cN = new Float64Array(N), sN = new Float64Array(N);
for (let i = 0; i < N; i++) { cN[i] = Math.cos((2 * Math.PI * i) / N); sN[i] = -Math.sin((2 * Math.PI * i) / N); }
const subR = Array.from({ length: 5 }, () => new Float64Array(M)), subI = Array.from({ length: 5 }, () => new Float64Array(M));
/** DFT directe de 5120 points (en place). Inverse : conjugué de la DFT du conjugué (sans division). */
function fft(re, im, inverse) {
  for (let r = 0; r < 5; r++) { const R = subR[r], I = subI[r]; for (let m = 0; m < M; m++) { R[m] = re[5 * m + r]; I[m] = inverse ? -im[5 * m + r] : im[5 * m + r]; } fft1024(R, I); }
  for (let k = 0; k < N; k++) {
    const km = k & (M - 1);
    let xr = subR[0][km], xi = subI[0][km];
    for (let r = 1; r < 5; r++) {
      const w = (r * k) % N, wr = cN[w], wi = sN[w], a = subR[r][km], b = subI[r][km];
      xr += a * wr - b * wi; xi += a * wi + b * wr;
    }
    re[k] = xr; im[k] = inverse ? -xi : xi;
  }
}
const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); // Hann périodique

async function cachedModel(url, label) {
  const cache = await caches.open('simba-models');
  const res = await cache.match(url);
  if (res) return new Uint8Array(await res.arrayBuffer());
  const r = await fetch(url);
  if (!r.ok) throw new Error(`téléchargement du modèle impossible (${r.status})`);
  const total = Number(r.headers.get('content-length')) || 29.6e6, rd = r.body.getReader(), parts = [];
  let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; self.postMessage({ type: 'dl', label, loaded: got, total }); }
  const blob = new Blob(parts);
  await cache.put(url, new Response(blob)).catch(() => {});
  return new Uint8Array(await blob.arrayBuffer());
}

self.onmessage = async ({ data: m }) => {
  if (m.type !== 'separate') return;
  try {
    if (!sess) {
      bytes = await cachedModel(MODEL, 'séparation');
      self.postMessage({ type: 'status', text: 'Chargement du modèle…' });
      await open(false);
    }
    const [L, R] = m.pcm, n = L.length, src = [L, R];
    const instru = [new Float32Array(n), new Float32Array(n)];
    const inp = new Float32Array(4 * DF * T);
    const re = new Float64Array(N), im = new Float64Array(N), y = new Float64Array(CHUNK + N), wsum = new Float64Array(CHUNK + N);
    // wsum : somme des fenêtres² (identique pour tous les blocs)
    for (let t = 0; t < T; t++) for (let i = 0; i < N; i++) wsum[t * H + i] += win[i] * win[i];
    // Échantillon du mix vu par un bloc commençant en « start » (bloc = TRIM de marge avant, zéros hors du titre)
    const total = Math.ceil(n / GEN), t0 = performance.now();
    for (let c0 = 0; c0 < total; c0++) {
      const start = c0 * GEN - TRIM; // position du 1er échantillon du bloc dans le titre
      const at = (x, j) => { const k = start + j; return k >= 0 && k < n ? x[k] : 0; };
      // Réflexion (STFT centrée) aux bords du bloc
      const refl = (j) => (j < 0 ? -j : j >= CHUNK ? 2 * CHUNK - 2 - j : j);
      for (let ch = 0; ch < 2; ch++) {
        const x = src[ch];
        for (let t = 0; t < T; t++) {
          const o = t * H - N / 2;
          for (let i = 0; i < N; i++) { re[i] = at(x, refl(o + i)) * win[i]; im[i] = 0; }
          fft(re, im, false);
          for (let f = 0; f < DF; f++) { inp[((2 * ch) * DF + f) * T + t] = re[f]; inp[((2 * ch + 1) * DF + f) * T + t] = im[f]; }
        }
      }
      const run = async () => (await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', inp, [1, 4, DF, T]) }))[sess.outputNames[0]].data;
      let out = await run();
      // Contrôle du premier bloc calculé par la carte graphique : valeurs anormales → processeur
      if (c0 === 0 && ep === 'webgpu') {
        let ei = 0, eo = 0, bad = false;
        for (let i = 0; i < inp.length; i++) { ei += inp[i] * inp[i]; const v = out[i]; if (!Number.isFinite(v)) { bad = true; break; } eo += v * v; }
        if (bad || eo > ei * 4 + 1e-6) { await sess.release?.(); await open(true); out = await run(); }
      }
      for (let ch = 0; ch < 2; ch++) {
        y.fill(0);
        for (let t = 0; t < T; t++) {
          re.fill(0); im.fill(0);
          for (let f = 0; f < DF; f++) { re[f] = out[((2 * ch) * DF + f) * T + t]; im[f] = out[((2 * ch + 1) * DF + f) * T + t]; }
          for (let f = 1; f < N / 2; f++) { re[N - f] = re[f]; im[N - f] = -im[f]; } // spectre hermitien (signal réel)
          fft(re, im, true);
          const o = t * H;
          for (let i = 0; i < N; i++) y[o + i] += (re[i] / N) * win[i];
        }
        // Bloc reconstruit : y[N/2 + j] / wsum, j dans [0, CHUNK) ; on garde le centre [TRIM, TRIM + GEN)
        const dst = instru[ch];
        for (let j = TRIM; j < TRIM + GEN; j++) { const k = start + j; if (k >= 0 && k < n) dst[k] = y[N / 2 + j] / Math.max(wsum[N / 2 + j], 1e-8); }
      }
      self.postMessage({ type: 'progress', done: c0 + 1, total, seconds: (performance.now() - t0) / 1000, ep });
    }
    // Voix = mix − instru (mono)
    const vocal = new Float32Array(n);
    for (let i = 0; i < n; i++) vocal[i] = ((L[i] - instru[0][i]) + (R[i] - instru[1][i])) * 0.5;
    const pitch = yinTrack(vocal);
    // La voix séparée part aussi : curseur « voix originale » et reconnaissance des paroles sans l'instru
    self.postMessage({ type: 'done', instru, vocal, pitch: pitch.f0, hop: pitch.hop, seconds: (performance.now() - t0) / 1000 }, [instru[0].buffer, instru[1].buffer, vocal.buffer, pitch.f0.buffer]);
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
