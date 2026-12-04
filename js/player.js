// Lecture fiable en arrière-plan sur iPhone.
//
// Sur iOS, un <audio> branché sur Web Audio (égaliseur, visualiseur) devient muet quand l'écran
// se verrouille ou que l'app passe en arrière-plan : iOS suspend l'AudioContext. Un <audio>
// « natif », lui, continue de jouer. Cette classe utilise donc deux éléments :
//   - `fx`  : branché sur le moteur SIMBA (premier plan, égaliseur et effets) ;
//   - `nat` : jamais branché, prend le relais en arrière-plan et pendant AirPlay.
// Elle se comporte comme un seul élément audio pour le reste de l'application.

const FORWARD = ['timeupdate', 'loadedmetadata', 'durationchange', 'play', 'pause', 'ended', 'error', 'ratechange', 'seeking', 'seeked'];
// Petit WAV silencieux pour « déverrouiller » l'élément natif lors d'un geste de l'utilisateur
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';

export class DualAudio extends EventTarget {
  constructor(fx, nat) {
    super();
    this.fx = fx;
    this.nat = nat;
    this.el = fx;
    this.unlocked = false;
    this.wireless = false;
    this.switching = false;
    this.wantsNative = () => false;

    for (const el of [fx, nat]) {
      el.playsInline = true;
      for (const type of FORWARD) {
        el.addEventListener(type, () => {
          if (el === this.el && !(this.switching && (type === 'pause' || type === 'play'))) this.dispatchEvent(new Event(type));
        });
      }
      el.addEventListener('webkitplaybacktargetavailabilitychanged', (e) => {
        const ev = new Event('webkitplaybacktargetavailabilitychanged');
        ev.availability = e.availability;
        this.dispatchEvent(ev);
      });
      el.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', () => {
        this.wireless = !!el.webkitCurrentPlaybackTargetIsWireless;
        this.sync();
      });
    }
  }

  /* ---------- Interface d'un élément audio ---------- */

  get src() { return this.el.src; }
  set src(v) { this.el.src = v; }
  get currentTime() { return this.el.currentTime; }
  set currentTime(v) { this.el.currentTime = v; }
  get duration() { return this.el.duration; }
  get paused() { return this.el.paused; }
  get ended() { return this.el.ended; }
  get error() { return this.el.error; }
  get readyState() { return this.el.readyState; }
  get playbackRate() { return this.el.playbackRate; }
  set playbackRate(v) { this.fx.playbackRate = v; this.nat.playbackRate = v; }
  set preservesPitch(v) { for (const el of [this.fx, this.nat]) { el.preservesPitch = v; el.webkitPreservesPitch = v; } }
  set webkitPreservesPitch(v) { this.preservesPitch = v; }
  getAttribute(n) { return this.el.getAttribute(n); }
  removeAttribute(n) { this.fx.removeAttribute(n); this.nat.removeAttribute(n); }
  load() { this.fx.load(); this.nat.load(); }
  pause() { this.el.pause(); }
  play() {
    this.unlock();
    return this.el.play();
  }
  webkitShowPlaybackTargetPicker() { this.el.webkitShowPlaybackTargetPicker(); }

  /** Vrai si la lecture passe actuellement par le lecteur natif (sans effets). */
  get native() { return this.el === this.nat; }

  /* ---------- Relais entre les deux lecteurs ---------- */

  /**
   * iOS n'autorise un élément audio à démarrer sans geste que s'il a déjà joué une fois
   * pendant un geste : on joue un silence sur le lecteur natif au premier appui sur Lecture.
   */
  unlock() {
    if (this.unlocked || this.el === this.nat) return;
    const n = this.nat;
    n.muted = true;
    n.src = SILENCE;
    const p = n.play();
    const done = () => {
      if (this.el !== n) { n.pause(); n.removeAttribute('src'); n.load(); }
      n.muted = false;
    };
    if (p?.then) p.then(() => { this.unlocked = true; done(); }).catch(done); else done();
  }

  /** Choisit le bon lecteur selon la situation (arrière-plan, AirPlay…). */
  sync() {
    return this.switchTo(this.wantsNative() || this.wireless ? this.nat : this.fx);
  }

  async switchTo(target) {
    const from = this.el;
    if (target === from || this.switching) return;
    const src = from.getAttribute('src');
    if (!src || src === SILENCE) { this.el = target; return; }
    const playing = !from.paused && !from.ended;
    const t = from.currentTime;
    this.switching = true;
    this.el = target;
    if (target.getAttribute('src') !== src) target.src = src;
    target.playbackRate = from.playbackRate;
    const seek = () => { try { target.currentTime = t; } catch { /* ignore */ } };
    if (target.readyState >= 1) seek(); else { seek(); target.addEventListener('loadedmetadata', seek, { once: true }); }
    if (playing) {
      try {
        await target.play();
        from.pause();
      } catch (e) {
        // Le relais a échoué : on garde l'ancien lecteur
        console.warn('Relais audio impossible', e);
        this.el = from;
        target.pause();
      }
    } else {
      from.pause();
    }
    this.switching = false;
    this.dispatchEvent(new Event(this.el.paused ? 'pause' : 'play'));
    this.dispatchEvent(new Event('timeupdate'));
    this.dispatchEvent(new Event('handoff'));
  }
}

/** iOS 17+ : déclare une session « lecture » (arrière-plan, ignore le bouton silencieux). */
export function claimPlaybackSession() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  } catch { /* non pris en charge */ }
}
