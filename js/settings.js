// Préférences + écran Paramètres (et ses sous-pages).

import { clearStats } from './stats.js';
import { readBgLog } from './player.js';
import { esc, fmtDur } from './util.js';
import { I } from './icons.js';

const KEY = 'simba:prefs';
export const VERSION = '1.0.0';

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
};

export const prefs = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...DEFAULTS }; }
})();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}

export function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = THEMES[prefs.theme] ? prefs.theme : 'neon';
  root.classList.toggle('no-anim', !prefs.animations);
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
        const key = e.target.dataset.pref;
        if (!key) return;
        prefs[key] = e.target.checked;
        save(); applyPrefs(); api.onPref(key);
      });
      el.addEventListener('click', (e) => this.click(e));
    }
  }

  async click(e) {
    const t = e.target.closest('[data-theme-pick],[data-text-size],[data-sub],[data-act],[data-back],[data-home]');
    if (!t) return;
    const { api } = this;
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
      Object.assign(prefs, DEFAULTS);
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
        <button class="plain-btn" data-sub="about" aria-label="À propos">${I.sparkle}</button>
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

      <section class="card link-card">
        ${link('audio', 'speaker', 'Son &amp; Audio')}
        ${link('files', 'folder', 'Gestion des fichiers')}
        ${link('privacy', 'shield', 'Confidentialité')}
        ${link('about', 'info', 'À propos de SIMBA')}
      </section>

      <div class="version-card">
        <img src="icons/logo.svg" alt="">
        <div><strong>SIMBA PLAYER</strong><span>v${VERSION}</span></div>
      </div>
    `;
  }

  async renderSub() {
    const page = this.subPage;
    if (!page) return;
    const tracks = this.api.getTracks();
    const size = tracks.reduce((n, t) => n + (t.blob?.size || 0), 0);
    const duration = tracks.reduce((n, t) => n + (t.duration || 0), 0);
    const titles = { look: 'Apparence & Thème', audio: 'Son & Audio', files: 'Gestion des fichiers', privacy: 'Confidentialité', about: 'À propos de SIMBA' };

    const body = {
      look: `
        <div class="theme-grid">
          ${Object.entries(THEMES).map(([id, t]) => `
            <button class="theme-big${id === prefs.theme ? ' on' : ''}" data-theme-pick="${id}" aria-pressed="${id === prefs.theme}">
              <img src="assets/cover-moon.jpg" alt="" style="filter:${t.filter}"><span>${t.name}</span>
            </button>`).join('')}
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
          <button class="link-row" data-act="intelligence"><span class="li-icon">${I.headphones}</span><span>SIMBA Sound Intelligence</span><span class="chev">${I.chevron}</span></button>
          <button class="link-row" data-act="eq"><span class="li-icon">${I.wave}</span><span>Égaliseur avancé</span><span class="chev">${I.chevron}</span></button>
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
        </section>
        <button class="danger-btn" data-act="clear-stats">Effacer les statistiques d’écoute</button>`,
      about: `
        <div class="version-card big"><img src="icons/logo.svg" alt=""><div><strong>SIMBA PLAYER</strong><span>v${VERSION}</span></div></div>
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
