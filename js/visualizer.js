// Visualiseurs « bande » (sous le titre, Sound Intelligence).
// Ils lisent la couche commune AudioFeatures et tournent sur la boucle partagée (features.js).
//   - style 'spectrum' (ou 'center') : Spectrum Pro — courbe lissée en miroir, couches, lueur, pics ;
//   - style 'bars' : capsules lumineuses (écran Sound Intelligence) ;
//   - style 'aurora' : Aurore — rubans de couleur qui ondulent, se croisent et blanchissent là où ils se superposent.
// Sans analyse disponible, l'affichage reste au repos (ligne calme) : aucune fausse réaction.

const ctxRef = { features: null, loop: null };
export function setVisualContext(features, loop) { ctxRef.features = features; ctxRef.loop = loop; }
export const visualContext = () => ctxRef;

/* Aurore : couleurs SIMBA (rose, violet, bleu, cyan, vert, doré) et mouvement de chaque ruban.
   band : 0 graves, 1 médiums, 2 aigus ; side : ruban plutôt au-dessus (1) ou en dessous (−1) de la ligne. */
const AURORA_COLORS = ['#ff3d9a', '#8b5cf6', '#3b82f6', '#22d3ee', '#34d399', '#f5b041'];
const AURORA_LAYERS = [0, 1, 2, 3, 4, 5].map((i) => ({ k: 1 + ((i * 7) % 5) * 0.18, sp: 0.6 + i * 0.17, off: i * 1.7, side: i % 2 ? 1 : -1, zone: [0, 3, 1, 4, 2, 5][i] }));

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
    this.style = opts.style === 'bars' || opts.style === 'aurora' ? opts.style : 'spectrum';
    this.aur = { t: 0, e: [0, 0, 0] };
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
    if (this.style === 'aurora') { this.drawAurora(g, w, h, dt, fx); return; }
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

  /**
   * Aurore : six rubans de couleur (graves, médiums, aigus), additionnés (« lighter ») : blancs là où ils se croisent.
   * Musique arrêtée ou analyse indisponible : les rubans retombent en une fine ligne lumineuse (aucune fausse réaction).
   */
  drawAurora(g, W, H, dt, fx) {
    const a = this.aur;
    a.t += dt;
    // Chaque ruban suit sa propre zone de fréquences (6 zones, des sub-basses aux aigus).
    // Contraste automatique : on compare le niveau instantané à la moyenne des dernières secondes du morceau,
    // donc un morceau fort et compressé (graves presque constants) bouge autant qu'un morceau calme.
    const sp = this.aurSpec || (this.aurSpec = new Float32Array(6));
    if (fx.live) fx.spectrum(6, sp, 30, 14000); else sp.fill(0);
    // Graves : lus directement dans la forme d'onde (sans le lissage de l'analyse de fréquences, qui retarde
    // la grosse caisse) : filtre passe-bas puis niveau des 12 dernières millisecondes.
    if (fx.live && fx.time) {
      const tm = fx.time, n = tm.length, k = 0.022;
      let y = 0, e = 0;
      for (let i = n - 1536; i < n; i++) {
        y += ((tm[i] - 128) / 128 - y) * k;
        if (i >= n - 512) e += y * y;
      }
      sp[0] = Math.min(1, Math.sqrt(e / 512) * 6);
    }
    if (!a.f) { a.f = new Float32Array(6); a.s = new Float32Array(6); a.d = new Float32Array(6).fill(0.03); a.top = new Float32Array(6).fill(0.2); a.lvl = new Float32Array(6); a.e = [0, 0, 0]; }
    const atk = 1 - Math.exp(-dt * 35), rel = 1 - Math.exp(-dt * 10), slow = 1 - Math.exp(-dt / 1.2), dev = 1 - Math.exp(-dt / 2);
    const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    let sum = 0;
    for (let i = 0; i < 6; i++) {
      const v = sp[i];
      a.f[i] += (v - a.f[i]) * (v > a.f[i] ? atk : rel);      // niveau instantané (attaque rapide)
      a.s[i] += (a.f[i] - a.s[i]) * slow;                      // niveau habituel du morceau (~1 s)
      a.d[i] += (Math.abs(a.f[i] - a.s[i]) - a.d[i]) * dev;    // ampleur habituelle des variations
      a.top[i] = Math.max(a.f[i], a.top[i] - dt * 0.02);       // plus fort niveau récent (volume général)
      let lv = 0;
      if (fx.live) {
        // Au-dessus de l'habituel (coup, attaque, refrain) → grand ; en dessous (creux) → petit.
        const rel = cl(0.42 + 0.58 * (a.f[i] - a.s[i]) / (2.2 * Math.max(0.012, a.d[i])));
        const abs = cl(a.f[i] / Math.max(0.1, a.top[i]));      // passage calme du morceau → rubans plus petits
        lv = rel * (0.35 + 0.65 * abs * abs);
        if (i < 2) lv = cl(lv + fx.beatPulse * 0.4);          // grosse caisse : les rubans graves bondissent
      }
      a.lvl[i] += (lv - a.lvl[i]) * (lv > a.lvl[i] ? atk : 1 - Math.exp(-dt * 7));
      sum += a.lvl[i];
    }
    a.e[0] = (a.lvl[0] + a.lvl[1]) / 2; a.e[1] = (a.lvl[2] + a.lvl[3]) / 2; a.e[2] = (a.lvl[4] + a.lvl[5]) / 2;
    // Le mouvement des vagues accélère avec l'énergie, et ralentit presque à l'arrêt quand la musique se calme
    a.ph = (a.ph || 0) + dt * (0.25 + 1.6 * (sum / 6));
    const t = a.ph;
    this.c.aurora = a; // lecture par les tests (niveaux de chaque ruban)
    const e = a.e, cy = H / 2, A = H * 0.36; // marge : la lueur ne touche jamais le haut ni le bas
    const pal = AURORA_COLORS;
    g.globalCompositeOperation = 'lighter';
    // Ligne de repos, toujours visible
    const lg = g.createLinearGradient(0, 0, W, 0);
    lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.5, 'rgba(255,255,255,.35)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = lg; g.fillRect(0, cy - H * 0.01, W, H * 0.02 + 1);
    const N = this.lowPower ? 40 : 72;
    for (let i = 0; i < 6; i++) {
      const L = AURORA_LAYERS[i];
      const amp = A * (0.03 + 0.97 * Math.pow(a.lvl[L.zone], 0.7));
      if (amp < H * 0.012) continue;
      const sh = Math.sin(t * L.sp * 0.6 + L.off) * 0.28, up = L.side > 0 ? 1 : 0.38, dn = L.side > 0 ? 0.38 : 1;
      const xs = this.aurX || (this.aurX = new Float32Array(N + 1)), y1 = this.aurY1 || (this.aurY1 = new Float32Array(N + 1)), y2 = this.aurY2 || (this.aurY2 = new Float32Array(N + 1));
      for (let j = 0; j <= N; j++) {
        const x = -1 + 2 * j / N, xx = (x - sh) * 1.25, q = 1 - xx * xx;
        const env = q > 0 ? Math.pow(q, 2.4) : 0;
        const wv = 0.6 + 0.4 * Math.sin(L.k * xx * Math.PI + t * L.sp * 1.3 + L.off);
        xs[j] = (x + 1) / 2 * W; y1[j] = cy - amp * env * wv * up; y2[j] = cy + amp * env * wv * dn;
      }
      g.beginPath();
      g.moveTo(xs[0], y1[0]);
      for (let j = 1; j <= N; j++) g.lineTo(xs[j], y1[j]);
      for (let j = N; j >= 0; j--) g.lineTo(xs[j], y2[j]);
      g.closePath();
      const c = pal[i], gr = g.createLinearGradient(0, cy - amp * up, 0, cy + amp * dn);
      gr.addColorStop(0, c + 'ee'); gr.addColorStop(0.25, c + '70'); gr.addColorStop(0.5, c + '1c'); gr.addColorStop(0.75, c + '70'); gr.addColorStop(1, c + 'ee');
      g.fillStyle = gr;
      if (!this.lowPower) { g.shadowColor = c; g.shadowBlur = H * 0.1; }
      g.fill();
      g.shadowBlur = 0;
    }
    // Cœur blanc, plus vif sur les graves
    // Halo aplati (ellipse) qui s'éteint bien avant les bords de la bande : aucun fond, aucune bande visible
    const r = Math.max(1, W * 0.16 * (0.3 + e[0])), sy = Math.min(1, (H * 0.3) / r);
    const cg = g.createRadialGradient(0, 0, 0, 0, 0, r);
    cg.addColorStop(0, `rgba(255,255,255,${(0.1 + 0.3 * e[0]).toFixed(3)})`); cg.addColorStop(1, 'rgba(255,255,255,0)');
    g.save(); g.translate(W / 2, cy); g.scale(1, sy);
    g.fillStyle = cg; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
    g.restore();
    g.globalCompositeOperation = 'source-over';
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
