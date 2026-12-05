// Lecture d'archives .zip (dossiers compressés avec l'app Fichiers d'iOS, le Finder ou Windows) sans bibliothèque
// externe et sans charger l'archive entière en mémoire : seuls l'annuaire de l'archive puis chaque fichier voulu
// sont lus (Blob.slice). Méthodes prises en charge : « stocké » (0) et « deflate » (8), ZIP64 pour les grosses archives.

const td = new TextDecoder('utf-8');
const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', aif: 'audio/aiff', aiff: 'audio/aiff', alac: 'audio/mp4', mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', lrc: 'text/plain', txt: 'text/plain' };

export const isZip = (f) => /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';

const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);
const u64 = (v, o) => u32(v, o) + u32(v, o + 4) * 2 ** 32;
const view = async (blob, start, len) => new DataView(await blob.slice(start, start + len).arrayBuffer());

/** Entrées de l'archive (annuaire central). */
async function entries(file) {
  const tailLen = Math.min(file.size, 65557);
  const tail = await view(file, file.size - tailLen, tailLen);
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Archive .zip illisible');
  let count = u16(tail, eocd + 10), cdSize = u32(tail, eocd + 12), cdOff = u32(tail, eocd + 16);
  // ZIP64 : localisateur juste avant la fin d'annuaire
  if ((cdOff === 0xffffffff || count === 0xffff) && eocd >= 20 && u32(tail, eocd - 20) === 0x07064b50) {
    const z64 = await view(file, u64(tail, eocd - 12), 56);
    if (u32(z64, 0) === 0x06064b50) { count = u64(z64, 32); cdSize = u64(z64, 40); cdOff = u64(z64, 48); }
  }
  const cd = await view(file, cdOff, cdSize);
  const out = [];
  for (let p = 0, n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const method = u16(cd, p + 10), nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), cmtLen = u16(cd, p + 32);
    let csize = u32(cd, p + 20), size = u32(cd, p + 24), local = u32(cd, p + 42);
    const name = td.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    // Champ supplémentaire ZIP64 (tailles / position sur 64 bits)
    for (let e = p + 46 + nameLen, end = e + extraLen; e + 4 <= end;) {
      const id = u16(cd, e), len = u16(cd, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) { size = u64(cd, q); q += 8; }
        if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
        if (local === 0xffffffff) { local = u64(cd, q); }
      }
      e += 4 + len;
    }
    out.push({ name, method, csize, size, local });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}

/**
 * Fichiers de l'archive retenus par `keep(nom)` (sous-dossiers compris ; dossiers système ignorés).
 * Les fichiers « stockés » ne sont pas copiés (découpe directe de l'archive) ; les autres sont décompressés un par un.
 */
export async function unzip(file, keep = () => true, onEntry) {
  const list = (await entries(file)).filter((e) => !e.name.endsWith('/') && !/(^|\/)(__MACOSX|\.)/.test(e.name) && keep(e.name));
  const files = [];
  for (const e of list) {
    const lh = await view(file, e.local, 30);
    if (u32(lh, 0) !== 0x04034b50) continue;
    const start = e.local + 30 + u16(lh, 26) + u16(lh, 28);
    const raw = file.slice(start, start + e.csize);
    let blob;
    if (e.method === 0) blob = raw;
    else if (e.method === 8 && typeof DecompressionStream !== 'undefined') blob = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    else continue; // méthode non prise en charge
    const base = e.name.split('/').pop();
    const ext = (base.split('.').pop() || '').toLowerCase();
    files.push(new File([blob], base, { type: MIME[ext] || '', lastModified: file.lastModified }));
    onEntry?.(files.length, list.length);
  }
  return files;
}
