// SIMBA 3D Dance Visualizer — écran « SIMBA Dance » : avatars procéduraux au premier plan, studio réactif,
// danse synchronisée sur l'analyse audio réelle. three.js n'est chargé qu'à l'ouverture (fichier local, hors ligne).
//
// Cycle de vie : rendu uniquement quand l'écran est ouvert et visible (boucle partagée de l'app), résolution
// adaptée à la fluidité, ressources GPU libérées 30 s après la fermeture, repli clair sans WebGL.

import { I } from './icons.js';
import { AVATAR_LIBRARY, CATEGORIES, OPTIONS, SKIN_TONES, HAIR_COLORS, OUTFIT_COLORS, resolveDef, randomDef, generateAvatar, disposeAvatar, disposeAvatarCache } from './simba-avatar-generator.js';
import { AvatarRig } from './simba-avatar-animation.js';
import { MusicAnalyzer, Choreographer, classifyStyle, STYLES, STYLE_DANCE, DANCES } from './simba-music-dance-engine.js';

const KEY = 'simba:dance';
const DEF_STATE = { avatar: 'SIMBA_M01', duo: false, partner: 'SIMBA_F01', auto: true, style: 'hiphop-us', intensity: 80, random: false, cover: true, favorites: [], custom: {} };
const load = () => { try { return { ...DEF_STATE, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return { ...DEF_STATE }; } };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class DanceVisualizer {
  /**
   * @param {HTMLElement} el section de l'overlay
   * @param {{ features, loop, giq, current: () => object|null, artFor: (id: string) => string, isPlaying: () => boolean, toast: (m: string) => void, close: () => void }} api
   */
  constructor(el, api) {
    this.el = el; this.api = api; this.S = load();
    this.T = null; this.ready = false; this.failed = false; this.open = false; this.paused = false;
    this.analyzer = this.newAnalyzer();
    this.dancers = [];          // { av, rig, ch }
    this.styleInfo = null; this.trackId = null; this.nextClassify = 0;
    this.pr = 1; this.slow = 0; this.fast = 0; this.unsub = null; this.disposeTimer = 0;
    this.frame = this.frame.bind(this);
    this.thumbs = new Map();
    el.danceVisualizer = this;   // accès pour les tests automatisés
    this.renderUI();
  }

  newAnalyzer() { return new MusicAnalyzer(this.api.features, () => this.api.current()?.gx?.bpm || this.api.current()?.bpm || null, this.api.musicTime); }

  save() { try { localStorage.setItem(KEY, JSON.stringify(this.S)); } catch { /* stockage indisponible */ } }

  /* ---------------- Interface ---------------- */

  renderUI() {
    this.el.innerHTML = `
      <div class="dz-stage"><canvas class="dz-canvas" aria-label="Avatars 3D qui dansent"></canvas>
        <div class="dz-fallback" hidden><b>3D indisponible</b><p>Ton navigateur ne permet pas l'affichage 3D (WebGL). La musique continue normalement.</p></div>
        <div class="dz-loading">Création des avatars…</div></div>
      <header class="dz-head">
        <button class="circle-btn" data-close aria-label="Fermer SIMBA Dance">${I.down}</button>
        <div class="dz-title"><b>SIMBA Dance</b><small class="dz-status">—</small></div>
        <button class="circle-btn" data-dz="full" aria-label="Plein écran">${I.expand}</button>
      </header>
      <div class="dz-warn" hidden></div>
      <button class="dz-cover" data-dz="cover-hide" aria-label="Masquer la pochette" hidden><img alt=""><span><b></b><small></small></span></button>
      <div class="dz-panel">
        <div class="dz-row">
          <div class="seg-mini dz-mode" role="radiogroup" aria-label="Mode de danse"><button data-dz-mode="auto">AUTO</button><button data-dz-mode="manual">MANUEL</button></div>
          <button class="dz-style" data-dz="style"><b>—</b><small>Style</small></button>
        </div>
        <label class="dz-int"><span>Intensité</span><input type="range" min="20" max="150" step="5" data-dz-int aria-label="Intensité de la danse"><b class="dz-int-v"></b></label>
        <div class="dz-tools">
          <button data-dz="avatars">${I.headphones}<small>Avatar</small></button>
          <button data-dz="custom">${I.palette}<small>Look</small></button>
          <button data-dz="random">${I.shuffle}<small>Aléatoire</small></button>
          <button data-dz="pause">${I.pause}<small>Pause</small></button>
          <button data-dz="duo">${I.sparkles}<small>Duo</small></button>
          <button data-dz="cover">${I.note}<small>Pochette</small></button>
          <button data-dz="reset">${I.back}<small>Réinit.</small></button>
        </div>
      </div>
      <div class="dz-sheet" hidden><div class="dz-sheet-in"></div></div>`;
    this.q = (s) => this.el.querySelector(s);
    this.canvas = this.q('.dz-canvas');
    this.el.addEventListener('click', (e) => this.onClick(e));
    this.q('[data-dz-int]').addEventListener('input', (e) => { this.S.intensity = +e.target.value; this.dancers.forEach((d) => (d.ch.userIntensity = this.S.intensity / 100)); this.syncUI(); this.save(); });
    this.q('.dz-stage').addEventListener('click', () => { if (this.el.classList.contains('dz-immersive')) this.el.classList.toggle('dz-ui'); });
    this.syncUI();
  }

  syncUI() {
    const S = this.S;
    this.el.querySelectorAll('[data-dz-mode]').forEach((b) => b.classList.toggle('on', (b.dataset.dzMode === 'auto') === S.auto));
    this.q('[data-dz-int]').value = S.intensity; this.q('.dz-int-v').textContent = `${S.intensity} %`;
    this.q('[data-dz="random"]').classList.toggle('on', S.random);
    this.q('[data-dz="duo"]').classList.toggle('on', S.duo);
    this.q('[data-dz="cover"]').classList.toggle('on', S.cover);
    const pb = this.q('[data-dz="pause"]'); pb.classList.toggle('on', this.paused); pb.innerHTML = `${this.paused ? I.play : I.pause}<small>${this.paused ? 'Reprendre' : 'Pause'}</small>`;
    const st = this.currentStyle();
    this.q('.dz-style b').textContent = st ? STYLES[st] : '—';
    this.q('.dz-style small').textContent = S.auto ? (this.styleInfo ? (this.styleInfo.conf ? `Auto · confiance ${Math.round(this.styleInfo.conf * 100)} %` : 'Auto · à choisir') : 'Auto') : `Manuel · ${DANCES[STYLE_DANCE[st]] || ''}`;
    this.updateCover();
  }

  currentStyle() { return this.S.auto ? (this.styleInfo?.style || null) : this.S.style; }

  updateCover() {
    const t = this.api.current(), c = this.q('.dz-cover');
    c.hidden = !this.S.cover || !t;
    if (t && this.S.cover) { c.querySelector('img').src = this.api.artFor(t.id); c.querySelector('b').textContent = t.title || ''; c.querySelector('small').textContent = t.artist || ''; }
  }

  onClick(e) {
    if (e.target.closest('[data-close]')) { this.api.close(); return; }
    const m = e.target.closest('[data-dz-mode]');
    if (m) { this.S.auto = m.dataset.dzMode === 'auto'; this.applyStyle(); this.save(); this.syncUI(); if (!this.S.auto) this.openSheet('style'); return; }
    const pick = e.target.closest('[data-dz-pick]');
    if (pick) { this.onPick(pick); return; }
    if (e.target.closest('.dz-sheet') && !e.target.closest('.dz-sheet-in')) { this.closeSheet(); return; }
    const b = e.target.closest('[data-dz]'); if (!b) return;
    const S = this.S;
    switch (b.dataset.dz) {
      case 'style': this.openSheet('style'); break;
      case 'avatars': this.openSheet('avatars'); break;
      case 'custom': this.openSheet('custom'); break;
      case 'random': S.random = !S.random; this.dancers.forEach((d) => (d.ch.random = S.random)); this.api.toast(S.random ? 'Chorégraphie aléatoire' : 'Chorégraphie en phrases de 8 temps'); break;
      case 'pause': this.paused = !this.paused; if (!this.paused) this.start(); break;
      case 'duo': S.duo = !S.duo; this.buildDancers(); break;
      case 'cover': S.cover = !S.cover; break;
      case 'cover-hide': S.cover = false; break;
      case 'reset': delete S.custom[S.avatar]; this.buildDancers(); this.dancers.forEach((d) => d.rig.reset()); this.api.toast('Avatar réinitialisé'); break;
      case 'full': this.toggleFull(); break;
      case 'close-sheet': this.closeSheet(); break;
      default: break;
    }
    this.save(); this.syncUI();
  }

  toggleFull() {
    const el = this.el;
    if (document.fullscreenElement) { document.exitFullscreen?.(); return; }
    if (el.requestFullscreen && !/iPhone|iPad|iPod/.test(navigator.userAgent)) { el.requestFullscreen().catch(() => el.classList.toggle('dz-immersive')); return; }
    el.classList.toggle('dz-immersive'); el.classList.remove('dz-ui');   // iPhone : mode immersif (interface masquée, toucher pour l'afficher)
  }

  /* ---------------- Panneaux ---------------- */

  openSheet(kind) {
    const sh = this.q('.dz-sheet'), inner = this.q('.dz-sheet-in');
    this.sheetKind = kind; sh.hidden = false;
    inner.innerHTML = this[`sheet_${kind}`]();
    if (kind === 'avatars') this.fillThumbs();
  }
  closeSheet() { this.q('.dz-sheet').hidden = true; this.sheetKind = null; }
  refreshSheet() { if (this.sheetKind) this.openSheet(this.sheetKind); }

  sheet_style() {
    const si = this.styleInfo, cur = this.currentStyle();
    const pred = si && si.style ? `<p class="dz-pred">Détecté : <b>${esc(si.label)}</b> · confiance ${Math.round(si.conf * 100)} %<br><small>${esc(si.source)}${si.alternatives.length ? ` · autres pistes : ${si.alternatives.map((a) => esc(a.label)).join(', ')}` : ''} · énergie ${esc(si.energy)}</small>${si.low ? '<br><small class="dz-low">Confiance faible : choisis le style à la main si besoin.</small>' : ''}</p>` : '<p class="dz-pred">Aucune analyse pour ce titre : choisis le style.</p>';
    return `<div class="dz-sh-head"><b>Style musical</b><button data-dz="close-sheet" class="circle-btn small">${I.close}</button></div>${pred}
      <div class="dz-chips">${Object.entries(STYLES).map(([k, l]) => `<button data-dz-pick="style:${k}" class="${k === cur ? 'on' : ''}">${esc(l)}<small>${esc(DANCES[STYLE_DANCE[k]])}</small></button>`).join('')}</div>`;
  }

  sheet_avatars() {
    const S = this.S, cat = this.cat || 'all';
    const tabs = [['all', 'Tous'], ['m', 'Homme'], ['f', 'Femme'], ['fav', 'Favoris'], ...Object.entries(CATEGORIES)];
    const list = AVATAR_LIBRARY.filter((a) => cat === 'all' || (cat === 'm' && a.sex === 'm') || (cat === 'f' && a.sex === 'f') || (cat === 'fav' && S.favorites.includes(a.id)) || a.category === cat);
    return `<div class="dz-sh-head"><b>Avatars</b><button data-dz="close-sheet" class="circle-btn small">${I.close}</button></div>
      <div class="dz-tabs">${tabs.map(([k, l]) => `<button data-dz-pick="cat:${k}" class="${k === cat ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="dz-grid">${list.map((a) => `<div class="dz-card ${a.id === S.avatar ? 'on' : ''}"><button class="dz-card-main" data-dz-pick="avatar:${a.id}"><img data-thumb="${a.id}" alt=""><span><b>${esc(a.name)}</b><small>${a.sex === 'f' ? 'Femme' : 'Homme'} · ${esc(CATEGORIES[a.category] || '')}</small></span></button>
        <button class="dz-fav ${S.favorites.includes(a.id) ? 'on' : ''}" data-dz-pick="fav:${a.id}" aria-label="Favori">${S.favorites.includes(a.id) ? I.heartFill : I.heart}</button></div>`).join('') || '<p class="dz-pred">Aucun avatar dans cette catégorie.</p>'}</div>
      <div class="dz-actions"><button data-dz-pick="randomAvatar">${I.shuffle} Avatar aléatoire</button><button data-dz-pick="partner">${I.sparkles} Partenaire du duo : ${esc(AVATAR_LIBRARY.find((a) => a.id === S.partner)?.name || '')}</button></div>`;
  }

  sheet_custom() {
    const S = this.S, d = resolveDef(S.avatar, S.custom[S.avatar]);
    const chips = (key, opts, cur) => `<div class="dz-chips small">${Object.entries(opts).map(([k, l]) => `<button data-dz-pick="set:${key}:${k}" class="${k === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const sw = (key, cols, cur) => `<div class="dz-sw">${cols.map((c) => `<button data-dz-pick="set:${key}:${c}" class="${c === cur ? 'on' : ''}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div>`;
    return `<div class="dz-sh-head"><b>Personnaliser · ${esc(d.name)}</b><button data-dz="close-sheet" class="circle-btn small">${I.close}</button></div>
      <h4>Coiffure</h4>${chips('hair', OPTIONS.hair, d.hair)}${sw('hairColor', HAIR_COLORS, d.hairColor)}
      <h4>Peau</h4>${sw('skin', SKIN_TONES, d.skin)}
      <h4>Haut</h4>${chips('top', OPTIONS.top, d.top)}${sw('topColor', OUTFIT_COLORS, d.topColor)}
      <h4>Détails (bords, cordons)</h4>${sw('trim', OUTFIT_COLORS, d.trim)}
      <h4>Bas</h4>${chips('bottom', OPTIONS.bottom, d.bottom)}${sw('bottomColor', OUTFIT_COLORS, d.bottomColor)}
      <h4>Chaussures</h4>${chips('shoes', OPTIONS.shoes, d.shoes)}${sw('shoeAccent', OUTFIT_COLORS, d.shoeAccent)}
      <h4>Accessoires</h4><div class="dz-chips small">${Object.entries(OPTIONS.acc).map(([k, l]) => `<button data-dz-pick="acc:${k}" class="${d.acc.includes(k) ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="dz-actions"><button data-dz="reset">${I.back} Réinitialiser cet avatar</button></div>`;
  }

  onPick(btn) {
    const [kind, a, b] = btn.dataset.dzPick.split(':');
    const S = this.S;
    if (kind === 'style') { S.style = a; S.auto = false; this.applyStyle(); this.closeSheet(); }
    if (kind === 'cat') { this.cat = a; this.refreshSheet(); }
    if (kind === 'avatar') { S.avatar = a; if (S.partner === a) S.partner = AVATAR_LIBRARY.find((x) => x.id !== a && x.sex !== AVATAR_LIBRARY.find((y) => y.id === a).sex)?.id || S.partner; this.buildDancers(); this.refreshSheet(); }
    if (kind === 'fav') { S.favorites = S.favorites.includes(a) ? S.favorites.filter((x) => x !== a) : [...S.favorites, a]; this.refreshSheet(); }
    if (kind === 'partner') { const others = AVATAR_LIBRARY.filter((x) => x.id !== S.avatar); const i = others.findIndex((x) => x.id === S.partner); S.partner = others[(i + 1) % others.length].id; S.duo = true; this.buildDancers(); this.refreshSheet(); }
    if (kind === 'randomAvatar') { const r = randomDef(); S.avatar = r.base; delete r.base; S.custom[S.avatar] = r; this.buildDancers(); this.refreshSheet(); this.api.toast('Avatar aléatoire créé'); }
    if (kind === 'set') { S.custom[S.avatar] = { ...(S.custom[S.avatar] || {}), [a]: b }; this.buildDancers(); this.refreshSheet(); }
    if (kind === 'acc') { const d = resolveDef(S.avatar, S.custom[S.avatar]); const acc = d.acc.includes(a) ? d.acc.filter((x) => x !== a) : [...d.acc, a]; S.custom[S.avatar] = { ...(S.custom[S.avatar] || {}), acc }; this.buildDancers(); this.refreshSheet(); }
    this.save(); this.syncUI();
  }

  /* ---------------- 3D ---------------- */

  async init() {
    if (this.ready || this.failed) return;
    try {
      const T = this.T = await import('./vendor/three.module.min.js');
      const r = this.renderer = new T.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'default' });
      r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.05; r.outputColorSpace = T.SRGBColorSpace;
      this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.fail(); });
      this.maxPr = Math.min(devicePixelRatio || 1, 2); this.pr = this.maxPr;
      this.buildScene();
      this.buildDancers();
      this.ready = true;
      this.q('.dz-loading').hidden = true;
      this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.q('.dz-stage'));
      this.resize();
    } catch (err) {
      console.warn('SIMBA Dance : 3D indisponible', err);
      this.fail();
    }
  }

  fail() {
    this.failed = true; this.ready = false; this.stop();
    this.q('.dz-fallback').hidden = false; this.q('.dz-loading').hidden = true;
  }

  buildScene() {
    const T = this.T, s = this.scene = new T.Scene();
    // fond de studio (dégradé), environnement de reflets (boîtes à lumière)
    const g = document.createElement('canvas'); g.width = 2; g.height = 256; const c = g.getContext('2d');
    const gr = c.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#0c0b14'); gr.addColorStop(.55, '#1a1626'); gr.addColorStop(1, '#060509'); // v55 : studio plus neutre, l'avatar d'abord c.fillStyle = gr; c.fillRect(0, 0, 2, 256);
    const bg = new T.CanvasTexture(g); bg.colorSpace = T.SRGBColorSpace; s.background = bg;
    s.fog = new T.Fog('#0a0616', 6, 14);
    const pm = new T.PMREMGenerator(this.renderer), env = new T.Scene();
    const box = (col, p, w, h) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: col, side: T.DoubleSide })); m.position.set(...p); m.lookAt(0, 1, 0); env.add(m); };
    box(new T.Color(5, 5, 5), [-3, 4, 3], 3, 2); box(new T.Color(3.5, 1.6, .8), [4, 2, -2], 2, 4); box(new T.Color(1.2, .8, 3), [-4, 1.5, -3], 2, 4); box(new T.Color(1, 1, 1.2), [0, 6, 0], 4, 4);
    this.envTex = pm.fromScene(env, .02).texture; s.environment = this.envTex; s.environmentIntensity = .55; pm.dispose();
    env.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    s.add(this.hemi = new T.HemisphereLight('#bfb2ff', '#1a0c22', .55));
    const key = this.key = new T.DirectionalLight('#fff1e0', 2.1); key.position.set(-1.4, 3.2, 4); s.add(key);
    this.rimA = new T.SpotLight('#ff7a3d', 30, 12, .55, .6, 1.4); this.rimA.position.set(2.6, 3.4, -2); this.rimA.target.position.set(0, 1, 0); s.add(this.rimA, this.rimA.target);
    this.rimB = new T.SpotLight('#7a5cff', 30, 12, .55, .6, 1.4); this.rimB.position.set(-2.6, 3, -2); this.rimB.target.position.set(0, 1, 0); s.add(this.rimB, this.rimB.target);
    // sol de scène brillant + anneau lumineux + ombres de contact
    const floor = new T.Mesh(new T.CircleGeometry(8, 64), new T.MeshStandardMaterial({ color: '#0d0a18', roughness: .28, metalness: .2 }));
    floor.rotation.x = -Math.PI / 2; s.add(floor); this.floor = floor;
    this.ring = new T.Mesh(new T.RingGeometry(1.15, 1.19, 96), new T.MeshBasicMaterial({ color: new T.Color('#ff7a3d'), transparent: true, opacity: .9 }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = .003; s.add(this.ring);
    const sc = document.createElement('canvas'); sc.width = sc.height = 64; const sx = sc.getContext('2d'); const rg = sx.createRadialGradient(32, 32, 0, 32, 32, 32); rg.addColorStop(0, 'rgba(0,0,0,.75)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); sx.fillStyle = rg; sx.fillRect(0, 0, 64, 64);
    this.shadowTex = new T.CanvasTexture(sc); this.shadowMat = new T.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false });
    // faisceaux (réagissent aux basses)
    this.beams = [];
    const bm = (col) => new T.MeshBasicMaterial({ color: col, transparent: true, opacity: .12, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
    for (let i = 0; i < 4; i++) { const m = new T.Mesh(new T.ConeGeometry(.9, 6, 24, 1, true), bm(i % 2 ? '#7a5cff' : '#ff7a3d')); m.geometry.translate(0, -3, 0); m.position.set(-2.1 + i * 1.4, 5, -2.6); s.add(m); this.beams.push(m); }
    // particules lumineuses
    const N = 420, pos = new Float32Array(N * 3); let z = 9; const rnd = () => (z = (z * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < N; i++) { pos[i * 3] = (rnd() - .5) * 8; pos[i * 3 + 1] = rnd() * 4.5; pos[i * 3 + 2] = (rnd() - .5) * 6 - 1.5; }
    const pg = new T.BufferGeometry(); pg.setAttribute('position', new T.BufferAttribute(pos, 3));
    this.dust = new T.Points(pg, new T.PointsMaterial({ color: '#ffd2b4', size: .028, transparent: true, opacity: .6, blending: T.AdditiveBlending, depthWrite: false })); s.add(this.dust);
    this.camera = new T.PerspectiveCamera(30, 1, .05, 40);
  }

  buildDancers() {
    if (!this.T) return;
    const T = this.T, S = this.S;
    for (const d of this.dancers) { disposeAvatar(d.av); d.shadow.removeFromParent(); }
    const ids = S.duo ? [S.avatar, S.partner] : [S.avatar];
    this.dancers = ids.map((id, i) => {
      const def = resolveDef(id, S.custom[id]);
      const av = generateAvatar(T, def);
      av.root.position.x = ids.length > 1 ? (i ? -.42 : .42) : 0;
      av.root.position.z = ids.length > 1 ? (i ? -.12 : .05) : 0;
      this.scene.add(av.root);
      const shadow = new T.Mesh(new T.PlaneGeometry(.9, .9), this.shadowMat); shadow.rotation.x = -Math.PI / 2; shadow.position.set(av.root.position.x, .002, av.root.position.z); this.scene.add(shadow);
      const ch = new Choreographer(17 + i * 101); ch.userIntensity = S.intensity / 100; ch.random = S.random;
      return { av, rig: new AvatarRig(T, av), ch, shadow };
    });
    this.applyStyle(); this.resize();
    if (this.open && this.paused) this.renderOnce();
  }

  applyStyle() {
    const st = this.currentStyle();
    const dance = STYLE_DANCE[st] || this.styleInfo?.dance || 'hiphop';
    this.dancers.forEach((d) => d.ch.setDance(dance));
  }

  classify() {
    const t = this.api.current();
    this.styleInfo = classifyStyle(t, this.api.giq, this.analyzer);
    this.applyStyle(); this.syncUI();
  }

  resize() {
    if (!this.renderer) return;
    const st = this.q('.dz-stage'), w = st.clientWidth || innerWidth, h = st.clientHeight || innerHeight;
    this.renderer.setPixelRatio(this.pr); this.renderer.setSize(w, h, false);
    const cam = this.camera; cam.aspect = w / h;
    // cadrage : avatar(s) en pied, au premier plan ; en paysage, on cadre aussi la largeur
    // zone visible : entre l'en-tête et le panneau de commandes (≈ 75 % de la hauteur en portrait)
    const portrait = h > w, tall = portrait ? 2.8 : 2.2, wide = this.S.duo ? 1.9 : 1.1;
    const fovV = 30 * Math.PI / 180;
    const dH = (tall / 2) / Math.tan(fovV / 2);
    const dW = (wide / 2) / (Math.tan(fovV / 2) * cam.aspect);
    const d = Math.max(dH, dW);
    cam.position.set(0, 1.05, d); cam.lookAt(0, portrait ? .7 : .95, 0);
    cam.updateProjectionMatrix();
    if (this.paused || !this.unsub) this.renderOnce();
  }

  renderOnce() { if (this.ready) this.renderer.render(this.scene, this.camera); }

  /* ---------------- Boucle ---------------- */

  async show() {
    this.open = true; clearTimeout(this.disposeTimer);
    this.syncUI();
    await this.init();
    if (!this.ready) return;
    this.classify(); this.start();
  }
  hide() {
    this.open = false; this.stop(); this.closeSheet();
    if (document.fullscreenElement) document.exitFullscreen?.();
    this.el.classList.remove('dz-immersive');
    this.disposeTimer = setTimeout(() => this.dispose(), 30000);   // libère la mémoire graphique si l'écran reste fermé
  }
  start() {
    if (this.ready && this.open && !this.unsub) this.unsub = this.api.loop.add(this.frame);
    // analyse audio à cadence fixe (60 Hz), indépendante de la fluidité du rendu 3D
    if (this.open && !this.aTimer) this.aTimer = setInterval(() => { if (!document.hidden) { const t = performance.now() / 1000; this.analyzer.update(t, Math.min(.05, t - (this.aLast || t - 1 / 60))); this.aLast = t; } }, 16);
  }
  stop() { this.unsub?.(); this.unsub = null; clearInterval(this.aTimer); this.aTimer = 0; }

  frame(t, dt) {
    if (!this.open) return;
    const m = this.analyzer.update(t, dt);   // (déjà à jour grâce à la cadence fixe ; sans effet si appelé dans la même milliseconde)
    const tr = this.api.current();
    if ((tr?.id || null) !== this.trackId) { this.trackId = tr?.id || null; this.analyzer = this.newAnalyzer(); this.classify(); }
    else if (t > this.nextClassify && (!this.styleInfo || !this.styleInfo.conf)) { this.nextClassify = t + 3; this.classify(); }
    // état affiché
    const playing = this.api.isPlaying();
    const warn = this.q('.dz-warn');
    if (playing && !m.live) { warn.hidden = false; warn.textContent = 'Analyse audio indisponible (lecture native ou en arrière-plan) : danse au repos, non synchronisée.'; }
    else warn.hidden = true;
    const stl = this.currentStyle();
    const status = !playing ? 'Lecture en pause · danse au repos' : !m.live ? 'Sans analyse audio · au repos'
      : `${stl ? STYLES[stl] : 'Style ?'} · ${m.bpm ? `${Math.round(m.bpm)} BPM` : 'tempo…'} · ${m.bpm && m.bpmStable ? 'synchro ✓' : 'calage…'}`;
    if (status !== this.lastStatus) { this.q('.dz-status').textContent = status; this.lastStatus = status; }
    if (this.paused) { this.unsub?.(); this.unsub = null; this.renderOnce(); return; }
    // danse (chaque avatar a son propre chorégraphe : mouvements indépendants)
    for (const d of this.dancers) {
      const { pose } = d.ch.pose(m, t, dt);
      d.rig.update(pose, dt);
      d.shadow.position.x = d.av.root.position.x + d.av.joints.hips.position.x;
    }
    // studio réactif : lumières, anneau, faisceaux, particules
    const beat = Math.max(m.kick, m.live ? .25 * Math.exp(-m.beatFrac * 5) : 0);
    this.rimA.intensity = 18 + 50 * m.bass + 35 * m.kick; this.rimB.intensity = 18 + 40 * m.mid + 30 * m.snare;
    this.ring.material.opacity = .25 + .35 * beat;
    this.beams.forEach((b, i) => { b.rotation.z = Math.sin(t * .5 + i * 1.7) * .25; b.material.opacity = .025 + .07 * m.bass + .05 * m.kick; });
    this.dust.rotation.y = t * .02; this.dust.position.y = (this.dust.position.y + dt * (.03 + m.energy * .25)) % .6;
    this.dust.material.size = .022 + .02 * m.hat + .015 * m.kick;
    this.renderer.render(this.scene, this.camera);
    this.adapt(dt);
  }

  /** Résolution adaptée : l'iPhone qui peine passe en résolution réduite, puis remonte s'il est à l'aise. */
  adapt(dt) {
    if (dt > 1 / 38) { this.fast = 0; if (++this.slow > 45 && this.pr > .75) { this.pr = Math.max(.75, this.pr - .25); this.slow = 0; this.resize(); } }
    else if (dt < 1 / 57) { this.slow = 0; if (++this.fast > 400 && this.pr < this.maxPr) { this.pr = Math.min(this.maxPr, this.pr + .25); this.fast = 0; this.resize(); } }
  }

  /* ---------------- Vignettes (rendues par le même moteur 3D) ---------------- */

  async fillThumbs() {
    if (!this.ready) return;
    for (const img of this.el.querySelectorAll('[data-thumb]')) img.src = this.thumb(img.dataset.thumb);
  }
  thumb(id) {
    const def = resolveDef(id, this.S.custom[id]);
    const key = JSON.stringify(def);
    if (this.thumbs.has(key)) return this.thumbs.get(key);
    const T = this.T, W = 160, H = 220;
    const scene = new T.Scene(); scene.environment = this.envTex; scene.background = new T.Color('#1b1236');
    scene.add(new T.HemisphereLight('#c8b8ff', '#201020', .7)); const k = new T.DirectionalLight('#fff', 2); k.position.set(-1, 2, 3); scene.add(k);
    const av = generateAvatar(T, def); scene.add(av.root);
    const cam = new T.PerspectiveCamera(30, W / H, .05, 20); cam.position.set(0, 1.0, 4.1); cam.lookAt(0, .9, 0);
    const rt = new T.WebGLRenderTarget(W, H, { samples: 4 }); rt.texture.colorSpace = T.SRGBColorSpace;
    this.renderer.setRenderTarget(rt); this.renderer.render(scene, cam);
    const px = new Uint8Array(W * H * 4); this.renderer.readRenderTargetPixels(rt, 0, 0, W, H, px); this.renderer.setRenderTarget(null);
    const c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d'); const id2 = ctx.createImageData(W, H);
    for (let y = 0; y < H; y++) id2.data.set(px.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    ctx.putImageData(id2, 0, 0);
    const url = c.toDataURL('image/jpeg', .85);
    rt.dispose(); disposeAvatar(av);
    this.thumbs.set(key, url); return url;
  }

  /* ---------------- Libération ---------------- */

  dispose() {
    if (!this.ready) return;
    this.stop(); this.ro?.disconnect();
    for (const d of this.dancers) disposeAvatar(d.av);
    this.dancers = [];
    this.scene.traverse((o) => { if (o.isMesh || o.isPoints) { o.geometry?.dispose(); if (o.material !== this.shadowMat) o.material?.dispose?.(); } });
    this.shadowTex.dispose(); this.shadowMat.dispose(); this.envTex.dispose(); this.scene.background?.dispose?.();
    disposeAvatarCache();
    this.renderer.dispose(); this.renderer.forceContextLoss?.();
    this.renderer = null; this.scene = null; this.ready = false;
    // nouveau canevas (le contexte perdu ne se réutilise pas)
    const c = this.canvas.cloneNode(); this.canvas.replaceWith(c); this.canvas = c;
    this.q('.dz-loading').hidden = false;
  }
}
