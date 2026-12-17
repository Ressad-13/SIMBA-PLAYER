// Waveform 3D premium sous le titre (Lecture en cours) : vrai rendu 3D (WebGL, lancer de rayons),
// matériaux verre / chrome / tubes de lumière, reflets de studio, occlusion, reflet sur sol brillant.
// Le mouvement vient uniquement de l'analyse FFT réelle (AudioFeatures) : à l'arrêt, la scène reste immobile
// et n'est plus redessinée (économie de batterie). Qualité adaptée automatiquement à la fluidité de l'appareil.
// Sans WebGL (ou contexte perdu), `ok` passe à false et l'app revient à la bande 2D.

import { visualContext } from './visualizer.js';

/** Bandes disponibles (ordre du menu) : 3D premium, puis les anciennes bandes 2D. */
export const STRIP_MODES = {
  aurora: 'Aurore',
  glass: 'Verre lumineux',
  chrome: 'Chrome poli',
  tubes: 'Tubes de lumière',
  center: 'Spectre',
  bars: 'Barres',
  off: 'Masquée',
};
export const is3dStrip = (m) => m === 'glass' || m === 'chrome' || m === 'tubes';
const MODE_ID = { glass: 0, chrome: 1, tubes: 2 };

const N = 24, ROWS = 3, HIST_EVERY = 0.16; // 24 barres ; 3 lignes d'historique (tubes : maintenant, puis plus tôt)

const FRAG = `precision highp float;
uniform vec2 R; uniform float T; uniform int MODE; uniform sampler2D SPEC;
uniform vec3 CA, CB, CD; uniform float ROWS; // couleurs de la pochette ; lignes d'historique
const int N = 24; const float SP = 0.31;
float spec(float i){ return texture2D(SPEC, vec2((i + 11.5)/24., .5/ROWS)).r; }
float sdRB(vec3 p, vec3 b, float r){ vec3 q = abs(p) - b + r; return length(max(q,0.)) + min(max(q.x,max(q.y,q.z)),0.) - r; }
float smin(float a, float b, float k){ float h = clamp(.5+.5*(b-a)/k,0.,1.); return mix(b,a,h) - k*h*(1.-h); }
float specJ(float j, float row){ return texture2D(SPEC, vec2((clamp(j,0.,23.)+.5)/24., (row+.5)/ROWS)).r; }
float curve(float x, float s, float row){ float j = x/SP + 11.5; float f = fract(j); float a = specJ(floor(j), row), b = specJ(floor(j)+1., row); float env = smoothstep(3.9, 2.2, abs(x)); return .12 + (.1 + .95*mix(a, b, f*f*(3.-2.*f))*s)*env; }
float hi(float i){ return .12 + 1.05*spec(i); }
float tubes(vec3 p){
  float d = 1e3;
  for (int k=0;k<3;k++){ float z = float(k)*.42; float sc = 1. - float(k)*.18; float row = float(k); float y = curve(p.x, sc, row);
    float e = .02; float dy = (curve(p.x+e, sc, row) - curve(p.x-e, sc, row))/(2.*e);
    d = min(d, length(vec2((p.y - y)/sqrt(1.+dy*dy), p.z - z)) - (.036 - float(k)*.006)); }
  return d;
}
float scene(vec3 p){
  if (MODE == 2) return tubes(p);
  float c = floor(p.x/SP + 1.); float d = 1e3;
  for (int k=-1;k<=1;k++){
    float i = clamp(c + float(k), -11., 12.);
    float x = (i - .5) * SP; float h = hi(i);
    {
      float w = MODE == 0 ? .1 : .115;
      d = min(d, sdRB(p - vec3(x, h*.5, 0.), vec3(w, h*.5, w), w*.98));
    }
  }
  return d;
}
vec3 nor(vec3 p){ vec2 e = vec2(.0015,-.0015); return normalize(e.xyy*scene(p+e.xyy)+e.yyx*scene(p+e.yyx)+e.yxy*scene(p+e.yxy)+e.xxx*scene(p+e.xxx)); }
vec3 env(vec3 r){
  // studio noir : fines boîtes à lumière verticales (reflets nets sur les volumes arrondis)
  vec3 c = vec3(.004,.004,.012) + CD*.05*smoothstep(-.1,.4,r.y);
  float az = atan(r.x, -r.z);
  float up = smoothstep(-.15,.15,r.y);
  c += vec3(1.,.98,.95)*4.*smoothstep(.2,.1,abs(az+.75))*smoothstep(-.2,.3,r.y)*smoothstep(.95,.6,r.y);  // boîte blanche gauche
  c += CA*3.5*smoothstep(.2,.1,abs(az-.7))*up;                                                            // boîte couleur droite
  c += CB*2.5*smoothstep(.08,.03,abs(az+.1))*smoothstep(.0,.5,r.y);                                      // fine ligne centrale
  c += vec3(1.)*.9*smoothstep(.7,.98,r.y);                                                                 // plafond
  c += mix(CD, CA, .35)*.9*smoothstep(.1,.0,abs(r.y+.02)); c += CB*.35*smoothstep(.0,-.5,r.y)*smoothstep(-1.,-.5,r.y);                                                               // horizon
  return c;
}
vec4 march(vec3 ro, vec3 rd, out float glow){
  float t = 0.; glow = 0.;
  for (int i=0;i<84;i++){ vec3 p = ro + rd*t; float d = scene(p); glow += .012/(.02+d*d*40.); if (d < .0007) return vec4(p, t); t += d*.9; if (t > 14.) break; }
  return vec4(0., 0., 0., -1.);
}
float ao(vec3 p, vec3 n){ float o = 0., s = 1.; for (int i=1;i<=4;i++){ float h = .035*float(i); o += (h - scene(p+n*h))*s; s *= .7; } return clamp(1. - 3.*o, 0., 1.); }
vec3 shade(vec3 p, vec3 rd, float t){
  vec3 n = nor(p); vec3 r = reflect(rd, n); float fr = pow(1. - max(dot(n,-rd),0.), 5.);
  float occ = ao(p, n);
  float hN = clamp(p.y/1.15, 0., 1.);
  vec3 col;
  if (MODE == 0) { // verre lumineux : cœur coloré saturé, surface vitrée, reflets nets
    vec3 core = mix(CB*.9, CA, smoothstep(.0,1.,hN));
    float thick = pow(max(dot(n,-rd),0.), 2.2);
    col = core*(.05 + .9*thick)*(.25 + 1.1*hN);
    col += env(r)*(.04 + .96*fr);
  } else if (MODE == 1) { // chrome poli
    vec3 f0 = vec3(.95,.93,.9);
    col = env(r)*(f0 + (1.-f0)*fr);
    col *= .25 + .75*occ;
  } else { // tubes de lumière en verre
    float layer = clamp(p.z/.42, 0., 2.);
    vec3 core = layer < .5 ? CA : layer < 1.5 ? CB : CD;
    float thick = pow(max(dot(n,-rd),0.), 3.);
    col = core*(.12 + 1.0*thick)*(1. - layer*.25) + env(r)*(.05 + .95*fr);
  }
  return col*(.6 + .4*occ);
}
vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14), 0., 1.); }
void main(){
  vec2 uv = (gl_FragCoord.xy - .5*R) / R.y;
  vec3 ro = vec3(0., 1.05, -6.3), ta = vec3(0., .42, 0.);
  vec3 ww = normalize(ta - ro), uu = normalize(cross(ww, vec3(0,1,0))), vv = cross(uu, ww);
  vec3 rd = normalize(uv.x*uu + uv.y*vv + 3.3*ww);
  float glow; vec4 h = march(ro, rd, glow);
  vec3 col = vec3(0.); float a = 0.;
  vec3 gcol = MODE == 0 ? mix(CB, CA, .5) : CA;
  if (h.w > 0.) { col = shade(h.xyz, rd, h.w); a = 1.; }
  else if (rd.y < 0.) {
    // sol noir brillant : reflet flouté + ombre de contact
    float tf = -ro.y/rd.y; vec3 p = ro + rd*tf; vec3 rr = reflect(rd, vec3(0,1,0));
    float g2; vec4 h2 = march(p + rr*.01, rr, g2);
    float fr = .04 + .96*pow(1. - abs(rd.y), 5.);
    vec3 rc = h2.w > 0. ? shade(h2.xyz, rr, h2.w) : vec3(0.);
    float fade = h2.w > 0. ? exp(-h2.w*h2.w*1.6) : 0.;
    float occ = 1. - .85*(1. - ao(p, vec3(0,1,0)));
    col = rc*fade*(.35 + .65*fr)*.75 + gcol*g2*.004*(MODE==0?1.:MODE==2?4.:.3);
    float fx = smoothstep(4.3, 2.5, abs(p.x)) * smoothstep(2.5, .0, p.z);
    col *= fx; a = clamp(max(max(col.r,col.g),col.b)*1.6, 0., 1.);
    a = max(a, (1.-occ)*.8*fx);
  }
  col += gcol*glow*(MODE == 0 ? .010 : MODE == 2 ? .016 : .002);
  a = max(a, clamp(glow*(MODE == 2 ? .05 : .012), 0., .7));
  col = aces(col*1.0);
  col = pow(col, vec3(1./2.2));
  // fondu sur les bords gauche/droite
  float e = smoothstep(0., .07, gl_FragCoord.x/R.x) * smoothstep(1., .93, gl_FragCoord.x/R.x);
  gl_FragColor = vec4(col*e, a*e);
}
`;
const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

const probe = document.createElement('canvas').getContext('2d');
function rgb01(color, fallback) {
  probe.fillStyle = fallback; probe.fillStyle = color || fallback;
  const v = probe.fillStyle;
  const c = v.startsWith('#') ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) : (v.match(/[\d.]+/g) || [140, 80, 255]).slice(0, 3).map(Number);
  return c.map((x) => x / 255);
}
const mix = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k);
/** Éclaircit une couleur trop sombre (les pochettes noires donneraient une waveform invisible). */
function lift(c, min = 0.55) {
  const m = Math.max(...c);
  if (m < 1e-3) return [min, min, min];
  return m < min ? c.map((x) => x * (min / m)) : c;
}

export class Waveform3D {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ mode: 'glass'|'chrome'|'tubes', colors: () => { tint?: string, violet: string, cyan: string } }} opts
   */
  constructor(canvas, opts) {
    this.c = canvas;
    this.mode = opts.mode;
    this.colors = opts.colors;
    this.unsub = null;
    this.ok = false;
    this.scale = Math.min(devicePixelRatio || 1, 2);   // résolution de rendu (adaptée à la fluidité)
    this.slow = 0; this.fast = 0;
    this.spec = new Float32Array(12);
    this.lv = new Float32Array(N);
    this.rows = new Uint8Array(N * ROWS);
    this.histT = 0;
    this.sig = '';
    this.draw = this.draw.bind(this);
    this.onLost = (e) => { e.preventDefault(); this.ok = false; this.stop(); this.onFail?.(); };
    this.init();
  }

  init() {
    const gl = this.c.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) return;
    try {
      const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader'); return s; };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG));
      gl.bindAttribLocation(pr, 0, 'a'); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || 'link');
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, N, ROWS, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.rows);
      const U = (k) => gl.getUniformLocation(pr, k);
      this.u = { R: U('R'), T: U('T'), MODE: U('MODE'), SPEC: U('SPEC'), CA: U('CA'), CB: U('CB'), CD: U('CD'), ROWS: U('ROWS') };
      gl.uniform1i(this.u.SPEC, 0); gl.uniform1f(this.u.ROWS, ROWS);
      gl.clearColor(0, 0, 0, 0);
      this.gl = gl; this.ok = true;
      this.c.addEventListener('webglcontextlost', this.onLost);
    } catch (err) {
      console.warn('Waveform 3D indisponible :', err.message);
      this.ok = false;
    }
  }

  setMode(mode) { this.mode = mode; this.sig = ''; }
  start() { if (this.ok && !this.unsub && visualContext().loop) { this.sig = ''; this.unsub = visualContext().loop.add(this.draw); } }
  stop() { this.unsub?.(); this.unsub = null; }
  dispose() {
    this.stop();
    this.c.removeEventListener('webglcontextlost', this.onLost);
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this.gl = null; this.ok = false;
  }

  /** Adapte la résolution : si l'appareil peine (> 24 ms par image), on baisse ; s'il est très à l'aise, on remonte. */
  adapt(dt) {
    if (dt > 0.024) { this.fast = 0; if (++this.slow > 20 && this.scale > 0.75) { this.scale = Math.max(0.75, this.scale - 0.25); this.slow = 0; } }
    else if (dt < 0.0175) { this.slow = 0; if (++this.fast > 240 && this.scale < Math.min(devicePixelRatio || 1, 2)) { this.scale += 0.25; this.fast = 0; } }
  }

  draw(t, dt) {
    const fx = visualContext().features?.update(t, dt);
    const gl = this.gl;
    if (!fx || !gl) return;
    if (fx.live) fx.spectrum(12, this.spec); else this.spec.fill(0);
    // Graves au centre, aigus sur les côtés (miroir) ; montée rapide, retombée douce
    const up = 1 - Math.exp(-dt * 24), down = 1 - Math.exp(-dt * 6);
    for (let j = 0; j < N; j++) {
      const k = Math.min(11, Math.floor(Math.abs(j - 11.5)));
      const v = this.spec[k];
      this.lv[j] += (v - this.lv[j]) * (v > this.lv[j] ? up : down);
      this.rows[j] = Math.round(Math.min(1, this.lv[j]) * 255);
    }
    this.histT += dt;
    if (this.histT >= HIST_EVERY) { // lignes d'historique (tubes) : décale d'un cran
      this.histT = 0;
      this.rows.copyWithin(N * 2, N, N * 2); this.rows.copyWithin(N, 0, N);
    }
    // Taille du canevas
    const r = this.c.getBoundingClientRect();
    if (!r.width) return;
    const w = Math.max(1, Math.round(r.width * this.scale)), h = Math.max(1, Math.round(r.height * this.scale));
    const resized = this.c.width !== w || this.c.height !== h;
    if (resized) { this.c.width = w; this.c.height = h; }
    // Couleurs de la pochette
    const col = this.colors();
    const sig = `${this.mode}|${w}x${h}|${col.tint}|${this.rows.join(',')}`;
    if (sig === this.sig) return; // rien n'a changé (pause, silence) : on ne redessine pas
    this.sig = sig;
    const violet = rgb01(col.violet, '#8a3dff');
    const ca = lift(col.tint ? rgb01(col.tint, '#8a3dff') : rgb01(col.cyan, '#3cc8ff'), 0.7);
    const cb = lift(mix(ca, violet, 0.5), 0.55);
    const cd = lift(violet, 0.5);
    gl.viewport(0, 0, w, h);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, ROWS, gl.LUMINANCE, gl.UNSIGNED_BYTE, this.rows);
    gl.uniform2f(this.u.R, w, h); gl.uniform1f(this.u.T, t / 1000); gl.uniform1i(this.u.MODE, MODE_ID[this.mode] ?? 0);
    gl.uniform3fv(this.u.CA, ca); gl.uniform3fv(this.u.CB, cb); gl.uniform3fv(this.u.CD, cd);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!resized) this.adapt(dt);
  }
}
