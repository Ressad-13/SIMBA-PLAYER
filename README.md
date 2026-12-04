# SIMBA PLAYER

**YOUR MUSIC. YOUR RULES.** Lecteur de musique local pour iPhone, en application web installable (PWA).
Ta musique reste sur ton appareil : pas de compte, pas de serveur, pas de suivi.

## Fonctionnalités

- **Bibliothèque** : import depuis l'app Fichiers, lecture des titres, artistes, albums, genres, pochettes et paroles intégrés (MP3, M4A/AAC, FLAC), modification des infos, recherche, playlists, favoris, SIMBA MIX.
- **Lecture en cours** : pochette avec anneau néon, visualiseur réactif, **paroles synchronisées** (fichiers `.lrc` ou paroles intégrées), file d'attente réorganisable, gestes, minuteur de sommeil, vitesse, AirPlay, lecture en arrière-plan et commandes sur l'écran verrouillé.
- **Immersive Edition** : écran de démarrage cinématique, scène visuelle réactive derrière la pochette (Circular Pulse, Fluid Wave, Particle Universe, Spectrum Pro, 3D Immersive en WebGL), brume cinématique, pochette 3D avec halo et reflets, swipe qui suit le doigt, égaliseur visuel (activité mesurée par bande), réglages *Expérience visuelle*. Toutes les réactions viennent de la vraie analyse FFT du son.
- **SIMBA Sound Intelligence** : détection du genre (tags du fichier ou analyse audio) et réglage automatique du son, Bass Boost, Vocal Clarity, Dynamic Control.
- **Égaliseur avancé** : 9 bandes, Basses / Aigus / Balance, profils (dont les tiens), Crossfade, ReplayGain, Normalisation.
- **Statistiques** : temps d'écoute sur 7 jours / 30 jours / 12 mois, top artistes, top titres, **rétrospective annuelle** en diapositives.
- **Paramètres** : 5 thèmes, taille du texte, animations, effets 3D, mode performance, gestion du stockage, diagnostic de lecture.
- **SIMBA Studio** (Paramètres) : Smart Crossfade (vrai fondu enchaîné), Volume Intelligence (analyse du niveau, gain automatique, limiteur), égaliseur paramétrique avec courbe réelle, profils d'écouteurs, spatialisation SIMBA, **DJ Engine** (BPM, conseils de transition, mode DJ), gestes personnalisables, commande vocale, minuteur et réveil, détecteur de doublons, vérification et sauvegarde de la bibliothèque, Metadata Studio (écriture des tags MP3), téléchargements depuis une URL directe, synchronisation par fichier et playlists M3U/JSON, Theme Studio, mini lecteur, formats lus.
- **Lecture en cours** : vue **vinyle 3D** synchronisée, paroles **mot par mot** (karaoké) avec décalage par titre, suggestions dans la file d'attente, partage de l'écoute, pochette animée.
- **SIMBA Dual Playback** : vidéos MP4 / MOV / M4V importées depuis Fichiers, à regarder (VIDEO) ou à écouter comme un morceau (AUDIO ONLY), bascule instantanée sans coupure du son, plein écran, playlists mixtes. Aucun fichier converti ni dupliqué.
- **SIMBA MASTERING ENGINE** : vraie chaîne DSP temps réel (EQ dynamique, multibande, transitoires, excitateur, saturation, image stéréo, de-esser, normalisation LUFS, limiteur True Peak), adaptée à la mesure de chaque morceau, 9 profils, comparaison A/B à niveau égal, SIMBA SOUND STUDIO, export WAV masterisé.
- **SIMBA GENRE IQ** : style estimé par analyse du son (tempo, 808, charleys, triolets, dembow, voix…), 123 profils d’égalisation réellement distincts (rap FR / DZ / US, UK, afro, Maghreb, électro, classique…), recommandation avec confiance et alternatives, modes AUTO / HYBRID / MANUEL / ORIGINAL, éditeur 10-15-31 bandes et paramétrique, Personal Sound DNA.
- **SIMBA SOUND INTELLIGENCE** : modes ORIGINAL / AUTO / HYBRID / MANUAL ; en AUTO, chaque morceau reçoit seulement les traitements dont la mesure montre l’utilité (mesurable / protection), jamais d’amélioration subjective ; sections (intro, couplet, refrain…) et corrections de protection progressives ; profil sonore par morceau avec comparaison original / optimisé.
- **Hors ligne** : une fois chargée, l'app fonctionne sans connexion.

Limites de la version web sur iPhone : voir [`docs/LIMITES-IOS.md`](docs/LIMITES-IOS.md). Synchronisation en ligne : [`docs/CLOUD.md`](docs/CLOUD.md). Écouteurs sans fil : [`docs/BLUETOOTH.md`](docs/BLUETOOTH.md). Vidéos : [`docs/VIDEO.md`](docs/VIDEO.md). Mastering : [`docs/MASTERING.md`](docs/MASTERING.md). Genre IQ : [`docs/GENRE-IQ.md`](docs/GENRE-IQ.md). Optimisation morceau par morceau : [`docs/SOUND-INTELLIGENCE.md`](docs/SOUND-INTELLIGENCE.md).

## Installer sur iPhone

1. Ouvre l'adresse du site dans **Safari**.
2. Touche **Partager** › **Sur l'écran d'accueil**.
3. Lance SIMBA depuis son icône, puis **＋** pour importer ta musique depuis Fichiers.
   Pour les paroles synchronisées, importe en même temps un fichier `.lrc` portant le même nom que le morceau.

> Astuce : dans *Paramètres › Gestion des fichiers*, touche **Protéger le stockage** pour éviter qu'iOS ne vide la bibliothèque.

## Publier le site

C'est un site statique : aucune compilation n'est nécessaire, la racine du dépôt est servie telle quelle.
Il doit être servi en **HTTPS** (obligatoire pour l'installation et le mode hors ligne).

- **Netlify** (gratuit, fonctionne avec un dépôt privé) : *Add new site › Import an existing project › GitHub*, choisir ce dépôt, branche `main`, laisser *Build command* vide et *Publish directory* à `/`.
- **GitHub Pages** (gratuit si le dépôt est public) : *Settings › Pages › Deploy from a branch › `main` / (root)*.

## Tester en local

```bash
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

## Structure

| Dossier / fichier | Rôle |
|---|---|
| `index.html` | Structure de tous les écrans |
| `css/style.css` | Interface néon et thèmes |
| `js/app.js` | Navigation, bibliothèque, lecture |
| `js/audio.js` | Moteur audio (égaliseur, effets, analyseur) |
| `js/sound.js` | Sound Intelligence et égaliseur avancé |
| `js/nowplaying.js` | Gestes, minuteur, vitesse, AirPlay |
| `js/player.js` | Double lecteur pour la lecture en arrière-plan |
| `js/lyrics.js` · `js/recap.js` | Paroles (LRC) et rétrospective annuelle |
| `js/features.js` | Analyse audio commune (FFT, bandes, beat) et boucle d'animation |
| `js/scene.js` | Scène immersive (5 modes, WebGL) et ambiance réactive |
| `js/visualizer.js` | Spectrum Pro sous le titre, barres Sound Intelligence |
| `js/stats.js` · `js/settings.js` | Statistiques (dont Time Capsule) et paramètres |
| `js/tools.js` | Écrans SIMBA Studio |
| `js/crossfade.js` | Smart Crossfade (2e lecteur branché sur le même moteur) |
| `js/dj.js` | Analyse BPM / niveau sonore / empreinte, suggestions, mode DJ |
| `js/library.js` | Doublons, sauvegarde, vérification, M3U/JSON, écriture des tags MP3, formats |
| `js/downloads.js` · `js/voice.js` · `js/vinyl.js` | Téléchargements, commande vocale, vinyle 3D |
| `js/route.js` | Sortie audio, écouteurs sans fil, chien de garde du moteur |
| `js/video.js` | Dual Playback : image vidéo synchronisée, miniatures, formats |
| `js/master-worklet.js` · `js/mastering.js` · `js/studio.js` | SIMBA MASTERING ENGINE : DSP (AudioWorklet), adaptation, SIMBA SOUND STUDIO |
| `js/genre-profiles.js` · `js/genreiq.js` · `js/genreui.js` | SIMBA GENRE IQ : 123 profils, analyse du style, recommandation, éditeur, Sound DNA |
| `js/sound-intelligence.js` | SIMBA SOUND INTELLIGENCE : profil par morceau, empreinte du contenu, contrôle qualité (pilote le moteur existant, sans nœud audio propre) |
| `js/tags.js` | Lecture des métadonnées et pochettes |
| `js/db.js` | Stockage local (IndexedDB) |
| `sw.js` · `manifest.webmanifest` | Mode hors ligne et installation |
| `assets/` · `icons/` | Illustrations, écrans de lancement, icônes |
