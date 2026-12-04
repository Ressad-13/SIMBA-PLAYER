// Paroles : analyse du format LRC (synchronisé) ou texte simple.

/**
 * @param {string} text
 * @returns {{ synced: boolean, lines: { t: number|null, text: string }[] } | null}
 */
export function parseLyrics(text) {
  if (!text || !text.trim()) return null;
  let offset = 0;
  const timed = [];
  const plain = [];
  const stamp = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) { offset = Number(off[1]) / 1000; continue; }
    if (/^\[(ar|ti|al|by|au|length|re|ve|la|id|#):/i.test(raw)) continue; // en-têtes LRC
    const times = [...raw.matchAll(stamp)];
    const body = raw.replace(stamp, '');
    // LRC enrichi : <mm:ss.xx> devant chaque mot (synchronisation mot par mot)
    const wordRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
    const words = [...body.matchAll(wordRe)].map((w) => ({ t: Number(w[1]) * 60 + Number(w[2]) + (w[3] ? Number(w[3]) / 10 ** w[3].length : 0), text: w[4] })).filter((w) => w.text.trim());
    const content = body.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (times.length) {
      for (const m of times) {
        const frac = m[3] ? Number(m[3]) / 10 ** m[3].length : 0;
        timed.push({ t: Number(m[1]) * 60 + Number(m[2]) + frac, text: content, words: words.length ? words : null });
      }
    } else {
      plain.push({ t: null, text: raw.trim() });
    }
  }
  if (timed.length >= 2) {
    timed.sort((a, b) => a.t - b.t);
    const lines = timed.map((l) => ({ t: Math.max(0, l.t - offset), text: l.text, words: l.words ? l.words.map((w) => ({ t: Math.max(0, w.t - offset), text: w.text })) : null }));
    return { synced: true, wordSync: lines.some((l) => l.words), lines };
  }
  const lines = plain.length ? plain : timed;
  while (lines.length && !lines[0].text) lines.shift();
  while (lines.length && !lines.at(-1).text) lines.pop();
  return lines.length ? { synced: false, lines: lines.map((l) => ({ t: null, text: l.text })) } : null;
}

/** Index de la ligne en cours (recherche dichotomique). */
export function lineAt(lines, t) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t + 0.15) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

const norm = (s = '') => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Trouve le titre correspondant à un fichier .lrc / .txt (même nom de fichier, ou « artiste - titre »). */
export function matchLyricsFile(fileName, tracks) {
  const key = norm(fileName);
  return tracks.find((t) => norm(t.name) === key)
    || tracks.find((t) => norm(`${t.artist} - ${t.title}`) === key)
    || tracks.find((t) => norm(t.title) === key)
    || null;
}
