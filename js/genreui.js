// SIMBA GENRE IQ — contrôleur (profil effectif de chaque morceau) et écran (recommandation, modes,
// bibliothèque, éditeur 10 / 15 / 31 bandes + paramétrique, Personal Sound DNA).

import { sound, saveSound } from './audio.js';
import { PROFILES, PROFILE_BY_ID, CATEGORIES, FAMILIES, GRAPHIC, profileBands, curve, traits } from './genre-profiles.js';
import { recommend, personalize, learnAccept, learnRefuse, learnEdit, newDna, GX_VERSION } from './genreiq.js';
import { esc } from './util.js';
import { simMode } from './mastering.js';
import { I } from './icons.js';

const FAM_TO_GENRE = { voice: 'voice', classical: 'classical', jazz: 'jazz', acoustic: 'acoustic', 'maghreb-trad': 'chaabi', 'maghreb-pop': 'rai', house: 'electro', dnb: 'electro', ambient: 'electro', rock: 'rock', metal: 'rock', pop: 'pop', rnb: 'rnb', soul: 'rnb', afro: 'afro', amapiano: 'afro', dembow: 'afro', reggae: 'afro', garage: 'rap', trap: 'rap', drill: 'rap', boombap: 'rap', melodic: 'rap', cloud: 'rap' };
const MODES = [['auto', 'AUTO AI'], ['hybrid', 'HYBRID'], ['manual', 'MANUEL'], ['original', 'ORIGINAL']];

export class GenreIQ {
  /** @param {{ save: () => void, onChange: () => void }} api */
  constructor(api) { this.api = api; this.cache = new Map(); this.rev = 0; }
  get G() { return sound.giq; }
  byId(id) { return PROFILE_BY_ID.get(id) || this.G.custom.find((c) => c.id === id) || null; }

  rec(t) {
    if (!t?.gx || t.gx.v !== GX_VERSION) return null;
    const key = `${t.id}|${t.gx.at}|${this.rev}`;
    if (!this.cache.has(key)) { this.cache.set(key, recommend(t, this.G.dna, this.G.custom)); if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value); }
    return this.cache.get(key);
  }

  /** Profil effectif pour un morceau (null = aucune correction Genre IQ). */
  resolve(t) {
    const G = this.G;
    if (!t || G.mode === 'original') return null;
    let prof = null, src = '', conf = 1;
    const r = this.rec(t);
    if (G.mode === 'manual') { prof = this.byId(G.manual); src = 'manuel'; }
    if (!prof && G.choice[t.id]) { prof = this.byId(G.choice[t.id]); src = 'choisi'; }
    if (!prof && r) { prof = r.profile; src = 'auto'; conf = r.famConf; }
    if (!prof) return null;
    const gp = personalize(prof, G, { conf, hybrid: G.mode === 'hybrid' ? G.hybrid[prof.id] : null, useDna: G.mode !== 'manual' });
    gp.src = src; gp.genreKey = FAM_TO_GENRE[prof.fam] || null; gp.prof = prof;
    return gp;
  }

  changed() { this.rev++; this.cache.clear(); saveSound(); this.api.onChange(); }
  accept(t, id) { this.G.choice[t.id] = id; learnAccept(this.G.dna, t, id); this.trim(); this.changed(); }
  refuse(t, id) { learnRefuse(this.G.dna, t, id); if (this.G.choice[t.id] === id) delete this.G.choice[t.id]; this.changed(); }
  trim() { const k = Object.keys(this.G.choice); if (k.length > 3000) for (const x of k.slice(0, k.length - 3000)) delete this.G.choice[x]; }
  /** Temps d'écoute par famille (Sound DNA). */
  listened(t, sec) { const fam = this.resolve(t)?.fam; if (!fam) return; this.G.dna.fam[fam] = (this.G.dna.fam[fam] || 0) + sec; }
}

/* ===================================================================== */

export class GenreView {
  /** @param {HTMLElement} root @param {object} api { giq, mastering, current, back, toast, analyze, saveFile, pickText, analyzedCount, getTracks } */
  constructor(root, api) {
    this.root = root; this.api = api;
    this.q = ''; this.openCat = null; this.edit = null; this.editMode = 10;
    root.addEventListener('click', (e) => this.click(e));
    root.addEventListener('input', (e) => this.input(e, false));
    root.addEventListener('change', (e) => this.input(e, true));
  }
  get G() { return sound.giq; }

  open() { this.render(); }
  refresh() { if (!this.root.hidden) { const y = this.root.scrollTop; this.render(); this.root.scrollTop = y; } }

  render() {
    const { giq } = this.api, G = this.G, t = this.api.current();
    const r = t ? giq.rec(t) : null, gp = t ? giq.resolve(t) : null;
    this.root.innerHTML = `
      <header class="bar-head"><button class="circle-btn" data-back aria-label="Retour">${I.back}</button><h1>SIMBA GENRE IQ</h1><span class="head-spacer"></span></header>
      <div class="gq-modes" role="radiogroup">${MODES.map(([k, l]) => `<button role="radio" aria-checked="${G.mode === k}" class="${G.mode === k ? 'on' : ''}" data-gmode="${k}">${l}</button>`).join('')}</div>
      <p class="note small gq-modenote">${{ auto: 'Le profil est choisi automatiquement pour chaque morceau.', hybrid: 'Profil automatique, que tu peux retoucher : tes retouches sont gardées pour ce profil.', manual: 'Le profil choisi s’applique à tous les morceaux.', original: 'Aucune correction d’égalisation (dynamique et volume du mastering conservés).' }[G.mode]}</p>
      ${this.trackCard(t, r, gp)}
      ${this.activeCard(gp)}
      ${this.editor(gp)}
      ${this.library()}
      ${this.dnaCard()}
      <section class="card pad gq-honest"><p class="note small"><b>Comment ça marche.</b> Le style est estimé par une analyse acoustique locale (tempo, basses tenues, charleys, triolets, swing, kick sur chaque temps, dembow, voix, équilibre tonal, dynamique) et un classificateur à prototypes — ce n’est pas un réseau de neurones entraîné. Le pays ou la scène (rap français, algérien, américain…) ne se déduit pas du son de façon fiable : SIMBA les propose d’après des indices affichés (tags, langue du titre) et apprend de tes choix (k plus proches voisins, sur cet appareil). La langue des paroles n’est pas détectée. Aucun fichier n’est envoyé sur Internet.</p></section>`;
    this.drawCurves();
  }

  trackCard(t, r, gp) {
    if (!t) return '<section class="card pad"><p class="note">Lance un titre pour l’analyser.</p></section>';
    if (!r) return `<section class="card pad gq-track"><small>MORCEAU</small><strong>${esc(t.title)}</strong><span>${esc(t.artist)}</span>
      <p class="note">${t.kind === 'video' ? 'Vidéo : l’analyse de style n’est pas proposée.' : 'Analyse du son en cours ou à lancer (BPM, rythme, basses, voix…).'}</p>
      ${t.kind !== 'video' ? '<button class="outline-btn wide" data-gact="analyze">Analyser maintenant</button>' : ''}</section>`;
    const gx = t.gx;
    const chips = [`${Math.round(gx.bpm)} BPM`, `808 / basses tenues ${Math.round(gx.subSus * 100)} %`, `charleys ${gx.hats}/s`, `triolets ${Math.round(gx.trip * 100)} %`, `swing ${Math.round(gx.swing * 100)} %`, `kick sur les temps ${Math.round(gx.floor * 100)} %`, `dembow ${Math.round(gx.dembow * 100)} %`, `voix ${Math.round(gx.vocal * 100)} %`];
    const pct = (x) => `${Math.round(x * 100)} %`;
    return `<section class="card pad gq-track">
      <small>MORCEAU ANALYSÉ</small><strong>${esc(t.title)}</strong><span>${esc(t.artist)}</span>
      <p class="gq-h">Style acoustique ${r.hesitant ? '<em class="gq-hes">hésitation</em>' : ''}</p>
      ${r.families.slice(0, 3).map((f) => `<div class="gq-fam"><span>${esc(f.name)}</span><i><b style="width:${Math.round(f.p * 100)}%"></b></i><em>${pct(f.p)}</em></div>`).join('')}
      <div class="gq-chips">${chips.map((c) => `<span>${c}</span>`).join('')}</div>
      <p class="note small">${esc(r.explanation)}</p>
      ${r.hints.langs.length ? `<p class="note small">Langue probable <b>d’après le titre</b> (pas les paroles) : ${r.hints.langs.join(', ')}</p>` : ''}
      <p class="gq-h">Profil recommandé</p>
      <p class="note small">Style : confiance ${pct(r.famConf)}${r.hesitant ? ' (plusieurs styles possibles)' : ''} · Scène : ${r.why.length ? `d’après ${esc(r.why.join(', '))}` : 'non déterminée par le son'}</p>
      ${this.profRow(r.profile, true)}
      <div class="btn-pair"><button class="glow-btn small" data-gaccept="${r.profile.id}">Accepter</button><button class="outline-btn" data-gmodify="${r.profile.id}">Modifier</button><button class="outline-btn" data-grefuse="${r.profile.id}">Refuser</button></div>
      <p class="gq-h">Alternatives</p>
      ${r.alternatives.map((a) => `${this.profRow(a.prof)}<div class="gq-altact"><em>${esc(FAMILIES[a.prof.fam] || '')}${a.why.length ? ` · ${esc(a.why.join(', '))}` : ''}</em><button class="outline-btn small" data-gaccept="${a.prof.id}">Utiliser</button></div>`).join('')}
    </section>`;
  }

  profRow(p, big = false) {
    const tr = traits(p);
    return `<div class="gq-prof${big ? ' big' : ''}"><div><b>${esc(p.name)}</b><small>${esc([CATEGORIES[p.cat], p.sub, p.scene].filter(Boolean).join(' · '))}</small>${big ? `<p>${esc(p.desc || '')}</p>` : ''}</div>
      <div class="gq-tr"><span title="Basses">B ${tr.bass > 0 ? '+' : ''}${tr.bass.toFixed(1)}</span><span title="Présence vocale">V ${tr.vocal > 0 ? '+' : ''}${tr.vocal.toFixed(1)}</span><span title="Brillance">A ${tr.bright > 0 ? '+' : ''}${tr.bright.toFixed(1)}</span></div></div>`;
  }

  activeCard(gp) {
    const { mastering } = this.api;
    return `<h3 class="sub-title">Profil actif</h3><section class="card pad">
      ${gp ? `<div class="kv"><span>${esc(gp.name)}</span><b>${{ auto: 'automatique', choisi: 'choisi pour ce morceau', manuel: 'mode manuel' }[gp.src] || ''}${this.G.mode === 'hybrid' && this.G.hybrid[gp.id] ? ' · retouché' : ''}</b></div>
        <div class="kv"><span>Intensité appliquée</span><b>${Math.round(gp.intensity * 100)} %</b></div>
        <div class="kv"><span>Compression · largeur</span><b>×${gp.comp} · ${gp.width.toFixed(2)}</b></div>` : `<p class="note">${this.G.mode === 'original' ? 'ORIGINAL : aucune correction d’égalisation.' : 'Aucun profil (morceau non analysé).'}</p>`}
      ${simMode() === 'auto' && gp ? '<p class="note small gq-simnote">SIMBA Sound Intelligence est en <b>AUTO</b> : ce profil sert de <b>cible tonale</b> pour ce style ; seules les corrections réellement utiles au morceau sont appliquées (pas de courbe imposée). Passe en HYBRID ou MANUAL dans le Sound Studio pour appliquer la courbe telle quelle.</p>' : ''}
      <canvas class="gq-canvas" data-gcurve="active"></canvas>
      <button class="ab-btn${mastering.genreBypass ? ' orig' : ''}" data-gab ${gp ? '' : 'disabled'}><span class="ab-a">SANS PROFIL</span><span class="ab-b">AVEC PROFIL</span><i></i></button>
      ${!mastering.ready ? `<p class="note small">${esc(mastering.reason || 'Le moteur démarre à la première lecture.')}</p>` : ''}
    </section>`;
  }

  /* ---------- Éditeur ---------- */

  editor(gp) {
    if (!this.edit) return `<h3 class="sub-title">Éditeur de profil</h3><section class="card pad"><button class="outline-btn wide" data-gact="edit-open" ${gp || this.G.mode === 'manual' ? '' : 'disabled'}>Ouvrir l’éditeur (${gp ? esc(gp.name) : 'aucun profil'})</button>
      <div class="btn-pair"><button class="outline-btn" data-gact="import">Importer…</button><button class="outline-btn" data-gact="export" ${this.G.custom.length ? '' : 'disabled'}>Exporter mes profils</button></div></section>`;
    const e = this.edit;
    const modeBtns = [[10, '10 bandes'], [15, '15 bandes'], [31, '31 bandes'], ['p', 'Paramétrique']].map(([k, l]) => `<button data-gemode="${k}" class="${this.editMode === k ? 'on' : ''}">${l}</button>`).join('');
    let body = '';
    if (this.editMode === 'p') {
      body = e.bands.map((b, i) => `<div class="gq-pb"><select class="sel" data-pbt="${i}">${['peaking', 'lowshelf', 'highshelf'].map((x) => `<option ${b.type === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
        <label>F<input type="number" min="20" max="20000" step="1" value="${Math.round(b.f)}" data-pbf="${i}"></label>
        <label>G<input type="number" min="-12" max="12" step="0.5" value="${b.g}" data-pbg="${i}"></label>
        <label>Q<input type="number" min="0.3" max="10" step="0.1" value="${b.q}" data-pbq="${i}"></label><button class="q-del" data-pbdel="${i}" aria-label="Retirer">${I.close}</button></div>`).join('')
        + (e.bands.length < 31 ? '<button class="outline-btn wide" data-gact="pb-add">＋ Ajouter un filtre</button>' : '');
    } else {
      const g = GRAPHIC[this.editMode];
      body = `<div class="gq-graphic n${this.editMode}">${g.freqs.map((f, i) => `<label><input type="range" min="-12" max="12" step="0.5" value="${e.graphic[i] ?? 0}" data-gg="${i}" orient="vertical"><small>${f >= 1000 ? `${f / 1000}k` : f}</small><em data-ggv="${i}">${(e.graphic[i] ?? 0)}</em></label>`).join('')}</div>`;
    }
    return `<h3 class="sub-title">Éditeur : ${esc(e.name)}</h3><section class="card pad gq-editor">
      <div class="seg-mini wide gq-emodes">${modeBtns}</div>
      <canvas class="gq-canvas" data-gcurve="edit"></canvas>
      ${body}
      <label class="range-row"><span>Préamplification<b data-out>${e.pre} dB</b></span><input type="range" min="-12" max="6" step="0.5" value="${e.pre}" data-gpre></label>
      <label class="range-row"><span>Intensité<b data-out>${Math.round(e.intensity * 100)} %</b></span><input type="range" min="0" max="150" step="5" value="${Math.round(e.intensity * 100)}" data-gint></label>
      <div class="btn-pair"><button class="outline-btn" data-gact="edit-ab">${this.api.mastering.genreBypass ? 'Écouter avec' : 'Comparer A/B'}</button><button class="outline-btn" data-gact="edit-reset">Réinitialiser</button></div>
      ${this.G.mode === 'hybrid' && e.base ? '<button class="glow-btn wide" data-gact="hybrid-save">Appliquer à ce profil (HYBRID)</button>' : ''}
      <div class="btn-pair"><button class="outline-btn" data-gact="save-custom">Enregistrer comme profil perso…</button><button class="outline-btn" data-gact="edit-close">Fermer</button></div>
      <p class="note small">Les réglages s’entendent en direct sur le morceau en cours (filtres réels du moteur).</p>
    </section>`;
  }

  startEdit(prof) {
    const hy = this.G.hybrid[prof.id];
    const bands = hy?.bands ? hy.bands.map((b) => ({ ...b })) : (prof.bands ? prof.bands.map((b) => ({ ...b })) : profileBands(prof));
    this.edit = { name: prof.name, base: PROFILE_BY_ID.has(prof.id) || prof.bands ? prof : null, baseId: prof.id, bands, pre: hy?.pre ?? prof.pre ?? 0, intensity: hy?.intensity ?? prof.intensity ?? 0.8, graphic: [] };
    this.toGraphic();
    this.livePreview();
  }

  /** Courbe actuelle → curseurs de l'égaliseur graphique (échantillonnage de la courbe réelle). */
  toGraphic() {
    if (this.editMode === 'p') return;
    const g = GRAPHIC[this.editMode];
    this.edit.graphic = curve(this.edit.bands, g.freqs).map((v) => Math.round(v * 2) / 2);
  }
  fromGraphic() {
    const g = GRAPHIC[this.editMode];
    this.edit.bands = g.freqs.map((f, i) => ({ type: 'peaking', f, g: this.edit.graphic[i] || 0, q: g.q }));
  }

  /** Aperçu en direct : la banque du moteur reçoit le profil en cours d'édition. */
  livePreview() {
    const e = this.edit, { mastering } = this.api;
    if (!e || !mastering.ready) return;
    mastering.applyGenre({ bands: e.bands.map((b) => ({ ...b, g: b.g * e.intensity })), pre: e.pre });
  }

  /* ---------- Bibliothèque ---------- */

  library() {
    const q = this.q.trim().toLowerCase();
    const all = [...PROFILES, ...this.G.custom];
    const match = (p) => !q || `${p.name} ${p.sub} ${p.scene} ${CATEGORIES[p.cat]} ${FAMILIES[p.fam] || ''}`.toLowerCase().includes(q);
    const cats = Object.keys(CATEGORIES).map((c) => [c, all.filter((p) => p.cat === c && match(p))]).filter(([, l]) => l.length);
    const active = this.api.current() ? this.api.giq.resolve(this.api.current())?.id : null;
    return `<h3 class="sub-title">Bibliothèque · ${all.length} profils</h3>
      <input type="search" class="gq-search" placeholder="Rechercher : drill, raï, Atlanta, kabyle…" value="${esc(this.q)}" data-gsearch>
      <div class="gq-lib">${cats.map(([c, list]) => `
        <div class="gq-cat${this.openCat === c || q ? ' open' : ''}"><button class="gq-cat-h" data-gcat="${c}"><b>${esc(CATEGORIES[c])}</b><span>${list.length}</span></button>
          ${this.openCat === c || q ? `<div class="gq-cat-b">${list.map((p) => `<div class="gq-item${active === p.id ? ' on' : ''}">${this.profRow(p)}<p class="note small">${esc(p.desc || '')}</p>
            <div class="gq-altact"><em>${esc(FAMILIES[p.fam] || '')}</em><button class="outline-btn small" data-guse="${p.id}">Utiliser</button>${p.cat === 'custom' ? `<button class="outline-btn small" data-gdel="${p.id}">Supprimer</button>` : ''}</div></div>`).join('')}</div>` : ''}
        </div>`).join('')}</div>`;
  }

  /* ---------- Sound DNA ---------- */

  dnaCard() {
    const d = this.G.dna;
    const fams = Object.entries(d.fam || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const likes = Object.entries(d.likes || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const sl = (k, l, min = -3, max = 3, step = 0.5, unit = ' dB', v = d[k] || 0) => `<label class="range-row"><span>${l}<b data-out>${v > 0 ? '+' : ''}${v}${unit}</b></span><input type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-gdna="${k}" data-unit="${unit}"></label>`;
    return `<h3 class="sub-title">Personal Sound DNA</h3><section class="card pad">
      <p class="note small">Appris de tes choix (${d.examples.length} morceau${d.examples.length > 1 ? 'x' : ''} confirmé${d.examples.length > 1 ? 's' : ''}, ${d.edits || 0} retouche${(d.edits || 0) > 1 ? 's' : ''}) et de tes écoutes. Appliqué en AUTO et HYBRID.</p>
      ${sl('bass', 'Basses préférées')}${sl('vocal', 'Présence vocale')}${sl('bright', 'Brillance')}${sl('width', 'Largeur stéréo', -0.3, 0.3, 0.05, '')}
      ${fams.length ? `<p class="gq-h">Styles les plus écoutés</p>${fams.map(([f, s]) => `<div class="kv"><span>${esc(FAMILIES[f] || f)}</span><b>${Math.round(s / 60)} min</b></div>`).join('')}` : ''}
      ${likes.length ? `<p class="gq-h">Profils préférés</p>${likes.map(([id, n]) => `<div class="kv"><span>${esc(PROFILE_BY_ID.get(id)?.name || id)}</span><b>${n} fois</b></div>`).join('')}` : ''}
      <button class="danger-btn" data-gact="dna-reset">Réinitialiser mon Sound DNA</button>
    </section>`;
  }

  drawCurves() {
    const F = Array.from({ length: 120 }, (_, i) => 20 * 1000 ** (i / 119));
    this.root.querySelectorAll('[data-gcurve]').forEach((c) => {
      let bands = null, pre = 0;
      if (c.dataset.gcurve === 'active') { const gp = this.api.current() ? this.api.giq.resolve(this.api.current()) : null; if (gp) { bands = gp.bands; pre = gp.pre; } }
      else if (this.edit) { bands = this.edit.bands.map((b) => ({ ...b, g: b.g * this.edit.intensity })); pre = this.edit.pre; }
      drawCurve(c, bands ? curve(bands, F, pre) : null);
    });
  }

  /* ---------- Évènements ---------- */

  async click(e) {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset, G = this.G, a = this.api, t = a.current();
    if ('back' in d) { if (this.edit) { this.edit = null; a.mastering.update(); } a.back(); return; }
    if (d.gmode) { G.mode = d.gmode; if (d.gmode === 'manual' && !G.manual) G.manual = (t && a.giq.resolve(t)?.id) || 'pop-modern'; a.giq.changed(); this.render(); return; }
    if (d.gaccept && t) { a.giq.accept(t, d.gaccept); a.toast(`Profil « ${a.giq.byId(d.gaccept)?.name} » appliqué`); this.render(); return; }
    if (d.grefuse && t) { a.giq.refuse(t, d.grefuse); a.toast('Profil refusé : choisis une alternative'); this.render(); return; }
    if (d.gmodify) { const p = a.giq.byId(d.gmodify); if (p) { if (t) a.giq.accept(t, p.id); if (G.mode === 'auto') G.mode = 'hybrid'; this.startEdit(p); this.render(); } return; }
    if (d.guse) {
      const p = a.giq.byId(d.guse); if (!p) return;
      if (G.mode === 'manual') G.manual = p.id; else if (t) a.giq.accept(t, p.id);
      a.giq.changed(); a.toast(`Profil « ${p.name} »`); this.render(); return;
    }
    if (d.gdel) { G.custom = G.custom.filter((c) => c.id !== d.gdel); a.giq.changed(); this.render(); return; }
    if (d.gcat) { this.openCat = this.openCat === d.gcat ? null : d.gcat; this.render(); return; }
    if ('gab' in d) { a.mastering.genreBypass = !a.mastering.genreBypass; a.mastering.update(); this.render(); return; }
    if (d.gemode) { const m = d.gemode === 'p' ? 'p' : Number(d.gemode); if (this.editMode !== 'p' && m === 'p') this.fromGraphic(); this.editMode = m; this.toGraphic(); this.render(); return; }
    if (d.pbdel !== undefined) { this.edit.bands.splice(+d.pbdel, 1); this.livePreview(); this.render(); return; }
    switch (d.gact) {
      case 'analyze': a.analyze(); a.toast('Analyse en cours…'); break;
      case 'edit-open': { const gp = t ? a.giq.resolve(t) : null; const p = gp?.prof || a.giq.byId(G.manual); if (p) { this.startEdit(p); this.render(); } break; }
      case 'edit-close': this.edit = null; a.mastering.update(); this.render(); break;
      case 'edit-reset': if (this.edit?.base) { delete G.hybrid[this.edit.baseId]; const p = this.edit.base; this.edit = null; this.startEdit(p); this.render(); } break;
      case 'edit-ab': a.mastering.genreBypass = !a.mastering.genreBypass; if (a.mastering.genreBypass) a.mastering.applyGenre(null); else this.livePreview(); this.render(); break;
      case 'pb-add': this.edit.bands.push({ type: 'peaking', f: 1000, g: 0, q: 1 }); this.render(); break;
      case 'hybrid-save': {
        const e = this.edit; G.hybrid[e.baseId] = { bands: e.bands.map((x) => ({ ...x })), pre: e.pre, intensity: e.intensity };
        learnEdit(G.dna, e.base, e.bands); a.giq.changed(); a.toast('Retouches enregistrées pour ce profil'); break;
      }
      case 'save-custom': {
        const name = prompt('Nom du profil', `${this.edit.name} (perso)`)?.trim(); if (!name) break;
        const base = this.edit.base;
        const p = { id: `c-${Date.now().toString(36)}`, name, cat: 'custom', sub: base?.sub || 'Personnalisé', scene: base?.scene || '', region: '', fam: base?.fam || 'pop',
          bands: this.edit.bands.map((x) => ({ ...x })), pre: this.edit.pre, intensity: this.edit.intensity, comp: base?.comp ?? 0.8, width: base?.width ?? 1, exc: base?.exc ?? 0.1, sat: base?.sat ?? 0.05,
          deess: base?.deess ?? 'auto', trans: base?.trans ?? 0, bass: base?.bass ?? 0, desc: `Profil personnalisé${base ? ` d’après « ${base.name} »` : ''}.`, eq10: curve(this.edit.bands, [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]).map((v) => Math.round(v * 10) / 10) };
        G.custom.push(p);
        if (base) learnEdit(G.dna, base, this.edit.bands);
        if (G.mode === 'manual') G.manual = p.id; else if (t) G.choice[t.id] = p.id;
        a.giq.changed(); a.toast(`Profil « ${name} » enregistré`); this.edit = null; this.render(); break;
      }
      case 'export': await a.saveFile('simba-profils-eq.json', { app: 'SIMBA PLAYER', type: 'eq-profiles', version: 1, profiles: G.custom }); break;
      case 'import': {
        const f = await a.pickText('.json,application/json'); if (!f) break;
        try {
          const data = JSON.parse(f.text);
          const list = (data.profiles || []).filter((p) => p && Array.isArray(p.bands) && p.name).map((p) => ({ ...p, id: `c-${Math.random().toString(36).slice(2, 9)}`, cat: 'custom', bands: p.bands.slice(0, 31).map((x) => ({ type: ['peaking', 'lowshelf', 'highshelf'].includes(x.type) ? x.type : 'peaking', f: clamp(+x.f || 1000, 20, 20000), g: clamp(+x.g || 0, -12, 12), q: clamp(+x.q || 1, 0.3, 10) })) }));
          G.custom.push(...list); a.giq.changed(); a.toast(`${list.length} profil(s) importé(s)`); this.render();
        } catch { a.toast('Fichier de profils invalide'); }
        break;
      }
      case 'dna-reset': if (confirm('Réinitialiser ton Sound DNA (préférences, profils appris, exemples) ?')) { G.dna = newDna(); G.choice = {}; a.giq.changed(); this.render(); } break;
      default: break;
    }
  }

  input(e, commit) {
    const el = e.target, d = el.dataset, a = this.api;
    const out = el.closest('.range-row')?.querySelector('[data-out]');
    if (d.gsearch !== undefined) { this.q = el.value; const y = this.root.scrollTop; this.render(); this.root.scrollTop = y; const s = this.root.querySelector('[data-gsearch]'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); return; }
    if (d.gg !== undefined) { this.edit.graphic[+d.gg] = Number(el.value); const v = this.root.querySelector(`[data-ggv="${d.gg}"]`); if (v) v.textContent = el.value; this.fromGraphic(); this.livePreview(); this.drawCurves(); return; }
    if (d.gpre !== undefined) { this.edit.pre = Number(el.value); if (out) out.textContent = `${el.value} dB`; this.livePreview(); this.drawCurves(); return; }
    if (d.gint !== undefined) { this.edit.intensity = Number(el.value) / 100; if (out) out.textContent = `${el.value} %`; this.livePreview(); this.drawCurves(); return; }
    const pb = ['pbt', 'pbf', 'pbg', 'pbq'].find((k) => d[k] !== undefined);
    if (pb && commit) {
      const i = +d[pb], band = this.edit.bands[i];
      if (pb === 'pbt') band.type = el.value; else band[{ pbf: 'f', pbg: 'g', pbq: 'q' }[pb]] = clamp(Number(el.value), pb === 'pbf' ? 20 : pb === 'pbg' ? -12 : 0.3, pb === 'pbf' ? 20000 : pb === 'pbg' ? 12 : 10);
      this.livePreview(); this.drawCurves(); return;
    }
    if (d.gdna) { const v = Number(el.value); if (out) out.textContent = `${v > 0 ? '+' : ''}${v}${d.unit || ''}`; if (commit) { this.G.dna[d.gdna] = v; a.giq.changed(); this.drawCurves(); } }
  }
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function drawCurve(c, db) {
  const dpr = Math.min(devicePixelRatio || 1, 2), r = c.getBoundingClientRect();
  if (!r.width) return;
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  const g = c.getContext('2d'), w = c.width, h = c.height;
  g.clearRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = dpr; g.fillStyle = 'rgba(200,205,240,.5)'; g.font = `${9 * dpr}px system-ui`;
  for (const [f, l] of [[50, '50'], [100, '100'], [500, '500'], [1000, '1k'], [5000, '5k'], [10000, '10k']]) { const x = (Math.log(f / 20) / Math.log(1000)) * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(l, x + 2 * dpr, h - 3 * dpr); }
  for (const v of [-6, 0, 6]) { const y = h / 2 - (v / 12) * (h * 0.45); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.fillText(`${v > 0 ? '+' : ''}${v}`, 2 * dpr, y - 2 * dpr); }
  if (!db) return;
  const grad = g.createLinearGradient(0, 0, w, 0);
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#8a3dff';
  grad.addColorStop(0, css('--violet')); grad.addColorStop(0.5, css('--blue')); grad.addColorStop(1, css('--cyan'));
  g.strokeStyle = grad; g.lineWidth = 2.5 * dpr; g.beginPath();
  db.forEach((v, i) => { const x = (i / (db.length - 1)) * w, y = h / 2 - (Math.max(-12, Math.min(12, v)) / 12) * (h * 0.45); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.stroke();
}
