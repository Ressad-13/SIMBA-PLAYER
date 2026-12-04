// SMART CROSSFADE — vrai fondu enchaîné : les deux titres jouent en même temps pendant le fondu.
// Le titre suivant passe par un 2e élément <audio> branché sur le MÊME moteur (Engine.attachSecond),
// donc il profite de l'égaliseur, des effets et de l'analyse. Préchargement quelques secondes avant.
// Au premier plan uniquement : écran verrouillé, c'est le lecteur natif d'iOS qui joue (sans fondu).

import { sound } from './audio.js';
import { bgLog } from './player.js';

export class SmartCrossfade {
  /**
   * @param {object} api {
   *   engine, audio (DualAudio), fxEl (élément principal),
   *   peekNext: () => track|null, canRun: () => boolean,
   *   urlFor: (track) => string }
   */
  constructor(api) {
    this.api = api;
    this.el = new Audio();
    this.el.preload = 'auto';
    this.el.playsInline = true;
    this.el.setAttribute('playsinline', '');
    this.state = 'idle';     // idle | preloaded | fading | handoff
    this.track = null;
    this.url = null;
    this.ready = false;
    this.failed = false;     // iOS a refusé la lecture du 2e lecteur : l'app garde le fondu simple
    this.unlocked = false;
  }

  /**
   * iOS n'autorise la lecture d'un élément audio qu'après un geste de l'utilisateur.
   * Appelé pendant un toucher (bouton lecture) : on « déverrouille » le 2e lecteur avec un silence.
   */
  unlock() {
    if (this.unlocked || this.state !== 'idle') return;
    this.unlocked = true;
    try {
      this.el.src = silentWav();
      const p = this.el.play();
      p?.then(() => { if (this.state === 'idle') this.el.pause(); }).catch(() => { this.unlocked = false; });
    } catch { this.unlocked = false; }
  }

  /** À appeler une fois le moteur créé. */
  attach() {
    const { engine } = this.api;
    if (!engine.active) return false;
    engine.attachSecond(this.el);
    this.ready = !!engine.secondSrc;
    return this.ready;
  }

  get busy() { return this.state === 'fading' || this.state === 'handoff'; }

  reset() {
    const { engine } = this.api;
    if (this.state !== 'idle') bgLog('crossfade annulé');
    this.el.pause();
    if (this.url) { URL.revokeObjectURL(this.url); this.url = null; }
    this.el.removeAttribute('src');
    this.state = 'idle';
    this.track = null;
    if (engine.active && engine.secondGain) {
      const now = engine.ctx.currentTime;
      for (const g of [engine.mainGain.gain, engine.secondGain.gain]) g.cancelScheduledValues(now);
      engine.mainGain.gain.setValueAtTime(1, now);
      engine.secondGain.gain.setValueAtTime(0, now);
    }
  }

  /** Appelé à chaque timeupdate du lecteur principal. */
  tick() {
    const { audio, engine } = this.api;
    if (this.state === 'handoff') return; // le lecteur principal reprend le titre suivant
    if (!sound.crossfade || !this.ready || !this.api.canRun()) {
      if (this.state !== 'idle' && !this.busy) this.reset();
      return;
    }
    const dur = audio.duration, t = audio.currentTime;
    const xf = Math.max(1, Math.min(12, sound.xfDur || 6));
    if (!Number.isFinite(dur) || dur < xf * 2 + 4 || audio.paused) return;
    const left = dur - t;
    // Retour en arrière pendant le fondu (l'utilisateur a déplacé la position) : on annule
    if (this.busy && left > xf + 1.5) { this.reset(); return; }
    // Préchargement ~8 s avant le début du fondu
    if (this.state === 'idle' && left <= xf + 8) {
      const next = this.api.peekNext();
      if (!next) return;
      this.track = next;
      this.url = this.api.urlFor(next);
      this.el.src = this.url;
      this.el.load();
      this.state = 'preloaded';
      bgLog(`crossfade : « ${next.title} » préchargé`);
    }
    // Début du fondu : courbe à puissance constante (pas de creux de volume au milieu)
    if (this.state === 'preloaded' && left <= xf) {
      if (this.api.peekNext()?.id !== this.track?.id) { this.reset(); return; }
      this.state = 'fading';
      this.el.currentTime = 0;
      this.el.playbackRate = audio.playbackRate;
      this.el.play().catch((e) => { bgLog(`crossfade impossible : ${e.name}`); this.failed = true; this.reset(); });
      const now = engine.ctx.currentTime, n = 64;
      const out = new Float32Array(n), inn = new Float32Array(n);
      for (let i = 0; i < n; i++) { const x = i / (n - 1); out[i] = Math.cos(x * Math.PI / 2); inn[i] = Math.sin(x * Math.PI / 2); }
      engine.mainGain.gain.cancelScheduledValues(now);
      engine.secondGain.gain.cancelScheduledValues(now);
      engine.mainGain.gain.setValueCurveAtTime(out, now, Math.max(0.5, left));
      engine.secondGain.gain.setValueCurveAtTime(inn, now, Math.max(0.5, left));
      bgLog(`crossfade : fondu de ${left.toFixed(1)} s vers « ${this.track.title} »`);
    }
  }

  /**
   * Le titre principal est terminé et l'app charge `id` dans le lecteur principal.
   * Si c'est le titre déjà en fondu, on le reprend à la position du lecteur secondaire,
   * puis on bascule les gains une fois le lecteur principal prêt : aucune coupure.
   * @returns {number|null} position de reprise, ou null si pas de fondu en cours
   */
  handoff(id) {
    if (this.state !== 'fading' || this.track?.id !== id) { if (this.state !== 'idle') this.reset(); return null; }
    this.state = 'handoff';
    return this.el.currentTime;
  }

  /** Le lecteur principal joue le nouveau titre au bon endroit : on libère le lecteur secondaire. */
  complete() {
    const { engine } = this.api;
    if (!this.busy) return;
    const now = engine.ctx.currentTime;
    engine.mainGain.gain.cancelScheduledValues(now);
    engine.secondGain.gain.cancelScheduledValues(now);
    engine.mainGain.gain.setValueAtTime(engine.mainGain.gain.value, now);
    engine.mainGain.gain.linearRampToValueAtTime(1, now + 0.06);
    engine.secondGain.gain.setValueAtTime(engine.secondGain.gain.value, now);
    engine.secondGain.gain.linearRampToValueAtTime(0, now + 0.06);
    const el = this.el, url = this.url;
    setTimeout(() => { el.pause(); if (url) URL.revokeObjectURL(url); }, 120);
    this.url = null;
    this.state = 'idle';
    this.track = null;
    bgLog('crossfade terminé');
  }

  pause() { if (this.busy) this.el.pause(); }
  resume() { if (this.busy) this.el.play().catch(() => {}); }
}

let silent = null;
/** Fichier WAV silencieux de 0,1 s (déverrouillage iOS). */
function silentWav() {
  if (silent) return silent;
  const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, str) => [...str].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  silent = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  return silent;
}
