// SIMBA GENRE IQ — bibliothèque de profils d'égalisation et de traitement.
// Chaque profil est un point de départ : le moteur mesure toujours le morceau lui-même (mastering.js).
// Format compact d'une ligne :
//   [id, nom, catégorie, sous-genre, scène, région, famille acoustique,
//    EQ graphique 10 bandes (dB @ 31, 62, 125, 250, 500, 1k, 2k, 4k, 8k, 16k),
//    compression (×), largeur stéréo, excitateur, saturation, de-esser, transitoires, renfort de basses,
//    intensité, description, indices de métadonnées (regex), langue]
// Les familles acoustiques sont celles que l'analyse du son sait distinguer (genreiq.js).
// La liste est extensible : ajouter une ligne suffit.

export const EQ10_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const CATEGORIES = {
  'rap-fr': 'Rap français', 'rap-dz': 'Rap algérien & maghrébin', 'rap-us': 'Rap américain', uk: 'Scène UK',
  afro: 'Afro & Caraïbes', rnb: 'R&B, Soul & Funk', maghreb: 'Maghreb & Orient', pop: 'Pop & Variété',
  rock: 'Rock & Métal', electro: 'Électro', jazz: 'Jazz & Blues', classical: 'Classique', acoustic: 'Acoustique & Monde', voice: 'Voix & parole',
  custom: 'Mes profils',
};

export const FAMILIES = {
  trap: 'Trap (808 tenues, charleys rapides)', drill: 'Drill (triolets, 808 glissantes)', boombap: 'Boom bap (swing, caisse claire)',
  melodic: 'Rap mélodique (voix, nappes)', cloud: 'Cloud / lo-fi', afro: 'Afro (afrobeats, afro trap)', amapiano: 'Amapiano (log drums)',
  dembow: 'Dembow (reggaeton, dancehall)', reggae: 'Reggae', garage: 'UK garage / grime', rnb: 'R&B', soul: 'Soul / funk',
  'maghreb-pop': 'Maghreb moderne (raï, pop orientale)', 'maghreb-trad': 'Maghreb traditionnel (chaâbi, andalou)',
  pop: 'Pop', rock: 'Rock', metal: 'Métal', house: 'House / techno', dnb: 'Drum & bass / dubstep', ambient: 'Ambient',
  jazz: 'Jazz', classical: 'Classique', acoustic: 'Acoustique', voice: 'Voix / parole',
};

/* eslint-disable max-len */
const ROWS = [
  // ---------- Rap français ----------
  ['fr-melodic', 'Rap mélodique FR', 'rap-fr', 'Rap mélodique', 'France', 'FR', 'melodic', '2 2.5 1.5 -0.5 -1 0 1.5 2 1.5 1', 0.8, 1.1, 0.15, 0.05, 'auto', 0, 0.1, 0.8, 'Équilibre entre voix autotunée, mélodie et basses rondes.', 'rap.?m[eé]lo|pop.?urbaine', 'fr'],
  ['fr-drill', 'Drill française', 'rap-fr', 'Drill', 'France', 'FR', 'drill', '2.5 2 0 -1.5 -1 0.5 2 2.5 1 0.5', 1, 1, 0.1, 0.08, 'auto', 0.15, 0, 0.85, '808 glissantes maîtrisées, voix devant, triolets de charleston nets.', 'drill', 'fr'],
  ['fr-trap', 'Trap française', 'rap-fr', 'Trap', 'France', 'FR', 'trap', '3 2.5 0.5 -1 -1.5 0 1 2 2 1.5', 1, 1.05, 0.12, 0.1, 'auto', 0.2, 0.05, 0.85, 'Gestion des 808 et des transitoires, charleys brillants.', 'trap', 'fr'],
  ['fr-boombap', 'Boom bap français', 'rap-fr', 'Boom bap', 'France', 'FR', 'boombap', '1 1.5 2 1 0 1 1.5 1 -0.5 -1', 0.9, 0.95, 0.05, 0.15, 'auto', 0.25, 0, 0.8, 'Médiums précis, caisse claire et grosse caisse texturées, aigus adoucis.', 'boom.?bap', 'fr'],
  ['fr-conscient', 'Rap conscient FR', 'rap-fr', 'Rap conscient', 'France', 'FR', 'boombap', '0.5 1 1 0 -0.5 1 2.5 2 0.5 0', 0.8, 1, 0.08, 0.05, 'on', 0.1, 0, 0.7, 'L’intelligibilité du texte avant tout.', 'conscient|lyrical', 'fr'],
  ['fr-street', 'Rap street FR', 'rap-fr', 'Rap street', 'France', 'FR', 'trap', '2.5 2 1 -0.5 -1 0.5 1.5 1.5 1 0.5', 1.1, 1, 0.08, 0.12, 'auto', 0.2, 0.05, 0.85, 'Basses épaisses et voix frontale, mix compact.', 'street|hardcore', 'fr'],
  ['fr-commercial', 'Rap commercial FR', 'rap-fr', 'Rap commercial', 'France', 'FR', 'melodic', '2 2 0.5 -1 -0.5 0.5 1.5 2 2 2', 1, 1.15, 0.15, 0.06, 'auto', 0.1, 0.05, 0.8, 'Brillant et large, prêt pour la radio.', 'hit|radio', 'fr'],
  ['fr-afro', 'Rap afro FR / Afro trap', 'rap-fr', 'Afro trap', 'France', 'FR', 'afro', '2 2.5 1 -0.5 -1 0 1 1.5 2 1', 0.9, 1.15, 0.1, 0.06, 'auto', 0.1, 0.05, 0.8, 'Percussions afro dansantes, basses rondes, voix chantée.', 'afro.?trap|afro', 'fr'],
  ['fr-cloud', 'Cloud rap FR', 'rap-fr', 'Cloud rap', 'France', 'FR', 'cloud', '1.5 2 1 0 -1 -1 0 1 2.5 2.5', 0.6, 1.25, 0.15, 0.05, 'auto', 0, 0.05, 0.7, 'Atmosphère vaporeuse, aigus aériens, largeur.', 'cloud', 'fr'],
  ['fr-oldschool', 'Rap FR années 90', 'rap-fr', 'Rap old school', 'France', 'FR', 'boombap', '0.5 1 2 1.5 0.5 0.5 1 0.5 -1 -2', 0.8, 0.9, 0, 0.2, 'auto', 0.2, 0, 0.75, 'Samples chauds, médiums denses, aigus vintage.', 'old.?school|90', 'fr'],
  // ---------- Rap algérien & maghrébin ----------
  ['dz-modern', 'Rap DZ moderne', 'rap-dz', 'Rap algérien moderne', 'Algérie', 'DZ', 'melodic', '2 2 1 -0.5 -0.5 0.5 2 2 1 0.5', 0.9, 1.05, 0.1, 0.06, 'auto', 0.1, 0.05, 0.8, 'Équilibre voix, basses et instruments.', 'dz|alg[eé]r|bled|rap.?dz', 'dz'],
  ['dz-melodic', 'DZ Melodic Studio', 'rap-dz', 'Rap DZ mélodique', 'Algérie', 'DZ', 'melodic', '1.5 2 1 0 -0.5 0.5 2 2.5 1.5 1', 0.8, 1.1, 0.15, 0.04, 'on', 0.05, 0.05, 0.8, 'Voix mélodique très présente, nappes orientales claires.', 'dz|alg[eé]r|m[eé]lo', 'dz'],
  ['dz-trap', 'Trap DZ', 'rap-dz', 'Trap DZ', 'Algérie', 'DZ', 'trap', '3 3 0.5 -1 -1.5 0 1.5 2 1.5 1', 1, 1.05, 0.1, 0.1, 'auto', 0.2, 0.05, 0.85, 'Basses profondes contrôlées, percussions trap.', 'trap.?dz|dz', 'dz'],
  ['dz-drill', 'Drill DZ', 'rap-dz', 'Drill DZ', 'Algérie', 'DZ', 'drill', '3.5 2.5 -0.5 -2 -1 0.5 2.5 3 1 0', 1.05, 1, 0.1, 0.08, 'auto', 0.15, 0, 0.85, 'Glissades de 808 tenues, voix tranchante.', 'drill.?dz|dz', 'dz'],
  ['dz-underground', 'Rap underground DZ', 'rap-dz', 'Underground algérien', 'Algérie', 'DZ', 'boombap', '1 1.5 1.5 1 0 1 1.5 1 0 -0.5', 0.8, 0.95, 0, 0.2, 'auto', 0.2, 0, 0.75, 'Texture brute, médiums chargés, peu d’effets.', 'underground', 'dz'],
  ['dz-rai', 'Rap influencé raï', 'rap-dz', 'Rap raï', 'Algérie', 'DZ', 'maghreb-pop', '1.5 1.5 0.5 0 0 1 2 2 1.5 1', 0.8, 1.1, 0.1, 0.04, 'on', 0.05, 0, 0.75, 'Mélodies et voix raï préservées, synthés orientaux clairs.', 'ra[iï]', 'dz'],
  ['dz-chaabi', 'Rap influencé chaâbi', 'rap-dz', 'Rap chaâbi', 'Algérie', 'DZ', 'maghreb-pop', '0.5 1 1 0.5 0 1.5 2 1.5 1 0.5', 0.7, 1, 0.05, 0.05, 'auto', 0.05, 0, 0.7, 'Mandole et percussions naturelles mises en valeur.', 'cha[aâ]bi', 'dz'],
  ['dz-francoalg', 'Rap franco-algérien', 'rap-dz', 'Rap franco-algérien', 'France / Algérie', 'FR-DZ', 'melodic', '2.5 2 0.5 -1 -0.5 1 2 1.5 1 1', 0.9, 1.1, 0.1, 0.06, 'auto', 0.1, 0.05, 0.8, 'Production française, mélodies et voix d’influence algérienne.', 'dz|alg[eé]r', 'fr'],
  ['dz-kabyle', 'Rap kabyle', 'rap-dz', 'Rap kabyle', 'Kabylie', 'DZ', 'boombap', '0.5 1 1.5 0.5 0 1 2 1.5 1.5 1', 0.7, 1.05, 0.1, 0, 'auto', 0.1, 0, 0.7, 'Instruments acoustiques et clarté vocale préservés.', 'kabyl|amazigh|tamazight', 'kab'],
  ['dz-maghreb', 'Rap maghrébin', 'rap-dz', 'Rap maghrébin', 'Maghreb', 'MA-DZ-TN', 'trap', '1.5 2.5 1.5 0 -1 0 1 1.5 1.5 1.5', 0.9, 1.15, 0.1, 0.08, 'auto', 0.15, 0.05, 0.8, 'Basses chaudes et percussions orientales.', 'maghr|maroc|tunis|dz', 'ar'],
  ['dz-oriental', 'Rap oriental autotune', 'rap-dz', 'Rap oriental', 'Maghreb', 'MA-DZ-TN', 'maghreb-pop', '1.5 2 0.5 -0.5 0 0.5 2.5 3 2 1', 0.85, 1.15, 0.15, 0.04, 'on', 0.05, 0, 0.8, 'Voix autotunée brillante, ornements orientaux.', 'oriental|autotune', 'ar'],
  // ---------- Rap américain ----------
  ['us-trap', 'US Trap', 'rap-us', 'Trap', 'États-Unis', 'US', 'trap', '3.5 3 0 -1.5 -1.5 0 1 2 2 1.5', 1.1, 1.05, 0.12, 0.1, 'auto', 0.2, 0.05, 0.85, '808 puissantes, charleys roulés, voix compacte.', 'trap', 'en'],
  ['us-atl', 'Atlanta Trap', 'rap-us', 'Trap', 'Atlanta', 'US', 'trap', '4 3 -0.5 -2 -1.5 0 1 2.5 2.5 1.5', 1.15, 1.05, 0.12, 0.08, 'auto', 0.25, 0, 0.9, '808 profondes contrôlées, roulements de charleys brillants.', 'atlanta|atl', 'en'],
  ['us-memphis', 'Memphis Rap', 'rap-us', 'Memphis', 'Memphis', 'US', 'boombap', '2.5 2.5 1.5 0.5 0 -0.5 0 0.5 -1 -2', 1, 0.9, 0, 0.25, 'auto', 0.2, 0.05, 0.8, 'Texture lo-fi, cowbell et percussions granuleuses.', 'memphis|phonk', 'en'],
  ['us-detroit', 'Detroit Rap', 'rap-us', 'Detroit', 'Detroit', 'US', 'trap', '2.5 2 0 -1 -0.5 1 2.5 2 1 0.5', 1.1, 1, 0.08, 0.06, 'auto', 0.3, 0, 0.85, 'Flow rapide : présence vocale et précision rythmique.', 'detroit', 'en'],
  ['us-chidrill', 'Chicago Drill', 'rap-us', 'Drill', 'Chicago', 'US', 'drill', '3 2.5 0 -1 -1 0.5 1.5 2 1 0.5', 1.1, 1, 0.08, 0.1, 'auto', 0.2, 0.05, 0.85, 'Basses sombres, caisses claires sèches.', 'chicago|chiraq', 'en'],
  ['us-bkdrill', 'Brooklyn Drill', 'rap-us', 'Drill', 'New York', 'US', 'drill', '3.5 2.5 -0.5 -1.5 -1 0.5 2 2 1.5 1', 1.1, 1, 0.1, 0.08, 'auto', 0.15, 0, 0.9, '808 glissantes à la UK, voix agressive en avant.', 'brooklyn|bronx|ny drill', 'en'],
  ['us-westcoast', 'West Coast Hip-Hop', 'rap-us', 'West Coast', 'Los Angeles', 'US', 'boombap', '2.5 3 1.5 0 -0.5 0 1 1.5 1 0.5', 0.9, 1.1, 0.06, 0.08, 'auto', 0.15, 0.1, 0.8, 'Basses rondes et groove, synthés doux.', 'west.?coast|l\\.?a\\.?', 'en'],
  ['us-eastcoast', 'East Coast Hip-Hop', 'rap-us', 'East Coast', 'New York', 'US', 'boombap', '1.5 2 1.5 0.5 0 1 1.5 1 0 -0.5', 0.9, 1, 0.04, 0.1, 'auto', 0.2, 0, 0.8, 'Breaks secs, samples et médiums articulés.', 'east.?coast', 'en'],
  ['us-boombap', 'Boom Bap US', 'rap-us', 'Boom bap', 'New York', 'US', 'boombap', '1 2 2.5 1 0 1 1 0.5 -0.5 -1.5', 0.9, 0.95, 0, 0.2, 'auto', 0.3, 0, 0.8, 'Articulation des médiums et des batteries échantillonnées.', 'boom.?bap', 'en'],
  ['us-gfunk', 'G-Funk', 'rap-us', 'G-Funk', 'Californie', 'US', 'boombap', '2 3 2 0.5 0 -0.5 0.5 1 2 1.5', 0.8, 1.2, 0.1, 0.06, 'auto', 0.1, 0.1, 0.8, 'Basse synthé moelleuse, lead aigu sifflé.', 'g.?funk', 'en'],
  ['us-conscious', 'Conscious Hip-Hop', 'rap-us', 'Conscious', 'États-Unis', 'US', 'boombap', '1.5 2 1 0 0 0.5 1.5 1.5 1 0.5', 0.8, 1, 0.06, 0.05, 'on', 0.1, 0, 0.7, 'Texte clair, production organique.', 'conscious', 'en'],
  ['us-melodic', 'Melodic Rap US', 'rap-us', 'Rap mélodique', 'États-Unis', 'US', 'melodic', '2.5 2.5 1 -0.5 -1 0 1.5 2.5 2 1.5', 0.9, 1.15, 0.15, 0.05, 'auto', 0.1, 0.05, 0.85, 'Voix chantée brillante sur 808 ronde.', 'melodic', 'en'],
  ['us-rage', 'Rage / Hyperpop rap', 'rap-us', 'Rage', 'États-Unis', 'US', 'trap', '3 2 0 -1 -0.5 0.5 1.5 2.5 3 2.5', 1.2, 1.2, 0.1, 0.2, 'auto', 0.2, 0, 0.85, 'Synthés saturés, aigus agressifs maîtrisés.', 'rage|hyperpop', 'en'],
  ['us-southern', 'Southern / Crunk', 'rap-us', 'Southern', 'Sud des États-Unis', 'US', 'trap', '3.5 3.5 1 -0.5 -1 0 0.5 1.5 1.5 1', 1.1, 1, 0.06, 0.1, 'auto', 0.2, 0.1, 0.85, 'Grosses basses et chants de foule.', 'crunk|southern|dirty south', 'en'],
  // ---------- Scène UK ----------
  ['uk-drill', 'UK Drill', 'uk', 'Drill', 'Londres', 'UK', 'drill', '3 2 -1 -1.5 -0.5 1 2 1.5 0 -1', 1.05, 1, 0.08, 0.08, 'auto', 0.15, 0, 0.85, '808 glissantes, rythmique décalée, voix sombre.', 'uk drill|london', 'en'],
  ['uk-garage', 'UK Garage Rap', 'uk', 'UK Garage', 'Londres', 'UK', 'garage', '2 2.5 1 -0.5 -1 0 1 2 2 1.5', 0.9, 1.1, 0.12, 0.05, 'auto', 0.2, 0.05, 0.8, '2-step syncopé, basses rebondissantes.', 'garage|2.?step|ukg', 'en'],
  ['uk-grime', 'Grime', 'uk', 'Grime', 'Londres', 'UK', 'garage', '2.5 2 0 -1 0 1 2 2.5 1.5 0.5', 1.1, 1, 0.08, 0.15, 'auto', 0.25, 0, 0.85, 'Synthés carrés à 140 BPM, flow rapide.', 'grime', 'en'],
  ['uk-afroswing', 'UK Afroswing', 'uk', 'Afroswing', 'Londres', 'UK', 'afro', '1.5 2.5 1.5 0 -1 0 1 2 2 0.5', 0.85, 1.15, 0.1, 0.05, 'auto', 0.1, 0.05, 0.8, 'Groove afro chanté, basses chaudes.', 'afroswing|afro.?bash', 'en'],
  ['uk-jersey', 'Jersey Club', 'uk', 'Jersey club', 'New Jersey / UK', 'US-UK', 'house', '3 2 0 -1 -1 0.5 1.5 2.5 2 1.5', 1.1, 1.1, 0.1, 0.08, 'auto', 0.3, 0, 0.85, 'Kicks rebondissants, samples découpés.', 'jersey', 'en'],
  // ---------- Afro & Caraïbes ----------
  ['afro-amapiano', 'Amapiano', 'afro', 'Amapiano', 'Afrique du Sud', 'ZA', 'amapiano', '3 2.5 2 -0.5 -1 -0.5 0.5 1.5 2 1.5', 0.9, 1.2, 0.1, 0.05, 'auto', 0.1, 0.1, 0.85, 'Log drums ronds, shakers fins, larges nappes.', 'amapiano|piano', ''],
  ['afro-afrobeats', 'Afrobeats', 'afro', 'Afrobeats', 'Nigeria / Ghana', 'NG', 'afro', '2 2 1.5 0 -0.5 0 1 2 2 1', 0.85, 1.15, 0.12, 0.05, 'auto', 0.15, 0.05, 0.8, 'Percussions vives, voix chantée, basses chaudes.', 'afrobeats|naija|afro.?pop', 'en'],
  ['afro-afrobeat', 'Afrobeat (Fela)', 'afro', 'Afrobeat', 'Nigeria', 'NG', 'soul', '0.5 1.5 2 1 0.5 1 1.5 1 0.5 0', 0.7, 1, 0.05, 0.1, 'auto', 0.15, 0, 0.7, 'Cuivres et percussions live, groove organique.', 'afrobeat\\b|fela', 'en'],
  ['afro-house', 'Afro House', 'afro', 'Afro house', 'Afrique', 'AF', 'house', '2.5 2.5 1 -1 -1 0 0.5 1.5 2 2', 0.9, 1.2, 0.12, 0.05, 'auto', 0.15, 0.05, 0.8, 'Kick régulier, percussions tribales, espace.', 'afro.?house', ''],
  ['afro-coupe', 'Coupé-décalé', 'afro', 'Coupé-décalé', 'Côte d’Ivoire', 'CI', 'afro', '2.5 2 1 0 -0.5 0 1 2 2.5 1', 1, 1.1, 0.12, 0.06, 'auto', 0.2, 0.05, 0.8, 'Énergique : percussions claires et aigus vifs.', 'coup[eé].?d[eé]cal[eé]', 'fr'],
  ['afro-ndombolo', 'Ndombolo / Rumba', 'afro', 'Rumba congolaise', 'RD Congo', 'CD', 'afro', '1.5 2 1 0 0 0.5 2 2.5 1.5 0', 0.8, 1.1, 0.08, 0.04, 'auto', 0.1, 0, 0.75, 'Guitares sebene claires, percussions vives.', 'ndombolo|rumba|sebene', 'fr'],
  ['afro-pop', 'Afro-pop', 'afro', 'Afro-pop', 'Afrique', 'AF', 'afro', '1.5 2 1 -0.5 -0.5 0.5 1.5 2.5 2 1.5', 0.85, 1.15, 0.12, 0.05, 'auto', 0.1, 0.05, 0.8, 'Voix pop en avant sur rythmique afro.', 'afro.?pop', ''],
  ['car-dancehall', 'Dancehall', 'afro', 'Dancehall', 'Jamaïque', 'JM', 'dembow', '3 3 0.5 -1 -1 0 1 2 1.5 1', 1, 1.05, 0.08, 0.08, 'auto', 0.2, 0.1, 0.85, 'Basses rondes, riddim percussif, voix toast.', 'dancehall|riddim', 'en'],
  ['car-reggaeton', 'Reggaeton', 'afro', 'Reggaeton', 'Porto Rico', 'PR', 'dembow', '2.5 3 1.5 -0.5 -1.5 -0.5 1 2.5 2 1', 1.05, 1.1, 0.1, 0.08, 'auto', 0.25, 0.05, 0.85, 'Rythme dembow appuyé, voix brillante.', 'reggaeton|dembow|perreo', 'es'],
  ['car-reggae', 'Reggae roots', 'afro', 'Reggae', 'Jamaïque', 'JM', 'reggae', '2 3 2 0.5 -0.5 -1 0 1 0.5 0', 0.7, 1, 0.04, 0.1, 'auto', 0.1, 0.1, 0.75, 'Basse ronde dominante, skank et one drop.', 'reggae|roots|dub', 'en'],
  ['car-kompa', 'Kompa / Zouk', 'afro', 'Kompa', 'Antilles / Haïti', 'HT', 'afro', '1 2 2 0.5 -0.5 -0.5 1 1.5 1 1.5', 0.8, 1.15, 0.08, 0.05, 'auto', 0.1, 0.05, 0.75, 'Groove chaloupé, voix douce, basses rondes.', 'kompa|zouk', 'fr'],
  // ---------- R&B, Soul & Funk ----------
  ['rnb-contemp', 'R&B contemporain', 'rnb', 'R&B', 'États-Unis', 'US', 'rnb', '2 2.5 1 -0.5 -1 0 1 1.5 2 2', 0.8, 1.2, 0.12, 0.04, 'on', 0, 0.05, 0.8, 'Voix soyeuse, basses profondes, aigus aérés.', 'r.?n.?b|rnb', 'en'],
  ['rnb-90s', 'R&B années 90', 'rnb', 'R&B 90s', 'États-Unis', 'US', 'rnb', '1.5 2.5 2 0.5 -0.5 0 1 1 0.5 0', 0.8, 1.05, 0.05, 0.1, 'auto', 0.1, 0.05, 0.75, 'Chaleur analogique, médiums ronds.', 'r.?n.?b|new jack', 'en'],
  ['rnb-neosoul', 'Neo-soul', 'rnb', 'Neo-soul', 'États-Unis', 'US', 'soul', '1 2 2 1 0 0 0.5 1 1 0.5', 0.6, 1.1, 0.05, 0.1, 'auto', 0.1, 0, 0.7, 'Rhodes, basse feutrée, batterie souple.', 'neo.?soul', 'en'],
  ['soul-classic', 'Soul classique', 'rnb', 'Soul', 'États-Unis', 'US', 'soul', '0 1 1.5 1.5 0.5 1 1 0.5 -0.5 -1', 0.6, 0.95, 0, 0.15, 'auto', 0.1, 0, 0.7, 'Cuivres et voix vintage, médiums chauds.', 'soul|motown', 'en'],
  ['funk', 'Funk', 'rnb', 'Funk', 'États-Unis', 'US', 'soul', '1 2 1.5 0 -0.5 0.5 1.5 2 1 0.5', 0.8, 1, 0.06, 0.08, 'auto', 0.25, 0.05, 0.8, 'Slap, guitares rythmiques, batterie claquante.', 'funk', 'en'],
  ['gospel', 'Gospel', 'rnb', 'Gospel', 'États-Unis', 'US', 'soul', '0.5 1.5 1.5 0.5 0 0.5 1.5 1.5 1.5 1', 0.7, 1.2, 0.08, 0.04, 'on', 0.05, 0, 0.7, 'Chœurs amples, orgue, voix puissantes.', 'gospel', 'en'],
  ['rnb-alt', 'R&B alternatif', 'rnb', 'Alt R&B', 'International', '', 'rnb', '2.5 2 0.5 -0.5 -1 -0.5 0 1 2.5 3', 0.7, 1.25, 0.15, 0.05, 'auto', 0, 0.05, 0.75, 'Production sombre et aérée, sub dominant.', 'alt.?r.?n.?b', 'en'],
  // ---------- Maghreb & Orient ----------
  ['rai-modern', 'Raï moderne', 'maghreb', 'Raï moderne', 'Algérie (Oran)', 'DZ', 'maghreb-pop', '2 2 1 0 -0.5 0.5 2 2.5 1.5 1', 0.9, 1.1, 0.1, 0.05, 'on', 0.1, 0.05, 0.8, 'Synthés, voix autotunée, darbouka électronique.', 'ra[iï]', 'dz'],
  ['rai-trad', 'Raï traditionnel', 'maghreb', 'Raï traditionnel', 'Algérie (Oran)', 'DZ', 'maghreb-trad', '0 0.5 1 1 0.5 1.5 2 1 0 -1', 0.6, 0.95, 0, 0.1, 'auto', 0.1, 0, 0.65, 'Gasba, guellal et voix rugueuse préservés.', 'ra[iï]|gasba|bedoui', 'dz'],
  ['rai-love', 'Raï sentimental', 'maghreb', 'Raï love', 'Algérie', 'DZ', 'maghreb-pop', '1.5 2 1.5 0.5 -0.5 0 1.5 2 2 1.5', 0.8, 1.2, 0.12, 0.04, 'on', 0, 0.05, 0.75, 'Voix émotive en avant, nappes larges.', 'ra[iï]|love', 'dz'],
  ['chaabi-dz', 'Chaâbi algérien', 'maghreb', 'Chaâbi', 'Alger', 'DZ', 'maghreb-trad', '-0.5 0.5 1 1 0.5 1.5 2 1.5 0.5 0', 0.5, 1, 0, 0, 'auto', 0.05, 0, 0.6, 'Mandole, banjo, derbouka : médiums naturels, dynamique respectée.', 'cha[aâ]bi|alg[eé]rois', 'dz'],
  ['chaabi-ma', 'Chaâbi marocain', 'maghreb', 'Chaâbi marocain', 'Maroc', 'MA', 'maghreb-pop', '0.5 1 1.5 0.5 0 1 2 2 1 0.5', 0.7, 1.05, 0.05, 0.05, 'auto', 0.15, 0, 0.7, 'Violon, percussions festives, voix nasale claire.', 'cha[aâ]bi|maroc', 'ar'],
  ['kabyle-modern', 'Kabyle moderne', 'maghreb', 'Kabyle moderne', 'Kabylie', 'DZ', 'maghreb-pop', '1 1.5 1 0 0 1 2 2 1.5 1', 0.75, 1.1, 0.1, 0.04, 'auto', 0.1, 0, 0.75, 'Mandole et derbouka modernisés, voix claire.', 'kabyl|amazigh|tamazight', 'kab'],
  ['kabyle-trad', 'Kabyle traditionnel', 'maghreb', 'Kabyle traditionnel', 'Kabylie', 'DZ', 'maghreb-trad', '-0.5 0 1 1 0.5 1 2 1.5 1 0.5', 0.5, 1, 0, 0, 'auto', 0.05, 0, 0.6, 'Instruments acoustiques, chant naturel, pas d’effet.', 'kabyl|amazigh|achewiq', 'kab'],
  ['andalou', 'Andalou (nouba)', 'maghreb', 'Andalou', 'Maghreb', 'DZ-MA-TN', 'maghreb-trad', '-1 0 0.5 1 1 1 1.5 1 0.5 0.5', 0.3, 1.05, 0, 0, 'off', 0, 0, 0.5, 'Ensemble acoustique, grande dynamique : aucun effet.', 'andalou|nouba|gharnati|malouf|san[aâ]a', 'ar'],
  ['gnawa', 'Gnawa', 'maghreb', 'Gnawa', 'Maroc', 'MA', 'maghreb-trad', '1 2 2 1 0 0 1 1 0 -0.5', 0.6, 1, 0, 0.1, 'auto', 0.2, 0.05, 0.65, 'Guembri grave et qraqeb métalliques.', 'gna[ou]a|guembri', 'ar'],
  ['staifi', 'Staïfi', 'maghreb', 'Staïfi', 'Sétif', 'DZ', 'maghreb-pop', '1.5 1.5 1 0 0 1 2 2.5 2 1', 0.9, 1.05, 0.1, 0.05, 'auto', 0.2, 0, 0.8, 'Percussions festives, synthés aigus.', 'sta[iï]fi|s[eé]tif', 'dz'],
  ['khaleeji', 'Pop orientale / Khaleeji', 'maghreb', 'Pop orientale', 'Moyen-Orient', 'ME', 'maghreb-pop', '1.5 2 1.5 0.5 0 0.5 1.5 2 2 2', 0.8, 1.2, 0.12, 0.04, 'on', 0.1, 0.05, 0.75, 'Cordes orientales, percussions et voix brillantes.', 'khaleeji|oriental|arab pop', 'ar'],
  ['mahraganat', 'Mahraganat', 'maghreb', 'Mahraganat', 'Égypte', 'EG', 'maghreb-pop', '3 2.5 0.5 -1 0 1 2 3 2.5 1.5', 1.2, 1.05, 0.08, 0.2, 'auto', 0.2, 0, 0.85, 'Électro-chaabi saturé, voix autotunée criarde maîtrisée.', 'mahragan', 'ar'],
  // ---------- Pop & Variété ----------
  ['pop-modern', 'Pop moderne', 'pop', 'Pop', 'International', '', 'pop', '1.5 2 1 -0.5 -1 0 1 2 2 2', 0.9, 1.15, 0.15, 0.05, 'auto', 0.1, 0.05, 0.8, 'Brillante, large et punchy.', 'pop', ''],
  ['pop-variete', 'Variété française', 'pop', 'Variété', 'France', 'FR', 'pop', '0.5 1 1 0.5 0 0.5 1.5 1.5 1 0.5', 0.7, 1.05, 0.08, 0.04, 'auto', 0.05, 0, 0.7, 'Voix française claire, arrangements équilibrés.', 'vari[eé]t[eé]', 'fr'],
  ['chanson', 'Chanson française', 'pop', 'Chanson', 'France', 'FR', 'acoustic', '-0.5 0.5 1 0.5 0.5 1 2 1.5 0.5 0', 0.5, 1, 0.04, 0, 'on', 0, 0, 0.6, 'Le texte et la voix d’abord, instruments naturels.', 'chanson', 'fr'],
  ['kpop', 'K-pop', 'pop', 'K-pop', 'Corée du Sud', 'KR', 'pop', '2 2 0.5 -1 -0.5 0.5 1.5 2.5 2.5 2', 1.1, 1.2, 0.15, 0.06, 'auto', 0.2, 0.05, 0.85, 'Production dense et étincelante.', 'k.?pop', ''],
  ['pop80', 'Synthpop 80s', 'pop', 'Synthpop', 'International', '', 'pop', '1 1.5 1 0 0 0.5 1 1.5 2 1', 0.7, 1.2, 0.1, 0.08, 'auto', 0.1, 0, 0.7, 'Synthés analogiques, réverbe, batterie électronique.', 'synth.?pop|80', 'en'],
  ['indiepop', 'Indie pop', 'pop', 'Indie pop', 'International', '', 'pop', '0.5 1 1 0.5 0 0.5 1 1.5 1.5 1.5', 0.6, 1.15, 0.1, 0.06, 'auto', 0.05, 0, 0.65, 'Guitares claires, voix douce, son aéré.', 'indie', 'en'],
  ['dancepop', 'Dance pop', 'pop', 'Dance pop', 'International', '', 'house', '2.5 2 0.5 -1 -1 0 1 2 2 2', 1, 1.15, 0.12, 0.05, 'auto', 0.2, 0.05, 0.8, 'Kick en avant, refrains brillants.', 'dance', ''],
  ['ballad', 'Ballade pop', 'pop', 'Ballade', 'International', '', 'pop', '0.5 1.5 1.5 0.5 -0.5 0 1 1.5 1.5 1', 0.6, 1.15, 0.08, 0.03, 'on', 0, 0, 0.65, 'Piano et voix intimes, dynamique respectée.', 'ballad', ''],
  // ---------- Rock & Métal ----------
  ['rock-classic', 'Rock classique', 'rock', 'Rock', 'International', '', 'rock', '0.5 1.5 1.5 0.5 0 1 1.5 1.5 0.5 0', 0.7, 1.05, 0.06, 0.1, 'auto', 0.15, 0, 0.7, 'Guitares et batterie live, médiums riches.', 'rock', 'en'],
  ['hardrock', 'Hard rock', 'rock', 'Hard rock', 'International', '', 'rock', '1 2 1 -0.5 0 1 2 2 1 0.5', 0.9, 1.05, 0.06, 0.1, 'auto', 0.2, 0, 0.8, 'Guitares saturées puissantes, kick percutant.', 'hard.?rock', 'en'],
  ['indierock', 'Indie rock', 'rock', 'Indie rock', 'International', '', 'rock', '0.5 1 1 0.5 0.5 1 1 1.5 1.5 1', 0.7, 1.1, 0.08, 0.08, 'auto', 0.1, 0, 0.7, 'Guitares texturées, son brut et aéré.', 'indie.?rock|alternative', 'en'],
  ['punk', 'Punk', 'rock', 'Punk', 'International', '', 'rock', '0.5 1.5 1 0 0.5 1.5 2 1.5 0 -0.5', 1, 1, 0.04, 0.15, 'auto', 0.2, 0, 0.8, 'Énergie brute, médiums agressifs, aigus maîtrisés.', 'punk', 'en'],
  ['grunge', 'Grunge', 'rock', 'Grunge', 'Seattle', 'US', 'rock', '1 2 2 1.5 0.5 0 0.5 1 0.5 0', 0.8, 1.05, 0.04, 0.2, 'auto', 0.15, 0, 0.75, 'Guitares épaisses et sombres.', 'grunge', 'en'],
  ['metal', 'Métal', 'rock', 'Métal', 'International', '', 'metal', '1.5 2 0 -1.5 -1 0.5 1.5 2 1 0.5', 1, 1.1, 0.06, 0.05, 'auto', 0.25, 0, 0.85, 'Guitares saturées serrées : creux bas-médiums, attaque de la grosse caisse.', 'metal', 'en'],
  ['metal-extreme', 'Métal extrême', 'rock', 'Métal extrême', 'International', '', 'metal', '2 2 -0.5 -2 -1.5 0 1.5 2.5 1.5 0', 1.1, 1.1, 0.04, 0.05, 'auto', 0.3, 0, 0.85, 'Double pédale lisible, guitares très saturées.', 'death|black|thrash|extreme', 'en'],
  ['postrock', 'Post-rock', 'rock', 'Post-rock', 'International', '', 'rock', '1 1.5 1 0 -0.5 0 0.5 1 1.5 2', 0.4, 1.25, 0.08, 0.04, 'auto', 0, 0, 0.6, 'Montées dynamiques, guitares spatiales.', 'post.?rock', 'en'],
  ['folkrock', 'Rock acoustique', 'rock', 'Folk rock', 'International', '', 'acoustic', '0 1 1.5 1 0.5 0.5 1 1.5 1 0.5', 0.5, 1.1, 0.06, 0.04, 'auto', 0.1, 0, 0.6, 'Guitares acoustiques et batterie légère.', 'folk.?rock|acoustic rock', 'en'],
  // ---------- Électro ----------
  ['house', 'House', 'electro', 'House', 'International', '', 'house', '2.5 2.5 0.5 -1 -1 0 1 1.5 2 1.5', 0.9, 1.15, 0.1, 0.05, 'auto', 0.15, 0.05, 0.8, 'Kick à chaque temps, charleys ouverts, groove.', 'house', ''],
  ['deephouse', 'Deep house', 'electro', 'Deep house', 'International', '', 'house', '2.5 3 1.5 -0.5 -1 -0.5 0 1 1.5 1', 0.8, 1.2, 0.08, 0.05, 'auto', 0.1, 0.1, 0.75, 'Basses chaudes, accords feutrés.', 'deep', ''],
  ['techhouse', 'Tech house', 'electro', 'Tech house', 'International', '', 'house', '3 2.5 0 -1.5 -1 0 0.5 1.5 2 2', 1, 1.15, 0.1, 0.06, 'auto', 0.25, 0.05, 0.85, 'Percussions serrées, basse roulante.', 'tech.?house', ''],
  ['techno', 'Techno', 'electro', 'Techno', 'Berlin / Detroit', '', 'house', '3 2.5 0 -1 -0.5 0 0 1 1.5 1.5', 1, 1.1, 0.06, 0.1, 'auto', 0.2, 0.05, 0.85, 'Kick sourd et profond, textures industrielles.', 'techno', ''],
  ['trance', 'Trance', 'electro', 'Trance', 'International', '', 'house', '2 2 0.5 -1 -1 0 0.5 1.5 2.5 2.5', 0.9, 1.3, 0.15, 0.04, 'auto', 0.15, 0, 0.8, 'Nappes larges, leads brillants.', 'trance', ''],
  ['dnb', 'Drum & bass', 'electro', 'Drum & bass', 'Royaume-Uni', 'UK', 'dnb', '3 2.5 0 -1 -0.5 0 1 2 2 1.5', 1, 1.1, 0.1, 0.08, 'auto', 0.3, 0.05, 0.85, 'Breaks rapides, sub puissant.', 'drum.?(and|n|&).?bass|dnb|jungle', ''],
  ['dubstep', 'Dubstep', 'electro', 'Dubstep', 'Royaume-Uni', 'UK', 'dnb', '4 3 0 -1.5 -1 0 1 2 2 1.5', 1.1, 1.1, 0.08, 0.15, 'auto', 0.2, 0, 0.9, 'Wobbles saturés, sub énorme maîtrisé.', 'dubstep|riddim', ''],
  ['edm', 'EDM festival', 'electro', 'EDM', 'International', '', 'house', '3 2.5 0.5 -1.5 -1 0 1 2 2.5 2.5', 1.15, 1.25, 0.15, 0.06, 'auto', 0.2, 0.05, 0.9, 'Drops massifs, synthés larges.', 'edm|big.?room', ''],
  ['synthwave', 'Synthwave', 'electro', 'Synthwave', 'International', '', 'pop', '1.5 2 1 0 -0.5 0 0.5 1.5 2 1', 0.7, 1.25, 0.1, 0.1, 'auto', 0.1, 0, 0.7, 'Synthés rétro, batterie réverbérée.', 'synthwave|retrowave', ''],
  ['lofi', 'Lo-fi hip-hop', 'electro', 'Lo-fi', 'International', '', 'cloud', '1.5 2 1.5 0.5 0 -0.5 -0.5 -1 -1.5 -2', 0.6, 1, 0, 0.2, 'off', 0, 0.05, 0.6, 'Chaleur et grain préservés : aigus volontairement doux.', 'lo.?fi|chillhop', ''],
  ['ambient', 'Ambient', 'electro', 'Ambient', 'International', '', 'ambient', '0.5 1 0.5 0 0 0 0 0.5 1 1.5', 0.2, 1.3, 0.05, 0, 'off', 0, 0, 0.5, 'Textures et espace, aucune compression marquée.', 'ambient|drone', ''],
  ['chillout', 'Chillout / Downtempo', 'electro', 'Downtempo', 'International', '', 'ambient', '1.5 2 1 0 -0.5 0 0.5 1 1.5 1.5', 0.6, 1.2, 0.08, 0.04, 'auto', 0.05, 0.05, 0.65, 'Grooves lents, basses douces, espace.', 'chill|downtempo|trip.?hop', ''],
  // ---------- Jazz & Blues ----------
  ['jazz-acoustic', 'Jazz acoustique', 'jazz', 'Jazz', 'International', '', 'jazz', '0 0.5 1 0.5 0 0.5 1 1 0.5 0.5', 0.2, 1, 0.03, 0, 'off', 0, 0, 0.5, 'Contrebasse, piano, batterie aux balais : naturel.', 'jazz', 'en'],
  ['jazz-fusion', 'Jazz fusion', 'jazz', 'Jazz fusion', 'International', '', 'jazz', '1 1.5 1 0 0 0.5 1 1.5 1.5 1', 0.5, 1.1, 0.08, 0.04, 'auto', 0.1, 0, 0.65, 'Basse électrique, claviers, solos brillants.', 'fusion', 'en'],
  ['bigband', 'Big band', 'jazz', 'Big band', 'International', '', 'jazz', '0 1 1 0.5 0.5 1 1.5 1 0 -0.5', 0.4, 1.05, 0.04, 0.04, 'auto', 0.1, 0, 0.6, 'Sections de cuivres pleines.', 'big.?band|swing', 'en'],
  ['smoothjazz', 'Smooth jazz', 'jazz', 'Smooth jazz', 'International', '', 'jazz', '1 1.5 1.5 0.5 -0.5 0 0.5 1 1 0.5', 0.5, 1.15, 0.06, 0.03, 'auto', 0, 0, 0.6, 'Saxophone soyeux, basse ronde.', 'smooth', 'en'],
  ['blues', 'Blues', 'jazz', 'Blues', 'États-Unis', 'US', 'jazz', '0.5 1.5 1.5 1 0.5 0.5 1 0.5 0 -0.5', 0.5, 1, 0.03, 0.1, 'auto', 0.1, 0, 0.6, 'Guitare et voix chaudes, son vivant.', 'blues', 'en'],
  ['bossa', 'Bossa nova', 'jazz', 'Bossa nova', 'Brésil', 'BR', 'acoustic', '-0.5 0.5 1 0.5 0 0.5 1 1 1 1', 0.3, 1.05, 0.04, 0, 'auto', 0, 0, 0.55, 'Guitare nylon et voix douce.', 'bossa|samba|mpb', 'pt'],
  // ---------- Classique ----------
  ['symph', 'Orchestre symphonique', 'classical', 'Symphonique', 'International', '', 'classical', '0.5 0.5 0 0 0 0 0 0.5 0.5 0.5', 0, 1, 0, 0, 'off', 0, 0, 0.4, 'Restitution fidèle : aucune compression, dynamique intacte.', 'symphon|orchestr|philharmon', ''],
  ['piano', 'Piano solo', 'classical', 'Piano', 'International', '', 'classical', '0 0.5 0.5 -0.5 0 0 0.5 0.5 0.5 0', 0, 1, 0, 0, 'off', 0, 0, 0.4, 'Attaques et résonances du piano respectées.', 'piano|sonate|nocturne|[eé]tude', ''],
  ['chamber', 'Musique de chambre', 'classical', 'Chambre', 'International', '', 'classical', '-0.5 0 0.5 0.5 0 0 0.5 1 0.5 0', 0, 1, 0, 0, 'off', 0, 0, 0.4, 'Cordes détaillées, image naturelle.', 'quatuor|quartet|trio|chambre', ''],
  ['opera', 'Opéra / voix lyrique', 'classical', 'Opéra', 'International', '', 'classical', '-1 0 0.5 0 0 0.5 1 0.5 0 0', 0, 1, 0, 0, 'off', 0, 0, 0.4, 'Voix lyrique puissante sans dureté.', 'op[eé]ra|aria|lyrique', ''],
  ['baroque', 'Baroque', 'classical', 'Baroque', 'Europe', '', 'classical', '-1 -0.5 0 0.5 0.5 0.5 0.5 1 1 0.5', 0, 1, 0, 0, 'off', 0, 0, 0.4, 'Clavecin, cordes anciennes : clarté du contrepoint.', 'baroque|bach|vivaldi|haendel', ''],
  ['choral', 'Chorale', 'classical', 'Chorale', 'International', '', 'classical', '-1.5 -0.5 0.5 1 0.5 0 0.5 1 0.5 0', 0, 1.05, 0, 0, 'on', 0, 0, 0.4, 'Chœur ample, sifflantes adoucies.', 'choral|ch(oe|œ)ur|requiem|messe', ''],
  ['filmscore', 'Musique de film', 'classical', 'Musique de film', 'International', '', 'classical', '1.5 1.5 0.5 0 0 0 0 0.5 1 1', 0.3, 1.15, 0.04, 0, 'off', 0.05, 0.05, 0.5, 'Orchestre et percussions épiques, graves amples.', 'soundtrack|ost|film|score', ''],
  // ---------- Acoustique & Monde ----------
  ['guitvoice', 'Guitare-voix', 'acoustic', 'Guitare-voix', 'International', '', 'acoustic', '-1 0 1 0.5 0 0.5 1.5 1.5 1 0.5', 0.4, 1, 0.04, 0, 'on', 0, 0, 0.55, 'Intimité de la voix et de la guitare.', 'acoustic|unplugged|guitare', ''],
  ['folk', 'Folk', 'acoustic', 'Folk', 'International', '', 'acoustic', '-0.5 0.5 1 1 0.5 0.5 1 1 1 0.5', 0.4, 1.05, 0.04, 0.03, 'auto', 0.05, 0, 0.55, 'Instruments acoustiques chaleureux.', 'folk', ''],
  ['country', 'Country', 'acoustic', 'Country', 'États-Unis', 'US', 'acoustic', '0 1 1 0 0 1 1.5 2 1.5 0.5', 0.7, 1.05, 0.08, 0.04, 'auto', 0.1, 0, 0.65, 'Guitares twang, voix en avant.', 'country|bluegrass', 'en'],
  ['flamenco', 'Flamenco', 'acoustic', 'Flamenco', 'Espagne', 'ES', 'acoustic', '-1 0 0.5 0.5 0.5 1 2 2 1 0.5', 0.4, 1.05, 0.04, 0, 'auto', 0.2, 0, 0.6, 'Guitare et palmas percutantes, voix rauque.', 'flamenco|rumba', 'es'],
  ['celtic', 'Musique celtique', 'acoustic', 'Celtique', 'Irlande / Bretagne', '', 'acoustic', '-0.5 0 0.5 0.5 0.5 0.5 1 1.5 1.5 1', 0.4, 1.1, 0.05, 0, 'auto', 0.05, 0, 0.55, 'Violons, cornemuses, harpe : brillance naturelle.', 'celt|irish|breton', ''],
  ['salsa', 'Salsa / musique latine', 'acoustic', 'Salsa', 'Amérique latine', 'LATAM', 'afro', '1.5 2 0.5 -0.5 0 1.5 2 2.5 1.5 1', 0.8, 1.1, 0.08, 0.04, 'auto', 0.2, 0, 0.75, 'Cuivres, piano montuno et percussions latines.', 'salsa|cumbia|bachata|latin', 'es'],
  ['acapella', 'Chant a cappella', 'acoustic', 'A cappella', 'International', '', 'acoustic', '-2 -0.5 0.5 0.5 0 0.5 1.5 1.5 1 0.5', 0.4, 1.05, 0.03, 0, 'on', 0, 0, 0.5, 'Voix seules : naturel et sifflantes maîtrisées.', 'a.?cap+el+a|nasheed', ''],
  // ---------- Voix & parole ----------
  ['podcast', 'Podcast', 'voice', 'Podcast', 'International', '', 'voice', '-6 -3 0 0 -0.5 0.5 2 2 0.5 -1', 1, 1, 0, 0, 'on', 0, 0, 0.8, 'Voix claires et régulières, graves parasites retirés.', 'podcast|[eé]pisode', ''],
  ['audiobook', 'Livre audio', 'voice', 'Livre audio', 'International', '', 'voice', '-6 -2 0.5 0.5 0 0.5 1.5 1.5 0 -1', 0.9, 1, 0, 0, 'on', 0, 0, 0.7, 'Voix posée, confort d’écoute prolongée.', 'livre audio|audiobook|chapitre', ''],
  ['conference', 'Conférence / salle', 'voice', 'Conférence', 'International', '', 'voice', '-8 -4 -1 0 0 1 2.5 2 0 -2', 1.1, 1, 0, 0, 'on', 0, 0, 0.85, 'Intelligibilité maximale, résonances de salle réduites.', 'conf[eé]rence|cours|lecture|talk', ''],
  ['radio', 'Radio / talk', 'voice', 'Radio', 'International', '', 'voice', '-4 -1 1 0.5 0 0.5 1.5 2 1 0', 1.2, 1, 0, 0, 'on', 0, 0, 0.8, 'Voix radio présente et dense.', 'radio|interview|d[eé]bat', ''],
];
/* eslint-enable max-len */

/** Filtres paramétriques « signature » de chaque profil (fréquence:gain:Q) : instruments et voix caractéristiques. */
const SIG = {
  'fr-melodic': '180:-1.5:1.2 2800:1.5:1.6 11000:1:0.8',
  'fr-drill': '55:2:1.6 320:-2:1.4 3200:1.5:2',
  'fr-trap': '45:2:1.2 140:-1.5:1.5 9000:1.5:1',
  'fr-boombap': '200:2:1.4 900:1:1 12000:-2:0.7',
  'fr-conscient': '120:-1:1 2200:2:1.2 6500:-1.5:2',
  'fr-street': '65:2:1.4 450:-1:1 2500:1.5:1.4',
  'fr-commercial': '70:2:1.2 2200:1.5:1.2 14000:1.5:0.7',
  'fr-afro': '75:2.5:1.4 1200:-1:1.2 7000:1.5:1.4',
  'fr-cloud': '60:1.5:1 1500:-2:0.8 12000:2.5:0.7',
  'fr-oldschool': '250:2:1 4000:-1:1 9000:-2.5:0.8',
  'dz-modern': '60:1.5:1.2 600:-1:1.2 3500:2:1.4',
  'dz-melodic': '200:-1.5:1 3000:2.5:1.3 9500:1:0.9',
  'dz-trap': '40:2.5:1.4 250:-1.5:1.2 5000:1.5:1.4',
  'dz-drill': '62:3:2 380:-3:1.6 2700:2.5:1.8',
  'dz-underground': '140:2.5:1 1200:2:1.2 10000:-3:0.8',
  'dz-rai': '420:1.5:1.4 2600:2:1.4 8000:-1:1.5',
  'dz-chaabi': '300:1.5:1.2 1800:2:1.5 7000:-1:1.2',
  'dz-francoalg': '55:2:1.3 1000:1:1.2 3800:1.5:1.6',
  'dz-kabyle': '350:1.5:1.3 2200:2:1.4 12000:1.5:0.8',
  'dz-maghreb': '80:2:1.1 500:1:1.4 6000:1:1.2',
  'dz-oriental': '250:-2:1.2 3600:3:1.6 7500:-1:1.4',
  'us-trap': '38:3:1.2 180:-2:1.3 8000:1.5:1.2',
  'us-atl': '35:3:1.4 120:-2:1.6 10000:2:1',
  'us-memphis': '800:2:0.9 3000:-1.5:1 7000:-2:0.8',
  'us-detroit': '70:1.5:1.5 2500:2.5:1.6 5500:1:1.6',
  'us-chidrill': '48:2:1.5 400:-1.5:1.2 4000:1:2',
  'us-bkdrill': '60:3:1.8 300:-2.5:1.4 3500:2:1.5',
  'us-westcoast': '90:2.5:0.9 700:-1:1 6000:1.5:1.2',
  'us-eastcoast': '180:2:1.4 700:1:1.2 9000:-2:0.9',
  'us-boombap': '220:2.5:1.4 2000:1:1.5 11000:-2.5:0.7',
  'us-gfunk': '70:2:0.8 1200:-1.5:1 7500:2.5:1.4',
  'us-conscious': '100:-1:1 2000:2:1.3 5500:-1:2',
  'us-melodic': '55:2:1.2 2400:2:1.4 12000:1.5:0.8',
  'us-rage': '50:2:1.4 3000:1.5:1 8000:3:1.2',
  'us-southern': '45:3:1 300:-1:1 2000:1.5:1.2',
  'uk-drill': '58:2.5:1.9 280:-2.5:1.5 3000:1.5:2',
  'uk-garage': '100:2:1.2 2000:-1:1.2 8000:2:1.4',
  'uk-grime': '70:2:1.5 1500:2:1.2 5000:1.5:1.5',
  'uk-afroswing': '85:2.5:1.2 1800:-2:1.3 5500:2:1.6',
  'uk-jersey': '60:2.5:1.5 900:1.5:1.4 5000:1.5:1.4',
  'afro-amapiano': '110:3:1.6 500:-1.5:1.2 6000:2:1.5',
  'afro-afrobeats': '80:1.5:1.2 2500:1.5:1.3 7000:2:1.6',
  'afro-afrobeat': '250:1.5:1.1 1500:1.5:1 9000:-1:1',
  'afro-house': '65:2:1.3 800:1.5:1.3 9000:2:1.2',
  'afro-coupe': '110:2:1.4 4000:2.5:1.5 10000:2:1',
  'afro-ndombolo': '200:1:1.2 2800:2:1.6 6000:1:1.3',
  'afro-pop': '100:1.5:1.1 3500:2:1.3 12000:1.5:0.8',
  'car-dancehall': '65:3:1.2 600:-1:1.2 4000:1.5:1.5',
  'car-reggaeton': '55:2:1.3 1800:1:1.5 5500:2:1.5',
  'car-reggae': '80:3:0.9 900:-1.5:1 3000:1:1.2',
  'car-kompa': '120:2:1.1 1000:1:1.4 8000:1:1.2',
  'rnb-contemp': '50:2:1 1800:-1:1.2 11000:2:0.8',
  'rnb-90s': '150:1.5:1 2500:1:1.2 7000:-1:1',
  'rnb-neosoul': '220:1.5:1 3500:-1:1.2 9000:1:1',
  'soul-classic': '300:1.5:1 1500:1:1 6000:-1.5:1',
  'funk': '100:2:1.2 2200:2:1.4 6000:1:1.5',
  'gospel': '180:1:1 3000:1.5:1 10000:2:0.8',
  'rnb-alt': '40:3:1.2 800:-2:0.8 12000:2.5:0.8',
  'rai-modern': '80:1.5:1.2 450:1:1.4 3200:2:1.4',
  'rai-trad': '350:1.5:1.2 1800:2.5:1.4 9000:-1.5:1',
  'rai-love': '100:1.5:1 2400:2:1.2 10000:1.5:0.9',
  'chaabi-dz': '280:2:1.2 1500:1.5:1.2 4500:1:1.4',
  'chaabi-ma': '400:1.5:1.3 2500:2:1.4 7000:1:1.3',
  'kabyle-modern': '120:1.5:1.1 650:1.5:1.4 2400:2:1.4',
  'kabyle-trad': '320:2:1.3 2000:2:1.3 11000:1:0.9',
  'andalou': '250:1:1 1100:1:1 5000:1:1.2',
  'gnawa': '70:2.5:1.2 900:-1:1.2 5000:2:1.6',
  'staifi': '90:1.5:1.2 3800:2:1.5 8500:1.5:1.2',
  'khaleeji': '150:2:1.1 1600:2:1.3 12000:2:0.8',
  'mahraganat': '55:2.5:1.3 2800:2.5:1.4 6000:2:1.3',
  'pop-modern': '60:1.5:1 3000:1.5:1.2 12000:2:0.7',
  'pop-variete': '200:1:1 2500:1.5:1.2 8000:1:1.2',
  'chanson': '180:-1:1 2000:2:1.2 6000:-1:1.5',
  'kpop': '50:2:1.2 4000:2:1.2 13000:2.5:0.7',
  'pop80': '120:1:1 1500:2:1.2 6000:1.5:1.4',
  'indiepop': '250:1:1 3000:1:1.2 11000:2:0.8',
  'dancepop': '50:3:1.4 600:-1.5:1.2 10000:2:0.8',
  'ballad': '150:1:1 1800:1.5:1.2 9000:1.5:1',
  'rock-classic': '100:1.5:1.2 2500:2:1.2 8000:1:1.2',
  'hardrock': '80:2:1.3 400:-1.5:1.4 3000:2.5:1.3',
  'indierock': '200:1:1 1500:1.5:1.2 7000:1.5:1.4',
  'punk': '120:1.5:1.2 1500:2.5:1.2 6000:-1.5:1.2',
  'grunge': '150:2:1 600:1:1 4000:-1:1.2',
  'metal': '70:2:1.6 450:-2.5:1.2 3500:2:1.5',
  'metal-extreme': '60:2.5:1.8 400:-3:1.2 5000:2.5:1.4',
  'postrock': '100:1:1 800:-1:0.8 10000:2.5:0.8',
  'folkrock': '220:2:1.2 3500:1.5:1.4 6000:-1:1.3',
  'house': '55:2:1.3 300:-1.5:1.2 8000:1.5:1.4',
  'deephouse': '70:2:1 1000:-1.5:0.9 5000:1:1.2',
  'techhouse': '50:2.5:1.5 250:-2:1.4 7000:2:1.4',
  'techno': '45:2.5:1.4 2000:-1:1 6000:1.5:1.2',
  'trance': '60:1.5:1.2 2500:1.5:1 12000:2.5:0.8',
  'dnb': '45:2.5:1.4 180:-1.5:1.2 5000:2:1.4',
  'dubstep': '40:3:1.5 120:-2:1.5 2500:2:1.2',
  'edm': '50:2.5:1.2 400:-2:1 10000:2.5:0.9',
  'synthwave': '100:1.5:1 1200:1:1 8000:2:1',
  'lofi': '200:1.5:1 3000:-1.5:0.8 8000:-2.5:0.8',
  'ambient': '60:1:1 500:-1:0.8 12000:2:0.7',
  'chillout': '80:1.5:1 1500:-1:1 9000:1.5:1',
  'jazz-acoustic': '100:1:1 900:0.5:1 6000:0.5:1.2',
  'jazz-fusion': '70:1.5:1.2 1800:1.5:1.2 8000:1.5:1.2',
  'bigband': '300:1:1 1200:1.5:1.1 5000:1:1.3',
  'smoothjazz': '120:1.5:1 2000:1:1.2 9000:1:1',
  'blues': '200:1.5:1.1 1500:1.5:1.2 5000:-1:1.3',
  'bossa': '150:1.5:1 3000:-1:1.2 9000:1.5:1',
  'symph': '40:0.5:1 3000:-0.5:1 12000:0.5:0.8',
  'piano': '100:0.5:1 2500:0.5:1.2 7000:-0.5:1',
  'chamber': '250:0.5:1 4000:0.5:1.2 10000:0.5:0.9',
  'opera': '200:-0.5:1 3000:-1:1.5 6000:0.5:1.2',
  'baroque': '120:-0.5:1 5000:1:1.2 11000:0.5:0.8',
  'choral': '150:-1:1 2500:-0.5:1.2 7000:-1:1.5',
  'filmscore': '45:2:1 400:-0.5:1 9000:1:1',
  'guitvoice': '150:-1:1.2 2500:1.5:1.3 10000:1:0.9',
  'folk': '200:1:1.1 1500:1:1.2 7000:1:1.3',
  'country': '120:1:1 3000:2:1.3 8000:1:1.2',
  'flamenco': '250:1:1.2 2500:2:1.4 5000:1.5:1.4',
  'celtic': '300:1:1.2 3500:1.5:1.3 9000:1.5:1',
  'salsa': '100:1.5:1.2 1800:1.5:1.3 5000:2:1.4',
  'acapella': '120:-1.5:1 2500:1:1.2 6500:-1.5:1.6',
  'podcast': '120:-2:1.2 3000:2:1.3 7000:-1.5:1.8',
  'audiobook': '180:-1:1 2000:1.5:1.2 6500:-2:1.8',
  'conference': '250:-2:1.5 2500:2.5:1.2 8000:-2:1.5',
  'radio': '150:1.5:1.2 3500:2:1.3 9000:1:1.2',
};

const num = (s) => s.split(/\s+/).map(Number);
const sig = (id) => (SIG[id] || '').split(/\s+/).filter(Boolean).map((x) => { const [f, g, q] = x.split(':').map(Number); return { type: 'peaking', f, g, q }; });

export const PROFILES = ROWS.map((r) => ({
  id: r[0], name: r[1], cat: r[2], sub: r[3], scene: r[4], region: r[5], fam: r[6],
  eq10: num(r[7]), comp: r[8], width: r[9], exc: r[10], sat: r[11], deess: r[12], trans: r[13], bass: r[14],
  intensity: r[15], desc: r[16], meta: r[17] ? new RegExp(r[17], 'i') : null, lang: r[18] || '',
  sig: sig(r[0]),
}));

export const PROFILE_BY_ID = new Map(PROFILES.map((p) => [p.id, p]));

/** Caractéristiques lisibles d'un profil (dB moyens par zone). */
export function traits(p) {
  const e = p.eq10;
  return {
    bass: (e[0] + e[1] + e[2]) / 3, vocal: (e[5] + e[6] + e[7]) / 3, bright: (e[8] + e[9]) / 2,
    width: p.width, comp: p.comp,
  };
}

/** Toutes les bandes d'un profil : EQ graphique 10 bandes + filtres signature. */
export function profileBands(p) { return [...bandsFromEq10(p.eq10), ...(p.sig || [])]; }

/** Bandes paramétriques d'un profil de la bibliothèque (EQ graphique 10 bandes → filtres). */
export function bandsFromEq10(eq10) {
  return EQ10_FREQS.map((f, i) => ({
    type: i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking',
    f: i === 0 ? 45 : i === 9 ? 12000 : f, g: eq10[i], q: 1.41,
  }));
}

/** Fréquences ISO des égaliseurs graphiques 10 / 15 / 31 bandes et leur facteur Q. */
export const GRAPHIC = {
  10: { freqs: EQ10_FREQS, q: 1.41 },
  15: { freqs: [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000], q: 2.15 },
  31: { freqs: [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000], q: 4.32 },
};

/** Gain (dB) d'un filtre RBJ à la fréquence f (calcul exact, sans moteur audio). */
export function bandDb(b, f, fs = 48000) {
  if (!b.g && b.type !== 'highpass' && b.type !== 'lowpass') return 0;
  const shelf = b.type === 'lowshelf' || b.type === 'highshelf'; // Web Audio : pente S = 1 pour les plateaux (Q ignoré)
  const A = 10 ** (b.g / 40), w0 = (2 * Math.PI * b.f) / fs, cs = Math.cos(w0), sn = Math.sin(w0), al = sn / (2 * (shelf ? Math.SQRT1_2 : b.q || 0.707));
  let b0, b1, b2, a0, a1, a2;
  if (b.type === 'lowshelf' || b.type === 'highshelf') {
    const s = 2 * Math.sqrt(A) * al, sg = b.type === 'lowshelf' ? 1 : -1;
    b0 = A * ((A + 1) - sg * (A - 1) * cs + s); b1 = 2 * sg * A * ((A - 1) - sg * (A + 1) * cs); b2 = A * ((A + 1) - sg * (A - 1) * cs - s);
    a0 = (A + 1) + sg * (A - 1) * cs + s; a1 = -2 * sg * ((A - 1) + sg * (A + 1) * cs); a2 = (A + 1) + sg * (A - 1) * cs - s;
  } else { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  const w = (2 * Math.PI * f) / fs;
  const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2), dr = a0 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** Courbe totale (dB) d'une liste de bandes + préampli. */
export function curve(bands, freqs, pre = 0) {
  return freqs.map((f) => bands.reduce((s, b) => s + bandDb(b, f), pre));
}
