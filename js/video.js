// SIMBA DUAL PLAYBACK — vidéo & audio seul, à partir du MÊME fichier, sans conversion.
//
// Principe : le son d'une vidéo est toujours joué par le lecteur audio de SIMBA (DualAudio) qui lit
// le fichier vidéo tel quel (un <audio> sait lire la piste son d'un MP4 / MOV). C'est la source unique :
// position, file d'attente, écran verrouillé, écouteurs Bluetooth, égaliseur, statistiques.
// En mode VIDEO, un élément <video> muet affiche l'image du même fichier (même URL), calé en continu
// sur la position du son. Passer en AUDIO ONLY masque l'image : le son ne s'arrête jamais.
// Aucun fichier n'est créé, extrait ou modifié.

export const VIDEO_RE = /\.(mp4|mov|m4v|webm|3gp|mkv)$/i;
export const isVideoFile = (f) => (f.type || '').startsWith('video/') || VIDEO_RE.test(f.name || '');

/**
 * Examine un fichier vidéo : lisible ? dimensions, durée, miniature (image extraite pour l'affichage,
 * le fichier n'est pas modifié).
 * @returns {Promise<{ ok: boolean, reason?: string, duration?: number, width?: number, height?: number, hasVideo?: boolean, thumb?: Blob|null }>}
 */
export function probeVideo(file) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    let done = false;
    const end = (r) => { if (done) return; done = true; v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); resolve(r); };
    const timer = setTimeout(() => end(meta ? { ...meta, thumb: null } : { ok: false, reason: 'délai dépassé' }), 12000);
    let meta = null;
    v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
    v.onerror = () => { clearTimeout(timer); end({ ok: false, reason: v.error?.code === 4 ? 'format non pris en charge par cet appareil' : 'fichier illisible' }); };
    v.onloadedmetadata = () => {
      meta = { ok: true, duration: Number.isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight, hasVideo: v.videoWidth > 0 };
      if (!meta.hasVideo) { clearTimeout(timer); end({ ...meta, thumb: null }); return; }
      // Image à 10 % (max 8 s) pour la miniature
      const at = Math.min(8, (meta.duration || 10) * 0.1);
      v.onseeked = () => {
        try {
          const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
          const c = document.createElement('canvas');
          c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          c.toBlob((b) => { clearTimeout(timer); end({ ...meta, thumb: b }); }, 'image/jpeg', 0.82);
        } catch { clearTimeout(timer); end({ ...meta, thumb: null }); }
      };
      // iOS ne décode une image qu'après un début de lecture (muette, donc autorisée)
      const p = v.play();
      (p?.then ? p : Promise.resolve()).then(() => { v.pause(); v.currentTime = at; }).catch(() => { v.currentTime = at; });
    };
    v.src = url;
  });
}

/** Libellé de définition : 2160p, 1080p, 720p… */
export function resLabel(w, h) {
  const s = Math.min(w || 0, h || 0);
  if (!s) return '';
  if (s >= 2000) return '4K';
  return `${[1440, 1080, 720, 576, 480, 360, 240].find((x) => s >= x - 20) || s}p`;
}

/**
 * Image vidéo synchronisée sur le lecteur audio (source maîtresse).
 */
export class VideoView {
  /**
   * @param {{ host: HTMLElement, el: HTMLVideoElement, audio, engine, offsetMs: () => number,
   *           onState?: (s: string) => void }} api
   */
  constructor(api) {
    this.api = api;
    this.el = api.el;
    this.el.muted = true;
    this.el.playsInline = true;
    this.el.setAttribute('playsinline', '');
    this.el.disablePictureInPicture = true;
    this.url = null;
    this.active = false;
    this.timer = 0;
    const { audio } = api;
    const relay = () => this.follow();
    for (const ev of ['play', 'pause', 'seeked', 'ratechange', 'handoff']) audio.addEventListener(ev, relay);
    audio.addEventListener('seeking', () => { if (this.active) this.seekTo(this.target()); });
    this.el.addEventListener('loadeddata', () => { this.api.host.classList.add('ready'); this.follow(true); });
    this.el.addEventListener('error', () => this.api.onState?.('error'));
    document.addEventListener('visibilitychange', () => { if (this.active) { if (document.hidden) this.el.pause(); else this.follow(true); } });
  }

  /** Nouveau titre : même URL que le lecteur audio. */
  setSource(url, poster) {
    this.url = url;
    this.el.poster = poster || '';
    this.api.host.classList.remove('ready');
    if (this.active) this.load();
  }

  load() {
    if (!this.url) return;
    if (this.el.getAttribute('src') !== this.url) {
      this.api.host.classList.remove('ready');
      this.el.src = this.url;
      this.el.load();
    }
  }

  /** Mode VIDEO visible : on décode l'image et on la cale sur le son. */
  activate() {
    if (this.active) { this.follow(true); return; }
    this.active = true;
    this.load();
    this.follow(true);
    this.timer = setInterval(() => this.follow(), 250);
  }

  /** AUDIO ONLY ou lecteur fermé : l'image est libérée (batterie, mémoire), le son continue. */
  deactivate() {
    if (!this.active) return;
    this.active = false;
    clearInterval(this.timer);
    this.el.pause();
    this.el.removeAttribute('src');
    this.el.load();
    this.api.host.classList.remove('ready');
  }

  /** Latence entre le lecteur et ce qu'on entend (moteur Web Audio, écouteurs Bluetooth). */
  latency() {
    const { audio, engine } = this.api;
    let l = 0;
    if (!audio.native && engine.active && engine.ctx.state === 'running') l += (engine.ctx.baseLatency || 0) + (engine.ctx.outputLatency || 0);
    return l + (this.api.offsetMs() || 0) / 1000;
  }

  target() { return Math.max(0, this.api.audio.currentTime - this.latency()); }

  seekTo(t) {
    try { if (typeof this.el.fastSeek === 'function' && Math.abs(this.el.currentTime - t) > 2) this.el.fastSeek(t); else this.el.currentTime = t; } catch { /* pas encore prêt */ }
  }

  /** Recalage : saut si l'écart est grand, sinon légère correction de vitesse (invisible). */
  follow(force = false) {
    if (!this.active || document.hidden) return;
    const { audio } = this.api;
    const v = this.el;
    if (v.readyState < 1) return;
    const rate = audio.playbackRate || 1;
    const drift = v.currentTime - this.target();
    if (force || Math.abs(drift) > 0.35) { this.seekTo(this.target() + (audio.paused ? 0 : 0.05)); v.playbackRate = rate; }
    else if (Math.abs(drift) > 0.04 && !audio.paused) v.playbackRate = rate * Math.max(0.94, Math.min(1.06, 1 - drift * 0.6));
    else v.playbackRate = rate;
    if (audio.paused && !v.paused) v.pause();
    if (!audio.paused && v.paused) v.play().catch(() => {});
  }
}
