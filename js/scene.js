// Scène visuelle immersive derrière la pochette (Lecture en cours).
// Modes : Circular Pulse, Fluid Wave, Particle Universe, Spectrum Pro (Canvas 2D) et 3D Immersive (WebGL).
// Toutes les réactions viennent de la couche AudioFeatures (vraie analyse FFT). Sans analyse,
// la scène reste au repos : mouvement lent et discret, sans simuler de réaction à la musique.

import { css, fitCanvas } from './visualizer.js';

export const SCENE_MODES = {
  pulse: 'Circular Pulse',
  fluid: 'Fluid Wave',
  particles: 'Particle Universe',
  spectrum: 'Spectrum Pro',
  immersive: '3D Immersive',
  off: 'Aucun',
};

/* ---------- Couleurs du thème (converties en RGB, mises en cache) ---------- */

const probe = document.createElement('canvas').getContext('2d');
function rgb(color) {
  probe.fillStyle = '#000';
  probe.fillStyle = color;
  const v = probe.fillStyle;
  if (v.startsWith('#')) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
  const m = v.match(/[\d.]+/g);
  return m ? m.slice(0, 3).map(Number) : [140, 80, 255];
}
let palette = null, paletteAt = 0;
function colors(tint) {
  const now = performance.now();
  if (!palette || now - paletteAt > 1500 || palette.tintSrc !== tint) {
    palette = {
      v: rgb(css('--violet', '#8a3dff')), b: rgb(css('--blue', '#3b6dff')), c: rgb(css('--cyan', '#3cc8ff')),
      t: rgb(tint || css('--violet', '#8a3dff')), tintSrc: tint,
    };
    paletteAt = now;
  }
  return palette;
}
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mix = (a, b, k) => a.map((x, i) => Math.round(x + (b[i] - x) * k));

/* ---------- Scène ---------- */

export class SceneRenderer {
  /**
   * @param {HTMLCanvasElement} canvas  canvas 2D
   * @param {HTMLCanvasElement} glCanvas canvas WebGL (mode 3D)
   * @param {{ features: import('./features.js').AudioFeatures, loop: import('./features.js').FrameLoop,
   *           anchor: () => DOMRect|null, settings: () => { glow: number, density: string, perf: boolean, tint: string } }} api
   */
  constructor(canvas, glCanvas, api) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.glc = glCanvas;
    this.api = api;
    this.mode = 'pulse';
    this.unsub = null;
    this.ripples = [];
    this.parts = [];
    this.history = [];
    this.spec = new Float32Array(96);
    this.anchorBox = null;
    this.anchorAt = 0;
    this.gl = null;
    this.draw = this.draw.bind(this);
  }

  setMode(mode) {
    this.mode = SCENE_MODES[mode] ? mode : 'pulse';
    this.parts = []; this.ripples = []; this.history = [];
    this.c.hidden = this.mode === 'immersive' || this.mode === 'off';
    this.glc.hidden = this.mode !== 'immersive';
    if (this.mode === 'immersive' && !this.initGL()) {
      // WebGL indisponible : repli propre sur Particle Universe
      this.mode = 'particles'; this.c.hidden = false; this.glc.hidden = true;
    }
    if (this.mode === 'off') this.g.clearRect(0, 0, this.c.width, this.c.height);
  }

  start() { if (!this.unsub && this.mode !== 'off') this.unsub = this.api.loop.add(this.draw); }
  stop() { this.unsub?.(); this.unsub = null; }

  /** Centre et rayon de la pochette, en pixels du canvas. */
  anchor(canvas, dpr) {
    const now = performance.now();
    if (!this.anchorBox || now - this.anchorAt > 500) {
      const a = this.api.anchor(), r = canvas.getBoundingClientRect();
      this.anchorBox = a && a.width ? { x: (a.left + a.width / 2 - r.left), y: (a.top + a.height / 2 - r.top), rad: a.width / 2 } : null;
      this.anchorAt = now;
    }
    const b = this.anchorBox;
    return b ? { cx: b.x * dpr, cy: b.y * dpr, R: b.rad * dpr } : { cx: canvas.width / 2, cy: canvas.height / 2, R: Math.min(canvas.width, canvas.height) * 0.3 };
  }

  draw(t, dt) {
    const fx = this.api.features.update(t, dt);
    const s = this.api.settings();
    if (this.mode === 'immersive') { this.drawGL(t, fx, s); return; }
    const { w, h, dpr } = fitCanvas(this.c, s.perf ? 1 : 1.5);
    const g = this.g;
    g.clearRect(0, 0, w, h);
    const k = { ...this.anchor(this.c, dpr), w, h, dpr, t, dt, fx, s, pal: colors(s.tint), glow: s.glow };
    g.save();
    g.globalCompositeOperation = 'lighter';
    if (this.mode === 'pulse') this.pulse(g, k);
    else if (this.mode === 'fluid') this.fluid(g, k);
    else if (this.mode === 'particles') this.particles(g, k);
    else if (this.mode === 'spectrum') this.spectrum(g, k);
    g.restore();
  }

  /* ----- A. Circular Pulse ----- */
  pulse(g, { cx, cy, R, w, dpr, t, dt, fx, pal, glow, s }) {
    const e = fx.energy, bass = fx.bass;
    // Halo extérieur dynamique
    const hr = R * (1.35 + e * 0.5 + fx.beatPulse * 0.15);
    const halo = g.createRadialGradient(cx, cy, R * 0.8, cx, cy, hr * 1.6);
    halo.addColorStop(0, rgba(pal.t, (0.18 + e * 0.35) * glow));
    halo.addColorStop(1, rgba(pal.t, 0));
    g.fillStyle = halo;
    g.fillRect(cx - hr * 1.6, cy - hr * 1.6, hr * 3.2, hr * 3.2);
    // Ondes concentriques déclenchées par les beats
    if (fx.beat) this.ripples.push({ r: R * 1.05, a: 0.9 });
    this.ripples = this.ripples.filter((rp) => rp.a > 0.02);
    for (const rp of this.ripples) {
      rp.r += dt * R * 1.1; rp.a *= Math.exp(-dt * 2.2);
      g.strokeStyle = rgba(mix(pal.v, pal.c, 0.4), rp.a * glow);
      g.lineWidth = 2 * dpr;
      g.beginPath(); g.arc(cx, cy, rp.r, 0, Math.PI * 2); g.stroke();
    }
    // Anneaux lumineux qui respirent avec les basses
    const rings = [[1.1, pal.c, 2.5], [1.22, pal.b, 1.5], [1.38, pal.v, 3]];
    rings.forEach(([m, col, lw], i) => {
      const r = R * (m + bass * 0.08 * (i + 1) + Math.sin(t * 0.8 + i) * 0.006);
      g.strokeStyle = rgba(col, (0.35 + e * 0.5) * glow);
      g.lineWidth = (lw + bass * 4) * dpr;
      g.shadowColor = rgba(col, 0.9);
      g.shadowBlur = s.perf ? 0 : 12 * dpr;
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    });
    g.shadowBlur = 0;
    // Spectre circulaire (déformation selon les fréquences)
    const n = 72;
    if (fx.live) fx.spectrum(n / 2, this.spec);
    else this.spec.fill(0);
    g.lineCap = 'round';
    g.lineWidth = 2.2 * dpr;
    for (let i = 0; i < n; i++) {
      const v = this.spec[i < n / 2 ? i : n - 1 - i] || 0;
      const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
      const r0 = R * 1.47, r1 = r0 + R * (0.02 + v * 0.42);
      g.strokeStyle = rgba(mix(pal.v, pal.c, i / n), (0.4 + v * 0.6) * glow);
      g.beginPath();
      g.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      g.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      g.stroke();
    }
    // Ligne d'onde horizontale (forme d'onde réelle) de part et d'autre de la pochette
    if (fx.time) {
      g.strokeStyle = rgba(mix(pal.v, pal.c, 0.5), 0.55 * glow);
      g.lineWidth = 1.5 * dpr;
      const segs = [[0, cx - R * 1.5], [cx + R * 1.5, w]];
      for (const [x0, x1] of segs) {
        if (x1 <= x0) continue;
        g.beginPath();
        const steps = 60;
        for (let i = 0; i <= steps; i++) {
          const x = x0 + (x1 - x0) * (i / steps);
          const idx = Math.floor((i / steps) * (fx.time.length - 1));
          const y = cy + ((fx.time[idx] - 128) / 128) * R * 0.5;
          i ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
      }
    }
  }

  /* ----- B. Fluid Wave ----- */
  fluid(g, { cx, cy, R, w, h, dpr, t, fx, pal, glow }) {
    const ribbons = [
      { col: pal.v, amp: 0.25 + fx.bass * 0.9, sp: 0.35, ph: 0, th: 0.16 },
      { col: pal.b, amp: 0.2 + fx.mid * 1.1, sp: 0.5, ph: 1.7, th: 0.12 },
      { col: pal.c, amp: 0.15 + fx.treble * 1.4, sp: 0.7, ph: 3.1, th: 0.09 },
      { col: mix(pal.v, pal.c, 0.5), amp: 0.18 + fx.energy * 0.8, sp: 0.42, ph: 4.4, th: 0.07 },
    ];
    const steps = 48;
    const lanes = [-1.12, -0.35, 0.4, 1.12];
    ribbons.forEach((rb, idx) => { rb.cy = cy + R * lanes[idx]; });
    for (const rb of ribbons) {
      const A = R * rb.amp * 0.55;
      const th = R * (rb.th * 1.3 + fx.energy * 0.18);
      const top = [], bot = [];
      for (let i = 0; i <= steps; i++) {
        const u = i / steps, x = u * w;
        const env = 0.55 + 0.45 * Math.sin(u * Math.PI);
        const y = rb.cy + env * A * (Math.sin(u * 5.2 + t * rb.sp * 2 + rb.ph) * 0.6 + Math.sin(u * 9.1 - t * rb.sp * 1.4 + rb.ph * 2) * 0.3 + Math.sin(u * 2.3 + t * rb.sp) * 0.4);
        const thick = th * env * (0.6 + 0.4 * Math.sin(u * 7 + t * rb.sp * 3 + rb.ph));
        top.push([x, y - thick]); bot.push([x, y + thick]);
      }
      const grad = g.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, rgba(rb.col, 0));
      grad.addColorStop(0.5, rgba(rb.col, (0.6 + fx.energy * 0.4) * glow));
      grad.addColorStop(1, rgba(rb.col, 0));
      g.fillStyle = grad;
      g.beginPath();
      top.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      for (let i = bot.length - 1; i >= 0; i--) g.lineTo(bot[i][0], bot[i][1]);
      g.closePath(); g.fill();
      // Arête lumineuse
      g.strokeStyle = rgba(mix(rb.col, [255, 255, 255], 0.3), (0.25 + fx.energy * 0.5) * glow);
      g.lineWidth = 1.2 * dpr;
      g.beginPath();
      top.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
  }

  /* ----- C. Particle Universe ----- */
  particles(g, { cx, cy, w, h, dpr, dt, fx, pal, glow, s }) {
    const target = Math.round(({ low: 60, medium: 120, high: 200 }[s.density] || 120) * (s.perf ? 0.5 : 1));
    while (this.parts.length < target) this.parts.push(this.spawn(Math.random()));
    if (this.parts.length > target) this.parts.length = target;
    const speed = 0.06 + fx.energy * 0.7 + fx.beatPulse * 0.9;
    const scale = Math.max(w, h) * 0.5;
    const proj = [];
    for (const p of this.parts) {
      p.z -= dt * speed * p.v;
      if (fx.beat) { p.x *= 1.04; p.y *= 1.04; }
      if (p.z < 0.06) Object.assign(p, this.spawn(1));
      const px = cx + (p.x / p.z) * scale * 0.42, py = cy + (p.y / p.z) * scale * 0.42;
      if (px < -20 || px > w + 20 || py < -20 || py > h + 20) { Object.assign(p, this.spawn(1)); continue; }
      const near = 1 - p.z;
      proj.push([px, py, near]);
      const col = mix(pal.v, pal.c, near);
      g.fillStyle = rgba(col, (0.25 + near * 0.75) * glow);
      g.beginPath();
      g.arc(px, py, (0.9 + near * 3.2 + fx.treble * 2) * dpr, 0, Math.PI * 2);
      g.fill();
    }
    // Connexions lumineuses entre particules proches
    if (!s.perf) {
      const maxD = 70 * dpr, maxD2 = maxD * maxD;
      g.lineWidth = 0.8 * dpr;
      for (let i = 0; i < proj.length; i++) {
        const a = proj[i];
        if (a[2] < 0.35) continue;
        for (let j = i + 1; j < proj.length; j++) {
          const b = proj[j];
          if (b[2] < 0.35) continue;
          const dx = a[0] - b[0], dy = a[1] - b[1], d2 = dx * dx + dy * dy;
          if (d2 < maxD2) {
            g.strokeStyle = rgba(pal.b, (1 - d2 / maxD2) * 0.35 * (0.5 + fx.energy) * glow);
            g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
          }
        }
      }
    }
  }

  spawn(z) {
    const a = Math.random() * Math.PI * 2, r = 0.45 + Math.random() * 0.75;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, z: z * (0.4 + Math.random() * 0.6), v: 0.6 + Math.random() * 0.8 };
  }

  /* ----- D. Spectrum Pro (profondeur : historique en couches) ----- */
  spectrum(g, { cx, cy, R, w, h, dpr, fx, pal, glow }) {
    const n = 48;
    const cur = new Float32Array(n);
    if (fx.live) fx.spectrum(n, cur);
    this.history.unshift(cur);
    if (this.history.length > 14) this.history.length = 14;
    // Éventails latéraux : le spectre jaillit des bords de la pochette vers l'extérieur
    const fans = 40;
    for (const side of [-1, 1]) {
      for (let i = 0; i < fans; i++) {
        const v = cur[Math.floor((i / fans) * n)] || 0;
        const y = cy - R * 1.05 + (i / (fans - 1)) * R * 2.1;
        const x0 = cx + side * R * 1.02, len = R * (0.05 + v * 0.75);
        const col = mix(pal.v, pal.c, i / fans);
        g.strokeStyle = rgba(col, (0.35 + v * 0.65) * glow);
        g.lineWidth = 2.4 * dpr;
        g.lineCap = 'round';
        g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + side * len, y); g.stroke();
      }
    }
    const base = cy + R * 1.08;   // juste sous la pochette, sans atteindre le titre
    for (let l = this.history.length - 1; l >= 0; l--) {
      const spec = this.history[l];
      const depth = l / 14;                      // 0 = devant, 1 = fond
      const scaleX = 1 - depth * 0.45, lift = depth * R * 0.12;
      const amp = R * 0.16 * (1 - depth * 0.5);
      const col = mix(pal.c, pal.v, depth);
      g.beginPath();
      const y0 = base - lift;
      g.moveTo(cx - (w / 2) * scaleX, y0);
      for (let i = -n + 1; i < n; i++) {
        const v = spec[Math.abs(i)];
        const x = cx + (i / (n - 1)) * (w / 2) * scaleX;
        g.lineTo(x, y0 - v * amp);
      }
      g.lineTo(cx + (w / 2) * scaleX, y0);
      const fill = g.createLinearGradient(0, y0 - amp, 0, y0);
      fill.addColorStop(0, rgba(col, (l === 0 ? 0.55 : 0.18 * (1 - depth)) * glow));
      fill.addColorStop(1, rgba(col, 0));
      g.fillStyle = fill;
      g.fill();
      if (l === 0) {
        g.strokeStyle = rgba(mix(col, [255, 255, 255], 0.35), 0.9 * glow);
        g.lineWidth = 1.8 * dpr;
        g.shadowColor = rgba(pal.c, 1); g.shadowBlur = 10 * dpr;
        g.stroke(); g.shadowBlur = 0;
      }
    }
  }

  /* ----- E. 3D Immersive (WebGL, sans dépendance) ----- */
  initGL() {
    if (this.gl) return true;
    const gl = this.glc.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
    if (!gl) return false;
    const vs = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
    const fs = `precision mediump float;
uniform vec2 res;uniform float t,bass,mid,treble,beat,glow;uniform vec3 c1,c2,c3;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float map(vec3 p){
  p.xz*=rot(t*.25);p.xy*=rot(t*.17);
  float d=length(p)-1.;
  float k=3.2+mid*2.;
  float disp=sin(p.x*k+t*1.3)*sin(p.y*k+t*1.1)*sin(p.z*k+t*.9);
  return d-disp*(.06+bass*.32+beat*.08);
}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*res)/min(res.x,res.y);
  vec3 ro=vec3(0.,0.,2.6),rd=normalize(vec3(uv*1.05,-1.6));
  float d=0.,m=1e3;vec3 p;bool hit=false;
  for(int i=0;i<44;i++){p=ro+rd*d;float h=map(p);m=min(m,h);if(h<.002){hit=true;break;}d+=h*.8;if(d>6.)break;}
  vec3 col=vec3(0.);float a=0.;
  float halo=exp(-m*4.)*(.55+treble*.9+beat*.5);
  col+=mix(c1,c3,.5)*halo;a+=halo;
  if(hit){
    vec2 e=vec2(.003,0.);
    vec3 n=normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));
    float fres=pow(1.-max(dot(n,-rd),0.),2.2);
    vec3 base=mix(c1,c2,.5+.5*n.y);
    base=mix(base,c3,fres);
    float lit=.25+.75*max(dot(n,normalize(vec3(.5,.8,.6))),0.);
    col=base*lit*(.95+bass*.8)+c3*fres*(1.3+treble*1.2);
    a=1.;
  }
  col*=glow;a=clamp(a*glow,0.,1.);
  gl_FragColor=vec4(col*a,a);
}`;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
    const v = sh(gl.VERTEX_SHADER, vs), f = sh(gl.FRAGMENT_SHADER, fs);
    if (!v || !f) return false;
    const pr = gl.createProgram();
    gl.attachShader(pr, v); gl.attachShader(pr, f); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return false;
    gl.useProgram(pr);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const u = {};
    for (const n of ['res', 't', 'bass', 'mid', 'treble', 'beat', 'glow', 'c1', 'c2', 'c3']) u[n] = gl.getUniformLocation(pr, n);
    this.gl = { gl, u };
    this.glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; });
    return true;
  }

  drawGL(t, fx, s) {
    if (!this.gl && !this.initGL()) return;
    const { gl, u } = this.gl;
    const { w, h } = fitCanvas(this.glc, s.perf ? 0.75 : 1);
    gl.viewport(0, 0, w, h);
    const pal = colors(s.tint);
    const n = (c) => c.map((x) => x / 255);
    gl.uniform2f(u.res, w, h);
    gl.uniform1f(u.t, t);
    gl.uniform1f(u.bass, fx.bass);
    gl.uniform1f(u.mid, fx.mid);
    gl.uniform1f(u.treble, fx.treble);
    gl.uniform1f(u.beat, fx.beatPulse);
    gl.uniform1f(u.glow, Math.max(0.3, s.glow));
    gl.uniform3fv(u.c1, n(pal.v));
    gl.uniform3fv(u.c2, n(pal.b));
    gl.uniform3fv(u.c3, n(pal.c));
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Libère le contexte WebGL (écran fermé longtemps, changement de mode). */
  dispose() {
    this.stop();
    if (this.gl) { this.gl.gl.getExtension('WEBGL_lose_context')?.loseContext(); this.gl = null; }
  }
}

/* ---------- Ambiance : brume, halo et pochette réagissent aux basses ---------- */

export class AmbientDriver {
  /** @param {HTMLElement} root  élément qui reçoit les variables CSS (--bass, --energy, --beat) */
  constructor(root, features, loop) {
    this.root = root;
    this.features = features;
    this.loop = loop;
    this.unsub = null;
    this.prev = '';
    this.draw = this.draw.bind(this);
  }

  start() { if (!this.unsub) this.unsub = this.loop.add(this.draw); }
  stop() { this.unsub?.(); this.unsub = null; this.root.style.setProperty('--bass', 0); this.root.style.setProperty('--energy', 0); this.root.style.setProperty('--beat', 0); }

  draw(t, dt) {
    const fx = this.features.update(t, dt);
    // 2 décimales suffisent à l'œil : moins de recalculs de style à chaque image (lecteur plus fluide)
    const v = `${fx.bass.toFixed(2)}|${fx.energy.toFixed(2)}|${fx.beatPulse.toFixed(2)}`;
    if (v === this.prev) return;
    this.prev = v;
    const s = this.root.style;
    s.setProperty('--bass', fx.bass.toFixed(2));
    s.setProperty('--energy', fx.energy.toFixed(2));
    s.setProperty('--beat', fx.beatPulse.toFixed(2));
  }
}
