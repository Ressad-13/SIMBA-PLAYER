// « Lecture en cours » : teinte d'ambiance, gestes, minuteur de sommeil, vitesse, AirPlay,
// et position de lecture sur l'écran verrouillé.

import { I } from './icons.js';

const SPEEDS = [0.75, 1, 1.25, 1.5];

/* Cover flow de la pochette (valeurs validées sur la maquette : 1 pochette de chaque côté, avec reflet).
   Longueurs en largeurs de pochette. */
const CF = { tilt: 42, gap: 0.66, spacing: 0.24, depth: 0.5, depthStep: 0.05, dimMax: 0.26, fadeEnd: 1.5, pxPerCover: 0.5, edge: 0.35, goMs: 340 };
const smooth = (v) => { const t = v <= 0 ? 0 : v >= 1 ? 1 : v; return t * t * (3 - 2 * t); };
/** Aspect d'une pochette à « o » pochettes du centre (négatif = à gauche). */
function cfLayout(o) {
  const d = Math.abs(o), s = Math.sign(o), turn = smooth(Math.min(d / 0.65, 1));
  return {
    x: s * (CF.spacing * d + (CF.gap - CF.spacing) * smooth(Math.min(d, 1))),
    z: -(CF.depthStep * Math.max(0, d - 0.65) + CF.depth * turn),
    ry: -s * CF.tilt * turn,
    op: Math.max(0, 1 - smooth(d / CF.fadeEnd)),
    dim: CF.dimMax * smooth(Math.min(d / 2, 1)),
  };
}

export class NowPlaying {
  /**
   * @param {object} api { audio, engine, root, art, stage, next, previous, close, sheet, toast, hasTrack, trackMenu, onBadge }
   */
  constructor(api) {
    this.api = api;
    this.sleepAt = null;     // horodatage (ms) ou 'end' (fin du titre)
    this.sleeping = false;
    this.airplay = false;
    this.tintCache = new Map();
    this.lastPos = 0;
    const { audio } = api;

    if ('WebKitPlaybackTargetAvailabilityEvent' in window) {
      audio.addEventListener('webkitplaybacktargetavailabilitychanged', (e) => { this.airplay = e.availability === 'available'; });
    }
    audio.addEventListener('ratechange', () => this.position(true));
    setInterval(() => this.checkSleep(), 1000);
    this.bindGestures();
  }

  /* ---------- Teinte d'ambiance tirée de la pochette ---------- */

  tint(url) {
    if (!url) return;
    const apply = (c) => { this.currentTint = c; this.api.root.style.setProperty('--tint', c); };
    if (this.tintCache.has(url)) { apply(this.tintCache.get(url)); return; }
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 24;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        // Moyenne pondérée par la saturation : on garde la couleur dominante « vive »
        let r = 0, gr = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const k = ((mx - mn) / 255) ** 2 * (mx / 255) + 0.01;
          r += d[i] * k; gr += d[i + 1] * k; b += d[i + 2] * k; w += k;
        }
        const col = `rgb(${Math.round(r / w)}, ${Math.round(gr / w)}, ${Math.round(b / w)})`;
        this.tintCache.set(url, col);
        apply(col);
      } catch { /* image non lisible */ }
    };
    img.src = url;
  }

  /* ---------- Gestes ---------- */

  bindGestures() {
    const { root, stage, art } = this.api;
    const meta = root.querySelector('.np-meta');
    let drag = null;
    this.hDrag = false;
    const anim = () => !document.documentElement.classList.contains('no-anim');
    // Le disque vinyle suit la pochette (même déplacement, même transition, petite rotation comme s'il roulait)
    const disc = stage.querySelector('.np-disc');
    const both = [art, disc].filter(Boolean);
    this.cls = (name, on) => both.forEach((el) => el.classList.toggle(name, on));
    const apply = (sx, sry, sop) => {
      for (const el of both) {
        el.style.setProperty('--sx', `${sx}px`);
        el.style.setProperty('--sry', `${sry}deg`);
        el.style.setProperty('--sop', sop);
      }
      disc?.style.setProperty('--srot', `${(sx * 0.35).toFixed(1)}deg`);
    };
    // Pendant le geste : une mise à jour par image affichée (fluidité), pas à chaque événement du doigt
    let pending = null, raf = 0;
    const setVars = (sx, sry, sop, now = false) => {
      if (now) { cancelAnimationFrame(raf); raf = 0; pending = null; apply(sx, sry, sop); return; }
      pending = [sx, sry, sop];
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (pending) apply(...pending); pending = null; });
    };
    const hints = (p) => {
      stage.style.setProperty('--hint-next', Math.max(0, -p * 1.8).toFixed(2));
      stage.style.setProperty('--hint-prev', Math.max(0, p * 1.8).toFixed(2));
    };

    stage.addEventListener('dragstart', (e) => e.preventDefault()); // pas de « glisser l'image » natif
    // Swipe horizontal sur la pochette : elle suit le doigt (Pointer Events, compatibles Safari iOS)
    stage.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || !e.isPrimary || !this.api.hasTrack()) return;
      if (this.api.swipeEnabled && !this.api.swipeEnabled()) return;
      if (e.target.closest('button, .seek, .np-lyrics, .np-vinyl, a, input')) return;
      if (e.clientX < 28) return; // bord gauche réservé au geste « retour » (fermer le lecteur)
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, mode: null, dx: 0, vx: 0, lx: e.clientX, lt: performance.now() };
    });
    const move = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.mode) {
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          drag.mode = 'h';
          this.hDrag = true;
          this.cls('dragging', true);
          meta?.classList.add('dragging');
          try { stage.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        } else if (Math.abs(dy) > 10) { drag = null; return; } // défilement vertical : on laisse faire
        else return;
      }
      const now = performance.now();
      drag.vx = (e.clientX - drag.lx) / Math.max(1, now - drag.lt);
      drag.lx = e.clientX; drag.lt = now;
      drag.dx = dx;
      const w = art.offsetWidth || 300;
      const p = Math.max(-1.2, Math.min(1.2, dx / w));
      if (this.cfOn()) this.cfSet(this.cfDrag(-dx / (w * CF.pxPerCover)));
      else setVars(dx, p * 22, 1 - Math.abs(p) * 0.35);
      hints(p);
      if (meta) { meta.style.transform = `translateX(${dx * 0.35}px)`; meta.style.opacity = 1 - Math.abs(p) * 0.6; }
    };
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag; drag = null;
      if (d.mode !== 'h') return;
      this.cls('dragging', false);
      meta?.classList.remove('dragging');
      setTimeout(() => { this.hDrag = false; }, 50);
      const w = art.offsetWidth || 300;
      const commit = Math.abs(d.dx) > w * 0.28 || (Math.abs(d.vx) > 0.55 && Math.abs(d.dx) > 30);
      hints(0);
      const dir = d.dx < 0 ? 'next' : 'prev';
      if (!commit || (this.cfOn() && !this.cfHas(dir))) {
        // Retour élastique
        this.cls('spring', true);
        if (this.cfOn()) this.cfSet(0, true); else setVars(0, 0, 1, true);
        if (meta) { meta.style.transform = ''; meta.style.opacity = ''; }
        setTimeout(() => this.cls('spring', false), 600);
        return;
      }
      this.changeTrack(dir, w);
    };
    addEventListener('pointermove', move, { passive: true });
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);

    // Glisser vers le bas (en haut de l'écran) : fermer le lecteur
    let x0 = 0, y0 = 0, t0 = 0, tracking = false;
    root.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('.seek, button, .np-lyrics, input')) { tracking = false; return; }
      tracking = true;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
    }, { passive: true });
    root.addEventListener('touchend', (e) => {
      if (!tracking || this.hDrag) { tracking = false; return; }
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - x0, dy = t.clientY - y0;
      if (dy > 110 && Math.abs(dy) > Math.abs(dx) * 1.5 && root.scrollTop <= 0 && Date.now() - t0 < 600) this.api.close();
    }, { passive: true });

    this.setVars = setVars;
    this.meta = meta;
    this.anim = anim;
    this.coverFlow(stage, art, disc);
  }

  /* ---------- Cover flow : pochettes précédente / suivante de chaque côté, avec reflet ----------
     Une seule position continue (−1 = titre précédent au centre, 0 = titre en cours, +1 = suivant) place les trois
     pochettes : inclinaison, profondeur, assombrissement et transparence suivent le doigt. La pochette centrale reste
     #npArtWrap (mêmes variables --sx / --sry / --sop que le glissement d'origine, + --sz pour la profondeur). */

  coverFlow(stage, art, disc) {
    const make = (side) => {
      const el = document.createElement('div');
      el.className = `np-cf ${side}`;
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<div class="np-cf-face"><img alt="" draggable="false"><i class="np-cf-dim"></i></div><div class="np-refl"><img alt="" draggable="false"></div>';
      el.addEventListener('click', () => { if (!this.hDrag && this.cfOn() && this.cfHas(side)) this.changeTrack(side, art.offsetWidth || 300, true); });
      stage.insertBefore(el, stage.querySelector('.np-disc') || art);
      return el;
    };
    this.cf = { prev: make('prev'), next: make('next'), art, disc, stage, urls: { prev: null, next: null }, pos: 0 };
    // Reflet et voile de la pochette centrale
    art.querySelector('.np-art-clip')?.insertAdjacentHTML('beforeend', '<i class="np-cf-dim"></i>');
    art.insertAdjacentHTML('beforeend', '<div class="np-refl" aria-hidden="true"><img alt="" draggable="false"></div>');
    stage.classList.add('has-cf');
    this.cfRefresh();
  }

  /** Cover flow actif : animations permises et pochette affichée (pas en vue vinyle / vidéo). */
  cfOn() {
    const r = this.api.root;
    return !!this.cf && this.anim() && !r.classList.contains('vinyl-on') && !r.classList.contains('video-on');
  }

  cfHas(dir) { return !!this.cf?.urls[dir]; }

  /** Met à jour les pochettes des côtés (titres précédent / suivant) et le reflet central. */
  cfRefresh() {
    if (!this.cf) return;
    const n = this.api.neighbors?.() || {};
    const center = this.api.art.querySelector('#npArt')?.getAttribute('src') || '';
    const refl = this.api.art.querySelector('.np-refl img');
    if (refl && refl.getAttribute('src') !== center && center) refl.src = center;
    for (const side of ['prev', 'next']) {
      const url = n[side] || null;
      this.cf.urls[side] = url;
      const el = this.cf[side];
      el.classList.toggle('empty', !url);
      if (url) el.querySelectorAll('img').forEach((im) => { if (im.getAttribute('src') !== url) im.src = url; });
    }
    if (!this.cf.pos) this.cfSet(0, true);
  }

  /** Position pendant le glissement : résistance s'il n'y a pas de titre de ce côté, ou au-delà d'une pochette. */
  cfDrag(p) {
    const lim = (v, has) => (has ? (Math.abs(v) <= 1 ? v : Math.sign(v) * (1 + (Math.abs(v) - 1) * CF.edge)) : v * CF.edge);
    return p > 0 ? lim(p, this.cfHas('next')) : lim(p, this.cfHas('prev'));
  }

  cfSet(pos, now = false) {
    const cf = this.cf;
    if (!cf) return;
    cf.pos = pos;
    const w = cf.art.offsetWidth || 300;
    const c = cfLayout(-pos);
    this.setVars(c.x * w, c.ry, c.op, now);
    cf.art.style.setProperty('--sz', `${(c.z * w).toFixed(1)}px`);
    cf.art.style.setProperty('--cfd', c.dim.toFixed(3));
    cf.stage.classList.toggle('cf-move', pos !== 0);
    for (const [side, o] of [['prev', -1 - pos], ['next', 1 - pos]]) {
      const l = cfLayout(o), el = cf[side];
      el.style.transform = `translateX(${(l.x * w).toFixed(1)}px) translateZ(${(l.z * w).toFixed(1)}px) rotateY(${l.ry.toFixed(2)}deg)`;
      el.style.opacity = cf.urls[side] ? l.op.toFixed(3) : 0;
      el.style.zIndex = Math.abs(o) < 0.5 ? 4 : 1;
      el.style.setProperty('--cfd', l.dim.toFixed(3));
    }
  }

  cfCls(name, on) {
    this.cls(name, on);
    this.cf?.prev.classList.toggle(name, on);
    this.cf?.next.classList.toggle(name, on);
  }

  /** La pochette voisine glisse au centre, puis le titre change sans saut d'image. */
  cfGo(dir, go) {
    const cf = this.cf, meta = this.meta;
    const url = cf.urls[dir], old = cf.art.querySelector('#npArt')?.getAttribute('src');
    this.cfCls('spring', false); this.cfCls('dragging', false);
    this.cfCls('cf-go', true);
    this.cfSet(dir === 'next' ? 1 : -1, true);
    const sign = dir === 'next' ? -1 : 1;
    if (meta) { meta.style.transition = 'transform .2s ease-in, opacity .2s ease-in'; meta.style.transform = `translateX(${sign * 60}px)`; meta.style.opacity = 0; }
    clearTimeout(this.cfT);
    this.cfT = setTimeout(() => {
      // Pochette centrale = pochette voisine, déjà chargée : aucun clignotement pendant le chargement du titre
      const img = cf.art.querySelector('#npArt');
      if (img && url) img.src = url;
      const back = dir === 'next' ? 'prev' : 'next';
      if (old) { cf.urls[back] = old; cf[back].querySelectorAll('img').forEach((im) => { im.src = old; }); cf[back].classList.remove('empty'); }
      this.cfCls('cf-go', false);
      this.cfCls('dragging', true);
      this.cfSet(0, true);
      go();
      this.cfRefresh();
      void cf.art.offsetWidth;
      this.cfCls('dragging', false);
      if (meta) {
        meta.style.transition = 'none'; meta.style.transform = `translateX(${-sign * 50}px)`;
        void meta.offsetWidth;
        meta.style.transition = ''; meta.style.transform = ''; meta.style.opacity = '';
      }
    }, CF.goMs);
  }

  /**
   * Transition directionnelle vers le titre suivant / précédent :
   * la pochette et le titre sortent, la nouvelle pochette entre du côté opposé.
   * Utilisée par le swipe et par les boutons précédent / suivant.
   */
  changeTrack(dir, w = this.api.art.offsetWidth || 300, viaButton = false) {
    const { art } = this.api;
    const meta = this.meta;
    const sign = dir === 'next' ? -1 : 1;
    const go = () => (dir === 'next' ? this.api.next() : this.api.previous(true));
    if (this.cfOn() && this.cfHas(dir)) { this.cfGo(dir, go); return; }
    if (!this.anim()) { this.setVars(0, 0, 1, true); if (meta) { meta.style.transform = ''; meta.style.opacity = ''; } go(); return; }
    this.cls('out', true);
    this.setVars(sign * w * 1.25, sign * 30, 0, true);
    if (meta) { meta.style.transition = 'transform .2s ease-in, opacity .2s ease-in'; meta.style.transform = `translateX(${sign * 60}px)`; meta.style.opacity = 0; }
    setTimeout(() => {
      go();
      // Entrée depuis le côté opposé
      this.cls('out', false);
      this.cls('dragging', true);
      this.setVars(-sign * w * (viaButton ? 0.4 : 0.6), -sign * 18, 0, true);
      if (meta) { meta.style.transition = 'none'; meta.style.transform = `translateX(${-sign * 50}px)`; }
      void art.offsetWidth;
      this.cls('dragging', false);
      this.cls('spring', true);
      this.setVars(0, 0, 1, true);
      if (meta) { meta.style.transition = ''; meta.style.transform = ''; meta.style.opacity = ''; }
      setTimeout(() => this.cls('spring', false), 650);
    }, 210);
  }

  /* ---------- Menu ⋮ ---------- */

  menu() {
    const { audio } = this.api;
    // Menu unique du lecteur : actions du titre d'abord, puis lecture, puis fonctions (suppression en dernier)
    const ta = this.api.trackActions?.();
    const tItems = (ta?.items || []).map((it) => ({ ...it, id: `t:${it.id}` }));
    const danger = tItems.filter((it) => it.danger);
    const items = [
      ...tItems.filter((it) => !it.danger),
      { id: 'sleep', label: 'Minuteur de sommeil', sub: this.sleepLabel() || 'Désactivé', icon: 'moon' },
      { id: 'speed', label: 'Vitesse de lecture', sub: `${String(audio.playbackRate).replace('.', ',')}×`, icon: 'gauge' },
    ];
    if (this.airplay) items.push({ id: 'airplay', label: 'AirPlay', sub: 'Diffuser sur une enceinte ou une TV', icon: 'airplay' });
    const extra = this.api.extraItems?.() || [];
    items.push(...extra);
    if (!ta && this.api.hasTrack()) items.push({ id: 'track', label: 'Options du titre', sub: 'Playlist, favori, file d’attente…', icon: 'dots' });
    items.push(...danger);
    this.api.sheet({
      title: ta?.title || 'Lecture',
      items,
      onPick: (id) => {
        if (id.startsWith('t:')) { ta.pick(id.slice(2)); return; }
        if (id === 'sleep') this.sleepMenu();
        if (id === 'speed') this.speedMenu();
        if (id === 'airplay') { try { audio.webkitShowPlaybackTargetPicker(); } catch { this.api.toast('AirPlay indisponible'); } }
        if (id === 'track') this.api.trackMenu();
        if (extra.some((x) => x.id === id)) this.api.onExtra(id);
      },
    });
  }

  speedMenu() {
    const { audio } = this.api;
    this.api.sheet({
      title: 'Vitesse de lecture',
      items: SPEEDS.map((s) => ({ id: String(s), label: `${String(s).replace('.', ',')}×${s === 1 ? ' (normale)' : ''}`, active: audio.playbackRate === s })),
      onPick: (v) => {
        audio.playbackRate = Number(v);
        audio.preservesPitch = true; audio.webkitPreservesPitch = true;
        this.api.onBadge();
        this.api.toast(`Vitesse ${v.replace('.', ',')}×`);
      },
    });
  }

  sleepMenu() {
    const opts = [['off', 'Désactivé'], ['15', '15 minutes'], ['30', '30 minutes'], ['45', '45 minutes'], ['60', '1 heure'], ['90', '1 h 30'], ['end', 'Fin du titre en cours']];
    const cur = this.sleepAt == null ? 'off' : this.sleepAt === 'end' ? 'end' : null;
    this.api.sheet({
      title: `Minuteur de sommeil${this.sleepLabel() ? ` · ${this.sleepLabel()}` : ''}`,
      items: opts.map(([id, label]) => ({ id, label, active: id === cur })),
      onPick: (id) => this.setSleep(id),
    });
  }

  /** Petite fenêtre d'options du minuteur, ouverte juste sous son bouton (un choix ou un toucher ailleurs la ferme). */
  sleepPopover(anchor) {
    if (this.pop) { this.closeSleepPopover(); return; }
    const opts = [['off', 'Désactivé'], ['15', '15 min'], ['30', '30 min'], ['45', '45 min'], ['60', '1 h'], ['90', '1 h 30'], ['end', 'Fin du titre']];
    const cur = this.sleepAt == null ? 'off' : this.sleepAt === 'end' ? 'end' : null;
    const pop = document.createElement('div');
    pop.className = 'sleep-pop'; pop.setAttribute('role', 'menu');
    pop.innerHTML = `<b>Minuteur${this.sleepLabel() ? ` · ${this.sleepLabel()}` : ''}</b>${opts.map(([id, l]) => `<button role="menuitem" data-sleep="${id}" class="${id === cur ? 'on' : ''}">${l}</button>`).join('')}`;
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect(), h = pop.offsetHeight, w = pop.offsetWidth;
    const below = r.bottom + 8 + h < innerHeight;
    pop.style.top = `${below ? r.bottom + 8 : Math.max(8, r.top - 8 - h)}px`;
    pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w))}px`;
    pop.addEventListener('click', (e) => { const b = e.target.closest('[data-sleep]'); if (b) { this.setSleep(b.dataset.sleep); this.closeSleepPopover(); } });
    // Toucher ailleurs : ferme la fenêtre SANS déclencher ce qui est dessous (ex. ne met pas la musique en pause)
    this.popOut = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) { e.stopPropagation(); e.preventDefault(); this.closeSleepPopover(); } };
    this.popKey = (e) => { if (e.key === 'Escape') this.closeSleepPopover(); };
    setTimeout(() => { document.addEventListener('click', this.popOut, true); document.addEventListener('keydown', this.popKey); }, 0);
    this.pop = pop;
  }

  closeSleepPopover() {
    this.pop?.remove(); this.pop = null;
    document.removeEventListener('click', this.popOut, true);
    document.removeEventListener('keydown', this.popKey);
  }

  /** 'off' | 'end' | nombre de minutes */
  setSleep(id) {
    if (id === 'off') this.sleepAt = null;
    else if (id === 'end') this.sleepAt = 'end';
    else this.sleepAt = Date.now() + Number(id) * 60000;
    this.api.onBadge();
    const m = Number(id);
    this.api.toast(id === 'off' ? 'Minuteur désactivé' : id === 'end' ? 'Arrêt à la fin du titre' : `Arrêt dans ${m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}` : `${m} minutes`}`);
  }

  sleepLabel() {
    if (this.sleepAt == null) return '';
    if (this.sleepAt === 'end') return 'fin du titre';
    const m = Math.max(0, Math.ceil((this.sleepAt - Date.now()) / 60000));
    return `${m} min`;
  }

  checkSleep() {
    if (typeof this.sleepAt === 'number') {
      if (Date.now() >= this.sleepAt) this.stopForSleep(false);
      else if (Math.floor((this.sleepAt - Date.now()) / 1000) % 60 === 0) this.api.onBadge();
    }
  }

  stopForSleep(atEnd) {
    const { audio, engine } = this.api;
    this.sleepAt = null;
    this.api.onBadge();
    if (atEnd) { audio.pause(); return; }
    if (audio.paused) return;
    // Fondu de 5 s puis pause
    if (engine.active) {
      engine.fadeTo(0, 5);
      setTimeout(() => { audio.pause(); engine.fadeTo(1, 0.05); }, 5000);
    } else audio.pause();
    this.api.toast('Minuteur de sommeil : bonne nuit 🌙');
  }

  /** Arrêter avant d'enchaîner si le minuteur vise la fin du titre. */
  get stopAtEnd() { return this.sleepAt === 'end'; }

  badge() {
    const parts = [];
    const rate = this.api.audio.playbackRate;
    if (rate !== 1) parts.push(`${String(rate).replace('.', ',')}×`);
    const s = this.sleepLabel();
    if (s) parts.push(`${I.moonSmall}${this.sleepAt === 'end' ? 'fin' : s}`);
    return parts.length ? ` · ${parts.join(' · ')}` : '';
  }

  /* ---------- Écran verrouillé : barre de progression ---------- */

  position(force) {
    const { audio } = this.api;
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    if (!force && Date.now() - this.lastPos < 4000) return;
    this.lastPos = Date.now();
    const d = audio.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    try {
      navigator.mediaSession.setPositionState({ duration: d, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime, d) });
    } catch { /* ignore */ }
  }
}
