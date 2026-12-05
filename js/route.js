// SORTIE AUDIO & ÉCOUTEURS SANS FIL — surveillance du routage géré par iOS.
//
// Constats (diagnostic v22) :
//  1. Safari iOS n'envoie `devicechange` qu'aux pages autorisées à utiliser le micro / la caméra :
//     sans permission, brancher ou retirer des AirPods est invisible pour une page web.
//  2. Après un changement de sortie, le moteur Web Audio peut rester « running » sans plus rien
//     produire (son coupé) ou continuer sur l'ancienne sortie : son état ne suffit pas.
//
// Ce module ne demande AUCUNE permission (ni Bluetooth, ni micro) et n'impose aucune sortie :
// il écoute tous les signaux disponibles et vérifie que le moteur produit réellement du son.
//  - `navigator.audioSession` (iOS 16.4+) : changements d'état (interruption, réactivation) ;
//  - `devicechange` quand le système l'envoie ;
//  - état de l'AudioContext (suspended / interrupted) ;
//  - pauses imposées par iOS (écouteur retiré, Bluetooth déconnecté) ;
//  - chien de garde : l'horloge du moteur (ctx.currentTime) doit avancer pendant la lecture.

import { bgLog } from './player.js';

export class AudioRoute {
  /**
   * @param {{ engine, audio, fxEl, isPlaying: () => boolean, onStall: (why: string) => void,
   *           onRecover: () => void, onChange: (why: string) => void }} api
   */
  constructor(api) {
    this.api = api;
    this.events = [];          // derniers signaux (diagnostic)
    this.stalled = false;
    this.lastCtxT = null;
    this.lastWall = 0;
    this.bad = 0;
    this.good = 0;
    this.changes = 0;
    this.graceUntil = 0;

    const as = navigator.audioSession;
    if (as) {
      this.sessionState = as.state;
      try {
        as.addEventListener('statechange', () => {
          this.note(`session audio iOS : ${as.state}`);
          if (as.state === 'active' && this.sessionState === 'interrupted') this.change('fin d’interruption');
          this.sessionState = as.state;
        });
      } catch { /* ancien Safari */ }
    }
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.change('appareil audio branché / retiré'));
    // Pause imposée sur le lecteur audible : souvent un écouteur retiré ou le Bluetooth coupé
    api.audio.addEventListener('external-pause', () => this.change('pause imposée par iOS'));
    setInterval(() => this.watch(), 1000);
  }

  note(msg) {
    this.events.push(`${new Date().toLocaleTimeString('fr-FR')} ${msg}`);
    this.events = this.events.slice(-30);
    bgLog(`🎧 ${msg}`);
  }

  /** Un signal indique que la sortie audio a pu changer. */
  change(why) {
    this.changes++;
    this.note(`changement de sortie probable (${why})`);
    this.bad = 0; this.good = 0;
    this.api.onChange(why);
  }

  /** Ignore le chien de garde un moment (retour dans l'app, relais) : le moteur iOS met du temps à repartir. */
  grace(ms = 3000) { this.graceUntil = performance.now() + ms; this.lastCtxT = null; this.bad = 0; }

  /** Chien de garde : le moteur produit-il encore du son ? */
  watch() {
    const { engine, audio } = this.api;
    const ctx = engine.ctx;
    const now = performance.now();
    // Surveillance au premier plan, en lecture. Après une bascule sur le lecteur natif, on continue
    // d'observer l'horloge du moteur pour revenir sur SIMBA Sound dès qu'il refonctionne.
    if (!ctx || document.hidden || now < this.graceUntil || !this.api.isPlaying() || (!this.stalled && (audio.native || audio.fx.muted))) {
      this.lastCtxT = null;
      return;
    }
    const t = ctx.currentTime;
    if (this.lastCtxT != null) {
      const wall = (now - this.lastWall) / 1000;
      const adv = t - this.lastCtxT;
      // L'horloge du moteur doit avancer à peu près comme l'horloge réelle
      if (wall > 0.5 && adv < wall * 0.3) {
        this.bad++;
        if (this.bad === 2 && !this.stalled) {
          this.stalled = true;
          this.note(`⚠ moteur SIMBA muet (état ${ctx.state}, horloge figée) → lecteur natif`);
          this.api.onStall('horloge figée');
        }
      } else if (this.stalled) {
        this.good++;
        if (this.good >= 3) { this.stalled = false; this.bad = 0; this.note('moteur SIMBA rétabli'); this.api.onRecover(); }
      } else this.bad = 0;
    }
    this.lastCtxT = t;
    this.lastWall = now;
  }

  /** Infos de diagnostic (aucune donnée n'est envoyée). */
  info() {
    const ctx = this.api.engine.ctx;
    const as = navigator.audioSession;
    return {
      session: as ? `${as.type} · ${as.state}` : 'non disponible (iOS < 16.4)',
      ctx: ctx ? `${ctx.state} · ${ctx.sampleRate} Hz${ctx.baseLatency ? ` · latence ${Math.round(ctx.baseLatency * 1000)} ms` : ''}` : 'inactif',
      player: this.api.audio.native ? 'natif iOS' : 'SIMBA Sound',
      airplay: this.api.audio.wireless ? 'oui' : 'non',
      mediaSession: 'mediaSession' in navigator ? 'oui' : 'non',
      changes: this.changes,
      stalled: this.stalled,
    };
  }
}
