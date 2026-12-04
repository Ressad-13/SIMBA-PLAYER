// SIMBA SOUND STUDIO — interface du SIMBA MASTERING ENGINE (mesures en direct, profils, modules, A/B).
// Toutes les valeurs affichées viennent des mesures réelles du processeur (ou de l'analyse du fichier) ;
// l'état « traité » n'est affiché que si le signal traverse réellement la chaîne.

import { sound, saveSound, HP_PROFILES } from './audio.js';
import { MASTER_PROFILES, GENRES, TARGETS, MODULES, SIM_MODES, SMART_MODULES, simMode, effProfile, renderMastered, benchmark } from './mastering.js';
import { esc } from './util.js';
import { I } from './icons.js';

const f1 = (v, unit = '') => (v == null || !Number.isFinite(v) || v <= -69.9 ? '—' : `${v > 0 && unit !== ' LUFS' ? '+' : ''}${v.toFixed(1)}${unit}`);

export class SoundStudio {
  /** @param {HTMLElement} root @param {object} api { mastering, engine, audio, current, back, toast, analyzeCurrent, analyzeAll, analyzedCount, getTracks, saveFile } */
  constructor(root, api) {
    this.root = root;
    this.api = api;
    this.raf = 0;
    this.lastMeterAt = 0;
    this.export = null;
    root.addEventListener('click', (e) => this.click(e));
    root.addEventListener('input', (e) => this.input(e, false));
    root.addEventListener('change', (e) => this.input(e, true));
  }

  get S() { return sound.master; }

  open() { this.render(); this.start(); }
  close() { cancelAnimationFrame(this.raf); this.raf = 0; }

  status() {
    const { engine, audio, mastering } = this.api;
    if (!engine.active) return ['off', 'Moteur audio non démarré : lance un titre'];
    if (audio.native) return ['warn', 'Lecteur natif d’iOS (écran verrouillé, AirPlay ou secours) : aucun traitement'];
    if (engine.ctx.state !== 'running') return ['warn', `Moteur audio ${engine.ctx.state}`];
    if (!this.S.on) return ['off', 'Mastering désactivé : son du lecteur sans ce traitement'];
    if (!mastering.ready) return ['warn', mastering.reason];
    if (effProfile() === 'original') return ['off', 'ORIGINAL : source intacte, aucun traitement'];
    if (!audio.paused && Date.now() - this.lastMeterAt > 1500) return ['warn', 'Aucun signal reçu par le processeur'];
    if (mastering.abOn) return ['ab', mastering.meter?.matchCapped ? `A/B : original remonté au maximum sans saturer (${mastering.meter.matchCapped} LU sous le traitement)` : 'A/B : écoute de l’original, au même loudness'];
    return ['ok', 'Signal traité en temps réel par SIMBA MASTERING ENGINE'];
  }

  render() {
    const S = this.S, t = this.api.current(), st = this.api.mastering.state || {};
    const mx = t?.mx;
    const [cls, txt] = this.status();
    const mods = S.mods || {};
    const modState = (k) => (mods[k]?.on == null ? 'auto' : mods[k].on ? 'on' : 'off');
    this.root.innerHTML = `
      <header class="bar-head"><button class="circle-btn" data-back aria-label="Retour">${I.back}</button><h1>SIMBA SOUND STUDIO</h1>
        <label class="ms-power" aria-label="Activer le moteur"><input type="checkbox" class="switch" data-mpower ${S.on ? 'checked' : ''}></label></header>
      <p class="ms-status ${cls}" data-mstatus>${esc(txt)}</p>

      <section class="card ms-ab">
        <div class="ms-now"><small>EN COURS</small><strong>${esc(t?.title || 'Aucun titre')}</strong><span>${esc(t?.artist || '')}</span></div>
        <button class="ab-btn${this.api.mastering.abOn ? ' orig' : ''}" data-ab ${S.on && effProfile() !== 'original' ? '' : 'disabled'}>
          <span class="ab-a">ORIGINAL</span><span class="ab-b">PROCESSED</span><i></i></button>
        <p class="note small">Comparaison au même loudness : l’original est ramené au niveau du son traité (mesure LUFS court terme), pour juger le traitement et non le volume.</p>
      </section>

      <h3 class="sub-title">SIMBA SOUND INTELLIGENCE · mode</h3>
      <div class="gq-modes sim-modes">${Object.entries(SIM_MODES).map(([k, mo]) => `<button role="radio" aria-checked="${simMode() === k}" class="${simMode() === k ? 'on' : ''}" data-msim="${k}">${mo.name}</button>`).join('')}</div>
      <p class="note small gq-modenote">${SIM_MODES[simMode()].sub}</p>
      ${simMode() === 'auto' || simMode() === 'hybrid' ? this.smartPanel(t, st) : ''}
      ${simMode() === 'manual' ? `<h3 class="sub-title">Préréglage de départ (MANUAL)</h3>
      <div class="ms-profiles">${Object.entries(MASTER_PROFILES).filter(([k]) => k !== 'original').map(([k, p]) => `
        <button class="ms-prof${effProfile() === k ? ' on' : ''}" data-mprof="${k}"><b>${p.name}</b><small>${p.sub}</small></button>`).join('')}</div>` : ''}
      ${this.trackProfile(t)}

      <h3 class="sub-title">Mesures en direct</h3>
      <section class="card pad ms-meters">
        <canvas class="ms-canvas" aria-label="Analyseur spectral et courbe de réponse"></canvas>
        <p class="ms-legend"><i class="lg-spec"></i>Spectre (sortie) <i class="lg-curve"></i>Courbe de réponse du mastering</p>
        <table class="ms-table"><tr><th></th><th>Entrée</th><th>Sortie</th></tr>
          <tr><td>Loudness momentané</td><td data-k="in.m"></td><td data-k="out.m"></td></tr>
          <tr><td>Loudness court terme</td><td data-k="in.s"></td><td data-k="out.s"></td></tr>
          <tr><td>Loudness intégré</td><td data-k="in.i"></td><td data-k="out.i"></td></tr>
          <tr><td>True Peak (max)</td><td data-k="in.tpMax"></td><td data-k="out.tpMax"></td></tr>
          <tr><td>Dynamique (PLR)</td><td data-k="in.plr"></td><td data-k="out.plr"></td></tr>
          <tr><td>Corrélation stéréo</td><td data-k="in.corr"></td><td data-k="out.corr"></td></tr>
        </table>
        <div class="kv"><span>Gain de loudness appliqué</span><b data-k="gain"></b></div>
        <div class="kv"><span>LRA (plage de loudness)</span><b data-k="in.lra"></b></div>
        <div class="kv"><span>Latence du traitement</span><b data-k="latency"></b></div>
      </section>

      <h3 class="sub-title">Compression appliquée</h3>
      <section class="card pad ms-gr">${[['mb0', 'Graves'], ['mb1', 'Médiums'], ['mb2', 'Aigus'], ['dyn0', 'EQ dyn. 300 Hz'], ['dyn1', 'EQ dyn. 3,5 kHz'], ['dyn2', 'De-esser'], ['lim', 'Limiteur TP']].map(([k, l]) => `
        <div class="gr-row"><span>${l}</span><i class="gr-bar"><b data-gr="${k}"></b></i><em data-grv="${k}">0,0</em></div>`).join('')}</section>

      <h3 class="sub-title">Analyse du morceau</h3>
      <section class="card pad ms-analysis">
        ${mx?.lufs != null || mx?.bands ? `
          <div class="kv"><span>Source de la mesure</span><b>${esc(mx.src || '')}</b></div>
          <div class="kv"><span>Loudness intégré</span><b>${f1(mx.lufs, ' LUFS')}</b></div>
          <div class="kv"><span>Crête${/22/.test(mx.src) ? ' (22 kHz, non True Peak)' : ''}</span><b>${f1(mx.peak ?? mx.tp, ' dB')}</b></div>
          <div class="kv"><span>Facteur de crête / PLR</span><b>${mx.crest != null ? `${mx.crest} dB` : '—'}</b></div>
          <div class="kv"><span>LRA</span><b>${mx.lra != null ? `${mx.lra} LU` : '—'}</b></div>
          <div class="kv"><span>Corrélation · largeur S/M</span><b>${mx.corr ?? '—'} · ${mx.width ?? '—'}</b></div>
          ${mx.bands ? `<div class="ms-bands">${['Sub', 'Basses', 'Bas-méd.', 'Médiums', 'Présence', 'Air'].map((n, i) => `<div><i style="height:${Math.max(4, (mx.bands[i] + 24) * 3.2)}px"></i><small>${n}</small><em>${mx.bands[i]}</em></div>`).join('')}</div>` : ''}`
          : `<p class="note">${t ? (t.kind === 'video' ? 'Vidéo : mesure en direct pendant la lecture (pas d’analyse préalable).' : 'Pas encore analysé : l’analyse se lance à la lecture, ou ci-dessous.') : 'Aucun titre.'}</p>`}
        ${st.issues?.length ? `<p class="ms-h">Points détectés</p><ul class="ms-list warn">${st.issues.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : mx ? '<p class="ms-h ok">Aucun déséquilibre marqué détecté</p>' : ''}
        ${st.decisions?.length ? `<p class="ms-h">Traitement choisi${S.auto ? ' (adapté au morceau)' : ' (sans correction automatique)'}</p><ul class="ms-list">${st.decisions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        <div class="btn-pair"><button class="outline-btn" data-mact="analyze" ${t && t.kind !== 'video' ? '' : 'disabled'}>Analyser ce titre</button><button class="outline-btn" data-mact="analyze-all">Toute la bibliothèque <small data-mcount>${this.api.analyzedCount()}/${this.api.getTracks().length}</small></button></div>
      </section>

      <h3 class="sub-title">SIMBA AI Sound Intelligence</h3>
      <section class="card pad">
        <button class="glow-btn wide" data-mact="genre">SIMBA GENRE IQ : style détecté et profils d’égalisation</button>
        <label class="sw-row"><span class="sw-text">Corrections automatiques<small>Adapte l’EQ, la dynamique, la largeur et le gain à la mesure du morceau. Désactivé : réglages fixes du profil.</small></span><input type="checkbox" class="switch" data-mauto ${S.auto ? 'checked' : ''}></label>
        <div class="sw-row"><span class="sw-text">Genre<small>${S.genre === 'auto' ? `Auto : ${GENRES[st.genre]?.name || 'Neutre'} (tag du fichier)` : 'Choisi manuellement'}</small></span>
          <select class="sel" data-mgenre><option value="auto"${S.genre === 'auto' ? ' selected' : ''}>Auto (tag)</option>${Object.entries(GENRES).map(([k, g]) => `<option value="${k}"${S.genre === k ? ' selected' : ''}>${g.name}</option>`).join('')}</select></div>
      </section>

      <h3 class="sub-title">SIMBA Loudness Intelligence</h3>
      <section class="card pad">
        <div class="chip-row">${TARGETS.map((x) => `<button class="preset-chip${S.target === x.v ? ' on' : ''}" data-mtarget="${x.v}">${x.name}<small>&nbsp;${x.sub}</small></button>`).join('')}</div>
        <label class="range-row"><span>Plafond True Peak<b data-out>${S.ceiling} dBTP</b></span><input type="range" min="-3" max="-0.1" step="0.1" value="${S.ceiling}" data-mceil></label>
        <label class="sw-row"><span class="sw-text">Préserver la dynamique<small>Limite le gain montant (≤ 1 dB de limitation) et respecte les grandes dynamiques (classique, jazz)</small></span><input type="checkbox" class="switch" data-mpreserve ${S.preserve ? 'checked' : ''}></label>
        <p class="note small">Mesure EBU R128 / ITU-R BS.1770 (pondération K, portes −70 et −10). −23 LUFS est la cible de diffusion broadcast : pour la musique, −16 à −14 LUFS est plus adapté.</p>
      </section>

      ${simMode() === 'manual' ? `<h3 class="sub-title">Chaîne de traitement (MANUAL)</h3>
      <section class="card pad ms-mods">${MODULES.map(([k, label]) => {
        const amt = Math.round((mods[k]?.amt ?? 1) * 100);
        const noAmt = k === 'norm' || k === 'lim' || k === 'hpf';
        return `<div class="ms-mod"><div class="ms-mod-h"><b>${label}</b>
          <div class="seg-mini wide">${[['auto', 'Auto'], ['on', 'On'], ['off', 'Off']].map(([v, l]) => `<button data-mmod="${k}" data-v="${v}" class="${modState(k) === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
          ${noAmt ? '' : `<label class="range-row"><span>Intensité<b data-out>${amt} %</b></span><input type="range" min="0" max="200" step="10" value="${amt}" data-mamt="${k}"></label>`}</div>`;
      }).join('')}</section>` : ''}
      ${simMode() === 'manual' && effProfile() === 'custom' ? `<h3 class="sub-title">CUSTOM : égalisation</h3><section class="card pad">${['Basses 90 Hz', 'Bas-médiums 350 Hz', 'Présence 3,2 kHz', 'Aigus 9 kHz'].map((l, i) => `
        <label class="range-row"><span>${l}<b data-out>${S.custom.eq[i]} dB</b></span><input type="range" min="-6" max="6" step="0.5" value="${S.custom.eq[i]}" data-mceq="${i}"></label>`).join('')}</section>` : ''}

      <h3 class="sub-title">Écouteurs : optimisation</h3>
      <section class="card pad">
        <p class="note small">Courbes génériques par famille d’écouteurs : aucune mesure de ton modèle exact n’est disponible, SIMBA ne prétend pas la connaître.</p>
        <div class="kv"><span>Profil actuel</span><b>${esc(HP_PROFILES[sound.hp.profile]?.name || '—')} · ${Math.round(sound.hp.amount * 100)} %</b></div>
        <div class="chip-row">${(S.hpDevices || []).map((d, i) => `<button class="preset-chip${S.hpActive === i ? ' on' : ''}" data-mdev="${i}">${esc(d.name)}<span data-mdevdel="${i}">×</span></button>`).join('')}</div>
        <div class="btn-pair"><button class="outline-btn" data-mact="dev-save">Enregistrer pour cet appareil…</button><button class="outline-btn${this.hpCompare ? ' on' : ''}" data-mact="hp-compare">${this.hpCompare ? 'Correction coupée' : 'Comparer sans correction'}</button></div>
        <button class="outline-btn wide" data-mact="hp-edit">Modifier la courbe (Studio audio)</button>
      </section>

      <h3 class="sub-title">Performance</h3>
      <section class="card pad">
        <label class="sw-row"><span class="sw-text">Mode léger<small>Compresseur large bande, crête simple (+0,5 dB de marge), sans excitateur, basses ni espace : pour économiser la batterie</small></span><input type="checkbox" class="switch" data-mlight ${S.light ? 'checked' : ''}></label>
        <button class="outline-btn wide" data-mact="bench">Mesurer la charge de calcul</button>
        <p class="note small" data-mbench>${this.bench || 'Traitement sur le thread audio (AudioWorklet), jamais sur l’interface.'}</p>
      </section>

      <h3 class="sub-title">Mastering hors ligne (bêta)</h3>
      <section class="card pad">
        <p class="note small">Distinct du temps réel : analyse du fichier entier à sa fréquence native, rendu réel du traitement choisi, export d’un nouveau fichier WAV. Le fichier original est conservé, rien n’est renommé ni remplacé.</p>
        <div class="sw-row"><span class="sw-text">Format</span><select class="sel" data-mfmt><option value="24">WAV 24 bits</option><option value="16">WAV 16 bits (dither)</option></select></div>
        <div class="sw-row"><span class="sw-text">Fréquence</span><select class="sel" data-mrate><option value="44100">44,1 kHz</option><option value="48000">48 kHz</option></select></div>
        <button class="glow-btn wide" data-mact="export" ${t && t.kind !== 'video' && !this.export ? '' : 'disabled'}>Exporter une version masterisée</button>
        <p class="note small" data-mexport>${this.exportMsg || 'MP3 / AAC : nécessitent un encodeur, prévu dans une version ultérieure.'}</p>
      </section>`;
    this.canvas = this.root.querySelector('.ms-canvas');
    this.tick(true);
  }

  /** AUTO / HYBRID : décisions module par module pour ce morceau, avec la raison mesurée. */
  smartPanel(t, st) {
    const mods = st.modules;
    if (!t) return '';
    if (!mods) return '<section class="card pad"><p class="note">Décisions disponibles dès que le moteur traite ce morceau.</p></section>';
    const hybrid = simMode() === 'hybrid';
    const user = t.sip?.user?.mods || {};
    const kinds = { mesurable: 'mesurable', protection: 'protection', subjectif: 'subjectif' };
    const row = ([k, label, kind]) => {
      const d = mods[k]; if (!d) return '';
      const u = user[k]?.on;
      return `<div class="sm-row${d.on ? ' on' : ''}"><div class="sm-h"><i class="sm-dot"></i><b>${label}</b><em class="sm-kind ${kind}">${kinds[kind]}</em></div>
        <p>${esc(d.why)}</p>
        ${hybrid ? `<div class="seg-mini wide sm-ctl">${[['auto', 'IA'], ['on', 'On'], ['off', 'Off']].map(([v, l]) => `<button data-strk="${k}" data-v="${v}" class="${(u == null ? 'auto' : u ? 'on' : 'off') === v ? 'on' : ''}">${l}</button>`).join('')}<span>pour ce morceau</span></div>` : ''}</div>`;
    };
    const trim = t.sip?.user?.eq || [0, 0, 0, 0];
    return `<h3 class="sub-title">Décisions pour ce morceau</h3>
      <section class="card pad sm-panel">
        <p class="note small"><b>Mesurable</b> : corrige un écart mesuré. <b>Protection</b> : n’agit que si un risque apparaît (crête, phase, sibilance). <b>Subjectif</b> : question de goût, jamais activé en AUTO.</p>
        ${SMART_MODULES.map(row).join('')}
      </section>
      ${hybrid ? `<h3 class="sub-title">Ajustements pour ce morceau</h3><section class="card pad">${['Graves 90 Hz', 'Bas-médiums 350 Hz', 'Présence 3,2 kHz', 'Aigus 9 kHz'].map((l, i) => `
        <label class="range-row"><span>${l}<b data-out>${trim[i] > 0 ? '+' : ''}${trim[i]} dB</b></span><input type="range" min="-4" max="4" step="0.5" value="${trim[i]}" data-strim="${i}"></label>`).join('')}
        <button class="outline-btn wide" data-mact="trk-reset">Revenir aux recommandations pour ce morceau</button></section>` : ''}`;
  }

  /** Profil sonore propre au morceau : sections, empreinte, comparaison original / optimisé. */
  trackProfile(t) {
    if (!t) return '';
    const sec = t.gx?.sections || [], dur = t.gx?.duration || t.duration || 1;
    const sip = t.sip, c = sip?.compare;
    const cur = this.api.mastering.section;
    return `<h3 class="sub-title">Profil sonore du morceau</h3><section class="card pad">
      ${sec.length ? `<div class="sec-bar">${sec.map((x) => `<i class="sec-${x.label}${cur === x ? ' cur' : ''}" style="width:${((x.end - x.start) / dur) * 100}%" title="${x.label}"><span>${x.label}</span></i>`).join('')}</div>
        <p class="note small">Sections estimées d’après l’énergie, la voix, les graves et les aigus. ${this.api.mastering.state?.smart ? `Section en cours : <b>${esc(cur?.label || '—')}</b>${this.api.mastering.sectionAdj && (this.api.mastering.sectionAdj.presence || this.api.mastering.sectionAdj.low) ? ' · protection anti-dureté / graves active' : ' · aucune correction de section nécessaire'}.` : ''} Le volume n’est jamais modifié section par section : la dynamique du morceau est préservée.</p>` : '<p class="note small">Sections : disponibles après l’analyse.</p>'}
      <div class="kv"><span>Empreinte du fichier</span><b class="ua">${esc(sip?.id || '—')}</b></div>
      <div class="kv"><span>Style · confiance</span><b>${sip?.genre ? `${esc(sip.genre.fam)} · ${Math.round(sip.genre.conf * 100)} %` : '—'}</b></div>
      ${t.gx && !t.gx.failed ? `<div class="kv"><span>Frappes (grosse caisse · caisse claire)</span><b>${t.gx.kick} · ${t.gx.snare}</b></div><div class="kv"><span>Indice de sibilance</span><b>${Math.round((t.gx.sib || 0) * 100)} %</b></div>` : ''}
      <p class="gq-h">Original / optimisé (mesuré pendant l’écoute)</p>
      ${c ? `<table class="ms-table"><tr><th></th><th>Original</th><th>Optimisé</th></tr>
        <tr><td>Loudness intégré</td><td>${c.inLufs} LUFS</td><td>${c.outLufs} LUFS</td></tr>
        <tr><td>True Peak</td><td>${c.inTp} dBTP</td><td>${c.outTp} dBTP</td></tr>
        <tr><td>Dynamique (PLR)</td><td>${c.inPlr} dB</td><td>${c.outPlr} dB</td></tr></table>
        <p class="note small">Mesures objectives. Le reste (timbre, clarté) se juge à l’oreille avec le bouton A/B à niveau égal.</p>` : '<p class="note small">Disponible après une écoute complète du morceau.</p>'}
    </section>`;
  }

  start() {
    cancelAnimationFrame(this.raf);
    let last = 0;
    const loop = (ts) => {
      this.raf = requestAnimationFrame(loop);
      if (this.root.hidden) return;
      if (ts - last < 66) return; // ~15 images/s suffisent
      last = ts;
      this.tick();
    };
    this.raf = requestAnimationFrame(loop);
  }

  meter(m) { this.lastMeterAt = Date.now(); this.m = m; }

  tick() {
    const m = this.m, root = this.root;
    const [cls, txt] = this.status();
    const st = root.querySelector('[data-mstatus]');
    if (st && st.textContent !== txt) { st.textContent = txt; st.className = `ms-status ${cls}`; }
    const fresh = m && Date.now() - this.lastMeterAt < 1500;
    const set = (k, v) => { const el = root.querySelector(`[data-k="${k}"]`); if (el) el.textContent = v; };
    for (const side of ['in', 'out']) {
      const x = fresh ? m[side] : null;
      set(`${side}.m`, f1(x?.m, ' LUFS')); set(`${side}.s`, f1(x?.s, ' LUFS')); set(`${side}.i`, f1(x?.i, ' LUFS'));
      set(`${side}.tpMax`, x && x.tpMax > -100 ? `${x.tpMax.toFixed(1)} dBTP` : '—');
      set(`${side}.plr`, x && x.i > -70 && x.tpMax > -100 ? `${(x.tpMax - x.i).toFixed(1)} dB` : '—');
      set(`${side}.corr`, x ? x.corr.toFixed(2) : '—');
    }
    set('in.lra', fresh && m.in.lra ? `${m.in.lra.toFixed(1)} LU` : '—');
    set('gain', !fresh ? '—' : m.off || m.ab ? 'non appliqué' : `${m.gain > 0 ? '+' : ''}${m.gain.toFixed(1)} dB`);
    set('latency', fresh ? `${(m.latency * 1000).toFixed(1)} ms` : '—');
    const gr = fresh ? { mb0: m.gr.mb[0], mb1: m.gr.mb[1], mb2: m.gr.mb[2], dyn0: -m.gr.dyn[0], dyn1: -m.gr.dyn[1], dyn2: -m.gr.dyn[2], lim: m.gr.limMax ?? m.gr.lim } : {};
    this.hold = this.hold || {};
    root.querySelectorAll('[data-gr]').forEach((b) => {
      // Maintien de crête (~1 s) pour que les réductions brèves restent lisibles
      const k = b.dataset.gr, now = Math.min(0, (fresh && !m.off && !m.ab ? gr[k] : 0) || 0);
      const v = this.hold[k] = Math.min(now, (this.hold[k] || 0) * 0.85);
      b.style.width = `${Math.min(100, (-v / 12) * 100)}%`;
      const e = root.querySelector(`[data-grv="${b.dataset.gr}"]`); if (e) e.textContent = `${v.toFixed(1).replace('.', ',')} dB`;
    });
    this.draw();
  }

  draw() {
    const c = this.canvas; if (!c) return;
    const { engine, mastering } = this.api;
    const dpr = Math.min(devicePixelRatio || 1, 2), r = c.getBoundingClientRect();
    if (!r.width) return;
    if (c.width !== Math.round(r.width * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const g = c.getContext('2d'), w = c.width, h = c.height;
    g.clearRect(0, 0, w, h);
    const fx = (f) => Math.log(f / 20) / Math.log(1000) * w; // 20 Hz – 20 kHz
    g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = dpr; g.fillStyle = 'rgba(200,205,240,.5)'; g.font = `${9 * dpr}px system-ui`;
    for (const [f, l] of [[50, '50'], [100, '100'], [500, '500'], [1000, '1k'], [5000, '5k'], [10000, '10k']]) { const x = fx(f); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(l, x + 2 * dpr, h - 3 * dpr); }
    // Spectre réel (analyseur du moteur, en sortie)
    const spec = engine.active ? engine.spectrum() : null;
    if (spec) {
      const ny = engine.ctx.sampleRate / 2;
      const grad = g.createLinearGradient(0, h, 0, 0);
      grad.addColorStop(0, 'rgba(60,110,255,.05)'); grad.addColorStop(1, 'rgba(60,200,255,.55)');
      g.fillStyle = grad; g.beginPath(); g.moveTo(0, h);
      for (let x = 0; x <= w; x += 2 * dpr) {
        const f = 20 * Math.pow(1000, x / w), i = Math.min(spec.length - 1, Math.round((f / ny) * spec.length));
        g.lineTo(x, h - (spec[i] / 255) * h * 0.9);
      }
      g.lineTo(w, h); g.fill();
    }
    // Courbe de réponse du mastering (filtres réels)
    const N = 120, freqs = Array.from({ length: N }, (_, i) => 20 * Math.pow(1000, i / (N - 1)));
    const resp = mastering.response(freqs);
    g.strokeStyle = 'rgba(255,255,255,.18)'; g.setLineDash([4 * dpr, 4 * dpr]); g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke(); g.setLineDash([]);
    if (resp && this.S.on) {
      g.strokeStyle = '#ffd36b'; g.lineWidth = 2 * dpr; g.beginPath();
      resp.forEach((v, i) => { const x = (i / (N - 1)) * w, y = h / 2 - (Math.max(-12, Math.min(12, v)) / 12) * (h * 0.42); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.stroke();
    }
  }

  async click(e) {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset, S = this.S, a = this.api;
    if ('back' in d) { a.back(); return; }
    if ('ab' in d) { a.mastering.ab(!a.mastering.abOn); this.render(); a.onChange(); return; }
    if (d.mprof) { S.profile = d.mprof; a.mastering.ab(false); this.commit(); return; }
    if (d.msim) { S.sim = d.msim; a.mastering.ab(false); this.commit(); return; }
    if (d.strk) {
      const t = a.current(); if (!t) return;
      t.sip = t.sip || {}; t.sip.user = t.sip.user || {}; t.sip.user.mods = t.sip.user.mods || {};
      if (d.v === 'auto') delete t.sip.user.mods[d.strk]; else t.sip.user.mods[d.strk] = { on: d.v === 'on' };
      a.saveSip(t); this.commit(); return;
    }
    if (d.mtarget !== undefined) { S.target = d.mtarget === 'null' ? null : Number(d.mtarget); this.commit(); return; }
    if (d.mmod) { S.mods[d.mmod] = { ...S.mods[d.mmod], on: d.v === 'auto' ? null : d.v === 'on' }; this.commit(); return; }
    if (d.mdev !== undefined) {
      if (e.target.dataset.mdevdel !== undefined) { S.hpDevices.splice(+e.target.dataset.mdevdel, 1); if (S.hpActive >= S.hpDevices.length) S.hpActive = null; this.commit(); return; }
      const dev = S.hpDevices[+d.mdev]; if (!dev) return;
      Object.assign(sound.hp, { profile: dev.profile, amount: dev.amount }); S.hpActive = +d.mdev; this.hpCompare = false; this.commit(); a.toast(`Profil « ${dev.name} »`); return;
    }
    switch (d.mact) {
      case 'analyze': a.analyzeCurrent(); a.toast('Analyse en cours…'); break;
      case 'genre': a.openGenre(); break;
      case 'trk-reset': { const t = a.current(); if (t?.sip) { t.sip.user = {}; a.saveSip(t); this.commit(); } break; }
      case 'analyze-all': a.analyzeAll(); a.toast('Analyse de la bibliothèque lancée'); break;
      case 'dev-save': {
        const name = prompt('Nom de l’appareil (ex. AirPods Pro de Sam)')?.trim(); if (!name) break;
        S.hpDevices.push({ name, profile: sound.hp.profile, amount: sound.hp.amount }); S.hpActive = S.hpDevices.length - 1; this.commit(); break;
      }
      case 'hp-compare': {
        this.hpCompare = !this.hpCompare;
        if (this.hpCompare) { this.hpSaved = sound.hp.amount; sound.hp.amount = 0; } else sound.hp.amount = this.hpSaved ?? 1;
        a.engine.apply(); this.render(); break;
      }
      case 'hp-edit': a.openStudioPanel('audio'); break;
      case 'bench': {
        b.disabled = true; b.textContent = 'Mesure…';
        try {
          const full = await benchmark(false), light = await benchmark(true);
          this.bench = `Traitement complet : ${full.speed.toFixed(0)}× plus rapide que le temps réel (≈ ${(100 / full.speed).toFixed(1)} % d’un cœur) · mode léger : ${light.speed.toFixed(0)}× (≈ ${(100 / light.speed).toFixed(1)} %). Mesuré sur cet appareil.`;
        } catch (err) { this.bench = `Mesure impossible : ${err.message}`; }
        this.render(); break;
      }
      case 'export': {
        const t = a.current(); if (!t) break;
        this.export = true;
        const setMsg = (m) => { this.exportMsg = m; const el = this.root.querySelector('[data-mexport]'); if (el) el.textContent = m; };
        try {
          const res = await renderMastered(t, { gp: a.mastering.state?.gp || null, rate: Number(this.root.querySelector('[data-mrate]').value), bits: Number(this.root.querySelector('[data-mfmt]').value), onStep: setMsg });
          await a.saveFile(`${(t.name || t.title).replace(/\.[^.]+$/, '')} (SIMBA Master).wav`, res.wav, 'audio/wav');
          setMsg(`Terminé : ${f1(res.before.lufs, ' LUFS')} / ${f1(res.before.tp, ' dBTP')} → ${f1(res.after.lufs, ' LUFS')} / ${f1(res.after.tp, ' dBTP')} · rendu ${res.speed.toFixed(1)}× temps réel. Original conservé.`);
        } catch (err) { setMsg(`Échec : ${err.message}`); }
        this.export = null; this.render(); break;
      }
      default: break;
    }
  }

  input(e, commit) {
    const el = e.target, d = el.dataset, S = this.S;
    const out = el.closest('.range-row')?.querySelector('[data-out]');
    if (d.mpower !== undefined) { S.on = el.checked; this.api.mastering.ab(false); this.commit(); return; }
    if (d.mauto !== undefined) { S.auto = el.checked; this.commit(); return; }
    if (d.mpreserve !== undefined) { S.preserve = el.checked; this.commit(); return; }
    if (d.mlight !== undefined) { S.light = el.checked; this.commit(); return; }
    if (d.mgenre !== undefined && commit) { S.genre = el.value; this.commit(); return; }
    if (d.mceil !== undefined) { S.ceiling = Number(el.value); if (out) out.textContent = `${S.ceiling} dBTP`; if (commit) this.commit(false); return; }
    if (d.mamt) { const v = Number(el.value); if (out) out.textContent = `${v} %`; S.mods[d.mamt] = { ...S.mods[d.mamt], amt: v / 100 }; if (commit) this.commit(false); return; }
    if (d.strim !== undefined) {
      const t = this.api.current(); if (!t) return;
      const v = Number(el.value); if (out) out.textContent = `${v > 0 ? '+' : ''}${v} dB`;
      t.sip = t.sip || {}; t.sip.user = t.sip.user || {}; t.sip.user.eq = t.sip.user.eq || [0, 0, 0, 0]; t.sip.user.eq[+d.strim] = v;
      this.api.mastering.update(); if (commit) this.api.saveSip(t); return;
    }
    if (d.mceq !== undefined) { const v = Number(el.value); if (out) out.textContent = `${v} dB`; S.custom.eq[+d.mceq] = v; if (commit) this.commit(false); }
  }

  commit(rerender = true) {
    saveSound();
    this.api.engine.apply();
    this.api.mastering.update();
    this.api.onChange();
    if (rerender) { const y = this.root.scrollTop; this.render(); this.root.scrollTop = y; }
  }

  refresh() { if (!this.root.hidden) { const y = this.root.scrollTop; this.render(); this.root.scrollTop = y; } }
}
