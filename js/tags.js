// Lecture des métadonnées : ID3v2 (MP3), MP4/M4A, FLAC.
// Renvoie { title, artist, album, genre, picture: Blob|null, rg: dB|null, lyrics: texte|undefined }.

const ID3_GENRES = ['Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal',
  'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska',
  'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion', 'Trance',
  'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise', 'Alternative Rock', 'Bass',
  'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave',
  'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta',
  'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave',
  'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock'];

const read = (blob, start, end) => blob.slice(start, end).arrayBuffer().then((b) => new Uint8Array(b));
const ascii = (u, s, n) => String.fromCharCode(...u.subarray(s, s + n));

function decodeText(u, enc) {
  try {
    if (enc === 1 || enc === 2) {
      let le = enc === 1;
      let i = 0;
      if (enc === 1 && u[0] === 0xff && u[1] === 0xfe) { le = true; i = 2; } else if (enc === 1 && u[0] === 0xfe && u[1] === 0xff) { le = false; i = 2; }
      return new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(u.subarray(i)).replace(/\0+$/, '');
    }
    return new TextDecoder(enc === 3 ? 'utf-8' : 'latin1').decode(u).replace(/\0+$/, '');
  } catch { return ''; }
}

/** Position de fin de chaîne terminée par zéro (1 ou 2 octets selon l'encodage). */
function termEnd(u, start, enc) {
  if (enc === 1 || enc === 2) {
    for (let i = start; i + 1 < u.length; i += 2) if (u[i] === 0 && u[i + 1] === 0) return i;
  } else {
    for (let i = start; i < u.length; i++) if (u[i] === 0) return i;
  }
  return u.length;
}

function cleanGenre(g) {
  if (!g) return '';
  const m = g.match(/^\((\d+)\)(.*)$/);
  if (m) return m[2].trim() || ID3_GENRES[+m[1]] || '';
  if (/^\d+$/.test(g)) return ID3_GENRES[+g] || '';
  return g.split('\0')[0].trim();
}

function parseRg(v) {
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

async function id3(blob) {
  const h = await read(blob, 0, 10);
  if (ascii(h, 0, 3) !== 'ID3') return null;
  const ver = h[3];
  const size = (h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9];
  const u = await read(blob, 10, 10 + size);
  const out = {};
  let p = 0;
  if (h[5] & 0x40 && ver >= 3) { // en-tête étendu
    const ext = ver === 4 ? ((u[0] << 21) | (u[1] << 14) | (u[2] << 7) | u[3]) : ((u[0] << 24) | (u[1] << 16) | (u[2] << 8) | u[3]) + 4;
    p += ext;
  }
  const idLen = ver === 2 ? 3 : 4;
  const hdrLen = ver === 2 ? 6 : 10;
  while (p + hdrLen < u.length) {
    const id = ascii(u, p, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let len;
    if (ver === 2) len = (u[p + 3] << 16) | (u[p + 4] << 8) | u[p + 5];
    else if (ver === 4) len = (u[p + 4] << 21) | (u[p + 5] << 14) | (u[p + 6] << 7) | u[p + 7];
    else len = ((u[p + 4] << 24) | (u[p + 5] << 16) | (u[p + 6] << 8) | u[p + 7]) >>> 0;
    const body = u.subarray(p + hdrLen, p + hdrLen + len);
    p += hdrLen + len;
    if (!len) continue;
    const enc = body[0];
    const text = () => decodeText(body.subarray(1), enc);
    switch (id) {
      case 'TIT2': case 'TT2': out.title = text(); break;
      case 'TPE1': case 'TP1': out.artist = text().split('\0')[0]; break;
      case 'TALB': case 'TAL': out.album = text(); break;
      case 'TCON': case 'TCO': out.genre = cleanGenre(text()); break;
      case 'USLT': case 'ULT': {
        // enc, langue (3), description terminée par zéro, puis le texte
        const e = termEnd(body, 4, enc);
        const txt = decodeText(body.subarray(e + (enc === 1 || enc === 2 ? 2 : 1)), enc).trim();
        if (txt && !out.lyrics) out.lyrics = txt;
        break;
      }
      case 'TXXX': case 'TXX': {
        const e = termEnd(body, 1, enc);
        const desc = decodeText(body.subarray(1, e), enc).toUpperCase();
        const val = decodeText(body.subarray(e + (enc === 1 || enc === 2 ? 2 : 1)), enc);
        if (desc === 'REPLAYGAIN_TRACK_GAIN') out.rg = parseRg(val);
        else if (['LYRICS', 'UNSYNCEDLYRICS', 'SYNCEDLYRICS', 'USLT'].includes(desc) && val.trim() && !out.lyrics) out.lyrics = val.trim();
        break;
      }
      case 'APIC': case 'PIC': {
        if (out.picture) break;
        let q = 1, mime;
        if (id === 'PIC') { mime = ascii(body, 1, 3).toLowerCase() === 'png' ? 'image/png' : 'image/jpeg'; q = 4; } else {
          const e = termEnd(body, 1, 0);
          mime = ascii(body, 1, e - 1) || 'image/jpeg';
          if (!mime.includes('/')) mime = `image/${mime.toLowerCase()}`;
          q = e + 1;
        }
        q += 1; // type d'image
        q = termEnd(body, q, enc) + (enc === 1 || enc === 2 ? 2 : 1); // description
        out.picture = new Blob([body.slice(q)], { type: mime });
        break;
      }
      default: break;
    }
  }
  return out;
}

async function mp4(blob) {
  const h = await read(blob, 0, 12);
  if (ascii(h, 4, 4) !== 'ftyp') return null;
  // Recherche de l'atome moov au premier niveau
  let off = 0, moov = null;
  while (off < blob.size) {
    const a = await read(blob, off, off + 16);
    if (a.length < 8) break;
    let size = ((a[0] << 24) | (a[1] << 16) | (a[2] << 8) | a[3]) >>> 0;
    const type = ascii(a, 4, 4);
    let hdr = 8;
    if (size === 1) { size = Number(new DataView(a.buffer).getBigUint64(8)); hdr = 16; }
    if (size === 0) size = blob.size - off;
    if (size < hdr) break;
    if (type === 'moov') { moov = await read(blob, off + hdr, off + size); break; }
    off += size;
  }
  if (!moov) return null;
  const dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const find = (start, end, path) => {
    let p = start;
    while (p + 8 <= end) {
      const size = dv.getUint32(p);
      const type = ascii(moov, p + 4, 4);
      if (size < 8) return null;
      if (type === path[0]) {
        if (path.length === 1) return [p + 8, p + size];
        const inner = type === 'meta' ? p + 12 : p + 8;
        return find(inner, p + size, path.slice(1));
      }
      p += size;
    }
    return null;
  };
  const ilst = find(0, moov.length, ['udta', 'meta', 'ilst']);
  if (!ilst) return {};
  const out = {};
  let p = ilst[0];
  while (p + 8 <= ilst[1]) {
    const size = dv.getUint32(p);
    if (size < 8) break;
    const type = ascii(moov, p + 4, 4);
    const data = find(p + 8, p + size, ['data']);
    if (data) {
      const flags = dv.getUint32(data[0]) & 0xffffff;
      const val = moov.subarray(data[0] + 8, data[1]);
      const str = () => new TextDecoder().decode(val);
      if (type === '\xa9nam') out.title = str();
      else if (type === '\xa9ART' || (type === 'aART' && !out.artist)) out.artist = str();
      else if (type === '\xa9alb') out.album = str();
      else if (type === '\xa9gen') out.genre = str();
      else if (type === '\xa9lyr') out.lyrics = str();
      else if (type === 'gnre' && val.length >= 2) out.genre ||= ID3_GENRES[((val[0] << 8) | val[1]) - 1] || '';
      else if (type === 'covr' && !out.picture) out.picture = new Blob([val.slice()], { type: flags === 14 ? 'image/png' : 'image/jpeg' });
    } else if (type === '----') {
      const name = find(p + 8, p + size, ['name']);
      const d = find(p + 8, p + size, ['data']);
      if (name && d && new TextDecoder().decode(moov.subarray(name[0] + 4, name[1])).toUpperCase() === 'REPLAYGAIN_TRACK_GAIN') {
        out.rg = parseRg(new TextDecoder().decode(moov.subarray(d[0] + 8, d[1])));
      }
    }
    p += size;
  }
  return out;
}

async function flac(blob) {
  const h = await read(blob, 0, 4);
  if (ascii(h, 0, 4) !== 'fLaC') return null;
  const out = {};
  let off = 4;
  for (let n = 0; n < 64; n++) {
    const bh = await read(blob, off, off + 4);
    if (bh.length < 4) break;
    const last = bh[0] & 0x80, type = bh[0] & 0x7f;
    const len = (bh[1] << 16) | (bh[2] << 8) | bh[3];
    if (type === 4 || (type === 6 && !out.picture)) {
      const b = await read(blob, off + 4, off + 4 + len);
      const dv = new DataView(b.buffer);
      if (type === 4) {
        let p = 4 + dv.getUint32(0, true);
        const count = dv.getUint32(p, true); p += 4;
        for (let i = 0; i < count && p < b.length; i++) {
          const l = dv.getUint32(p, true); p += 4;
          const s = new TextDecoder().decode(b.subarray(p, p + l)); p += l;
          const k = s.slice(0, s.indexOf('=')).toUpperCase(), v = s.slice(s.indexOf('=') + 1);
          if (k === 'TITLE') out.title = v;
          else if (k === 'ARTIST' && !out.artist) out.artist = v;
          else if (k === 'ALBUM') out.album = v;
          else if (k === 'GENRE') out.genre = v;
          else if ((k === 'LYRICS' || k === 'UNSYNCEDLYRICS' || k === 'SYNCEDLYRICS') && !out.lyrics) out.lyrics = v;
          else if (k === 'REPLAYGAIN_TRACK_GAIN') out.rg = parseRg(v);
        }
      } else {
        let p = 4;
        const ml = dv.getUint32(p); p += 4;
        const mime = new TextDecoder().decode(b.subarray(p, p + ml)); p += ml;
        p += 4 + dv.getUint32(p) + 16; // description + dimensions
        const dl = dv.getUint32(p); p += 4;
        out.picture = new Blob([b.slice(p, p + dl)], { type: mime || 'image/jpeg' });
      }
    }
    off += 4 + len;
    if (last) break;
  }
  return out;
}

export async function readTags(blob) {
  for (const fn of [id3, mp4, flac]) {
    try {
      const r = await fn(blob);
      if (r) return r;
    } catch (e) { console.warn('Métadonnées illisibles', e); }
  }
  return {};
}
