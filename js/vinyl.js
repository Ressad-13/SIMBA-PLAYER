// 3D VINYL EXPERIENCE — platine en CSS 3D, synchronisée avec la lecture réelle :
// le disque tourne à 33⅓ tours/min × vitesse de lecture uniquement quand la musique joue,
// le bras suit la progression du morceau, la pochette sert d'étiquette.
// Glisser le disque fait avancer / reculer dans le morceau ; toucher le centre = lecture / pause.

export class VinylView {
  /** @param {HTMLElement} root @param {{ audio, loop, togglePlay: () => void, artFor: () => string, features }} api */
  constructor(root, api) {
    this.root = root;
    this.api = api;
    this.angle = 0;
    this.unsub = null;
    this.draw = this.draw.bind(this);
    root.innerHTML = `
      <div class="vy-deck">
        <div class="vy-platter">
          <div class="vy-disc" role="slider" aria-label="Disque : glisser pour avancer ou reculer" tabindex="0">
            <div class="vy-grooves"></div>
            <div class="vy-label"><img alt=""><span class="vy-hole"></span></div>
            <div class="vy-shine"></div>
          </div>
        </div>
        <div class="vy-arm"><i class="vy-pivot"></i><i class="vy-rod"></i><i class="vy-head"></i></div>
        <span class="vy-rpm">33⅓</span>
      </div>`;
    this.disc = root.querySelector('.vy-disc');
    this.arm = root.querySelector('.vy-arm');
    this.img = root.querySelector('.vy-label img');
    this.bindScratch();
  }

  show() { this.img.src = this.api.artFor(); if (!this.unsub) this.unsub = this.api.loop.add(this.draw); }
  hide() { this.unsub?.(); this.unsub = null; }
  setArt(url) { if (this.img.getAttribute('src') !== url) this.img.src = url; }

  draw(t, dt) {
    const { audio } = this.api;
    if (!audio.paused && !this.scratching) this.angle = (this.angle + dt * (100 / 3 / 60) * 360 * (audio.playbackRate || 1)) % 360;
    this.disc.style.transform = `rotate(${this.angle}deg)`;
    const p = audio.duration ? audio.currentTime / audio.duration : 0;
    // Bras : repos (−28°) puis du bord (0°) vers le centre (24°) selon la progression
    const armDeg = audio.paused && !audio.currentTime ? -28 : p * 24;
    this.arm.style.transform = `rotate(${armDeg}deg)`;
    const fx = this.api.features?.update(t, dt);
    this.root.style.setProperty('--vy-glow', fx ? (0.25 + fx.energy * 0.75).toFixed(2) : 0.3);
  }

  bindScratch() {
    const d = this.disc;
    let last = null, moved = 0;
    const angleAt = (e) => {
      const r = d.getBoundingClientRect();
      return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI;
    };
    d.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      d.setPointerCapture(e.pointerId);
      last = angleAt(e); moved = 0; this.scratching = true;
    });
    d.addEventListener('pointermove', (e) => {
      if (last == null) return;
      const a = angleAt(e);
      let da = a - last;
      if (da > 180) da -= 360; if (da < -180) da += 360;
      last = a; moved += Math.abs(da);
      this.angle += da;
      // Un tour de disque = 1,8 s de musique (33⅓ tr/min)
      const { audio } = this.api;
      if (audio.duration) audio.currentTime = Math.max(0, Math.min(audio.duration - 0.2, audio.currentTime + (da / 360) * 1.8));
    });
    const up = () => {
      if (last != null && moved < 6) this.api.togglePlay(); // simple toucher : lecture / pause
      last = null; this.scratching = false;
    };
    d.addEventListener('pointerup', up);
    d.addEventListener('pointercancel', () => { last = null; this.scratching = false; });
  }
}
