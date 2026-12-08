// Lecture fiable en arrière-plan sur iPhone.
//
// Sur iOS, un <audio> branché sur Web Audio (égaliseur, visualiseur) devient muet quand l'écran
// se verrouille : iOS suspend l'AudioContext. Un <audio> « natif », lui, continue de jouer.
//
// Stratégie « miroir » : deux éléments jouent en même temps, synchronisés.
//   - `fx`  : branché sur le moteur SIMBA, audible au premier plan ;
//   - `nat` : jamais branché, joue en silencieux (muted) au premier plan.
// Au verrouillage, on rend simplement le son à `nat` (aucun play() à lancer en arrière-plan,
// donc rien qu'iOS puisse refuser) et on coupe `fx`. Au retour, on fait l'inverse.

const FORWARD = ['timeupdate', 'loadedmetadata', 'durationchange', 'play', 'pause', 'ended', 'error', 'ratechange', 'seeking', 'seeked'];
const DRIFT = 0.3; // écart toléré entre les deux lecteurs (s)
const MIRROR_DRIFT = 0.12; // le lecteur natif (muet) est gardé très près du lecteur SIMBA : aucun recalage à la sortie
const HANDOFF_SEEK = 1.0;  // à la sortie, on ne recale le natif que s'il est vraiment loin (un recalage = ~1 s de silence sur iPhone)
const LOG_KEY = 'simba:bglog';

export function bgLog(msg) {
  try {
    const log = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
    log.push(`${new Date().toLocaleTimeString('fr-FR')} ${msg}`);
    localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-60)));
  } catch { /* ignore */ }
}
export function readBgLog() {
  try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch { return []; }
}

/**
 * Positionne un lecteur à `t` une fois son fichier chargé, et attend la fin du déplacement
 * (sinon iOS ignore la demande, ou considère le titre terminé et repart de 0:00).
 */
function seekWhenReady(el, t, timeout = 1500) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    setTimeout(finish, timeout);
    const go = () => {
      if (Math.abs(el.currentTime - t) < 0.05) { finish(); return; }
      el.addEventListener('seeked', finish, { once: true });
      try { el.currentTime = t; } catch { finish(); }
    };
    if (el.readyState >= 1) go(); else el.addEventListener('loadedmetadata', go, { once: true });
  });
}

export class DualAudio extends EventTarget {
  constructor(fx, nat) {
    super();
    this.fx = fx;
    this.nat = nat;
    this.el = fx;            // lecteur audible / de référence
    this.wireless = false;
    this.useMirror = () => true; // faux si le moteur SIMBA n'est pas actif (un seul lecteur suffit)
    this.wantsNative = () => false;
    this.onSwitch = null;      // (versNatif, phase) : 'avant' le transfert du son, 'après'
    this.switchTok = 0;
    this.lastResync = 0;
    nat.muted = true;

    for (const el of [fx, nat]) {
      el.playsInline = true;
      el.setAttribute('playsinline', '');
      for (const type of FORWARD) {
        el.addEventListener(type, () => {
          if (el !== this.el) return;
          if (type === 'ended' && this.falseEnd(el)) return;
          this.dispatchEvent(new Event(type));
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
    // Garde le lecteur silencieux calé sur le lecteur audible
    fx.addEventListener('timeupdate', () => this.keepInSync());
    nat.addEventListener('timeupdate', () => this.keepInSync());
    this.lastPos = 0;
    for (const el of [fx, nat]) el.addEventListener('timeupdate', () => { if (el === this.el && !el.seeking && el.currentTime > 0) this.lastPos = el.currentTime; });
    for (const el of [fx, nat]) el.addEventListener('emptied', () => { if (el === this.el) this.lastPos = 0; });
    // Si iOS met en pause le lecteur audible (interruption), on le note pour le diagnostic
    this.lastPauseCall = 0;
        for (const [el, name] of [[fx, 'SIMBA'], [nat, 'natif']]) {
      const at = () => `${Math.floor(el.currentTime / 60)}:${String(Math.floor(el.currentTime % 60)).padStart(2, '0')}`;
      const role = () => (el === this.el ? 'audible' : 'muet');
      el.addEventListener('pause', () => {
        if (el.ended) return;
        const ours = Date.now() - this.lastPauseCall < 800;
        bgLog(`${ours ? '⏸ pause (toi)' : '⚠ PAUSE IMPOSÉE'} ${name} ${role()} à ${at()}${document.hidden ? ' · masquée' : ''}`);
        // Pause imposée par iOS sur le lecteur audible (écouteur retiré, Bluetooth déconnecté, appel…) :
        // on met aussi l'autre lecteur en pause, sinon il continuerait seul (en silence ou sur le haut-parleur).
        if (!ours && el === this.el && !this.other.paused) {
          this.lastPauseCall = Date.now();
          this.other.pause();
        }
        if (!ours && el === this.el) this.dispatchEvent(new Event('external-pause'));
      });
      el.addEventListener('playing', () => bgLog(`▶ lecture ${name} ${role()} à ${at()}${document.hidden ? ' · masquée' : ''}`));
      el.addEventListener('ended', () => bgLog(`fin du titre ${name} ${role()}${document.hidden ? ' · masquée' : ''}`));
      el.addEventListener('stalled', () => { if (document.hidden) bgLog(`⚠ chargement bloqué ${name} · masquée`); });
      el.addEventListener('error', () => { if (el.getAttribute('src')) bgLog(`erreur ${name} : ${el.error?.code}`); });
    }
  }

  /**
   * iOS signale parfois une « fin du titre » à tort pendant un relais (lecteur rechargé ou mal calé) :
   * l'app relançait alors le morceau à 0:00 ou passait au suivant. Une fin loin de la vraie durée est ignorée,
   * et le lecteur reprend à la bonne position.
   */
  falseEnd(el) {
    const o = el === this.fx ? this.nat : this.fx;
    const dur = Math.max(el.duration || 0, o.getAttribute('src') === el.getAttribute('src') ? (o.duration || 0) : 0);
    const pos = Math.max(this.lastPos || 0, el.currentTime || 0);
    if (!dur || !Number.isFinite(dur) || dur - pos < 2.5) return false;
    bgLog(`⚠ fin du titre signalée à tort à ${pos.toFixed(1)} s sur ${dur.toFixed(1)} s → ignorée, reprise`);
    seekWhenReady(el, pos).then(() => { if (el === this.el && el.paused) el.play()?.catch?.(() => {}); });
    return true;
  }

  get other() { return this.el === this.fx ? this.nat : this.fx; }
  get native() { return this.el === this.nat; }

  /* ---------- Interface d'un élément audio ---------- */

  get src() { return this.el.src; }
  set src(v) {
    this.lastPos = 0; // nouveau titre : la position de référence repart de zéro (et seulement dans ce cas)
    this.fx.src = v;
    if (this.useMirror() || this.el === this.nat) this.nat.src = v;
  }
  get currentTime() { return this.el.currentTime; }
  set currentTime(v) {
    this.lastPos = Number(v) || 0; // déplacement demandé (y compris un retour volontaire à 0:00)
    this.el.currentTime = v;
    if (this.other.getAttribute('src')) { try { this.other.currentTime = v; } catch { /* ignore */ } }
  }
  /**
   * Position fiable du titre en cours. Pendant un relais ou une coupure iOS, le lecteur peut afficher 0
   * (fichier rechargé, lecteur vidé) alors que le titre n'a jamais été remis au début : on garde alors la
   * dernière position connue. Sert à l'enregistrement de la reprise.
   */
  get position() {
    const c = this.el.currentTime || 0;
    return c > 0.5 || !(this.lastPos > 0.5) ? c : this.lastPos;
  }
  get duration() { return this.el.duration; }
  // Pendant le démarrage du lecteur natif (relais en arrière-plan), la lecture est en cours même si iOS
  // n'a pas encore confirmé : sinon l'app croit à une pause (état « pause » enregistré, mise à jour forcée…).
  get paused() { return this.el.paused && !this.starting; }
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
  webkitShowPlaybackTargetPicker() { this.el.webkitShowPlaybackTargetPicker(); }

  /** Les deux lecteurs démarrent dans le même geste : iOS les autorise tous les deux. */
  play() {
    const main = this.el.play();
    const o = this.other;
    const src = this.el.getAttribute('src');
    if ((this.useMirror() || this.el === this.nat) && src) {
      if (o.getAttribute('src') !== src) o.src = src;
      o.muted = true;
      // Démarrage immédiat (dans le geste, pour qu'iOS l'autorise), puis calage une fois chargé
      o.play()?.catch?.((e) => bgLog(`miroir refusé : ${e.name}`));
      seekWhenReady(o, this.el.currentTime);
    }
    return main;
  }

  /**
   * Sortie de l'app : iOS gèle la page très vite. Tout se fait donc tout de suite, sans aucune attente :
   * position recalée, son rendu au lecteur natif, lecture relancée si besoin. (Avant : jusqu'à 1 s d'attente
   * du recalage → page gelée entre-temps → coupure, puis reprise à une mauvaise position, souvent 0:00.)
   */
  handoffToNativeNow(from) {
    ++this.switchTok;
    const nat = this.nat, src = from.getAttribute('src');
    const playing = !!src && !from.paused && !from.ended;
    const t = from.currentTime || this.lastPos || 0;
    // Le lecteur natif n'a pas ce titre chargé (miroir absent ou vidé par iOS) : le charger maintenant le ferait
    // démarrer à 0:00 avant tout recalage (la page est gelée juste après) : pas de relais dans ce cas.
    if (src && (nat.getAttribute('src') !== src || nat.readyState < 2)) {
      bgLog(`relais → natif impossible : lecteur natif pas prêt (état ${nat.readyState}) → pause à ${t.toFixed(1)} s`);
      // Le moteur SIMBA va être suspendu par iOS : le titre défilerait sans son. On le met en pause à sa position ;
      // le bouton Lecture de l'écran verrouillé le relancera ensuite sur le lecteur natif (voir prepareNative).
      if (playing) this.pause();
      return;
    }
    this.el = nat;
    const gap = src ? nat.currentTime - t : 0;
    let seek = false;
    if (src && nat.getAttribute('src') === src && (nat.ended || (nat.paused && nat.currentTime < 0.5 && t > 1) || Math.abs(gap) > HANDOFF_SEEK)) {
      try { nat.currentTime = t; seek = true; } catch { /* ignore */ }
    }
    nat.playbackRate = from.playbackRate;
    // Le son SIMBA n'est pas coupé net : il s'efface dans le moteur (programmé côté audio, même si iOS gèle la page)
    // pendant que le lecteur natif prend le relais → pas de trou le temps qu'iOS démarre la sortie du lecteur natif.
    this.onSwitch?.(true, 'avant');
    nat.muted = false;
    setTimeout(() => { if (this.el === nat) from.muted = true; }, 1100);
    const t0 = performance.now(), p0 = nat.currentTime;
    bgLog(`relais → natif à ${t.toFixed(2)} s · écart ${Math.round(gap * 1000)} ms · ${seek ? 'recalage' : 'sans recalage'}${nat.paused ? ' · relance' : ''}`);
    setTimeout(() => { if (this.el === nat && playing) { const dt = (performance.now() - t0) / 1000, adv = nat.currentTime - p0; bgLog(`natif : ${adv.toFixed(2)} s joués en ${dt.toFixed(2)} s${adv < dt - 0.4 ? ' ⚠ blocage' : ''}`); } }, 2000);
    if (playing && nat.paused) {
      this.starting = true;
      const p = nat.play();
      p?.then?.(() => bgLog(`relais → natif (démarré à ${t.toFixed(1)} s)`)).catch?.((e) => {
        bgLog(`relais → natif refusé : ${e.name} → reste sur SIMBA`);
        if (this.el !== nat) return;
        this.el = from; from.muted = false; nat.muted = true;
        this.onSwitch?.(false, 'après');
      }).finally?.(() => { this.starting = false; });
      if (!p) this.starting = false;
    }
    this.onSwitch?.(true, 'après');
    // État annoncé d'après l'intention (le lecteur natif peut mettre un instant à confirmer qu'il joue)
    this.dispatchEvent(new Event(playing || !this.el.paused ? 'play' : 'pause'));
    this.dispatchEvent(new Event('timeupdate'));
    this.dispatchEvent(new Event('handoff'));
  }

  pause() { this.lastPauseCall = Date.now(); this.fx.pause(); this.nat.pause(); }

  /**
   * App masquée (écran verrouillé, autre app) et lecture demandée par une commande système : le son doit sortir
   * du lecteur natif, le moteur SIMBA étant suspendu par iOS. Appelé dans le geste de la commande, avant play().
   * Le lecteur natif est calé sur la position actuelle avant de jouer : jamais de départ à 0:00.
   */
  async prepareNative() {
    if (this.el === this.nat) return;
    const from = this.el, nat = this.nat, src = from.getAttribute('src');
    if (!src) return;
    const t = from.currentTime || this.lastPos || 0;
    ++this.switchTok;
    if (nat.getAttribute('src') !== src) nat.src = src;
    await seekWhenReady(nat, t, 1500);
    nat.playbackRate = from.playbackRate;
    this.el = nat;
    this.onSwitch?.(true, 'avant');
    nat.muted = false; from.muted = true;
    this.onSwitch?.(true, 'après');
    bgLog(`commande système : son rendu au lecteur natif à ${t.toFixed(1)} s`);
    this.dispatchEvent(new Event('handoff'));
  }

  keepInSync() {
    const a = this.el, b = this.other;
    if (a.paused || this.resyncing || !b.getAttribute('src')) return;
    if (b.getAttribute('src') !== a.getAttribute('src')) return;
    if (b !== this.nat && !this.useMirror()) return;
    // App masquée : le lecteur SIMBA (muet) est figé par iOS avec son moteur ; le recaler en boucle ne sert à rien
    // et fait travailler le téléphone pendant la lecture. Il sera recalé une seule fois au retour.
    if (b === this.fx && document.hidden) return;
    const off = Math.abs(a.currentTime - b.currentTime) > (b === this.nat && b.muted ? MIRROR_DRIFT : DRIFT);
    if (!off && !b.paused && !b.ended) return;
    if (Date.now() - this.lastResync < 1500) return;   // au plus un recalage toutes les 1,5 s
    this.lastResync = Date.now();
    // Lecteur silencieux décalé, arrêté ou « terminé » à tort : on le recale et on le relance
    this.resyncing = true;
    seekWhenReady(b, a.currentTime).then(() => {
      if (!a.paused && b.paused) b.play()?.catch?.(() => {});
      this.resyncing = false;
    });
  }

  /* ---------- Relais ---------- */

  sync() {
    return this.switchTo(this.wantsNative() || this.wireless ? this.nat : this.fx);
  }

  async switchTo(target) {
    const from = this.el;
    if (target === from) return;
    if (target === this.nat && document.hidden) { this.handoffToNativeNow(from); return; }
    const tok = ++this.switchTok;
    const src = from.getAttribute('src');
    const playing = !!src && !from.paused && !from.ended;
    const t = from.currentTime;
    this.el = target;
    const toNat = target === this.nat;

    if (src && target.getAttribute('src') !== src) target.src = src;
    if (src && (target.ended || Math.abs(target.currentTime - t) > DRIFT)) await seekWhenReady(target, from.currentTime, 1000);
    // Un relais plus récent a été demandé pendant l'attente (ex. sortie puis retour rapide) : il a la priorité
    if (tok !== this.switchTok) return;
    target.playbackRate = from.playbackRate;

    // Rendre le son au nouveau lecteur, couper l'ancien (le moteur SIMBA est coupé avant : jamais de son doublé)
    this.onSwitch?.(toNat, 'avant');
    target.muted = false;
    from.muted = true;

    if (playing && target.paused) {
      try { await target.play(); bgLog(`relais → ${target === this.nat ? 'natif' : 'SIMBA'} (démarré)`); } catch (e) {
        bgLog(`relais → ${target === this.nat ? 'natif' : 'SIMBA'} refusé : ${e.name}`);
        // On retombe sur l'ancien lecteur plutôt que de couper la musique
        this.el = from; from.muted = false;
        this.onSwitch?.(from === this.nat, 'après');
        return;
      }
    } else if (playing) {
      bgLog(`relais → ${target === this.nat ? 'natif' : 'SIMBA'} (son rendu)`);
    }
    if (target === this.fx) { this.fx.muted = false; this.nat.muted = true; }
    if (!this.useMirror() && from === this.nat && target === this.fx) from.pause();

    this.onSwitch?.(this.el === this.nat, 'après');
    this.dispatchEvent(new Event(this.el.paused ? 'pause' : 'play'));
    this.dispatchEvent(new Event('timeupdate'));
    this.dispatchEvent(new Event('handoff'));
  }
}

/** iOS 17+ : déclare une session « lecture » (arrière-plan, ignore le bouton silencieux). */
export function claimPlaybackSession() {
  try {
    if (navigator.audioSession) { navigator.audioSession.type = 'playback'; return true; }
  } catch { /* non pris en charge */ }
  return false;
}
