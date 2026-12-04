// Écrans « SIMBA Sound Intelligence » et « Égaliseur Avancé » + détection du genre.

import { sound, saveSound, resetSound, PRESETS, FREQ_LABELS } from './audio.js';
import { Visualizer } from './visualizer.js';
import { I } from './icons.js';
import { esc } from './util.js';

const GENRES = {
  hiphop: { label: 'Rap / Hip-Hop', preset: 'hiphop', re: /hip.?hop|rap|trap|drill|gangsta|grime|urban/i },
  electro: { label: 'Électro', preset: 'electro', re: /electr|edm|house|techno|trance|dance|dubstep|drum|dnb|club|garage|synth/i },
  rock: { label: 'Rock', preset: 'rock', re: /rock|metal|punk|grunge|indie|alternative/i },
  jazz: { label: 'Jazz / Soul', preset: 'jazz', re: /jazz|blues|soul|funk|gospel/i },
  classique: { label: 'Classique', preset: 'classique', re: /classi|orchest|opera|baroque|symphon|soundtrack|piano/i },
  acoustique: { label: 'Acoustique', preset: 'acoustique', re: /acoust|folk|country|unplugged|singer/i },
  pop: { label: 'Pop', preset: 'pop', re: /pop|r&b|rnb|vari[ée]t|zouk|afro|latin|reggae|k-pop/i },
};

/* ---------- Détection ---------- */

export class GenreDetector {
  constructor(engine) {
    this.engine = engine;
    this.reset(null);
    setInterval(() => this.tick(), 100);
  }

  reset(track) {
    this.track = track;
    this.frames = 0;
    this.acc = [0, 0, 0, 0, 0];
    this.flux = 0;
    this.prevBass = 0;
    this.result = null;
    if (track?.genre) {
      const key = Object.keys(GENRES).find((k) => GENRES[k].re.test(track.genre));
      if (key) this.result = { key, confidence: 97, source: 'tag' };
    }
    this.onChange?.();
  }

  get analyzing() { return !this.result && !!this.track && this.engine.active; }
  get progress() { return Math.min(1, this.frames / 60); }

  tick() {
    if (this.result || !this.track) return;
    const a = this.engine.audio;
    if (a.paused) return;
    const spec = this.engine.spectrum();
    if (!spec) return;
    const binHz = this.engine.ctx.sampleRate / 2 / spec.length;
    const edges = [20, 60, 250, 2000, 6000, 16000];
    const e = [0, 0, 0, 0, 0];
    for (let b = 0; b < 5; b++) {
      const lo = Math.floor(edges[b] / binHz), hi = Math.max(lo + 1, Math.floor(edges[b + 1] / binHz));
      let s = 0;
      for (let k = lo; k < hi && k < spec.length; k++) s += spec[k];
      e[b] = s / (hi - lo) / 255;
    }
    if (e.every((x) => x < 0.02)) return; // silence
    e.forEach((v, i) => { this.acc[i] += v; });
    const bass = e[0] + e[1];
    this.flux += Math.max(0, bass - this.prevBass);
    this.prevBass = bass;
    this.frames++;
    this.onChange?.(true);
    if (this.frames >= 60) this.classify();
  }

  classify() {
    const n = this.frames;
    const [sub, bass, mid, pres, air] = this.acc.map((v) => v / n);
    const tot = sub + bass + mid + pres + air || 1;
    const r = { sub: sub / tot, bass: bass / tot, mid: mid / tot, pres: pres / tot, air: air / tot };
    const beat = Math.min(1, (this.flux / n) * 12);
    const loud = tot / 5;
    const scores = {
      hiphop: r.sub * 2.2 + r.bass * 1.4 + beat * 0.9 - r.air * 1.2,
      electro: r.sub * 1.6 + r.air * 2.2 + beat * 1.0 - r.mid * 0.6,
      rock: r.mid * 1.4 + r.pres * 2.2 + loud * 0.8 - r.sub * 0.8,
      pop: 0.95 - Math.abs(r.mid - 0.3) - Math.abs(r.bass - 0.25) + beat * 0.3,
      jazz: r.mid * 1.6 + r.bass * 0.8 - beat * 0.6 - loud * 0.5,
      classique: r.mid * 1.2 + r.air * 0.4 - beat * 1.2 - r.sub * 1.5,
      acoustique: r.mid * 1.3 + r.pres * 0.9 - r.sub * 1.4 - beat * 0.5,
    };
    const ranked = Object.entries(scores).sort((x, y) => y[1] - x[1]);
    const [best, second] = ranked;
    const margin = (best[1] - second[1]) / Math.max(Math.abs(best[1]), 0.1);
    this.result = { key: best[0], confidence: Math.round(Math.min(92, 58 + margin * 120)), source: 'analyse' };
    this.onChange?.();
  }
}

/* ---------- Sound Intelligence ---------- */

export class IntelligenceView {
  /** @param {HTMLElement} root @param {object} api { engine, detector, close, openOverlay, toast, isPlaying, hasTrack, perf } */
  constructor(root, api) {
    this.root = root;
    this.api = api;
    this.built = false;
    api.detector.onChange = (soft) => {
      if (this.visible) soft ? this.updateCard() : this.render();
      if (!soft && sound.mode === 'auto' && api.detector.result) this.applyGenre(false);
    };
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-mode],[data-chip],[data-close],[data-optimize]');
      if (!t) return;
      if ('close' in t.dataset) return api.close();
      if (t.dataset.mode) {
        sound.mode = t.dataset.mode;
        saveSound(); api.engine.apply();
        if (sound.mode === 'manual') { this.render(); api.openOverlay('eq'); return; }
        if (sound.mode === 'auto') this.applyGenre(false);
        this.render();
      }
      if (t.dataset.chip) {
        sound.chips[t.dataset.chip] = !sound.chips[t.dataset.chip];
        saveSound(); api.engine.apply(); this.render();
      }
      if ('optimize' in t.dataset) {
        api.engine.ensure(); api.engine.resume();
        sound.mode = 'auto';
        if (!this.applyGenre(true)) api.toast(api.hasTrack() ? 'Analyse en cours… lance la lecture' : 'Lance un titre pour optimiser le son');
        this.render();
      }
    });
  }

  applyGenre(announce) {
    const r = this.api.detector.result;
    if (!r) return false;
    const g = GENRES[r.key];
    sound.profile = g.preset;
    sound.bands = [...PRESETS[g.preset].bands];
    saveSound(); this.api.engine.apply();
    if (announce) this.api.toast(`Son optimisé pour ${g.label}`);
    return true;
  }

  show() { this.visible = true; this.render(); this.viz?.start(); }
  hide() { this.visible = false; this.viz?.stop(); }

  cardHtml() {
    const d = this.api.detector;
    const pure = sound.mode === 'pure';
    let title, sub, pct;
    if (pure) { title = 'Pure Audio'; sub = 'Son original, sans aucun traitement'; pct = 100; }
    else if (d.result) { title = `Genre détecté : ${GENRES[d.result.key].label}`; sub = `Confiance : ${d.result.confidence}%${d.result.source === 'tag' ? ' · infos du fichier' : ' · analyse audio'}`; pct = d.result.confidence; }
    else if (!this.api.hasTrack()) { title = 'Aucun titre en cours'; sub = 'Lance un morceau pour l’analyser'; pct = 0; }
    else if (!this.api.engine.active) { title = 'Analyse en attente'; sub = 'Lance la lecture pour démarrer l’analyse'; pct = 0; }
    else { title = 'Analyse en cours…'; sub = `Écoute du morceau · ${Math.round(d.progress * 100)}%`; pct = d.progress * 100; }
    return `
      <span class="gc-icon">${pure ? I.wave : I.mic}</span>
      <div class="gc-body">
        <strong>${esc(title)}</strong>
        <small>${esc(sub)}</small>
        <i class="gc-bar"><b style="width:${pct}%"></b></i>
      </div>`;
  }

  updateCard() {
    const c = this.root.querySelector('.genre-card');
    if (c) c.innerHTML = this.cardHtml();
    this.root.querySelector('.brain')?.classList.toggle('thinking', this.api.detector.analyzing);
  }

  render() {
    const m = sound.mode;
    const chip = (key, icon, label) => `<button class="chip${sound.chips[key] ? ' on' : ''}" data-chip="${key}" aria-pressed="${sound.chips[key]}" ${m === 'pure' ? 'disabled' : ''}><span>${I[icon]}</span>${label}</button>`;
    this.root.innerHTML = `
      <header class="ov-head">
        <button class="circle-btn" data-close aria-label="Retour">${I.back}</button>
        <div class="ov-title big"><span>SIMBA Sound Intelligence</span><small>Un son parfaitement adapté<br>à votre musique</small></div>
        <span class="head-spacer"></span>
      </header>

      <div class="brain${this.api.detector.analyzing ? ' thinking' : ''}"><img src="assets/brain.jpg" alt=""></div>

      <div class="mode-tabs" role="tablist">
        <button role="tab" class="${m === 'auto' ? 'on' : ''}" data-mode="auto" aria-selected="${m === 'auto'}">Auto<br>Intelligence</button>
        <button role="tab" class="${m === 'manual' ? 'on' : ''}" data-mode="manual" aria-selected="${m === 'manual'}">Manual<br>Studio</button>
        <button role="tab" class="${m === 'pure' ? 'on' : ''}" data-mode="pure" aria-selected="${m === 'pure'}">Pure<br>Audio</button>
      </div>

      <section class="genre-card">${this.cardHtml()}</section>

      <canvas class="si-viz"></canvas>

      <div class="chips">
        ${chip('bassBoost', 'bolt', 'Bass Boost')}
        ${chip('vocal', 'mic', 'Vocal Clarity')}
        ${chip('dynamic', 'wave', 'Dynamic Control')}
      </div>

      <button class="glow-btn" data-optimize ${m === 'pure' ? 'disabled' : ''}>Optimiser le son</button>
    `;
    const canvas = this.root.querySelector('.si-viz');
    if (!this.viz) {
      this.viz = new Visualizer(canvas, { getSpectrum: () => this.api.engine.spectrum(), isPlaying: this.api.isPlaying, style: 'bars', bars: 30 });
    } else {
      this.viz.c = canvas; this.viz.g = canvas.getContext('2d');
    }
    this.viz.lowPower = this.api.perf();
  }
}

/* ---------- Égaliseur avancé ---------- */

export class EqView {
  /** @param {HTMLElement} root @param {object} api { engine, close, sheet, toast } */
  constructor(root, api) {
    this.root = root;
    this.api = api;
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-close],[data-profile],[data-reset]');
      if (!t) return;
      if ('close' in t.dataset) api.close();
      if ('profile' in t.dataset) this.pickProfile();
      if ('reset' in t.dataset) {
        resetSound(); api.engine.apply(); this.render();
        api.toast('Égaliseur réinitialisé');
      }
    });
    root.addEventListener('change', (e) => {
      const k = e.target.dataset.opt;
      if (!k) return;
      sound[k] = e.target.checked;
      saveSound(); api.engine.apply();
    });
  }

  pickProfile() {
    const items = Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.name, active: sound.profile === id }));
    if (sound.profile === 'custom') items.push({ id: 'custom', label: 'Personnalisé', active: true });
    this.api.sheet({
      title: 'Profil sonore',
      items,
      onPick: (id) => {
        if (id === 'custom') return;
        sound.profile = id;
        sound.bands = [...PRESETS[id].bands];
        sound.mode = 'manual';
        saveSound(); this.api.engine.ensure(); this.api.engine.apply(); this.render();
      },
    });
  }

  show() { this.render(); }
  hide() {}

  render() {
    const name = sound.profile === 'custom' ? 'Personnalisé' : PRESETS[sound.profile]?.name || 'Neutre';
    const knob = (key, label, min, max, fmt) => {
      const v = sound[key];
      const frac = (v - min) / (max - min);
      return `
        <div class="knob-wrap">
          <div class="knob" data-knob="${key}" data-min="${min}" data-max="${max}" style="--a:${frac}" role="slider" tabindex="0"
               aria-label="${label}" aria-valuemin="${min}" aria-valuemax="${max}" aria-valuenow="${v}">
            <svg viewBox="0 0 100 100"><circle class="k-track" cx="50" cy="50" r="42"/><circle class="k-arc" cx="50" cy="50" r="42" pathLength="100"/></svg>
            <span class="k-cap"><i></i></span>
          </div>
          <strong>${label}</strong><small data-kval="${key}">${fmt(v)}</small>
        </div>`;
    };
    const dB = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
    this.root.innerHTML = `
      <header class="ov-head">
        <button class="circle-btn" data-close aria-label="Retour">${I.back}</button>
        <div class="ov-title"><span class="h">Égaliseur Avancé</span></div>
        <span class="head-spacer"></span>
      </header>

      <button class="profile-select" data-profile><span>Profil :</span><strong>${esc(name)}</strong>${I.down}</button>

      <div class="eq-bands">
        ${sound.bands.map((v, i) => `
          <div class="band">
            <div class="band-track" data-band="${i}" role="slider" tabindex="0" aria-label="${FREQ_LABELS[i]} Hz"
                 aria-valuemin="-12" aria-valuemax="12" aria-valuenow="${v}" style="--v:${(v + 12) / 24}">
              <i class="band-fill"></i><i class="band-thumb"></i>
            </div>
            <span>${FREQ_LABELS[i]}</span>
          </div>`).join('')}
      </div>

      <div class="knobs">
        ${knob('bass', 'Basses', -12, 12, dB)}
        ${knob('treble', 'Aigus', -12, 12, dB)}
        ${knob('balance', 'Balance', -1, 1, (v) => v.toFixed(1))}
      </div>

      <section class="card toggles">
        ${[['crossfade', 'Crossfade'], ['replaygain', 'ReplayGain'], ['normalize', 'Normalisation']].map(([k, l]) => `
          <label class="sw-row"><span class="sw-text">${l}</span><input type="checkbox" class="switch" data-opt="${k}" ${sound[k] ? 'checked' : ''}></label>`).join('')}
      </section>

      <button class="pill-btn" data-reset>Réinitialiser</button>
    `;
    this.bindDrags();
  }

  bindDrags() {
    const { engine } = this.api;
    const profileLabel = this.root.querySelector('.profile-select strong');
    // Bandes verticales
    this.root.querySelectorAll('[data-band]').forEach((el) => {
      const i = +el.dataset.band;
      const setFromY = (y) => {
        const r = el.getBoundingClientRect();
        const frac = 1 - Math.min(1, Math.max(0, (y - r.top) / r.height));
        this.setBand(el, i, Math.round((frac * 24 - 12) * 2) / 2);
        profileLabel.textContent = 'Personnalisé';
      };
      drag(el, (e) => setFromY(e.clientY));
      el.addEventListener('dblclick', () => this.setBand(el, i, 0));
      el.addEventListener('keydown', (e) => {
        const d = { ArrowUp: 0.5, ArrowDown: -0.5 }[e.key];
        if (d) { e.preventDefault(); this.setBand(el, i, Math.max(-12, Math.min(12, sound.bands[i] + d))); }
      });
    });
    // Molettes
    this.root.querySelectorAll('[data-knob]').forEach((el) => {
      const key = el.dataset.knob, min = +el.dataset.min, max = +el.dataset.max;
      const step = key === 'balance' ? 0.1 : 0.5;
      let startY, startV;
      drag(el, (e, first) => {
        if (first) { startY = e.clientY; startV = sound[key]; return; }
        const v = startV + ((startY - e.clientY) / 160) * (max - min);
        this.setKnob(el, key, Math.round(Math.max(min, Math.min(max, v)) / step) * step);
      });
      el.addEventListener('dblclick', () => this.setKnob(el, key, 0));
      el.addEventListener('keydown', (e) => {
        const d = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[e.key];
        if (d) { e.preventDefault(); this.setKnob(el, key, Math.max(min, Math.min(max, sound[key] + d))); }
      });
    });
    this.save = () => { saveSound(); engine.apply(); };
  }

  setBand(el, i, v) {
    this.api.engine.ensure();
    sound.bands[i] = v;
    sound.profile = 'custom';
    sound.mode = 'manual';
    el.style.setProperty('--v', (v + 12) / 24);
    el.setAttribute('aria-valuenow', v);
    saveSound(); this.api.engine.apply();
  }

  setKnob(el, key, v) {
    this.api.engine.ensure();
    v = Math.round(v * 10) / 10;
    sound[key] = v;
    const min = +el.dataset.min, max = +el.dataset.max;
    el.style.setProperty('--a', (v - min) / (max - min));
    el.setAttribute('aria-valuenow', v);
    this.root.querySelector(`[data-kval="${key}"]`).textContent = key === 'balance' ? v.toFixed(1) : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
    saveSound(); this.api.engine.apply();
  }
}

/** Glisser au doigt / à la souris. cb(event, isFirst) */
function drag(el, cb) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    cb(e, true);
    if (el.dataset.band) cb(e, false);
    const move = (ev) => cb(ev, false);
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
}
