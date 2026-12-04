// Visualiseurs néon (canvas). Utilise le spectre réel si disponible, sinon une animation douce.

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class Visualizer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ getSpectrum: () => Uint8Array|null, isPlaying: () => boolean, style?: string, bars?: number }} opts
   */
  constructor(canvas, opts) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.opts = opts;
    this.style = opts.style || 'center';
    this.levels = new Float32Array(opts.bars || 56);
    this.running = false;
    this.t = 0;
    this.lowPower = false;
    this.loop = this.loop.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = 0;
    requestAnimationFrame(this.loop);
  }

  stop() { this.running = false; }

  resize() {
    const r = this.c.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; }
    return { w, h, dpr };
  }

  loop(now) {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    if (this.lowPower && now - this.last < 33) return; // ~30 i/s en mode performance
    this.last = now;
    this.draw(now / 1000);
  }

  sample() {
    const n = this.levels.length;
    const spec = this.opts.getSpectrum();
    const playing = this.opts.isPlaying();
    const target = new Float32Array(n);
    if (spec && playing) {
      // Échelle logarithmique : graves → aigus
      const maxBin = Math.floor(spec.length * 0.72);
      const half = this.style === 'center' ? Math.ceil(n / 2) : n;
      for (let i = 0; i < half; i++) {
        const a = Math.floor(2 * (maxBin / 2) ** (i / half));
        const b = Math.max(a + 1, Math.floor(2 * (maxBin / 2) ** ((i + 1) / half)));
        let s = 0;
        for (let k = a; k < b; k++) s += spec[k];
        const v = (s / (b - a)) / 255;
        const lvl = Math.min(1, v ** 1.4 * (1 + i / half * 0.9));
        if (this.style === 'center') {
          target[Math.floor(n / 2) - 1 - i] = lvl;
          target[Math.floor(n / 2) + i] = lvl;
        } else target[i] = lvl;
      }
    } else {
      const t = this.t;
      for (let i = 0; i < n; i++) {
        const x = i / (n - 1);
        const env = this.style === 'center' ? Math.exp(-((x - 0.5) ** 2) / 0.045) : 0.55 + 0.45 * Math.sin(x * 9);
        const wob = playing ? 0.55 + 0.45 * Math.sin(t * 3.1 + i * 0.9) * Math.sin(t * 1.7 + i * 0.37) : 0.35;
        target[i] = (0.12 + env * 0.85) * wob;
      }
    }
    for (let i = 0; i < n; i++) {
      const cur = this.levels[i];
      this.levels[i] = cur + (target[i] - cur) * (target[i] > cur ? 0.55 : 0.18);
    }
  }

  draw(t) {
    this.t = t;
    const { w, h, dpr } = this.resize();
    if (!w || !h) return;
    this.sample();
    const g = this.g;
    g.clearRect(0, 0, w, h);
    const n = this.levels.length;
    const gap = (this.style === 'center' ? 3 : 5) * dpr;
    const bw = Math.max(1, (w - gap * (n - 1)) / n);
    const grad = g.createLinearGradient(0, 0, w, 0);
    const v = css('--violet') || '#8b3dff', b = css('--blue') || '#3d6bff', c = css('--cyan') || '#38c8ff';
    grad.addColorStop(0, v);
    grad.addColorStop(0.45, b);
    grad.addColorStop(1, c);
    g.fillStyle = grad;
    g.shadowColor = c;
    g.shadowBlur = this.lowPower ? 0 : 8 * dpr;
    for (let i = 0; i < n; i++) {
      const lh = Math.max(2 * dpr, this.levels[i] * h * 0.96);
      const x = i * (bw + gap);
      const r = Math.min(bw / 2, 2 * dpr);
      g.beginPath();
      if (g.roundRect) g.roundRect(x, h - lh, bw, lh, [r, r, 0, 0]); else g.rect(x, h - lh, bw, lh);
      g.fill();
    }
  }
}
