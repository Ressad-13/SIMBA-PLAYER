// Préférences de l'application + écran Paramètres.

import { clearStats, formatDuration } from './stats.js';

const KEY = 'simba:prefs';
export const VERSION = '1.1.0';

export const THEMES = {
  neon: { name: 'Néon Fusion', a: '#55e5f2', b: '#7771ff' },
  aurora: { name: 'Aurore', a: '#4ff0b4', b: '#2fb8ff' },
  magenta: { name: 'Magenta', a: '#ff5fd2', b: '#8b5cff' },
  sunset: { name: 'Couchant', a: '#ffb347', b: '#ff5e7a' },
};

const DEFAULTS = {
  theme: 'neon',
  animations: true,
  glow: true,
  autoNext: true,
  resume: true,
};

export const prefs = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...DEFAULTS }; }
})();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}

/** Applique thème et effets visuels au document. */
export function applyPrefs() {
  const root = document.documentElement;
  const theme = THEMES[prefs.theme] ? prefs.theme : 'neon';
  root.dataset.theme = theme;
  root.classList.toggle('no-anim', !prefs.animations);
  root.classList.toggle('no-glow', !prefs.glow);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#08090d');
}

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function bytes(n) {
  if (!n) return '0 Mo';
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} Ko`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} Mo`;
  return `${(n / 1e9).toFixed(1)} Go`;
}

const toggle = (key, label, hint) => `
  <label class="row">
    <span class="row-text"><span>${label}</span>${hint ? `<small>${hint}</small>` : ''}</span>
    <input type="checkbox" class="switch" data-pref="${key}" ${prefs[key] ? 'checked' : ''}>
  </label>`;

export class SettingsView {
  /**
   * @param {HTMLElement} root
   * @param {{ getTracks: () => any[], clearLibrary: () => Promise<void>, openStudio: () => void,
   *           openPicker: () => void, toast: (m: string) => void, onChange: (key: string) => void }} api
   */
  constructor(root, api) {
    this.root = root;
    this.api = api;
    this.open = new Set(['look']);

    root.addEventListener('change', (e) => {
      const key = e.target.dataset.pref;
      if (!key) return;
      prefs[key] = e.target.checked;
      save(); applyPrefs(); api.onChange(key);
    });

    root.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-theme-pick], [data-action], [data-section]');
      if (!t) return;
      if (t.dataset.themePick) {
        prefs.theme = t.dataset.themePick;
        save(); applyPrefs(); api.onChange('theme');
        this.render();
      } else if (t.dataset.section) {
        const id = t.dataset.section;
        this.open.has(id) ? this.open.delete(id) : this.open.add(id);
        this.render();
      } else {
        await this.action(t.dataset.action);
      }
    });
  }

  async action(name) {
    const { api } = this;
    if (name === 'studio') api.openStudio();
    if (name === 'import') api.openPicker();
    if (name === 'persist') {
      const ok = await navigator.storage?.persist?.();
      api.toast(ok ? 'Stockage protégé ✓' : 'Le navigateur a refusé (installe l’app sur l’écran d’accueil)');
      this.render();
    }
    if (name === 'clear-library') {
      if (!api.getTracks().length || !confirm('Supprimer toute ta bibliothèque de cet appareil ?')) return;
      await api.clearLibrary();
      api.toast('Bibliothèque supprimée');
      this.render();
    }
    if (name === 'clear-stats') {
      if (!confirm('Effacer toutes tes statistiques d’écoute ?')) return;
      clearStats();
      api.toast('Statistiques effacées');
    }
    if (name === 'reset') {
      if (!confirm('Rétablir les réglages par défaut ?')) return;
      Object.assign(prefs, DEFAULTS);
      save(); applyPrefs(); api.onChange('reset');
      this.render();
    }
  }

  section(id, icon, title, sub, body) {
    const open = this.open.has(id);
    return `
      <section class="glass set-card${open ? ' open' : ''}">
        <button class="set-head" data-section="${id}" aria-expanded="${open}">
          <span class="set-icon">${icon}</span>
          <span class="row-text"><span>${title}</span>${sub ? `<small>${sub}</small>` : ''}</span>
          <span class="chev">›</span>
        </button>
        ${open ? `<div class="set-body">${body}</div>` : ''}
      </section>`;
  }

  async render() {
    const tracks = this.api.getTracks();
    const size = tracks.reduce((n, t) => n + (t.blob?.size || 0), 0);
    const duration = tracks.reduce((n, t) => n + (t.duration || 0), 0);
    const theme = THEMES[prefs.theme] || THEMES.neon;

    this.root.innerHTML = `
      <div class="view-head settings-head">
        <span class="gear" aria-hidden="true">⚙</span>
        <h2>Paramètres</h2>
      </div>

      ${this.section('look', '◐', 'Apparence & Thème', `Thème : ${theme.name}`, `
        <div class="themes">
          ${Object.entries(THEMES).map(([id, t]) => `
            <button class="theme-swatch${id === prefs.theme ? ' on' : ''}" data-theme-pick="${id}"
              style="--a:${t.a};--b:${t.b}" aria-label="Thème ${t.name}" aria-pressed="${id === prefs.theme}">
              <span></span><small>${t.name}</small>
            </button>`).join('')}
        </div>
        ${toggle('animations', 'Animations', 'Transitions et effets de mouvement')}
        ${toggle('glow', 'Effets lumineux', 'Halos néon autour des éléments')}
      `)}

      ${this.section('audio', '♫', 'Son & Lecture', null, `
        ${toggle('autoNext', 'Enchaîner les titres', 'Lance le titre suivant à la fin d’un morceau')}
        ${toggle('resume', 'Reprendre la lecture', 'Retrouve le titre et la position au prochain lancement')}
        <button class="row link" data-action="studio"><span class="row-text"><span>Égaliseur & profils sonores</span><small>SIMBA Studio</small></span><span class="chev">›</span></button>
      `)}

      ${this.section('files', '▤', 'Gestion des fichiers', `${tracks.length} titre${tracks.length > 1 ? 's' : ''} · ${bytes(size)}`, `
        <div class="kv"><span>Titres</span><b>${tracks.length}</b></div>
        <div class="kv"><span>Durée totale</span><b>${formatDuration(duration)}</b></div>
        <div class="kv"><span>Espace utilisé</span><b>${bytes(size)}</b></div>
        <div class="kv"><span>Espace disponible</span><b data-quota>…</b></div>
        <div class="kv"><span>Stockage protégé</span><b data-persist>…</b></div>
        <div class="btn-row">
          <button class="ghost-button" data-action="import">＋ Importer</button>
          <button class="ghost-button" data-action="persist">Protéger le stockage</button>
        </div>
        <button class="danger-button" data-action="clear-library">Supprimer toute la bibliothèque</button>
      `)}

      ${this.section('privacy', '◉', 'Confidentialité', null, `
        <p class="note">Ta musique et tes statistiques restent <b>uniquement sur cet appareil</b>. SIMBA n’envoie rien sur Internet : pas de compte, pas de suivi, pas de publicité.</p>
        <button class="danger-button" data-action="clear-stats">Effacer les statistiques d’écoute</button>
      `)}

      ${this.section('about', 'ⓘ', 'À propos de SIMBA', null, `
        <p class="note">Lecteur audio local, conçu pour iPhone. Installe-le via Safari › Partager › « Sur l’écran d’accueil » pour une expérience plein écran et hors ligne.</p>
        <button class="ghost-button wide" data-action="reset">Rétablir les réglages par défaut</button>
      `)}

      <div class="about-card">
        <img src="icons/logo.svg" alt="">
        <div><strong>SIMBA PLAYER</strong><span>v${VERSION}</span></div>
      </div>
    `;

    // Informations de stockage (asynchrones)
    const quota = this.root.querySelector('[data-quota]');
    const persist = this.root.querySelector('[data-persist]');
    if (quota) {
      try {
        const est = await navigator.storage?.estimate?.();
        quota.textContent = est?.quota ? bytes(Math.max(est.quota - est.usage, 0)) : 'Inconnu';
      } catch { quota.textContent = 'Inconnu'; }
    }
    if (persist) {
      try { persist.textContent = (await navigator.storage?.persisted?.()) ? 'Oui' : 'Non'; } catch { persist.textContent = 'Inconnu'; }
    }
  }
}

export { esc };
