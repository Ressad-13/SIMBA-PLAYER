# SIMBA GENRE IQ (v25)

Reconnaissance du style par **analyse du son**, bibliothèque de **123 profils** d'égalisation et de traitement,
recommandation avec niveau de confiance, modes AUTO AI / HYBRID / MANUEL / ORIGINAL, éditeur 10 / 15 / 31 bandes
et paramétrique, Personal Sound DNA. Réutilise le SIMBA MASTERING ENGINE : **aucun second moteur audio**
(banque de filtres natifs insérée dans la chaîne existante, avant l'EQ tonale et le processeur DSP).

## Ce qui est réellement fait — et ce qui ne l'est pas
| Élément | Méthode | Fiabilité |
|---|---|---|
| Caractéristiques acoustiques | mesurées sur le signal décodé (22 kHz, même décodage que l'analyse de mastering) | réelle |
| Famille de production (drill, trap, boom bap, amapiano, raï moderne, house…) | classificateur local à **prototypes** (règles calibrées), confiance par softmax | moyenne ; « hésitation » affichée, plusieurs profils proposés |
| Scène / pays (rap FR, DZ, US…) | **non déductible du son seul** : choix parmi les profils de la famille d'après des indices affichés (tag, titre, langue du titre, préférences apprises) | dépend des indices ; dit « non déterminée par le son » sinon |
| Langue des paroles | non détectée (nécessiterait un modèle vocal) ; langue **du titre** seulement | indice faible, signalé |
| Apprentissage | **k plus proches voisins** sur les morceaux confirmés par l'utilisateur, sur l'appareil | réelle, s'améliore avec l'usage |
| Réseau de neurones | **aucun n'est intégré** (pas de modèle libre, léger et compatible avec l'iPhone hors ligne disponible) | — |

Aucun fichier n'est envoyé sur Internet. Les analyses sont mises en cache dans la bibliothèque (`track.gx`, versionné).

## Caractéristiques mesurées
Tempo (peigne 1/2/4 temps) et confiance, densité et roulements de charleys, **histogrammes synchronisés sur le temps**
(phase recalée toutes les 16 battues) : triolets, swing, grosse caisse sur chaque temps, syncopes, backbeat, dembow ;
basses tenues (808), part du sub, modulation syllabique (voix), caractère percussif, équilibre tonal 6 bandes,
LRA, PLR, corrélation, largeur.

## Bibliothèque
123 profils, 14 catégories, 24 familles acoustiques. Chaque profil : nom, catégorie, sous-genre, scène, région,
famille, **EQ graphique 10 bandes + 3 filtres paramétriques « signature »** (instruments et voix caractéristiques),
compression, largeur, excitateur, saturation, de-esser, transitoires, renfort de basses, intensité, description.
**Distinction vérifiée** : écart moyen ≥ 0,50 dB entre toutes les paires (courbe réelle + traitement), sur
40 fréquences — aucun doublon déguisé. Extensible : une ligne par profil (`js/genre-profiles.js`) ; profils perso
importables / exportables (JSON).

## Validation (navigateur de bureau, signaux de test)
| Essai | Résultat |
|---|---|
| 11 styles synthétiques (trap, drill, boom bap, house, reggaeton, amapiano, raï 6/8, rock, R&B, orchestre, voix) | bonne famille en tête : 10/11 (R&B classé « rap mélodique » : tempo lu au double) ; confiances 28–72 % |
| Même audio, noms différents (« Piste 01 » / « Drill DZ - wesh khoya ») | probabilités de style **identiques** (28,2 % / 21,5 %) ; seule la scène change, d'après les indices affichés |
| Apprentissage | après 1 confirmation (Drill DZ), un autre extrait du même style → Drill DZ ; un style différent n'est pas affecté |
| Changement de profil | transition progressive (~1,5 s), aucune coupure |
| ORIGINAL | 0 filtre actif, EQ tonale à 0 |
| AUTO sans intervention | profil appliqué automatiquement après l'analyse (12 filtres actifs) |
| Qualité (rendus mesurés par ffmpeg, profils US Trap, Atlanta, Podcast, Métal extrême) | −14,0 ±0,1 LUFS, True Peak ≤ −1,1 dBTP, LRA conservée |
| Non-régression (arrière-plan, reprise, crossfade, Bluetooth, vidéo, mastering) | OK |

**Non validé sur de vrais morceaux ni sur iPhone** : la précision réelle se mesurera sur ta bibliothèque
(chaque « Accepter / Refuser » améliore aussi l'apprentissage).

## Correctif lié (mastering)
A/B à niveau égal : le gain appliqué à l'original est désormais plafonné par sa crête vraie (il n'a pas de limiteur) ;
l'écran indique si l'égalisation de niveau est incomplète.

## Évolutions possibles
Modèle entraîné embarqué (ONNX / TensorFlow.js, licence compatible) pour les sous-genres ; reconnaissance de la langue
des paroles par modèle vocal local ; version native (Core ML).
