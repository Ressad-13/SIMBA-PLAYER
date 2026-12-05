# SIMBA Dance 3D — avatars procéduraux et danse synchronisée

Ouverture : menu **⋯** du lecteur → **SIMBA Dance 3D**.

## Modules

| Fichier | Rôle |
|---|---|
| `js/simba-avatar-generator.js` | Création des avatars par le code (Three.js) : corps à profils anatomiques, tête sculptée (yeux, paupières, cils, sourcils, nez, lèvres, oreilles), mains à 5 doigts articulés, coiffures, vêtements, chaussures, accessoires. Bibliothèque : `SIMBA_M01`, `SIMBA_F01`, `SIMBA_M02`, `SIMBA_F02`. Géométries et matériaux partagés ; maillages fusionnés par articulation. |
| `js/simba-avatar-animation.js` | Squelette articulé (50 pivots) et contrôleur de poses : limites articulaires réelles, jambes en cinématique inverse (pieds ancrés), colonne répartie, lissage par articulation. |
| `js/simba-music-dance-engine.js` | Analyse du **vrai signal** (AnalyserNode SIMBA via `AudioFeatures`) : kick, caisse claire, charleys (flux spectral et seuils adaptatifs), BPM (histogramme des intervalles et tempo Genre IQ), phase calée sur l'horloge de lecture et les kicks, intensité et sections. Classement du style via Genre IQ (mesures audio du fichier, tags, langue), avec confiance et alternatives. Chorégraphies procédurales : hip-hop, drill, trap, afrobeat, reggaeton, raï / chaâbi, house. |
| `js/simba-dance-visualizer.js` | Écran : studio 3D réactif, avatar(s) au premier plan, pochette petite et masquable, commandes, bibliothèque, personnalisation, cycle de vie (pause, arrière-plan, libération GPU), repli sans WebGL. |
| `js/vendor/three.module.min.js` | three.js r170 (licence MIT, `js/vendor/THREE-LICENSE.txt`), chargé uniquement à l'ouverture et mis en cache pour le hors-ligne. |

## Règles respectées

- Aucun service externe, aucun modèle ni image de personnage préfabriqué : tout est généré par le code.
- Aucun second lecteur audio, et aucune donnée audio inventée. Sans analyse disponible (lecteur natif, arrière-plan), l'écran affiche un avertissement et l'avatar reste au repos, sans synchronisation.
- Le style n'est jamais déduit du seul BPM. Quand la confiance est faible, l'écran le dit et propose le choix manuel.
- Le rendu ne tourne que lorsque l'écran est ouvert et visible. La résolution s'adapte à la fluidité, et la mémoire graphique est libérée 30 s après la fermeture.
- La personnalisation est enregistrée localement (`simba:dance`).

## Tests (`t51.js`, Playwright, rendu logiciel)

Avatars homme et femme générés · analyse réelle active · attaques détectées · BPM 100,0 pour 100 réel · phase calée à 1 % d'un temps · musique continue sans second lecteur · articulations animées séparément · duo indépendant · 6 chorégraphies distinctes · AUTO, intensité, aléatoire, pause et reprise · personnalisation enregistrée · vignettes 3D, favoris, réinitialisation · plein écran · fermeture qui arrête le rendu · repli sans WebGL.

À vérifier sur un vrai iPhone : la fluidité (le serveur de test n'a pas de carte graphique).
