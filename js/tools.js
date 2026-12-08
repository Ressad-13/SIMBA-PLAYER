// SIMBA STUDIO — panneaux des fonctionnalités avancées (écran empilé, ouvert depuis Paramètres).
// Chaque panneau est relié aux vraies fonctions de l'app (moteur audio, bibliothèque, réglages).

import { sound, saveSound, HP_PROFILES } from './audio.js';
import { autoGainFor, suggestNext, transitionAdvice, djOrder } from './dj.js';
import { adoptStoredStats } from './stats.js';
import { findDuplicates, buildBackup, restoreBackup, checkIntegrity, toM3U, parseM3U, playlistsToJSON, playlistsFromJSON, formatSupport, saveFile, pickText } from './library.js';
import { VOICE_HELP } from './voice.js';
import { esc, fmtTime } from './util.js';
import { I } from './icons.js';

export const STUDIO_PANELS = {
  master: { icon: 'soundStudio', title: 'SIMBA Sound Studio', sub: 'Tout le son : AUTO, style, écouteurs, effets' },
  genre: { icon: 'genreIQ', title: 'SIMBA Genre IQ (avancé)', sub: '123 profils d’égalisation, éditeur, Sound DNA' },
  audio: { icon: 'faders', title: 'Studio audio (avancé)', sub: 'Crossfade, volume, EQ paramétrique, spatial' },
  dj: { icon: 'dj', title: 'SIMBA DJ Engine', sub: 'BPM, tempo, transitions, mode DJ' },
  gestures: { icon: 'mic', title: 'Gestes & commande vocale', sub: 'Gestes personnalisables, voix' },
  sleep: { icon: 'moon', title: 'Sommeil & réveil', sub: 'Minuteur, réveil musical' },
  library: { icon: 'folder', title: 'Bibliothèque', sub: 'Doublons, vérification, sauvegarde, import' },
  downloads: { icon: 'download', title: 'Téléchargements', sub: 'Fichiers audio depuis une URL directe' },
  cloud: { icon: 'cloud', title: 'Cloud & playlists', sub: 'Synchronisation, M3U, JSON' },
  theme: { icon: 'palette', title: 'Theme Studio', sub: 'Couleurs, fonds, thèmes enregistrés' },
  mini: { icon: 'note', title: 'Mini lecteur', sub: 'Personnaliser le mini lecteur' },
  formats: { icon: 'info', title: 'Formats audio', sub: 'Ce que cet appareil sait lire' },
};

const sw = (attr, on, label, hint = '') => `
  <label class="sw-row"><span class="sw-text">${label}${hint ? `<small>${hint}</small>` : ''}</span>
  <input type="checkbox" class="switch" ${attr} ${on ? 'checked' : ''}></label>`;
const range = (attr, value, min, max, step, label, unit = '') => `
  <label class="range-row"><span>${label}${unit === null ? '' : `<b data-out>${value}${unit}</b>`}</span>
  <input type="range" min="${min}" max="${max}" step="${step}" value="${value}" ${attr} data-unit="${unit}"></label>`;
const seg = (attr, value, opts) => `<div class="seg-mini wide">${opts.map(([k, l]) => `<button ${attr}="${k}" class="${value === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;

export class ToolsView {
  constructor(root, api) {
    this.root = root;
    this.api = api;
    this.panel = null;
    this.dupGroups = null;
    this.integrity = null;
    root.addEventListener('click', (e) => this.click(e));
    root.addEventListener('input', (e) => this.input(e, false));
    root.addEventListener('change', (e) => this.input(e, true));
    root.addEventListener('submit', (e) => {
      if (!e.target.matches('[data-dl-form]')) return;
      e.preventDefault();
      const inp = e.target.querySelector('[data-dl-url]');
      try { this.api.downloads.add(inp.value); inp.value = ''; this.render(); } catch (err) { this.api.toast(err.message); }
    });
  }

  open(panel) { this.panel = panel; this.render(); }

  head(title) {
    return `<header class="bar-head"><button class="circle-btn" data-back aria-label="Retour">${I.back}</button><h1>${esc(title)}</h1><span class="head-spacer"></span></header>`;
  }

  render() {
    const p = this.panel;
    const def = STUDIO_PANELS[p];
    if (!def) return;
    this.root.innerHTML = this.head(def.title) + `<div class="st-panel">${this[`p_${p}`]()}</div>`;
    if (p === 'audio') this.drawResponse();
  }

  /* ======================= Studio audio ======================= */

  p_audio() {
    const { engine } = this.api;
    const t = this.api.current();
    const prmTypes = [['peaking', 'Cloche'], ['lowshelf', 'Graves'], ['highshelf', 'Aigus']];
    const caps = engine.active ? engine.ctx : null;
    return `
      ${!engine.active ? '<p class="st-warn">Le traitement audio démarre à la première lecture. Lance un titre pour entendre les réglages (Traitement audio SIMBA doit être activé dans Son &amp; Audio).</p>' : ''}
      <h3 class="sub-title">Smart Crossfade</h3>
      <section class="card pad">
        ${sw('data-snd="crossfade"', sound.crossfade, 'Fondu enchaîné', 'Les deux titres se superposent pendant le fondu ; le suivant est préchargé')}
        ${range('data-snd-num="xfDur"', sound.xfDur, 1, 12, 1, 'Durée du fondu', ' s')}
      </section>

      <h3 class="sub-title">Volume Intelligence</h3>
      <section class="card pad">
        ${sw('data-snd="autoGain"', sound.autoGain, 'Gain automatique', 'Ramène chaque titre au même niveau d’après l’analyse du son (si le fichier n’a pas de ReplayGain)')}
        ${sw('data-snd="replaygain"', sound.replaygain, 'ReplayGain des fichiers', 'Utilise le gain inscrit dans les tags quand il existe')}
        ${sw('data-snd="limiter"', sound.limiter, 'Anti-saturation', 'Limiteur en sortie : évite les pics et la distorsion')}
        <div class="kv"><span>Titre en cours</span><b>${t ? (Number.isFinite(t.loudness) ? `${t.loudness} dB · gain ${autoGainFor(t) > 0 ? '+' : ''}${autoGainFor(t)} dB` : 'non analysé') : '—'}</b></div>
        <div class="kv"><span>Bibliothèque analysée</span><b data-an-count>${this.api.analyzedCount()} / ${this.api.getTracks().length}</b></div>
        <button class="outline-btn wide" data-act="analyze-all">Analyser la bibliothèque</button>
      </section>

      <h3 class="sub-title">Égaliseur paramétrique</h3>
      <section class="card pad">
        ${sw('data-snd="paramOn"', sound.paramOn, 'Activer', 'S’ajoute à l’égaliseur 9 bandes (courbe réelle calculée par le moteur)')}
        <canvas class="pe-graph" aria-label="Courbe de réponse"></canvas>
        ${sound.param.map((b, i) => `
          <div class="pe-band">
            <div class="pe-head"><b>Filtre ${i + 1}</b>${seg(`data-ptype="${i}" data-v`, b.type, prmTypes)}<input type="checkbox" class="switch sm" data-pon="${i}" ${b.on ? 'checked' : ''} aria-label="Filtre ${i + 1}"></div>
            ${range(`data-pf="${i}"`, Math.round(Math.log10(b.f) * 100) / 100, 1.3, 4.3, 0.01, `Fréquence <em>${b.f < 1000 ? `${Math.round(b.f)} Hz` : `${(b.f / 1000).toFixed(1)} kHz`}</em>`, null)}
            ${range(`data-pg="${i}"`, b.g, -12, 12, 0.5, 'Gain', ' dB')}
            ${b.type === 'peaking' ? range(`data-pq="${i}"`, b.q, 0.3, 8, 0.1, 'Largeur (Q)', '') : ''}
          </div>`).join('')}
        <div class="btn-pair">
          <button class="outline-btn" data-act="param-save">Enregistrer…</button>
          <button class="outline-btn" data-act="param-reset">Remettre à zéro</button>
        </div>
        ${sound.paramPresets.length ? `<div class="chip-row">${sound.paramPresets.map((p) => `<button class="preset-chip" data-ppreset="${p.id}">${esc(p.name)}<span data-pdel="${p.id}">×</span></button>`).join('')}</div>` : ''}
      </section>

      <h3 class="sub-title">Headphone Intelligence</h3>
      <section class="card pad">
        <div class="hp-grid">${Object.entries(HP_PROFILES).map(([k, v]) => `<button class="hp-chip${sound.hp.profile === k ? ' on' : ''}" data-hp="${k}">${esc(v.name)}</button>`).join('')}</div>
        ${range('data-hp-amount', Math.round(sound.hp.amount * 100), 0, 100, 5, 'Intensité de la correction', '%')}
        <p class="note small">Courbes génériques par famille d’écouteurs (non mesurées sur ton modèle). Une page web ne peut pas identifier le modèle connecté : choisis-le ici.</p>
        <div class="kv"><span>Sortie AirPlay</span><b>${this.api.audio.wireless ? 'oui' : 'non détectée'}</b></div>
        <div class="kv"><span>Fréquence du moteur</span><b>${caps ? `${caps.sampleRate} Hz` : '—'}</b></div>
        <div class="kv"><span>Latence de sortie</span><b>${caps && (caps.outputLatency || caps.baseLatency) ? `${Math.round((caps.outputLatency || caps.baseLatency) * 1000)} ms` : 'non communiquée'}</b></div>
        <div class="kv"><span>Canaux disponibles</span><b>${caps ? caps.destination.maxChannelCount : '—'}</b></div>
      </section>

      <h3 class="sub-title">Spatial Audio SIMBA</h3>
      <section class="card pad">
        ${sw('data-sp="on"', sound.spatial.on, 'Spatialisation', 'Élargissement stéréo, crossfeed casque et salle virtuelle — traitement réel du son')}
        ${range('data-sp-num="width"', sound.spatial.width, 0.5, 2, 0.05, 'Largeur stéréo', '×')}
        ${range('data-sp-num="crossfeed"', sound.spatial.crossfeed, 0, 1, 0.05, 'Crossfeed (casque)', '')}
        ${range('data-sp-num="room"', sound.spatial.room, 0, 1, 0.05, 'Salle virtuelle', '')}
        <p class="note small">Ce n’est ni Dolby Atmos ni le son spatial personnalisé d’Apple (suivi de la tête) : ces technologies ne sont pas accessibles depuis une application web. Elles nécessiteront la future version native.</p>
      </section>`;
  }

  drawResponse() {
    const c = this.root.querySelector('.pe-graph');
    const { engine } = this.api;
    if (!c) return;
    const dpr = Math.min(devicePixelRatio || 1, 2), r = c.getBoundingClientRect();
    c.width = r.width * dpr; c.height = r.height * dpr;
    const g = c.getContext('2d'), w = c.width, h = c.height;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = dpr;
    for (const db of [-12, -6, 0, 6, 12]) { const y = h / 2 - (db / 15) * (h / 2); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    if (!engine.active) {
      g.fillStyle = 'rgba(200,205,240,.6)'; g.font = `${12 * dpr}px system-ui`; g.textAlign = 'center';
      g.fillText('Courbe disponible après la première lecture', w / 2, h / 2 - 8 * dpr);
      return;
    }
    const N = 160, freqs = Array.from({ length: N }, (_, i) => 20 * 1000 ** (i / (N - 1)));
    const db = engine.response(engine.param, freqs);
    const grad = g.createLinearGradient(0, 0, w, 0);
    const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    grad.addColorStop(0, css('--violet')); grad.addColorStop(0.5, css('--blue')); grad.addColorStop(1, css('--cyan'));
    g.strokeStyle = grad; g.lineWidth = 2.5 * dpr;
    g.beginPath();
    db.forEach((v, i) => { const x = (i / (N - 1)) * w, y = h / 2 - (Math.max(-15, Math.min(15, v)) / 15) * (h / 2); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke();
    g.fillStyle = 'rgba(200,205,240,.55)'; g.font = `${10 * dpr}px system-ui`;
    [['20', 0.01], ['100', 0.235], ['1k', 0.57], ['10k', 0.9]].forEach(([l, x]) => g.fillText(l, x * w, h - 4 * dpr));
  }

  /* ======================= DJ Engine ======================= */

  p_dj() {
    const t = this.api.current();
    const tracks = this.api.getTracks();
    const exclude = new Set(this.api.getQueueUpcoming());
    const sugg = t ? suggestNext(t, tracks, exclude, 8) : [];
    const nextT = this.api.peekNext();
    const adv = t && nextT ? transitionAdvice(t, nextT) : null;
    return `
      <section class="card dj-now">
        ${t ? `<img src="${this.api.artFor(t.id)}" alt=""><div><small>EN COURS</small><strong>${esc(t.title)}</strong><span>${esc(t.artist)}</span></div>
        <div class="dj-bpm"><b>${t.bpm ?? '—'}</b><small>BPM</small></div>` : '<p class="muted-line">Lance un titre pour utiliser le DJ Engine.</p>'}
      </section>
      ${t && !t.analyzedAt ? '<button class="glow-btn" data-act="analyze-current">Analyser ce titre</button>' : ''}
      ${t?.bpm ? `<p class="note small">Tempo estimé par analyse du signal (confiance ${t.bpmConfidence ?? 0} %). Niveau : ${t.loudness} dB.</p>` : ''}
      ${adv ? `<h3 class="sub-title">Prochaine transition</h3><section class="card pad dj-adv ${adv.tone}"><b>${esc(nextT.title)}</b><span>${esc(adv.label)}</span>
        <button class="outline-btn small" data-act="apply-fade" data-fade="${adv.fade}">Régler le fondu sur ${adv.fade} s</button></section>` : ''}
      <h3 class="sub-title">Enchaînements suggérés</h3>
      <div class="list-card">${sugg.length ? sugg.map(({ t: s, gap }) => `
        <div class="g-row"><img class="g-img" src="${this.api.artFor(s.id)}" alt="">
          <span class="g-text"><strong>${esc(s.title)}</strong><small>${esc(s.artist)}${s.bpm ? ` · ${s.bpm} BPM${gap != null ? ` · écart ${gap.toFixed(0)} %` : ''}` : ' · non analysé'}</small></span>
          <button class="mini-add" data-qadd="${s.id}" aria-label="Ajouter à la suite">${I.plus}</button></div>`).join('') : '<p class="muted-line">Aucune suggestion pour l’instant.</p>'}</div>
      <section class="card pad">
        <div class="kv"><span>Titres analysés</span><b data-an-count>${this.api.analyzedCount()} / ${tracks.length}</b></div>
        <div class="btn-pair">
          <button class="outline-btn" data-act="analyze-all">Analyser tout</button>
          <button class="outline-btn" data-act="dj-mix" ${t ? '' : 'disabled'}>Mode DJ</button>
        </div>
        <p class="note small">Le mode DJ ordonne la file par proximité de tempo à partir du titre en cours, avec Smart Crossfade. La synchronisation des temps forts (beatmatching) et le mixage à deux platines sont préparés pour une version ultérieure.</p>
      </section>`;
  }

  /* ======================= Gestes & voix ======================= */

  p_gestures() {
    const g = this.api.prefs.gestures;
    const acts = [['playpause', 'Lecture/Pause'], ['favorite', 'Favori'], ['lyrics', 'Paroles'], ['queue', 'File'], ['vinyl', 'Vinyle'], ['none', 'Rien']];
    const row = (key, label) => `<div class="g-conf"><span>${label}</span><div class="chip-row">${acts.map(([k, l]) => `<button class="preset-chip${g[key] === k ? ' on' : ''}" data-gest="${key}" data-gv="${k}">${l}</button>`).join('')}</div></div>`;
    return `
      <h3 class="sub-title">Gestes sur la pochette (Lecture en cours)</h3>
      <section class="card pad">
        ${sw('data-gswipe', g.swipeTrack, 'Glisser gauche / droite', 'Titre suivant / précédent')}
        ${row('doubleTap', 'Double toucher')}
        ${row('longPress', 'Appui long')}
        ${row('swipeUp', 'Glisser vers le haut')}
      </section>
      <h3 class="sub-title">SIMBA Voice Control</h3>
      <section class="card pad">
        <p class="note">${this.api.voice.supported ? 'Touche le micro dans Lecture en cours (menu ⋮) ou ici, puis parle.' : '<b>Reconnaissance vocale indisponible ici.</b> Sur iPhone, active Siri et la dictée (Réglages › Siri). Sinon, utilise la recherche de la Bibliothèque.'}</p>
        <button class="glow-btn" data-act="voice">${I.mic} Essayer la commande vocale</button>
        <div class="voice-help">${VOICE_HELP.map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`).join('')}</div>
        <p class="note small">Avec des AirPods ou un casque Bluetooth, iOS les passe en « mode appel » le temps de l’écoute (son plus faible, en mono) ; le son normal revient juste après. Le micro n’est ouvert que pendant l’écoute, après ton autorisation. La transcription est faite par le système (Siri) : selon l’appareil, elle peut nécessiter Internet.</p>
      </section>`;
  }

  /* ======================= Sommeil & réveil ======================= */

  p_sleep() {
    const w = this.api.prefs.wake;
    const pls = this.api.getPlaylists();
    return `
      <h3 class="sub-title">Minuteur de sommeil</h3>
      <section class="card pad">
        <div class="kv"><span>État</span><b>${esc(this.api.np.sleepLabel() || 'désactivé')}</b></div>
        <div class="chip-row">${[['15', '15 min'], ['30', '30 min'], ['45', '45 min'], ['60', '1 h'], ['90', '1 h 30'], ['end', 'Fin du titre'], ['off', 'Arrêter']].map(([k, l]) => `<button class="preset-chip" data-sleep="${k}">${l}</button>`).join('')}</div>
        <p class="note small">Fondu de 5 s puis pause. Fonctionne aussi écran verrouillé tant que la musique joue.</p>
      </section>
      <h3 class="sub-title">Réveil musical</h3>
      <section class="card pad">
        ${sw('data-wake-on', w.on, 'Activer le réveil')}
        <label class="range-row"><span>Heure</span><input type="time" class="time-in" value="${w.time}" data-wake-time></label>
        <div class="sw-row"><span class="sw-text">Musique</span>
          <select class="sel" data-wake-src>
            <option value="mix" ${w.src === 'mix' ? 'selected' : ''}>SIMBA MIX</option>
            <option value="fav" ${w.src === 'fav' ? 'selected' : ''}>Favoris</option>
            ${pls.map((p) => `<option value="${p.id}" ${w.src === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select></div>
        <p class="st-warn">Limite iOS : une application web ne peut pas se réveiller seule. Le réveil ne sonne que si SIMBA est <b>ouverte, au premier plan, écran allumé</b> (par ex. téléphone en charge). Pour un réveil fiable, utilise l’app Horloge ; un vrai réveil SIMBA nécessitera la version native.</p>
      </section>`;
  }

  /* ======================= Bibliothèque ======================= */

  p_library() {
    const dirOk = 'webkitdirectory' in document.createElement('input') && !/iPhone|iPad|iPod/.test(navigator.userAgent);
    const d = this.dupGroups, it = this.integrity;
    return `
      <h3 class="sub-title">Importation intelligente</h3>
      <section class="card pad">
        ${sw('data-pref="importSkipDup"', this.api.prefs.importSkipDup, 'Ignorer les doublons à l’import', 'Même nom de fichier et même taille qu’un titre existant')}
        ${sw('data-pref="autoAnalyze"', this.api.prefs.autoAnalyze, 'Analyser après l’import', 'BPM et niveau sonore (DJ Engine, Volume Intelligence)')}
        <div class="btn-pair"><button class="outline-btn" data-act="import">＋ Importer…</button>${dirOk ? '<button class="outline-btn" data-act="import-dir">＋ Dossier</button>' : '<button class="outline-btn" data-act="import-lrc">＋ Paroles .lrc</button>'}</div>
      </section>

      <h3 class="sub-title">Duplicate Detector</h3>
      <section class="card pad">
        <button class="outline-btn wide" data-act="dups">Rechercher les doublons</button>
        ${d ? (d.length ? d.map((g, gi) => `
          <div class="dup-group"><p class="dup-why ${g.level}">${esc(g.reason)} · ${g.level === 'certain' ? 'certain' : 'probable'}</p>
          ${g.tracks.map((t) => `<label class="dup-row"><input type="checkbox" data-dup="${t.id}" ${gi >= 0 && t !== g.tracks[0] && g.level === 'certain' ? 'checked' : ''}>
            <span><strong>${esc(t.title)}</strong><small>${esc(t.artist)} · ${fmtTime(t.duration)} · ${(t.blob?.size / 1e6).toFixed(1)} Mo · ${esc(t.name || '')}</small></span></label>`).join('')}</div>`).join('')
          + '<button class="danger-btn" data-act="dup-delete">Supprimer la sélection…</button><p class="note small">Rien n’est supprimé sans ta confirmation. Les cases cochées par défaut sont les copies exactes.</p>'
          : '<p class="note">Aucun doublon trouvé.</p>') : ''}
      </section>

      <h3 class="sub-title">Pochettes originales</h3>
      <section class="card pad">
        <p class="note small">${this.api.getTracks().filter((t) => !t.art && t.kind !== 'video').length} titre(s) sans pochette. La recherche (catalogue d’Apple, artiste et titre seulement) n’applique une pochette que si l’artiste ET le titre correspondent exactement ; pour les autres, choisis toi-même : menu « … » d’un titre › Trouver la pochette originale.</p>
        <button class="outline-btn wide" data-act="covers" ${this.coverRun ? 'disabled' : ''}>${this.coverRun ? 'Recherche en cours…' : 'Trouver les pochettes manquantes'}</button>
        ${this.coverRun ? '<button class="outline-btn wide" data-act="covers-stop">Arrêter</button>' : ''}
        <p class="note small" data-cover-msg>${this.coverMsg || ''}</p>
      </section>

      <h3 class="sub-title">Metadata Studio & vérification</h3>
      <section class="card pad">
        <button class="outline-btn wide" data-act="integrity">Vérifier la bibliothèque</button>
        ${it ? `
          <div class="kv"><span>Fichiers illisibles</span><b>${it.broken.length}</b></div>
          <div class="kv"><span>Références invalides (playlists)</span><b>${it.badRefs.reduce((n, r) => n + r.ids.length, 0)}</b></div>
          <div class="kv"><span>Infos incomplètes</span><b>${it.untitled.length}</b></div>
          ${it.badRefs.length || it.badQueue.length ? '<button class="outline-btn wide" data-act="fix-refs">Nettoyer les références invalides</button>' : ''}
          ${it.broken.map((b) => `<div class="g-row"><span class="g-text"><strong>${esc(b.track.title)}</strong><small>${esc(b.why)}</small></span></div>`).join('')}
          ${it.untitled.slice(0, 30).map((t) => `<div class="g-row"><img class="g-img" src="${this.api.artFor(t.id)}" alt=""><span class="g-text"><strong>${esc(t.title)}</strong><small>${[!t.genre && 'genre', t.artist === 'Artiste inconnu' && 'artiste', !t.art && 'pochette'].filter(Boolean).join(', ')} manquant</small></span><button class="outline-btn small" data-edit="${t.id}">Modifier</button></div>`).join('')}` : ''}
        <p class="note small">Modifier : menu « … » d’un titre › Modifier les infos. Pour les MP3, « Écrire dans le fichier » enregistre aussi les infos dans le fichier lui-même (exportable).</p>
      </section>

      <h3 class="sub-title">Library Recovery</h3>
      <section class="card pad">
        <div class="btn-pair"><button class="outline-btn" data-act="backup">Sauvegarder</button><button class="outline-btn" data-act="restore">Restaurer…</button></div>
        <p class="note small">La sauvegarde contient tes infos de titres, playlists, réglages et statistiques (pas les fichiers audio, trop lourds). La restauration ne supprime rien ; les titres absents de l’appareil sont signalés pour être réimportés.</p>
      </section>`;
  }

  /* ======================= Téléchargements ======================= */

  p_downloads() {
    const items = this.api.downloads.items;
    return `
      <section class="card pad">
        <form class="dl-form" data-dl-form><input type="url" placeholder="https://exemple.com/morceau.mp3" required data-dl-url><button class="glow-btn small" type="submit">Télécharger</button></form>
        <p class="note small">Lien <b>direct</b> vers un fichier audio que tu as le droit de télécharger (tes fichiers, musique libre de droits, sites qui l’autorisent). Les plateformes de streaming et les contenus protégés ne sont pas pris en charge. Certains sites bloquent les applications web (CORS) : dans ce cas, télécharge dans Safari puis importe le fichier.</p>
      </section>
      <div class="dl-list">${items.length ? items.map((d) => {
        const pct = d.total ? Math.round((d.received / d.total) * 100) : null;
        return `<div class="card dl-item ${d.state}">
          <div class="dl-top"><strong>${esc(d.name)}</strong><span>${{ queued: 'En attente', running: pct != null ? `${pct} %` : `${(d.received / 1e6).toFixed(1)} Mo`, paused: 'En pause', done: d.imported ? 'Importé ✓' : 'Terminé', error: 'Erreur' }[d.state]}</span></div>
          <i class="dl-bar"><b style="width:${pct ?? (d.state === 'done' ? 100 : 15)}%"></b></i>
          ${d.error ? `<p class="dl-err">${esc(d.error)}</p>` : ''}
          <div class="dl-actions">
            ${d.state === 'running' ? `<button class="outline-btn small" data-dl-pause="${d.id}">Pause</button>` : ''}
            ${d.state === 'paused' || d.state === 'error' ? `<button class="outline-btn small" data-dl-resume="${d.id}">Reprendre</button>` : ''}
            <button class="outline-btn small" data-dl-remove="${d.id}">Retirer</button>
          </div></div>`;
      }).join('') + '<button class="outline-btn wide" data-act="dl-clear">Effacer l’historique terminé</button>' : '<p class="muted-line">Aucun téléchargement.</p>'}</div>`;
  }

  /* ======================= Cloud & playlists ======================= */

  p_cloud() {
    const pls = this.api.getPlaylists();
    return `
      <h3 class="sub-title">Synchronisation entre appareils</h3>
      <section class="card pad">
        <p class="note">Sans compte ni serveur : exporte un <b>fichier de synchronisation</b> (iCloud Drive, AirDrop…), puis importe-le sur l’autre appareil. Les conflits sont résolus élément par élément : la modification la plus récente l’emporte, et un rapport s’affiche.</p>
        <div class="btn-pair"><button class="outline-btn" data-act="sync-export">Exporter</button><button class="outline-btn" data-act="sync-import">Importer…</button></div>
        <p class="note small">Une synchronisation automatique en ligne (compte, cloud) demande un serveur sécurisé : l’architecture est décrite dans <b>docs/CLOUD.md</b> du projet. Aucune clé secrète n’est placée dans l’application.</p>
      </section>
      <h3 class="sub-title">Playlist Hub</h3>
      <section class="card pad">
        <div class="btn-pair"><button class="outline-btn" data-act="m3u-import">Importer M3U</button><button class="outline-btn" data-act="json-import">Importer JSON</button></div>
        <button class="outline-btn wide" data-act="json-export" ${pls.length ? '' : 'disabled'}>Exporter toutes les playlists (JSON)</button>
        ${pls.map((p) => `<div class="g-row"><span class="g-text"><strong>${esc(p.name)}</strong><small>${p.trackIds.length} titres</small></span><button class="outline-btn small" data-m3u-export="${p.id}">M3U</button></div>`).join('')}
      </section>`;
  }

  /* ======================= Theme Studio ======================= */

  p_theme() {
    const c = this.api.prefs.customTheme;
    const saved = this.api.savedThemes();
    const bgs = [['nebula', 'Nébuleuse'], ['deep', 'Profond'], ['plain', 'Uni'], ['aurora', 'Aurore']];
    return `
      <section class="card pad theme-studio">
        <div class="ts-preview" style="--a:${c.violet};--b:${c.blue};--c:${c.cyan}"><span></span><b>SIMBA</b></div>
        <label class="color-row"><span>Couleur 1 (violet)</span><input type="color" value="${c.violet}" data-tc="violet"></label>
        <label class="color-row"><span>Couleur 2 (bleu)</span><input type="color" value="${c.blue}" data-tc="blue"></label>
        <label class="color-row"><span>Couleur 3 (cyan)</span><input type="color" value="${c.cyan}" data-tc="cyan"></label>
        <div class="sw-row"><span class="sw-text">Fond</span>${seg('data-tbg', this.api.prefs.bg, bgs)}</div>
        <div class="btn-pair"><button class="glow-btn small" data-act="theme-apply">Appliquer</button><button class="outline-btn" data-act="theme-save">Enregistrer…</button></div>
      </section>
      ${saved.length ? `<h3 class="sub-title">Mes thèmes</h3><div class="chip-row">${saved.map((t, i) => `<button class="preset-chip" data-tload="${i}" style="--a:${t.violet};--c:${t.cyan}"><i class="dot"></i>${esc(t.name)}<span data-tdel="${i}">×</span></button>`).join('')}</div>` : ''}
      <p class="note small">Les thèmes prédéfinis sont dans Apparence &amp; Thème ; les effets (brume, lueurs, visualiseur) dans Expérience visuelle.</p>
      <div class="btn-pair"><button class="outline-btn" data-act="go-look">Thèmes prédéfinis</button><button class="outline-btn" data-act="go-visual">Effets visuels</button></div>`;
  }

  /* ======================= Mini lecteur ======================= */

  p_mini() {
    const m = this.api.prefs.mini;
    return `
      <section class="card pad">
        ${sw('data-mini="progress"', m.progress, 'Barre de progression')}
        ${sw('data-mini="next"', m.next, 'Bouton suivant')}
        ${sw('data-mini="glow"', m.glow, 'Halo lumineux')}
        <div class="sw-row"><span class="sw-text">Pochette</span>${seg('data-mini-art', m.art, [['square', 'Carrée'], ['round', 'Disque']])}</div>
        <div class="sw-row"><span class="sw-text">Taille</span>${seg('data-mini-size', m.size, [['compact', 'Compact'], ['normal', 'Normal']])}</div>
      </section>
      <p class="note small">Le mini lecteur apparaît au-dessus des onglets dès qu’un titre est chargé ; toucher pour ouvrir Lecture en cours.</p>`;
  }

  /* ======================= Formats ======================= */

  p_formats() {
    return `<section class="card pad">${formatSupport().map((f) => `
      <div class="fmt-row"><span class="fmt-name">${f.name}<small>${esc(f.tags)}</small></span><b class="fmt-${f.support === 'non' ? 'no' : 'ok'}">${f.support}</b></div>`).join('')}</section>
      <p class="note small">Résultat réel du moteur de cet appareil (canPlayType). Sur iPhone, MP3, AAC/M4A, ALAC, FLAC et WAV sont lus nativement ; Ogg Vorbis dépend de la version d’iOS.</p>`;
  }

  /* ======================= Évènements ======================= */

  async click(e) {
    const t = e.target.closest('button, [data-back]');
    if (!t) return;
    const a = this.api, d = t.dataset;
    if ('back' in d) { a.back(); return; }
    // Type de filtre paramétrique : <button data-ptype="<index>" data-v="peaking|lowshelf|highshelf">
    if (t.matches('[data-ptype][data-v]')) {
      sound.param[+d.ptype].type = d.v;
      saveSound(); a.engine.apply(); this.render(); return;
    }
    if (d.hp) { sound.hp.profile = d.hp; saveSound(); a.engine.ensure(); a.engine.apply(); this.render(); a.toast(`Profil : ${HP_PROFILES[d.hp].name}`); return; }
    if (d.ppreset) {
      if (e.target.dataset.pdel) { sound.paramPresets = sound.paramPresets.filter((p) => p.id !== e.target.dataset.pdel); saveSound(); this.render(); return; }
      const p = sound.paramPresets.find((x) => x.id === d.ppreset);
      if (p) { sound.param = structuredClone(p.param); sound.paramOn = true; saveSound(); a.engine.apply(); this.render(); a.toast(`EQ « ${p.name} »`); }
      return;
    }
    if (d.qadd) { a.addToQueue(d.qadd); this.render(); return; }
    if (d.gest) { a.setPref('gestures', { ...a.prefs.gestures, [d.gest]: d.gv }); this.render(); return; }
    if (d.sleep) { a.np.setSleep(d.sleep); this.render(); return; }
    if (d.edit) { a.editTrack(d.edit); return; }
    if (d.tbg) { a.setPref('bg', d.tbg); this.render(); return; }
    if (d.tload) {
      if (e.target.dataset.tdel) { a.deleteTheme(+e.target.dataset.tdel); this.render(); return; }
      const th = a.savedThemes()[+d.tload];
      if (th) { a.setPref('customTheme', { violet: th.violet, blue: th.blue, cyan: th.cyan }); if (th.bg) a.setPref('bg', th.bg); a.setPref('theme', 'custom'); this.render(); a.toast(`Thème « ${th.name} »`); }
      return;
    }
    if (d.miniArt) { a.setPref('mini', { ...a.prefs.mini, art: d.miniArt }); this.render(); return; }
    if (d.miniSize) { a.setPref('mini', { ...a.prefs.mini, size: d.miniSize }); this.render(); return; }
    if (d.dlPause) { a.downloads.pause(d.dlPause); return; }
    if (d.dlResume) { a.downloads.resume(d.dlResume); return; }
    if (d.dlRemove) { a.downloads.remove(d.dlRemove); return; }
    if (d.m3uExport) {
      const p = a.getPlaylists().find((x) => x.id === d.m3uExport);
      if (p) saveFile(`${p.name}.m3u`, toM3U(p.name, p.trackIds.map(a.byId).filter(Boolean)), 'audio/x-mpegurl');
      return;
    }
    const act = d.act;
    if (!act) return;
    try { await this.action(act, t); } catch (err) { a.toast(err.message || String(err)); }
  }

  async action(act, btn) {
    const a = this.api;
    switch (act) {
      case 'analyze-all': a.analyzeAll(); a.toast('Analyse lancée en arrière-plan'); break;
      case 'analyze-current': if (a.current()) { a.analyzeNow(a.current()); a.toast('Analyse en cours…'); } break;
      case 'apply-fade': sound.xfDur = +btn.dataset.fade; sound.crossfade = true; saveSound(); a.toast(`Fondu réglé sur ${sound.xfDur} s`); this.render(); break;
      case 'dj-mix': {
        const t = a.current(); if (!t) break;
        const ids = djOrder(t, a.getTracks().filter((x) => x.bpm));
        if (ids.length < 2) { a.toast('Analyse d’abord la bibliothèque (Analyser tout).'); break; }
        a.setQueueAfterCurrent(ids.slice(1));
        sound.crossfade = true; saveSound();
        a.toast(`Mode DJ : ${ids.length - 1} titres enchaînés par tempo`);
        break;
      }
      case 'param-reset': sound.param.forEach((p) => { p.g = 0; }); saveSound(); a.engine.apply(); this.render(); break;
      case 'param-save': {
        const name = prompt('Nom de ce réglage paramétrique')?.trim();
        if (!name) break;
        sound.paramPresets.push({ id: Date.now().toString(36), name, param: structuredClone(sound.param) });
        saveSound(); this.render(); a.toast('Réglage enregistré');
        break;
      }
      case 'voice': a.startVoice(); break;
      case 'import': a.openPicker(); break;
      case 'import-dir': {
        const i = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
        i.webkitdirectory = true;
        i.onchange = () => a.importFiles(i.files);
        i.click();
        break;
      }
      case 'import-lrc': a.openPicker(); break;
      case 'dups': {
        btn.textContent = 'Recherche…'; btn.disabled = true;
        this.dupGroups = await findDuplicates(a.getTracks(), (i, n) => { btn.textContent = `Recherche… ${Math.round((i / n) * 100)} %`; });
        this.render();
        break;
      }
      case 'dup-delete': {
        const ids = [...this.root.querySelectorAll('[data-dup]:checked')].map((x) => x.dataset.dup);
        if (!ids.length) { a.toast('Coche les titres à supprimer'); break; }
        if (await a.deleteTracks(ids)) { this.dupGroups = null; this.render(); }
        break;
      }
      case 'covers': {
        this.coverRun = true; this.coverStop = false; this.coverMsg = 'Recherche…'; this.render();
        const msg = (m) => { this.coverMsg = m; const el = this.root.querySelector('[data-cover-msg]'); if (el) el.textContent = m; };
        const r = await a.findMissingCovers({ onProgress: (p) => msg(`${p.done} / ${p.total} · ${p.applied} appliquée(s) · ${p.missed} à choisir à la main`), shouldStop: () => this.coverStop });
        this.coverRun = false;
        this.coverMsg = r ? `Terminé : ${r.applied} pochette(s) appliquée(s), ${r.missed} à choisir à la main (menu « … » du titre).` : '';
        this.render(); break;
      }
      case 'covers-stop': this.coverStop = true; break;
      case 'integrity': {
        btn.textContent = 'Vérification…';
        this.integrity = await checkIntegrity(a.getTracks(), a.getPlaylists(), a.getQueue());
        this.render();
        break;
      }
      case 'fix-refs': a.fixRefs(); this.integrity = await checkIntegrity(a.getTracks(), a.getPlaylists(), a.getQueue()); this.render(); a.toast('Références nettoyées'); break;
      case 'backup': await saveFile(`simba-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`, buildBackup(a.getTracks())); break;
      case 'restore': {
        const f = await pickText('.json,application/json');
        if (!f) break;
        const data = JSON.parse(f.text);
        if (!confirm('Restaurer cette sauvegarde ? Tes réglages, playlists et statistiques seront remplacés par ceux de la sauvegarde (aucun titre ne sera supprimé).')) break;
        if (!a.snapshot() && !confirm('La copie de sécurité de l’état actuel n’a pas pu être enregistrée (stockage plein). Continuer quand même ?')) break;
        const r = restoreBackup(data, a.getTracks());
        adoptStoredStats(); // les statistiques restaurées ne seront pas réécrites par l'enregistrement automatique
        await a.afterRestore(r.updated);
        alert(`Restauration terminée.\n${r.updated.length} titres mis à jour.${r.missing.length ? `\n${r.missing.length} titres de la sauvegarde ne sont pas sur cet appareil :\n${r.missing.slice(0, 12).map((m) => `• ${m.artist} - ${m.title}`).join('\n')}${r.missing.length > 12 ? '\n…' : ''}` : ''}\n\nL’application va se recharger.`);
        location.reload();
        break;
      }
      case 'm3u-import': {
        const f = await pickText('.m3u,.m3u8,audio/x-mpegurl,text/plain');
        if (!f) break;
        const r = parseM3U(f.text, a.getTracks());
        if (!r.ids.length) { a.toast('Aucun titre de cette playlist n’est dans ta bibliothèque'); break; }
        a.createPlaylist(r.name || f.name.replace(/\.m3u8?$/i, ''), r.ids);
        a.toast(`Playlist importée : ${r.ids.length} titres${r.notFound.length ? `, ${r.notFound.length} introuvables` : ''}`);
        this.render();
        break;
      }
      case 'json-import': {
        const f = await pickText('.json,application/json');
        if (!f) break;
        const res = playlistsFromJSON(JSON.parse(f.text), a.getTracks());
        let n = 0;
        for (const p of res) if (p.ids.length) { a.createPlaylist(p.name, p.ids); n++; }
        a.toast(`${n} playlist(s) importée(s)`);
        this.render();
        break;
      }
      case 'json-export': await saveFile('simba-playlists.json', playlistsToJSON(a.getPlaylists(), a.getTracks())); break;
      case 'sync-export': await saveFile(`simba-sync-${new Date().toISOString().slice(0, 10)}.json`, { ...buildBackup(a.getTracks()), type: 'sync' }); break;
      case 'sync-import': {
        const f = await pickText('.json,application/json');
        if (!f) break;
        const report = await a.syncImport(JSON.parse(f.text));
        alert(report);
        this.render();
        break;
      }
      case 'theme-apply': a.setPref('theme', 'custom'); a.toast('Thème personnalisé appliqué'); break;
      case 'theme-save': {
        const name = prompt('Nom du thème')?.trim();
        if (!name) break;
        a.saveTheme({ name, ...a.prefs.customTheme, bg: a.prefs.bg });
        a.setPref('theme', 'custom'); this.render(); a.toast('Thème enregistré');
        break;
      }
      case 'go-look': a.openSettings('look'); break;
      case 'go-visual': a.openSettings('visual'); break;
      case 'dl-clear': a.downloads.clearFinished(); break;
      default: break;
    }
  }

  input(e, commit) {
    const el = e.target, a = this.api, d = el.dataset;
    const out = el.closest('.range-row')?.querySelector('[data-out]');
    if (out && el.type === 'range') out.textContent = `${el.value}${d.unit || ''}`;
    if (d.snd !== undefined && el.type === 'checkbox') { sound[d.snd] = el.checked; saveSound(); a.engine.ensure(); a.engine.apply(); a.onSoundChange(d.snd); if (commit) this.render(); return; }
    if (d.sndNum) { sound[d.sndNum] = Number(el.value); if (commit) saveSound(); return; }
    if (d.pon !== undefined) { sound.param[+d.pon].on = el.checked; saveSound(); a.engine.apply(); this.drawResponse(); return; }
    if (d.pf !== undefined) {
      const f = 10 ** Number(el.value); sound.param[+d.pf].f = Math.round(f);
      const em = el.closest('.range-row').querySelector('em'); if (em) em.textContent = f < 1000 ? `${Math.round(f)} Hz` : `${(f / 1000).toFixed(1)} kHz`;
      a.engine.apply(); this.drawResponse(); if (commit) saveSound(); return;
    }
    if (d.pg !== undefined) { sound.param[+d.pg].g = Number(el.value); if (!sound.paramOn && Number(el.value)) { sound.paramOn = true; } a.engine.ensure(); a.engine.apply(); this.drawResponse(); if (commit) { saveSound(); this.render(); } return; }
    if (d.pq !== undefined) { sound.param[+d.pq].q = Number(el.value); a.engine.apply(); this.drawResponse(); if (commit) saveSound(); return; }
    if (d.hpAmount !== undefined) { sound.hp.amount = Number(el.value) / 100; a.engine.apply(); if (commit) saveSound(); return; }
    if (d.sp !== undefined) { sound.spatial.on = el.checked; saveSound(); a.engine.ensure(); a.engine.apply(); return; }
    if (d.spNum) { sound.spatial[d.spNum] = Number(el.value); if (!sound.spatial.on) sound.spatial.on = true; a.engine.apply(); if (commit) { saveSound(); this.render(); } return; }
    if (d.gswipe !== undefined) { a.setPref('gestures', { ...a.prefs.gestures, swipeTrack: el.checked }); return; }
    if (d.wakeOn !== undefined) { a.setPref('wake', { ...a.prefs.wake, on: el.checked }); a.toast(el.checked ? `Réveil réglé à ${a.prefs.wake.time} (app ouverte)` : 'Réveil désactivé'); return; }
    if (d.wakeTime !== undefined && commit) { a.setPref('wake', { ...a.prefs.wake, time: el.value }); return; }
    if (d.wakeSrc !== undefined) { a.setPref('wake', { ...a.prefs.wake, src: el.value }); return; }
    if (d.pref !== undefined && el.type === 'checkbox') { a.setPref(d.pref, el.checked); return; }
    if (d.tc) { a.setPref('customTheme', { ...a.prefs.customTheme, [d.tc]: el.value }, !commit); this.root.querySelector('.ts-preview')?.style.setProperty({ violet: '--a', blue: '--b', cyan: '--c' }[d.tc], el.value); if (a.prefs.theme === 'custom') a.applyPrefs(); return; }
    if (d.mini) { a.setPref('mini', { ...a.prefs.mini, [d.mini]: el.checked }); return; }
  }

  /** Rafraîchit le panneau ouvert (progression d'analyse, téléchargements). */
  refresh(kind) {
    if (this.root.hidden || !this.panel) return;
    if (kind === 'analysis') {
      this.root.querySelectorAll('[data-an-count]').forEach((el) => { el.textContent = `${this.api.analyzedCount()} / ${this.api.getTracks().length}`; });
      if (this.panel === 'dj') this.render();
    }
    if (kind === 'downloads' && this.panel === 'downloads') {
      const y = this.root.scrollTop; this.render(); this.root.scrollTop = y;
    }
  }
}

