// Visualiseurs « bande » (sous le titre, Sound Intelligence).
// Ils lisent la couche commune AudioFeatures et tournent sur la boucle partagée (features.js).
//   - style 'spectrum' (ou 'center') : Spectrum Pro — courbe lissée en miroir, couches, lueur, pics ;
//   - style 'bars' : capsules lumineuses (écran Sound Intelligence).
// Sans analyse disponible, l'affichage reste au repos (ligne calme) : aucune fausse réaction.

const ctxRef = { features: null, loop: null };
export function setVisualContext(features, loop) { ctxRef.features = features; ctxRef.loop = loop; }
export const visualContext = () => ctxRef;

export const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

export function fitCanvas(c, maxDpr = 2) {
  const r = c.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, maxDpr);
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return { w, h, dpr };
}

export class Visualizer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ style?: 'spectrum'|'center'|'bars', bars?: number }} opts
   */
  constructor(canvas, opts = {}) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.style = opts.style === 'bars' ? 'bars' : 'spectrum';
    this.n = opts.bars || (this.style === 'bars' ? 30 : 64);
    this.levels = new Float32Array(this.n);
    this.peaks = new Float32Array(this.n);
    this.spec = new Float32Array(this.n);
    this.lowPower = false;
    this.unsub = null;
    this.draw = this.draw.bind(this);
  }

  start() { if (!this.unsub && ctxRef.loop) this.unsub = ctxRef.loop.add(this.draw); }
  stop() { this.unsub?.(); this.unsub = null; }

  draw(t, dt) {
    const fx = ctxRef.features?.update(t, dt);
    if (!fx) return;
    const { w, h, dpr } = fitCanvas(this.c, this.lowPower ? 1.5 : 2);
    const g = this.g;
    g.clearRect(0, 0, w, h);
    const n = this.n;
    if (fx.live) fx.spectrum(n, this.spec); else this.spec.fill(0);
    const up = 1 - Math.exp(-dt * 30), down = 1 - Math.exp(-dt * 5);
    for (let i = 0; i < n; i++) {
      const v = this.spec[i];
      this.levels[i] += (v - this.levels[i]) * (v > this.levels[i] ? up : down);
      this.peaks[i] = Math.max(this.levels[i], this.peaks[i] - dt * 0.35);
    }
    const v = css('--violet', '#8a3dff'), b = css('--blue', '#3b6dff'), c = css('--cyan', '#3cc8ff');
    if (this.style === 'bars') this.drawBars(g, w, h, dpr, v, b, c);
    else this.drawSpectrum(g, w, h, dpr, v, b, c, fx);
  }

  /** Spectrum Pro : courbe en miroir (graves au centre), trois couches et lueur. */
  drawSpectrum(g, w, h, dpr, v, b, c, fx) {
    const n = this.n;
    const base = h * 0.98;
    const pts = (arr, scale) => {
      const out = [];
      for (let i = -n + 1; i < n; i++) {
        const k = Math.abs(i);
        const x = w / 2 + (i / (n - 1)) * (w / 2);
        out.push([x, base - Math.max(1.5 * dpr, arr[k] * h * 0.92 * scale)]);
      }
      return out;
    };
    const path = (p, close) => {
      g.beginPath();
      g.moveTo(p[0][0], close ? base : p[0][1]);
      if (close) g.lineTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) {
        const [x0, y0] = p[i - 1], [x1, y1] = p[i];
        g.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      }
      const last = p[p.length - 1];
      g.lineTo(last[0], last[1]);
      if (close) { g.lineTo(last[0], base); g.closePath(); }
    };
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, v); grad.addColorStop(0.3, b); grad.addColorStop(0.5, c); grad.addColorStop(0.7, b); grad.addColorStop(1, v);
    // Couche de fond (pics maintenus), couche principale, ligne lumineuse
    g.globalAlpha = 0.22;
    g.fillStyle = grad;
    path(pts(this.peaks, 1), true); g.fill();
    g.globalAlpha = 0.55;
    path(pts(this.levels, 0.82), true); g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = grad;
    g.lineWidth = 2 * dpr;
    g.shadowColor = c;
    g.shadowBlur = this.lowPower ? 0 : (6 + fx.beatPulse * 10) * dpr;
    path(pts(this.levels, 0.82), false); g.stroke();
    g.shadowBlur = 0;
    // Ligne de base
    g.globalAlpha = 0.35;
    g.fillStyle = grad;
    g.fillRect(0, base - dpr, w, dpr);
    g.globalAlpha = 1;
  }

  /** Capsules lumineuses (Sound Intelligence). */
  drawBars(g, w, h, dpr, v, b, c) {
    const n = this.n;
    const gap = 5 * dpr;
    const bw = Math.max(1, (w - gap * (n - 1)) / n);
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, v); grad.addColorStop(0.5, b); grad.addColorStop(1, c);
    g.fillStyle = grad;
    g.shadowColor = c;
    g.shadowBlur = this.lowPower ? 0 : 8 * dpr;
    for (let i = 0; i < n; i++) {
      const lh = Math.max(3 * dpr, this.levels[i] * h * 0.95);
      const x = i * (bw + gap), r = Math.min(bw / 2, 3 * dpr);
      g.beginPath();
      if (g.roundRect) g.roundRect(x, h - lh, bw, lh, r); else g.rect(x, h - lh, bw, lh);
      g.fill();
      // Pic maintenu
      g.globalAlpha = 0.6;
      g.fillRect(x, h - Math.max(3 * dpr, this.peaks[i] * h * 0.95) - 3 * dpr, bw, 1.5 * dpr);
      g.globalAlpha = 1;
    }
    g.shadowBlur = 0;
  }
}
