// SIMBA Studio : égaliseur 3 bandes + profils sonores (Web Audio API).
// Le graphe audio n'est créé qu'au besoin, car il fait passer tout le son par l'AudioContext.

const BANDS = [
  { key: 'bass', label: 'Basses', type: 'lowshelf', freq: 120 },
  { key: 'mid', label: 'Médiums', type: 'peaking', freq: 1200, q: 0.9 },
  { key: 'treble', label: 'Aigus', type: 'highshelf', freq: 6500 },
];

const PRESETS = {
  flat: { name: 'Neutre', bass: 0, mid: 0, treble: 0 },
  bass: { name: 'Bass Boost', bass: 7, mid: 0, treble: 1 },
  vocal: { name: 'Voix', bass: -2, mid: 5, treble: 2 },
  bright: { name: 'Clarté', bass: 0, mid: 1, treble: 6 },
  warm: { name: 'Chaleur', bass: 4, mid: 2, treble: -3 },
};

const KEY = 'simba:eq';

export class Studio {
  constructor(audio) {
    this.audio = audio;
    this.ctx = null;
    this.filters = {};
    this.values = this.load();
    this.buildUI();
    // Si un réglage non neutre a été sauvegardé, on l'applique dès la première lecture.
    if (!this.isFlat()) audio.addEventListener('play', () => this.ensureGraph(), { once: true });
  }

  load() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY));
      if (v && typeof v === 'object') return { bass: 0, mid: 0, treble: 0, preset: 'flat', ...v };
    } catch { /* ignore */ }
    return { bass: 0, mid: 0, treble: 0, preset: 'flat' };
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.values)); } catch { /* ignore */ }
  }

  isFlat() { return BANDS.every((b) => !this.values[b.key]); }

  ensureGraph() {
    if (this.ctx) return true;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    try {
      this.ctx = new Ctx();
      let node = this.ctx.createMediaElementSource(this.audio);
      for (const b of BANDS) {
        const f = this.ctx.createBiquadFilter();
        f.type = b.type;
        f.frequency.value = b.freq;
        if (b.q) f.Q.value = b.q;
        f.gain.value = this.values[b.key];
        node.connect(f);
        node = f;
        this.filters[b.key] = f;
      }
      node.connect(this.ctx.destination);
      return true;
    } catch (e) {
      console.warn('Égaliseur indisponible', e);
      this.ctx = null;
      return false;
    }
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  set(key, value) {
    this.values[key] = value;
    const f = this.filters[key];
    if (f) f.gain.setTargetAtTime(value, this.ctx.currentTime, 0.02);
  }

  applyPreset(id) {
    const p = PRESETS[id];
    for (const b of BANDS) this.set(b.key, p[b.key]);
    this.values.preset = id;
    this.save();
    this.syncUI();
  }

  open() {
    this.ensureGraph();
    this.resume();
    this.syncUI();
    this.backdrop.classList.add('open');
    this.sheet.classList.add('open');
    this.sheet.setAttribute('aria-hidden', 'false');
  }

  close() {
    this.backdrop.classList.remove('open');
    this.sheet.classList.remove('open');
    this.sheet.setAttribute('aria-hidden', 'true');
  }

  buildUI() {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'sheet-backdrop';
    this.backdrop.addEventListener('click', () => this.close());

    this.sheet = document.createElement('section');
    this.sheet.className = 'sheet';
    this.sheet.setAttribute('role', 'dialog');
    this.sheet.setAttribute('aria-label', 'SIMBA Studio');
    this.sheet.setAttribute('aria-hidden', 'true');
    this.sheet.innerHTML = `
      <div class="sheet-head">
        <div>
          <p class="eyebrow">SIMBA STUDIO</p>
          <h2>Profils sonores</h2>
        </div>
        <button class="icon-button" data-close aria-label="Fermer">✕</button>
      </div>
      <div class="presets">
        ${Object.entries(PRESETS).map(([id, p]) => `<button class="preset" data-preset="${id}">${p.name}</button>`).join('')}
      </div>
      ${BANDS.map((b) => `
        <div class="band">
          <div class="band-label"><span>${b.label}</span><b data-out="${b.key}">0 dB</b></div>
          <input type="range" min="-12" max="12" step="1" value="0" data-band="${b.key}" aria-label="${b.label}">
        </div>`).join('')}
    `;

    this.sheet.querySelector('[data-close]').addEventListener('click', () => this.close());
    this.sheet.querySelectorAll('[data-preset]').forEach((btn) =>
      btn.addEventListener('click', () => this.applyPreset(btn.dataset.preset)));
    this.sheet.querySelectorAll('[data-band]').forEach((input) => {
      input.addEventListener('input', () => {
        this.set(input.dataset.band, Number(input.value));
        this.values.preset = null;
        this.syncUI();
      });
      input.addEventListener('change', () => this.save());
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });

    document.body.append(this.backdrop, this.sheet);
  }

  syncUI() {
    for (const b of BANDS) {
      const v = this.values[b.key];
      const input = this.sheet.querySelector(`[data-band="${b.key}"]`);
      input.value = v;
      input.style.setProperty('--fill', `${((v + 12) / 24) * 100}%`);
      this.sheet.querySelector(`[data-out="${b.key}"]`).textContent = `${v > 0 ? '+' : ''}${v} dB`;
    }
    this.sheet.querySelectorAll('[data-preset]').forEach((btn) =>
      btn.classList.toggle('on', btn.dataset.preset === this.values.preset));
  }
}
