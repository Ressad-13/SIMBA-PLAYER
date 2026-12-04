// Outils de bibliothèque : doublons, sauvegarde / restauration, vérification, M3U / JSON,
// écriture des tags MP3 (ID3v2.3), formats audio pris en charge.
// Aucune suppression n'est faite ici : ces fonctions renvoient des résultats, l'interface
// demande toujours confirmation avant d'agir.

/* ---------- Doublons ---------- */

const norm = (s = '') => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/\(.*?(remaster|version|edit|live|radio).*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

async function headHash(blob) {
  const buf = await blob.slice(0, 65536).arrayBuffer();
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

function fpDistance(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / a.length;
}

/**
 * Groupes de doublons probables, avec la raison et un niveau de certitude.
 * @returns {Promise<{ reason: string, level: 'certain'|'probable', tracks: object[] }[]>}
 */
export async function findDuplicates(tracks, onProgress) {
  const groups = [];
  const seen = new Set();
  const add = (list, reason, level) => {
    const fresh = list.filter((t) => !seen.has(t.id));
    if (fresh.length < 2 && list.length < 2) return;
    if (list.length >= 2 && list.some((t) => !seen.has(t.id))) {
      list.forEach((t) => seen.add(t.id));
      groups.push({ reason, level, tracks: list });
    }
  };
  // 1. Fichiers identiques (taille + empreinte SHA-256 du début du fichier)
  const bySize = new Map();
  for (const t of tracks) {
    const k = t.blob?.size;
    if (!k) continue;
    if (!bySize.has(k)) bySize.set(k, []);
    bySize.get(k).push(t);
  }
  let i = 0;
  for (const list of bySize.values()) {
    if (list.length > 1) {
      const byHash = new Map();
      for (const t of list) {
        try { const h = await headHash(t.blob); if (!byHash.has(h)) byHash.set(h, []); byHash.get(h).push(t); } catch { /* ignore */ }
      }
      for (const l of byHash.values()) add(l, 'Fichier identique', 'certain');
    }
    onProgress?.(++i, bySize.size);
  }
  // 2. Même titre + même artiste, durées proches (± 3 s)
  const byMeta = new Map();
  for (const t of tracks) {
    const k = `${norm(t.title)}|${norm(t.artist)}`;
    if (!byMeta.has(k)) byMeta.set(k, []);
    byMeta.get(k).push(t);
  }
  for (const list of byMeta.values()) {
    if (list.length < 2) continue;
    const close = list.filter((t) => list.some((u) => u !== t && Math.abs((u.duration || 0) - (t.duration || 0)) <= 3));
    if (close.length >= 2) add(close, 'Mêmes titre, artiste et durée', 'probable');
  }
  // 3. Empreintes audio proches (si les titres ont été analysés par le DJ Engine)
  const analyzed = tracks.filter((t) => t.fingerprint && !seen.has(t.id));
  for (let a = 0; a < analyzed.length; a++) {
    const grp = [analyzed[a]];
    for (let b = a + 1; b < analyzed.length; b++) {
      if (seen.has(analyzed[b].id)) continue;
      const d = fpDistance(analyzed[a].fingerprint, analyzed[b].fingerprint);
      if (d < 3 && Math.abs((analyzed[a].duration || 0) - (analyzed[b].duration || 0)) <= 5) grp.push(analyzed[b]);
    }
    if (grp.length > 1) add(grp, 'Empreinte audio très proche', 'probable');
  }
  return groups;
}

/* ---------- Sauvegarde / restauration ---------- */

const META_FIELDS = ['id', 'name', 'title', 'artist', 'album', 'genre', 'favorite', 'added', 'duration', 'rg', 'lyrics', 'lyricsOffset',
  'bpm', 'bpmConfidence', 'loudness', 'peakDb', 'fingerprint', 'analyzedAt', 'edited'];
const LS_KEYS = ['simba:playlists', 'simba:prefs', 'simba:sound', 'simba:stats', 'simba:settings', 'simba:themes', 'simba:downloads'];

/** Sauvegarde JSON : métadonnées, playlists, réglages, statistiques (sans les fichiers audio). */
export function buildBackup(tracks) {
  const storage = {};
  for (const k of LS_KEYS) { try { const v = localStorage.getItem(k); if (v != null) storage[k] = JSON.parse(v); } catch { /* ignore */ } }
  return {
    app: 'SIMBA PLAYER', format: 1, createdAt: new Date().toISOString(),
    tracks: tracks.map((t) => {
      const o = {};
      for (const f of META_FIELDS) if (t[f] !== undefined) o[f] = t[f];
      o.size = t.blob?.size || 0;
      return o;
    }),
    storage,
  };
}

/**
 * Restaure une sauvegarde : réglages, playlists et statistiques, et réapplique les métadonnées
 * aux titres présents (rapprochés par identifiant, sinon nom de fichier + taille).
 * Aucun titre n'est supprimé ; les titres absents de l'appareil sont listés.
 */
export function restoreBackup(data, tracks, { storage = true } = {}) {
  if (!data || data.app !== 'SIMBA PLAYER' || !Array.isArray(data.tracks)) throw new Error('Ce fichier n’est pas une sauvegarde SIMBA PLAYER.');
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const byName = new Map(tracks.map((t) => [`${t.name}|${t.blob?.size}`, t]));
  const updated = [], missing = [];
  const idMap = new Map();
  for (const m of data.tracks) {
    const t = byId.get(m.id) || byName.get(`${m.name}|${m.size}`);
    if (!t) { missing.push(m); continue; }
    idMap.set(m.id, t.id);
    for (const f of META_FIELDS) if (f !== 'id' && m[f] !== undefined) t[f] = m[f];
    updated.push(t);
  }
  if (storage && data.storage) {
    for (const [k, v] of Object.entries(data.storage)) {
      if (!LS_KEYS.includes(k)) continue;
      let val = v;
      if (k === 'simba:playlists' && Array.isArray(v)) val = v.map((p) => ({ ...p, trackIds: p.trackIds.map((id) => idMap.get(id) || id) }));
      try { localStorage.setItem(k, JSON.stringify(val)); } catch { /* ignore */ }
    }
  }
  return { updated, missing };
}

/** Vérification : fichiers illisibles et références invalides dans les playlists / la file. */
export async function checkIntegrity(tracks, playlists, queue) {
  const ids = new Set(tracks.map((t) => t.id));
  const broken = [];
  for (const t of tracks) {
    if (!t.blob || !t.blob.size) { broken.push({ track: t, why: 'fichier vide ou absent' }); continue; }
    try { await t.blob.slice(0, 16).arrayBuffer(); } catch { broken.push({ track: t, why: 'fichier illisible' }); }
  }
  const badRefs = [];
  for (const p of playlists) {
    const bad = p.trackIds.filter((id) => !ids.has(id));
    if (bad.length) badRefs.push({ playlist: p, ids: bad });
  }
  const badQueue = queue.filter((id) => !ids.has(id));
  const untitled = tracks.filter((t) => !t.title || t.artist === 'Artiste inconnu' || !t.genre || !t.art);
  return { broken, badRefs, badQueue, untitled };
}

/* ---------- M3U / JSON ---------- */

export function toM3U(name, list) {
  const lines = ['#EXTM3U', `#PLAYLIST:${name}`];
  for (const t of list) {
    lines.push(`#EXTINF:${Math.round(t.duration || -1)},${t.artist} - ${t.title}`);
    lines.push(t.name || `${t.artist} - ${t.title}`);
  }
  return lines.join('\n') + '\n';
}

/** Lit un M3U / M3U8 et rapproche les entrées des titres de la bibliothèque. */
export function parseM3U(text, tracks) {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  let name = null, info = null;
  const found = [], notFound = [];
  const base = (p) => p.split(/[\\/]/).pop();
  for (const l of lines) {
    if (l.startsWith('#PLAYLIST:')) { name = l.slice(10).trim(); continue; }
    if (l.startsWith('#EXTINF:')) { info = l.slice(l.indexOf(',') + 1).trim(); continue; }
    if (l.startsWith('#')) continue;
    const file = base(decodeURIComponent(l));
    const t = tracks.find((x) => x.name === file)
      || tracks.find((x) => norm(x.name) === norm(file))
      || (info && tracks.find((x) => norm(`${x.artist} - ${x.title}`) === norm(info)));
    if (t) found.push(t.id); else notFound.push(info || file);
    info = null;
  }
  return { name, ids: found, notFound };
}

export function playlistsToJSON(playlists, tracks) {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return {
    app: 'SIMBA PLAYER', type: 'playlists', format: 1, exportedAt: new Date().toISOString(),
    playlists: playlists.map((p) => ({
      name: p.name,
      tracks: p.trackIds.map((id) => byId.get(id)).filter(Boolean).map((t) => ({ title: t.title, artist: t.artist, album: t.album || '', file: t.name, duration: Math.round(t.duration || 0) })),
    })),
  };
}

export function playlistsFromJSON(data, tracks) {
  if (!data || !Array.isArray(data.playlists)) throw new Error('Fichier de playlists invalide.');
  return data.playlists.map((p) => {
    const ids = [], missing = [];
    for (const e of p.tracks || []) {
      const t = tracks.find((x) => x.name === e.file) || tracks.find((x) => norm(x.title) === norm(e.title) && norm(x.artist) === norm(e.artist));
      if (t) ids.push(t.id); else missing.push(`${e.artist} - ${e.title}`);
    }
    return { name: p.name, ids, missing };
  });
}

/* ---------- Écriture des tags MP3 (ID3v2.3) ---------- */

function frame(id, payload) {
  const h = new Uint8Array(10);
  h.set([...id].map((c) => c.charCodeAt(0)), 0);
  const n = payload.length;
  h[4] = (n >>> 24) & 255; h[5] = (n >>> 16) & 255; h[6] = (n >>> 8) & 255; h[7] = n & 255;
  const out = new Uint8Array(10 + n); out.set(h); out.set(payload, 10);
  return out;
}
function utf16(str) {
  const b = new Uint8Array(2 + str.length * 2);
  b[0] = 0xff; b[1] = 0xfe;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); b[2 + i * 2] = c & 255; b[3 + i * 2] = c >> 8; }
  return b;
}
const textFrame = (id, s) => { const t = utf16(s); const p = new Uint8Array(1 + t.length); p[0] = 1; p.set(t, 1); return frame(id, p); };

/**
 * Renvoie un nouveau fichier MP3 avec les tags mis à jour (titre, artiste, album, genre, paroles, pochette).
 * L'ancien bloc ID3v2 est remplacé ; les données audio ne sont pas modifiées.
 */
export async function writeMp3Tags(blob, t) {
  const head = new Uint8Array(await blob.slice(0, 10).arrayBuffer());
  let audioStart = 0;
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
    audioStart = 10 + ((head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9]) + (head[5] & 0x10 ? 10 : 0);
  }
  const frames = [];
  if (t.title) frames.push(textFrame('TIT2', t.title));
  if (t.artist) frames.push(textFrame('TPE1', t.artist));
  if (t.album) frames.push(textFrame('TALB', t.album));
  if (t.genre) frames.push(textFrame('TCON', t.genre));
  if (t.lyrics) {
    // encodage UTF-16, langue « fra », description vide (BOM + 00 00), puis le texte
    const txt = utf16(t.lyrics);
    const desc = new Uint8Array([0, 0]);
    const full = new Uint8Array(4 + 2 + desc.length + txt.length);
    full[0] = 1; full.set([102, 114, 97], 1); full.set([0xff, 0xfe], 4); full.set(desc, 6); full.set(txt, 8);
    frames.push(frame('USLT', full));
  }
  if (t.art) {
    const img = new Uint8Array(await t.art.arrayBuffer());
    const mime = new TextEncoder().encode(t.art.type || 'image/jpeg');
    const p = new Uint8Array(1 + mime.length + 1 + 1 + 1 + img.length);
    let o = 0; p[o++] = 0; p.set(mime, o); o += mime.length; p[o++] = 0; p[o++] = 3; p[o++] = 0; p.set(img, o);
    frames.push(frame('APIC', p));
  }
  const body = frames.reduce((n, f) => n + f.length, 0) + 1024; // 1 Ko de marge (padding)
  const tag = new Uint8Array(10 + body);
  tag.set([0x49, 0x44, 0x33, 3, 0, 0], 0);
  tag[6] = (body >> 21) & 127; tag[7] = (body >> 14) & 127; tag[8] = (body >> 7) & 127; tag[9] = body & 127;
  let o = 10;
  for (const f of frames) { tag.set(f, o); o += f.length; }
  return new Blob([tag, blob.slice(audioStart)], { type: 'audio/mpeg' });
}

/* ---------- Formats audio ---------- */

export const FORMATS = [
  { name: 'MP3', ext: 'mp3', mime: 'audio/mpeg', tags: 'ID3v2 (titre, pochette, paroles, ReplayGain) · écriture possible' },
  { name: 'AAC / M4A', ext: 'm4a', mime: 'audio/mp4; codecs="mp4a.40.2"', tags: 'iTunes (titre, pochette, paroles)' },
  { name: 'ALAC (Apple Lossless)', ext: 'm4a', mime: 'audio/mp4; codecs="alac"', tags: 'iTunes' },
  { name: 'FLAC', ext: 'flac', mime: 'audio/flac', tags: 'Vorbis (titre, pochette, paroles, ReplayGain)' },
  { name: 'WAV', ext: 'wav', mime: 'audio/wav', tags: 'aucun tag lu (nom de fichier utilisé)' },
  { name: 'AIFF', ext: 'aiff', mime: 'audio/aiff', tags: 'nom de fichier utilisé' },
  { name: 'Opus', ext: 'opus', mime: 'audio/ogg; codecs="opus"', tags: 'nom de fichier utilisé' },
  { name: 'Ogg Vorbis', ext: 'ogg', mime: 'audio/ogg; codecs="vorbis"', tags: 'nom de fichier utilisé' },
  { name: 'WebM audio', ext: 'webm', mime: 'audio/webm; codecs="opus"', tags: 'nom de fichier utilisé' },
];

/** Prise en charge réelle sur cet appareil (canPlayType). */
export function formatSupport() {
  const a = document.createElement('audio');
  return FORMATS.map((f) => {
    const r = a.canPlayType(f.mime);
    return { ...f, support: r === 'probably' ? 'oui' : r === 'maybe' ? 'probable' : 'non' };
  });
}

/* ---------- Téléchargement d'un fichier généré ---------- */

export function saveFile(name, data, type = 'application/json') {
  const blob = data instanceof Blob ? data : new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], { type });
  const file = new File([blob], name, { type: blob.type || type });
  // iOS : la feuille de partage permet d'enregistrer dans Fichiers / iCloud Drive / AirDrop
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: name }).catch(() => download(file));
  return Promise.resolve(download(file));
}
function download(file) {
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Ouvre un sélecteur de fichier et renvoie le texte du fichier choisi. */
export function pickText(accept) {
  return new Promise((resolve) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept });
    i.onchange = async () => resolve(i.files[0] ? { name: i.files[0].name, text: await i.files[0].text() } : null);
    i.click();
  });
}
