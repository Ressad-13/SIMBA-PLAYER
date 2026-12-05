// Pochettes originales : recherche par artiste + titre (catalogue Apple iTunes), choix par l'utilisateur.
// Seuls l'artiste et le titre sont envoyés (jamais le fichier audio). Aucune pochette n'est appliquée sans choix
// explicite, sauf dans la recherche groupée où seule une correspondance exacte (artiste ET titre) est appliquée.

const API = 'https://itunes.apple.com/search';

/** Normalisation pour comparer : minuscules, sans accents, sans « feat. », parenthèses ni ponctuation. */
export function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\((feat|ft|with|prod)[^)]*\)|\[[^\]]*\]|\b(feat|ft)\.? .*$/g, ' ')
    .replace(/&/g, ' et ').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Texte de recherche : artiste (s'il est connu) + titre nettoyé (sans extension ni numéro de piste). */
export function coverQuery(t) {
  const title = String(t.title || t.name || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/^\d{1,2}[\s.\-_]+/, '');
  const artist = t.artist && t.artist !== 'Artiste inconnu' ? t.artist : '';
  return `${artist} ${title}`.replace(/\((feat|ft)[^)]*\)/gi, '').replace(/\s+/g, ' ').trim();
}

/**
 * Pochettes candidates (doublons d'image retirés), de la plus pertinente à la moins pertinente.
 * @returns {Promise<Array<{art: string, thumb: string, title: string, artist: string, album: string, year: string, exact: boolean}>>}
 */
export async function searchCovers(t, { country = 'FR', limit = 10 } = {}) {
  const q = coverQuery(t);
  if (!q) return [];
  const url = `${API}?term=${encodeURIComponent(q)}&entity=song&limit=${limit}&country=${country}`;
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Recherche impossible (${res.status})`);
  const data = await res.json();
  const seen = new Set(), out = [];
  const nt = norm(t.title), na = t.artist && t.artist !== 'Artiste inconnu' ? norm(t.artist) : null;
  for (const r of data.results || []) {
    if (!r.artworkUrl100) continue;
    const art = r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.');
    if (seen.has(art)) continue;
    seen.add(art);
    const exact = norm(r.trackName) === nt && (!na || norm(r.artistName) === na || norm(r.artistName).includes(na) || na.includes(norm(r.artistName)));
    out.push({ art, thumb: r.artworkUrl100, title: r.trackName || '', artist: r.artistName || '', album: r.collectionName || '', year: (r.releaseDate || '').slice(0, 4), exact });
  }
  return out.sort((a, b) => b.exact - a.exact);
}

/** Téléchargement de l'image choisie (stockée avec le titre, donc disponible hors ligne). */
export async function fetchCover(url) {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Image inaccessible (${res.status})`);
  const blob = await res.blob();
  if (!/^image\//.test(blob.type)) throw new Error('Le fichier reçu n’est pas une image');
  return blob;
}
