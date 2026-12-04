// DOWNLOAD MANAGER — fichiers audio depuis une URL directe, légalement accessible.
// Utilise fetch() : le serveur doit autoriser l'accès (CORS). Aucun contournement de DRM,
// de protection d'accès ou de restriction de plateforme n'est fait ni envisagé.
// Pause / reprise par requête « Range » quand le serveur l'accepte.

const KEY = 'simba:downloads';
const AUDIO_RE = /\.(mp3|m4a|aac|flac|wav|ogg|opus|aiff?)(\?|#|$)/i;

export class DownloadManager {
  /** @param {{ onImport: (file: File) => Promise<void>, onChange: () => void }} api */
  constructor(api) {
    this.api = api;
    this.items = [];
    try { this.items = (JSON.parse(localStorage.getItem(KEY)) || []).map((i) => ({ ...i, state: i.state === 'running' ? 'paused' : i.state })); } catch { /* ignore */ }
    this.ctrl = new Map();   // id -> AbortController
    this.parts = new Map();  // id -> morceaux reçus (mémoire, pour la reprise)
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.items.slice(0, 100).map(({ id, url, name, state, received, total, error, at, imported }) => ({ id, url, name, state, received, total, error, at, imported })))); } catch { /* ignore */ }
    this.api.onChange();
  }

  /** Ajoute un téléchargement. */
  add(url) {
    let u;
    try { u = new URL(url.trim()); } catch { throw new Error('Adresse invalide.'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('Seules les adresses http(s) sont acceptées.');
    const name = decodeURIComponent(u.pathname.split('/').pop() || 'audio');
    const item = { id: `dl-${Date.now().toString(36)}`, url: u.href, name, state: 'queued', received: 0, total: 0, error: '', at: Date.now(), imported: false };
    this.items.unshift(item);
    this.save();
    this.start(item.id);
    return item;
  }

  async start(id) {
    const it = this.items.find((x) => x.id === id);
    if (!it || it.state === 'running') return;
    const ctrl = new AbortController();
    this.ctrl.set(id, ctrl);
    const parts = this.parts.get(id) || [];
    const already = parts.reduce((n, p) => n + p.length, 0);
    it.state = 'running'; it.error = '';
    this.save();
    try {
      const headers = already ? { Range: `bytes=${already}-` } : {};
      const res = await fetch(it.url, { signal: ctrl.signal, headers });
      if (!res.ok && res.status !== 206) throw new Error(`Le serveur a répondu ${res.status}${res.status === 403 ? ' (accès refusé)' : res.status === 404 ? ' (fichier introuvable)' : ''}.`);
      if (already && res.status !== 206) parts.length = 0; // pas de reprise possible : on recommence
      const type = res.headers.get('content-type') || '';
      if (!/audio|octet-stream/.test(type) && !AUDIO_RE.test(it.url)) throw new Error(`Ce lien ne renvoie pas un fichier audio (${type || 'type inconnu'}). Utilise un lien direct vers le fichier.`);
      const len = Number(res.headers.get('content-length')) || 0;
      it.total = res.status === 206 ? already + len : len;
      const reader = res.body.getReader();
      this.parts.set(id, parts);
      it.received = parts.reduce((n, p) => n + p.length, 0);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        it.received += value.length;
        if (!this.lastUi || Date.now() - this.lastUi > 250) { this.lastUi = Date.now(); this.api.onChange(); }
      }
      const blob = new Blob(parts, { type: type.startsWith('audio') ? type.split(';')[0] : guessType(it.name) });
      this.parts.delete(id);
      it.state = 'done';
      this.save();
      const fname = AUDIO_RE.test(it.name) ? it.name : `${it.name}.${extFor(blob.type)}`;
      await this.api.onImport(new File([blob], fname, { type: blob.type }));
      it.imported = true;
      this.save();
    } catch (e) {
      if (e.name === 'AbortError') { it.state = 'paused'; this.save(); return; }
      it.state = 'error';
      it.error = e instanceof TypeError
        ? 'Téléchargement bloqué : ce site n’autorise pas les applications web à récupérer le fichier (CORS), ou la connexion a échoué. Télécharge-le dans Safari puis importe-le depuis Fichiers.'
        : e.message;
      this.save();
    } finally {
      this.ctrl.delete(id);
    }
  }

  pause(id) { this.ctrl.get(id)?.abort(); }
  resume(id) { this.start(id); }
  remove(id) { this.pause(id); this.parts.delete(id); this.items = this.items.filter((x) => x.id !== id); this.save(); }
  clearFinished() { this.items = this.items.filter((x) => x.state !== 'done' && x.state !== 'error'); this.save(); }
}

function guessType(name) {
  const e = (name.split('.').pop() || '').toLowerCase();
  return { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', aif: 'audio/aiff', aiff: 'audio/aiff' }[e] || 'audio/mpeg';
}
function extFor(type) {
  return { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/aiff': 'aiff' }[type] || 'mp3';
}
