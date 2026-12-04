// SIMBA VOICE CONTROL — reconnaissance vocale du système (Web Speech API).
// Sur iPhone : Safari / app installée, nécessite que Siri & la dictée soient activés.
// Le micro n'est utilisé que pendant l'écoute (bouton), après autorisation explicite.
// Si l'API est absente, `supported` vaut false et l'interface propose la recherche au clavier.

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export const VOICE_HELP = [
  ['« lecture » / « play »', 'reprend la lecture'],
  ['« pause » / « stop »', 'met en pause'],
  ['« suivant » / « précédent »', 'change de titre'],
  ['« joue Soolking »', 'cherche et lance (titre, artiste, album)'],
  ['« aléatoire » / « répète »', 'modes de lecture'],
  ['« j’aime » / « favori »', 'ajoute aux favoris'],
  ['« paroles »', 'affiche les paroles'],
];

export class VoiceControl {
  /** @param {{ run: (cmd: { action: string, query?: string }) => string|void, onState: (s: { listening: boolean, text?: string, error?: string }) => void }} api */
  constructor(api) {
    this.api = api;
    this.supported = !!SR;
    this.listening = false;
  }

  /** Interprète une phrase en commande. */
  static parse(text) {
    const t = text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, ' ').replace(/[.,!?]/g, '').replace(/\s+/g, ' ').trim();
    const m = t.match(/^(?:joue|jouer|lance|lancer|mets|mettre|play|ecoute|ecouter)\s+(.+)$/);
    if (m && !/^(la musique|la lecture|en pause|pause|en lecture|play|la suite)$/.test(m[1])) return { action: 'search', query: m[1].replace(/^(le titre|la chanson|l album|l artiste|de|du|des)\s+/, '') };
    if (/\b(suivant|suivante|next|passe|zappe)\b/.test(t)) return { action: 'next' };
    if (/\b(precedent|precedente|previous|reviens|retour)\b/.test(t)) return { action: 'prev' };
    if (/\b(pause|stop|arrete|tais toi|silence)\b/.test(t)) return { action: 'pause' };
    if (/\b(lecture|play|reprends|reprendre|joue|continue)\b/.test(t)) return { action: 'play' };
    if (/\b(aleatoire|shuffle|melange)\b/.test(t)) return { action: 'shuffle' };
    if (/\b(repete|repeter|boucle|repeat)\b/.test(t)) return { action: 'repeat' };
    if (/\b(j aime|jaime|favori|coeur|like)\b/.test(t)) return { action: 'favorite' };
    if (/\b(paroles|karaoke|lyrics)\b/.test(t)) return { action: 'lyrics' };
    return { action: 'unknown', query: text };
  }

  start() {
    if (!this.supported) { this.api.onState({ listening: false, error: 'La reconnaissance vocale n’est pas disponible ici. Active Siri et la dictée (Réglages › Siri), ou utilise la recherche.' }); return; }
    if (this.listening) { this.stop(); return; }
    const r = new SR();
    this.rec = r;
    r.lang = 'fr-FR';
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.continuous = false;
    let final = '';
    r.onstart = () => { this.listening = true; this.api.onState({ listening: true, text: '' }); };
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const tx = e.results[i][0].transcript;
        if (e.results[i].isFinal) final += tx; else interim += tx;
      }
      this.api.onState({ listening: true, text: final || interim });
    };
    r.onerror = (e) => {
      const msg = { 'not-allowed': 'Micro refusé. Autorise-le dans Réglages › Safari › Micro (ou dans les réglages du site).', 'service-not-allowed': 'Reconnaissance vocale désactivée : active Siri et la dictée dans les Réglages.', 'no-speech': 'Je n’ai rien entendu.', network: 'La reconnaissance vocale a besoin d’Internet sur cet appareil.' }[e.error] || `Erreur de reconnaissance (${e.error}).`;
      this.api.onState({ listening: false, error: msg });
    };
    r.onend = () => {
      this.listening = false;
      if (final.trim()) {
        const cmd = VoiceControl.parse(final);
        const feedback = this.api.run(cmd);
        this.api.onState({ listening: false, text: final, done: feedback || '' });
      } else this.api.onState({ listening: false });
    };
    try { r.start(); } catch (e) { this.api.onState({ listening: false, error: e.message }); }
  }

  stop() { try { this.rec?.stop(); } catch { /* ignore */ } this.listening = false; }
}
