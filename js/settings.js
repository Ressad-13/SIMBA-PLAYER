// Préférences + écran Paramètres (et ses sous-pages).

import { clearStats } from './stats.js';
import { readBgLog } from './player.js';
import { SCENE_MODES } from './scene.js';
import { STRIP_MODES } from './waveform3d.js';
import { esc, fmtDur } from './util.js';
import { I } from './icons.js';
import { STUDIO_PANELS } from './tools.js';

const KEY = 'simba:prefs';
export const VERSION = '1.0.0';
export const BUILD = '70 · karaoké : séparation MDX-Net (UVR), plus d’effacement en direct'; // à faire évoluer avec le cache du service worker

// Vignettes : l'illustration de la maquette, teintée par thème.
export const THEMES = {
  neon: { name: 'Néon Fusion', filter: 'none' },
  cosmos: { name: 'Cosmos', filter: 'hue-rotate(-28deg) saturate(1.2)' },
  aurora: { name: 'Aurore', filter: 'hue-rotate(-95deg) saturate(1.1)' },
  magenta: { name: 'Magenta', filter: 'hue-rotate(45deg) saturate(1.3)' },
  solar: { name: 'Solaire', filter: 'hue-rotate(150deg) saturate(1.4)' },
};

const DEFAULTS = {
  theme: 'neon',
  animations: true,
  effects3d: true,
  performance: false,
  processing: true,
  autoNext: true,
  resume: true,
  textSize: 'm',      // s | m | l | xl
  // Expérience visuelle
  fx: true,           // effets visuels du lecteur
  scene: 'pulse',     // pulse | fluid | particles | spectrum | immersive | off
  fog: 35,            // intensité de la brume (0–100) — v55 : 60 → 35, la pochette d'abord
  glow: 40,           // intensité lumineuse (0–100) — v55 : 70 → 40
  density: 'medium',  // densité des particules : low | medium | high
  immersive: false,   // scène plein écran derrière tout le lecteur
  strip: 'glass',     // waveform sous le titre : glass | chrome | tubes (3D premium) | center (Spectre) | bars | off
  motionArt: true,    // pochette animée (mouvement lent façon « motion artwork »)
  // Lyrics Studio
  lyricsSize: 'm',    // s | m | l
  lyricsAlign: 'center', // left | center
  karaoke: true,      // surlignage mot par mot quand le fichier le permet
  txModel: 'precise', // paroles reconnues par l'app : precise (249 Mo) | fast (77 Mo)
  // SIMBA Studio
  gestures: { swipeTrack: true, doubleTap: 'favorite', longPress: 'lyrics', swipeUp: 'queue' },
  wake: { on: false, time: '07:30', src: 'mix' },
  mini: { progress: true, next: true, glow: true, art: 'square', size: 'normal' },
  customTheme: { violet: '#8a3dff', blue: '#3b6dff', cyan: '#3cc8ff' },
  bg: 'nebula',       // nebula | deep | plain | aurora
  importSkipDup: true,
  // SIMBA Dual Playback
  videoMode: 'video',  // video | audio (AUDIO ONLY)
  videoBright: 100,    // luminosité de l'image (%), pas celle de l'écran
  avOffset: 0,         // décalage image / son (ms), en plus de la compensation automatique
  autoAnalyze: true,
};
const NESTED = ['gestures', 'wake', 'mini', 'customTheme'];

/** Réglage « Réduire les animations » d'iOS / du système. */
export const osReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const prefs = (() => {
  const base = structuredClone(DEFAULTS);
  try {
    const st = JSON.parse(localStorage.getItem(KEY)) || {};
    const out = { ...base, ...st };
    for (const k of NESTED) out[k] = { ...base[k], ...(st[k] || {}) };
    // v50 : la waveform 3D devient la bande par défaut (une seule fois ; un choix « Barres » ou « Masquée » est gardé)
    if (!st.stripV50) { if (!st.strip || st.strip === 'center') out.strip = 'glass'; out.stripV50 = true; }
    // v68 : sur iPhone, le modèle de paroles Précis (249 Mo) peut faire fermer l'app (mémoire) : Rapide par défaut
    if (!st.txIosV68) { if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) out.txModel = 'fast'; out.txIosV68 = true; }
    return out;
  } catch { return base; }
})();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}

export function applyPrefs() {
  const root = document.documentElement;
  const custom = prefs.theme === 'custom';
  root.dataset.theme = THEMES[prefs.theme] ? prefs.theme : custom ? 'custom' : 'neon';
  for (const k of ['violet', 'blue', 'cyan']) {
    if (custom && /^#[0-9a-f]{6}$/i.test(prefs.customTheme[k])) root.style.setProperty(`--${k}`, prefs.customTheme[k]);
    else root.style.removeProperty(`--${k}`);
  }
  root.dataset.bg = prefs.bg;
  root.classList.toggle('motion-art', !!prefs.motionArt);
  const m = prefs.mini;
  root.classList.toggle('mini-noprog', !m.progress);
  root.classList.toggle('mini-nonext', !m.next);
  root.classList.toggle('mini-noglow', !m.glow);
  root.classList.toggle('mini-round', m.art === 'round');
  root.classList.toggle('mini-compact', m.size === 'compact');
  root.classList.toggle('no-anim', !prefs.animations || osReducedMotion());
  root.classList.toggle('no-fx', !prefs.fx);
  root.classList.toggle('immersive', !!prefs.immersive && prefs.fx);
  root.style.setProperty('--fog-k', (prefs.fog / 100).toFixed(2));
  root.style.setProperty('--glow-k', (prefs.glow / 100).toFixed(2));
  root.classList.toggle('fx3d', prefs.effects3d);
  root.classList.toggle('perf', prefs.performance);
  root.dataset.text = ['s', 'm', 'l', 'xl'].includes(prefs.textSize) ? prefs.textSize : 'm';
}

function bytes(n) {
  if (!n) return '0 Mo';
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} Ko`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} Mo`;
  return `${(n / 1e9).toFixed(1)} Go`;
}

export const BT_TESTS = [
  ['before', 'Écouteurs connectés AVANT d’ouvrir SIMBA : la musique sort dans les écouteurs'],
  ['during', 'Écouteurs connectés PENDANT la lecture : le son passe dans les écouteurs'],
  ['disconnect', 'Écouteurs déconnectés (ou rangés dans le boîtier) : la musique se met en pause'],
  ['reconnect', 'Reconnexion puis lecture : le son revient dans les écouteurs'],
  ['background', 'Écran verrouillé avec écouteurs : la musique continue'],
  ['buttons', 'Boutons des écouteurs : lecture/pause, 2 appuis = suivant, 3 = précédent'],
  ['lockscreen', 'Écran verrouillé : titre, pochette et boutons fonctionnent'],
  ['switch', 'Changement haut-parleur ↔ écouteurs depuis le Centre de contrôle'],
  ['volume', 'Volume réglé depuis les écouteurs ou les boutons de l’iPhone'],
  ['v-play', 'Vidéo : import d’un MP4/MOV depuis Fichiers, miniature et lecture normale (image + son)'],
  ['v-toaudio', 'Vidéo : VIDEO → AUDIO ONLY, l’image disparaît, le son continue sans coupure'],
  ['v-tovideo', 'Vidéo : AUDIO ONLY → VIDEO, l’image revient à la bonne position'],
  ['v-sync', 'Vidéo : image et son bien synchronisés (avec et sans écouteurs Bluetooth)'],
  ['v-bg', 'Vidéo en AUDIO ONLY, écran verrouillé : le son continue'],
  ['v-remote', 'Vidéo : commandes des écouteurs et de l’écran verrouillé'],
  ['v-mixed', 'Playlist mêlant audio et vidéo : enchaînement correct'],
  ['v-full', 'Vidéo : plein écran, pivoter, luminosité de l’image'],
  ['v-bad', 'Fichier vidéo non compatible : message clair, rien d’importé'],
];
const BT_KEY = 'simba:bttest';
const btResults = () => { try { return JSON.parse(localStorage.getItem(BT_KEY)) || {}; } catch { return {}; } };

const sw = (key, label, hint = '') => `
  <label class="sw-row">
    <span class="sw-text">${label}${hint ? `<small>${hint}</small>` : ''}</span>
    <input type="checkbox" class="switch" data-pref="${key}" ${prefs[key] ? 'checked' : ''}>
  </label>`;

const link = (sub, icon, label) => `
  <button class="link-row" data-sub="${sub}"><span class="li-icon">${I[icon]}</span><span>${label}</span><span class="chev">${I.chevron}</span></button>`;

const GEAR = `
  <svg class="big-gear" viewBox="0 0 120 120" aria-hidden="true">
    <defs>
      <linearGradient id="gearGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" style="stop-color:var(--cyan)"/><stop offset=".55" style="stop-color:var(--blue)"/><stop offset="1" style="stop-color:var(--violet)"/>
      </linearGradient>
    </defs>
    <g fill="none" stroke="url(#gearGrad)" stroke-width="6" stroke-linejoin="round">
      <path d="M52 8h16l3 13a40 40 0 0 1 10 4l11-7 11 11-7 11a40 40 0 0 1 4 10l13 3v16l-13 3a40 40 0 0 1-4 10l7 11-11 11-11-7a40 40 0 0 1-10 4l-3 13H52l-3-13a40 40 0 0 1-10-4l-11 7-11-11 7-11a40 40 0 0 1-4-10L7 68V52l13-3a40 40 0 0 1 4-10l-7-11 11-11 11 7a40 40 0 0 1 10-4z"/>
      <circle cx="60" cy="60" r="17"/>
    </g>
    <circle cx="60" cy="60" r="8" fill="url(#gearGrad)" opacity=".35"/>
  </svg>`;

export class SettingsView {
  /**
   * @param {HTMLElement} root  écran principal
   * @param {HTMLElement} subRoot  écran empilé pour les sous-pages
   * @param {object} api  { getTracks, clearLibrary, openPicker, openOverlay, toast, push, back, home, onPref }
   */
  constructor(root, subRoot, api) {
    this.root = root;
    this.sub = subRoot;
    this.api = api;
    this.subPage = null;
    for (const el of [root, subRoot]) {
      el.addEventListener('change', (e) => {
        const range = e.target.dataset.range;
        if (range) { prefs[range] = Number(e.target.value); save(); applyPrefs(); api.onPref(range); return; }
        const inv = e.target.dataset.prefInv;
        if (inv) { prefs[inv] = !e.target.checked; save(); applyPrefs(); api.onPref(inv); return; }
        const key = e.target.dataset.pref;
        if (!key) return;
        prefs[key] = e.target.checked;
        save(); applyPrefs(); api.onPref(key);
      });
      el.addEventListener('click', (e) => this.click(e));
      el.addEventListener('input', (e) => {
        if (e.target.dataset.av !== undefined) {
          prefs.avOffset = Number(e.target.value); save();
          e.target.closest('.range-row').querySelector('[data-av-out]').textContent = `${prefs.avOffset > 0 ? '+' : ''}${prefs.avOffset} ms`;
          return;
        }
        const r = e.target.dataset.range;
        if (!r) return;
        e.target.closest('.range-row').querySelector('b').textContent = `${e.target.value}%`;
        prefs[r] = Number(e.target.value); applyPrefs(); api.onPref(r);
      });
    }
  }

  /** Modifie une préférence depuis l'extérieur (ex. bouton visualiseur du lecteur). */
  setPref(key, value, live = false) {
    prefs[key] = value;
    if (!live) save();
    applyPrefs(); this.api.onPref(key);
    if (this.subPage === 'visual' && !this.sub.hidden) this.renderSub();
  }

  async click(e) {
    const vm = e.target.closest('[data-vmode-def]');
    if (vm) { this.setPref('videoMode', vm.dataset.vmodeDef); this.renderSub(); return; }
    const bt = e.target.closest('[data-bt]');
    if (bt) {
      const r = btResults(); r[bt.dataset.bt] = bt.dataset.res;
      try { localStorage.setItem(BT_KEY, JSON.stringify(r)); } catch { /* ignore */ }
      this.api.log?.(`TEST ${bt.dataset.bt} : ${bt.dataset.res === 'ok' ? 'réussi' : 'PROBLÈME'}`);
      this.renderSub();
      return;
    }
    const t = e.target.closest('[data-lyr-size],[data-lyr-align],[data-studio],[data-theme-pick],[data-text-size],[data-scene],[data-density],[data-strip],[data-sub],[data-act],[data-back],[data-home]');
    if (!t) return;
    const { api } = this;
    if (t.dataset.studio) { api.openStudio(t.dataset.studio); return; }
    if (t.dataset.scene || t.dataset.density || t.dataset.strip) {
      const key = t.dataset.scene ? 'scene' : t.dataset.density ? 'density' : 'strip';
      prefs[key] = t.dataset[key];
      save(); applyPrefs(); api.onPref(key);
      this.renderSub();
      return;
    }
    if (t.dataset.lyrSize || t.dataset.lyrAlign) {
      if (t.dataset.lyrSize) prefs.lyricsSize = t.dataset.lyrSize; else prefs.lyricsAlign = t.dataset.lyrAlign;
      save(); applyPrefs(); api.onPref('lyrics'); this.renderSub();
      return;
    }
    if (t.dataset.textSize) {
      prefs.textSize = t.dataset.textSize;
      save(); applyPrefs(); this.renderSub();
      return;
    }
    if (t.dataset.themePick) {
      prefs.theme = t.dataset.themePick;
      save(); applyPrefs(); api.onPref('theme');
      this.render(); if (this.subPage) this.renderSub();
    } else if (t.dataset.sub) {
      this.subPage = t.dataset.sub;
      this.renderSub();
      api.push('screen-sub');
    } else if ('back' in t.dataset) {
      api.back();
    } else if ('home' in t.dataset) {
      api.home();
    } else {
      await this.action(t.dataset.act);
    }
  }

  async action(name) {
    const { api } = this;
    if (name === 'import') api.openPicker();
    if (name === 'eq' || name === 'intelligence') api.openOverlay(name);
    if (name === 'persist') {
      const ok = await navigator.storage?.persist?.();
      api.toast(ok ? 'Stockage protégé ✓' : 'Refusé : installe SIMBA sur l’écran d’accueil puis réessaie');
      this.renderSub();
    }
    if (name === 'clear-library') {
      if (!api.getTracks().length || !confirm('Supprimer toute ta bibliothèque de cet appareil ?')) return;
      await api.clearLibrary();
      api.toast('Bibliothèque supprimée');
      this.renderSub();
    }
    if (name === 'bt-reset') { try { localStorage.removeItem(BT_KEY); } catch { /* ignore */ } this.renderSub(); }
    if (name === 'bt-report') {
      const r = btResults(), info = this.api.routeInfo?.() || {};
      const text = [
        `SIMBA PLAYER v${VERSION} · ${BUILD}`,
        `Appareil : ${(navigator.userAgent.match(/(iPhone|iPad)[^;)]*;[^)]*OS [\d_]+/) || [navigator.userAgent])[0].replace(/_/g, '.')}`,
        `App installée : ${matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 'oui' : 'non'} · traitement SIMBA : ${prefs.processing ? 'oui' : 'non'}`,
        ...Object.entries(info).map(([k, v]) => `${k} : ${v}`),
        '', 'Tests :', ...BT_TESTS.map(([id, l], i) => `${i + 1}. ${r[id] === 'ok' ? '✓' : r[id] === 'ko' ? '✗' : '–'} ${l}`),
        '', 'Journal :', ...readBgLog().slice(-45),
      ].join('\n');
      try { await navigator.clipboard.writeText(text); api.toast('Rapport copié : colle-le dans la conversation'); } catch {
        // Presse-papiers refusé : on affiche le texte pour une copie manuelle
        api.toast('Copie impossible : sélectionne le texte du journal ci-dessous');
      }
    }
    if (name === 'clear-log') {
      try { localStorage.removeItem('simba:bglog'); } catch { /* ignore */ }
      this.renderSub();
    }
    if (name === 'clear-stats') {
      if (!confirm('Effacer toutes tes statistiques d’écoute ?')) return;
      clearStats();
      api.toast('Statistiques effacées');
    }
    if (name === 'reset') {
      if (!confirm('Rétablir les réglages par défaut ?')) return;
      Object.assign(prefs, structuredClone(DEFAULTS));
      save(); applyPrefs(); api.onPref('reset');
      this.render(); this.renderSub();
    }
  }

  render() {
    const theme = THEMES[prefs.theme] || THEMES.neon;
    this.root.innerHTML = `
      <header class="bar-head">
        <button class="plain-btn" data-home aria-label="Fermer">${I.minimize}</button>
        <h1>Paramètres</h1>
        <button class="plain-btn" data-sub="about" aria-label="À propos">${I.info}</button>
      </header>

      <div class="gear-hero">${GEAR}</div>

      <section class="card set-card">
        <button class="set-title" data-sub="look">
          <span><strong>Apparence &amp; Thème</strong><small>Thème : ${theme.name}</small></span>
          <span class="chev">${I.chevron}</span>
        </button>
        <div class="theme-row">
          ${Object.entries(THEMES).map(([id, t]) => `
            <button class="theme-thumb${id === prefs.theme ? ' on' : ''}" data-theme-pick="${id}" aria-label="Thème ${t.name}" aria-pressed="${id === prefs.theme}">
              <img src="assets/cover-moon.jpg" alt="" style="filter:${t.filter}">
            </button>`).join('')}
        </div>
        ${sw('animations', 'Animations 60 FPS')}
        ${sw('effects3d', 'Effets 3D')}
        ${sw('performance', 'Mode Performance')}
      </section>

      <h3 class="sub-title">SIMBA Studio</h3>
      <section class="card link-card studio-links">
        ${Object.entries(STUDIO_PANELS).map(([k, v]) => `<button class="link-row" data-studio="${k}"><span class="li-icon">${I[v.icon]}</span><span>${v.title}<small>${v.sub}</small></span><span class="chev">${I.chevron}</span></button>`).join('')}
      </section>

      <section class="card link-card">
        ${link('visual', 'eye', 'Expérience visuelle')}
        ${link('audio', 'speaker', 'Son &amp; Audio')}
        ${link('files', 'folder', 'Gestion des fichiers')}
        ${link('privacy', 'shield', 'Confidentialité')}
        ${link('about', 'info', 'À propos de SIMBA')}
      </section>

      <div class="version-card">
        <img src="icons/logo.svg" alt="">
        <div><strong>SIMBA PLAYER</strong><span>v${VERSION} · version ${BUILD}</span></div>
      </div>
    `;
  }

  async renderSub() {
    const page = this.subPage;
    if (!page) return;
    const tracks = this.api.getTracks();
    const size = tracks.reduce((n, t) => n + (t.blob?.size || 0), 0);
    const duration = tracks.reduce((n, t) => n + (t.duration || 0), 0);
    const titles = { look: 'Apparence & Thème', audio: 'Son & Audio', visual: 'Expérience visuelle', files: 'Gestion des fichiers', privacy: 'Confidentialité', about: 'À propos de SIMBA' };

    const body = {
      look: `
        <div class="theme-grid">
          ${Object.entries(THEMES).map(([id, t]) => `
            <button class="theme-big${id === prefs.theme ? ' on' : ''}" data-theme-pick="${id}" aria-pressed="${id === prefs.theme}">
              <img src="assets/cover-moon.jpg" alt="" style="filter:${t.filter}"><span>${t.name}</span>
            </button>`).join('')}
          <button class="theme-big custom${prefs.theme === 'custom' ? ' on' : ''}" data-studio="theme"><span class="tb-sw" style="background:linear-gradient(135deg,${prefs.customTheme.violet},${prefs.customTheme.blue},${prefs.customTheme.cyan})"></span><span>Personnalisé…</span></button>
        </div>
        <section class="card pad">
          <div class="sw-row text-size-row"><span class="sw-text">Taille du texte<small>Agrandit toute l’interface</small></span>
            <div class="seg-mini">${[['s', 'A', 'Petit'], ['m', 'A', 'Normal'], ['l', 'A', 'Grand'], ['xl', 'A', 'Très grand']].map(([k, l, n], i) =>
              `<button data-text-size="${k}" class="${prefs.textSize === k ? 'on' : ''}" style="font-size:${12 + i * 3}px" aria-label="${n}" aria-pressed="${prefs.textSize === k}">${l}</button>`).join('')}</div>
          </div>
          ${sw('animations', 'Animations 60 FPS', 'Transitions fluides et écran de démarrage animé')}
          ${sw('effects3d', 'Effets 3D', 'Pochette en relief qui suit tes mouvements')}
          ${sw('performance', 'Mode Performance', 'Moins d’effets lumineux pour économiser la batterie')}
        </section>`,
      audio: `
        <section class="card pad">
          ${sw('autoNext', 'Enchaîner les titres', 'Lance le titre suivant à la fin d’un morceau')}
          ${sw('resume', 'Reprendre la lecture', 'Retrouve le titre et la position au prochain lancement')}
          ${sw('processing', 'Traitement audio SIMBA', 'Égaliseur, effets et visualiseur réactif. Écran verrouillé, SIMBA passe automatiquement sur le lecteur d’iOS pour que la musique continue (sans effets). Prend effet au redémarrage.')}
        </section>
        <section class="card link-card">
          <button class="link-row" data-studio="master"><span class="li-icon">${I.soundStudio}</span><span>SIMBA Sound Studio<small>Tout le son au même endroit : AUTO, style, écouteurs, effets</small></span><span class="chev">${I.chevron}</span></button>
          <button class="link-row" data-act="intelligence"><span class="li-icon">${I.headphones}</span><span>Ancienne détection de genre<small>Sound Intelligence (version précédente)</small></span><span class="chev">${I.chevron}</span></button>
          <button class="link-row" data-act="eq"><span class="li-icon">${I.wave}</span><span>Égaliseur avancé</span><span class="chev">${I.chevron}</span></button>
        </section>
        <h3 class="sub-title">Vidéos</h3>
        <section class="card pad">
          <div class="sw-row"><span class="sw-text">Mode de lecture des vidéos<small>Modifiable à tout moment dans Lecture en cours</small></span>
            <div class="seg-mini wide">${[['video', 'Vidéo'], ['audio', 'Audio only']].map(([k, l]) => `<button data-vmode-def="${k}" class="${(prefs.videoMode === 'audio' ? 'audio' : 'video') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
          <label class="range-row"><span>Décalage image / son<b data-av-out>${prefs.avOffset > 0 ? '+' : ''}${prefs.avOffset} ms</b></span><input type="range" min="-400" max="400" step="20" value="${prefs.avOffset}" data-av></label>
          <p class="note small">La latence du traitement audio et des écouteurs Bluetooth est compensée automatiquement quand iOS la communique. Si l’image est en avance (valeur +) ou en retard (valeur −) sur le son, ajuste ici.</p>
        </section>
        <h3 class="sub-title">Écouteurs sans fil &amp; Bluetooth</h3>
        <section class="card pad">
          ${(() => { const r = this.api.routeInfo?.() || {}; return `
          <div class="kv"><span>Lecteur actif</span><b>${esc(r.player || '—')}</b></div>
          <div class="kv"><span>Moteur SIMBA</span><b>${esc(r.ctx || '—')}</b></div>
          <div class="kv"><span>Session audio iOS</span><b>${esc(r.session || '—')}</b></div>
          <div class="kv"><span>Commandes système</span><b>${r.mediaSession === 'oui' ? 'Actives' : 'Non disponibles'}</b></div>
          <div class="kv"><span>Changements de sortie détectés</span><b>${r.changes ?? 0}</b></div>`; })()}
          <p class="note small">La sortie (AirPods, casque, haut-parleur) est choisie par iOS : Centre de contrôle › icône AirPlay de la carte « En cours de lecture ». SIMBA suit ce choix, sans permission Bluetooth.</p>
        </section>
        <h3 class="sub-title">Tests guidés : Bluetooth &amp; vidéo</h3>
        <section class="card pad bt-test">
          <p class="note small">Fais chaque test sur ton iPhone, puis touche ✓ ou ✗. Ensuite « Copier le rapport » et envoie-le moi : il contient les résultats et le journal technique (aucune donnée personnelle, aucun envoi automatique).</p>
          ${BT_TESTS.map(([id, label], i) => `<div class="bt-step"><span><b>${i + 1}.</b> ${label}</span><span class="bt-btns">
            <button class="${btResults()[id] === 'ok' ? 'on ok' : ''}" data-bt="${id}" data-res="ok" aria-label="Réussi">✓</button>
            <button class="${btResults()[id] === 'ko' ? 'on ko' : ''}" data-bt="${id}" data-res="ko" aria-label="Problème">✗</button></span></div>`).join('')}
          <div class="btn-pair"><button class="glow-btn small" data-act="bt-report">Copier le rapport</button><button class="outline-btn" data-act="bt-reset">Recommencer</button></div>
        </section>
        <h3 class="sub-title">Diagnostic lecture en arrière-plan</h3>
        <section class="card pad">
          <div class="kv"><span>Session audio iOS 17+</span><b>${navigator.audioSession ? `Oui (${esc(navigator.audioSession.type)})` : 'Non disponible'}</b></div>
          <div class="kv"><span>Traitement audio SIMBA</span><b>${prefs.processing ? 'Activé' : 'Désactivé'}</b></div>
          <div class="kv"><span>App installée</span><b>${matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 'Oui' : 'Non (Safari)'}</b></div>
          <div class="kv"><span>Appareil</span><b class="ua">${esc((navigator.userAgent.match(/OS [\d_]+/) || ['inconnu'])[0].replace(/_/g, '.'))}</b></div>
          <pre class="bg-log">${esc(readBgLog().slice(-30).join('\n') || 'Aucun évènement pour l’instant.\nLance un titre puis verrouille l’écran.')}</pre>
        </section>
        <button class="outline-btn wide" data-act="clear-log">Effacer le diagnostic</button>`,
      files: `
        <section class="card pad">
          <div class="kv"><span>Titres</span><b>${tracks.length}</b></div>
          <div class="kv"><span>Durée totale</span><b>${fmtDur(duration)}</b></div>
          <div class="kv"><span>Espace utilisé</span><b>${bytes(size)}</b></div>
          <div class="kv"><span>Espace disponible</span><b data-quota>…</b></div>
          <div class="kv"><span>Stockage protégé</span><b data-persist>…</b></div>
        </section>
        <div class="btn-pair">
          <button class="outline-btn" data-act="import">＋ Importer</button>
          <button class="outline-btn" data-act="persist">Protéger le stockage</button>
        </div>
        <button class="danger-btn" data-act="clear-library">Supprimer toute la bibliothèque</button>`,
      privacy: `
        <section class="card pad">
          <p class="note">Ta musique et tes statistiques restent <b>uniquement sur cet appareil</b>. SIMBA n’envoie rien sur Internet : pas de compte, pas de suivi, pas de publicité.</p>
          <p class="note">Exceptions, uniquement à ta demande : les <b>téléchargements</b> contactent l’adresse que tu saisis, et la <b>commande vocale</b> utilise la reconnaissance de Siri (qui peut passer par les serveurs d’Apple). Le micro n’est ouvert que pendant l’écoute.</p>
        </section>
        <button class="danger-btn" data-act="clear-stats">Effacer les statistiques d’écoute</button>`,
      visual: `
        <section class="card pad">
          ${sw('fx', 'Effets visuels', 'Scène animée, brume et pochette réactives dans Lecture en cours')}
        </section>
        <h3 class="sub-title">Visualiseur</h3>
        <div class="scene-grid">${Object.entries(SCENE_MODES).map(([id, name]) => `
          <button class="scene-chip${prefs.scene === id ? ' on' : ''}" data-scene="${id}" aria-pressed="${prefs.scene === id}">
            <span class="sc-prev sc-${id}"></span>${name}
          </button>`).join('')}</div>
        <section class="card pad">
          <label class="range-row"><span>Intensité de la brume<b>${prefs.fog}%</b></span><input type="range" min="0" max="100" step="5" value="${prefs.fog}" data-range="fog"></label>
          <label class="range-row"><span>Intensité lumineuse<b>${prefs.glow}%</b></span><input type="range" min="20" max="100" step="5" value="${prefs.glow}" data-range="glow"></label>
          <div class="sw-text">Waveform sous le titre<small>Aussi en touchant la waveform dans le lecteur</small></div>
          <div class="scene-grid strip-grid">${Object.entries(STRIP_MODES).map(([k, l]) => `<button class="scene-chip${prefs.strip === k ? ' on' : ''}" data-strip="${k}" aria-pressed="${prefs.strip === k}">${l}</button>`).join('')}</div>
          <div class="sw-row"><span class="sw-text">Densité des particules<small>Mode Particle Universe</small></span>
            <div class="seg-mini wide">${[['low', 'Faible'], ['medium', 'Moyenne'], ['high', 'Élevée']].map(([k, l]) => `<button data-density="${k}" class="${prefs.density === k ? 'on' : ''}">${l}</button>`).join('')}</div>
          </div>
        </section>
        <h3 class="sub-title">Lyrics Studio</h3>
        <section class="card pad">
          ${sw('karaoke', 'Mode karaoké', 'Surligne les paroles mot par mot quand le fichier .lrc contient le minutage des mots')}
          <div class="sw-row"><span class="sw-text">Taille des paroles</span>
            <div class="seg-mini wide">${[['s', 'Petite'], ['m', 'Normale'], ['l', 'Grande']].map(([k, l]) => `<button data-lyr-size="${k}" class="${prefs.lyricsSize === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
          <div class="sw-row"><span class="sw-text">Alignement</span>
            <div class="seg-mini wide">${[['left', 'Gauche'], ['center', 'Centré']].map(([k, l]) => `<button data-lyr-align="${k}" class="${prefs.lyricsAlign === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
          <p class="note small">Décalage (avance/retard) réglable titre par titre dans l’écran des paroles.</p>
        </section>
        <section class="card pad">
          ${sw('motionArt', 'Pochette animée', 'Mouvement lent et continu de la pochette pendant la lecture (désactivé en mode performance)')}
          ${sw('immersive', 'Mode immersif', 'La scène occupe tout l’écran de lecture')}
          ${sw('performance', 'Mode performance', '30 images/s, moins de particules et de lueurs : économise la batterie')}
          <label class="sw-row">
            <span class="sw-text">Réduire les animations<small>${osReducedMotion() ? 'Activé aussi dans les réglages d’accessibilité de l’iPhone' : 'Transitions et mouvements réduits au minimum'}</small></span>
            <input type="checkbox" class="switch" data-pref-inv="animations" ${prefs.animations ? '' : 'checked'}>
          </label>
        </section>
        <p class="note small">Les visualiseurs réagissent à la vraie analyse du son et nécessitent le <b>Traitement audio SIMBA</b> (Son &amp; Audio). Écran verrouillé, ils se mettent en veille ; la musique continue.</p>`,
      about: `
        <div class="version-card big"><img src="icons/logo.svg" alt=""><div><strong>SIMBA PLAYER</strong><span>v${VERSION} · version ${BUILD}</span></div></div>
        <section class="card pad">
          <p class="note">Lecteur de musique local conçu pour iPhone. Pour l’installer : Safari › Partager › « Sur l’écran d’accueil ». Il fonctionne alors en plein écran et hors ligne.</p>
          <p class="note">Formats : MP3, M4A/AAC, WAV, FLAC, AIFF (selon ton appareil). Les pochettes et infos intégrées aux fichiers sont lues automatiquement.</p>
        </section>
        <button class="outline-btn wide" data-act="reset">Rétablir les réglages par défaut</button>`,
    }[page];

    this.sub.innerHTML = `
      <header class="bar-head">
        <button class="circle-btn" data-back aria-label="Retour">${I.back}</button>
        <h1>${esc(titles[page])}</h1>
        <span class="head-spacer"></span>
      </header>
      ${body}`;

    const quota = this.sub.querySelector('[data-quota]');
    if (quota) {
      try {
        const est = await navigator.storage?.estimate?.();
        quota.textContent = est?.quota ? bytes(Math.max(est.quota - est.usage, 0)) : 'Inconnu';
      } catch { quota.textContent = 'Inconnu'; }
      const persist = this.sub.querySelector('[data-persist]');
      try { persist.textContent = (await navigator.storage?.persisted?.()) ? 'Oui' : 'Non'; } catch { persist.textContent = 'Inconnu'; }
    }
  }
}
