# SIMBA SOUND INTELLIGENCE — optimisation morceau par morceau (v26)

Intégré au moteur existant (une source, un AudioContext, la chaîne SIMBA MASTERING ENGINE + Genre IQ).
Aucune refonte, aucune fonction retirée.

## Modes
| Mode | Effet |
|---|---|
| **ORIGINAL** | source intacte : processeur en sortie directe, toute la chaîne neutre |
| **AUTO** (défaut) | décisions propres au morceau, **uniquement les traitements utiles** ; jamais d'amélioration subjective |
| **HYBRID** | recommandations de l'IA + contrôle par module (IA / On / Off) et ajustements EQ **pour ce morceau** |
| **MANUAL** | contrôle manuel complet (préréglages PURE, STUDIO… CUSTOM, modules, EQ) — comportement v24 conservé |

A/B à niveau égal dans tous les modes (l'original n'est jamais remonté au-delà de sa crête vraie).

## Moteur de décision « qualité d'abord »
Priorités : fidélité, équilibre naturel, voix intelligible, graves maîtrisés, aigus sans dureté, dynamique préservée,
image stable, aucune saturation. Chaque module affiche **pourquoi** il est actif ou non, et son type :
- **mesurable** — corrige un écart mesuré (EQ corrective au-delà d'une zone morte de 1,5 dB, coupes ≤ 3 dB,
  renforts ≤ 1,5 dB ; correction des graves ; clarté vocale si des bas-médiums masquent la voix ; loudness) ;
- **protection** — n'agit que si un risque survient (passe-haut, EQ dynamique anti-dureté, de-esser si sibilances
  mesurées, resserrement de l'image si la compatibilité mono est mauvaise, limiteur True Peak) ;
- **subjectif** — question de goût, **jamais activé en AUTO** (compression multibande « milieu bruyant »,
  transitoires, excitateur, saturation, élargissement stéréo).
Règles notables : pas de gain montant sur une source écrêtée ; aigus absents (compression avec pertes) non compensés
ni « excités » ; aucune compression sur un morceau déjà compressé ; la dynamique (LRA) n'est jamais réduite en AUTO ;
Genre IQ sert de **cible tonale** en AUTO (pas de courbe imposée), la courbe complète s'applique en HYBRID/MANUAL.

## Analyse par morceau
Spectre 6 bandes et équilibre tonal, voix (modulation syllabique), grosse caisse / caisse claire (force des attaques),
dynamique (LRA, PLR), loudness intégré et court terme (BS.1770), True Peak (×8), corrélation, largeur,
**perte en mono**, **écrêtage présent dans la source**, **bande passante > 15 kHz** (indice de compression avec
pertes, mesuré en direct à la fréquence native), indice de **sibilance**, **sections** (intro, couplet, refrain,
pont, instrumental, outro — estimation par courbe de nouveauté robuste).

## Adaptation continue par section
Seules des corrections de **protection** (±0,75 dB sur la présence / les aigus, ou les graves) sont appliquées aux
sections qui se distinguent nettement du reste du morceau (référence = médiane), avec des transitions de ~2,5 s.
**Aucun gain par section** : la dynamique et l'arrangement sont préservés.

## Profil sonore du morceau (`track.sip`, IndexedDB)
Empreinte (taille | durée | nom — l'analyse est refaite si le fichier change), style et confiance, analyse,
paramètres appliqués, réglages utilisateur du morceau, comparaison original / optimisé mesurée pendant l'écoute
(loudness intégré, True Peak, PLR). Analyses mises en cache et réutilisées.

## Validation (navigateur de bureau, sources de test)
| Essai | Résultat |
|---|---|
| Sections d'une chanson structurée (8 parties connues) | 8/8 frontières à ±1 s, étiquettes correctes |
| Section volontairement dure (+13 dB d'aigus) | détectée, correction de présence appliquée progressivement (~2,5 s) |
| MP3 64 kbit/s vs FLAC | énergie > 15 kHz −62 dB vs −24 dB → « compression avec pertes probable » |
| Fichier écrêté | 616 zones détectées, aucun gain montant |
| Décisions AUTO | modules subjectifs désactivés, pas de compression sur un morceau compressé, corrections différentes selon le morceau |
| Rendus AUTO (7 sources) mesurés par ffmpeg | True Peak ≤ −1,1 dBTP, LRA conservée, loudness à ≤ 0,6 LU de la cible (dynamique privilégiée quand la marge manque) |
| HYBRID | réglages limités au morceau concerné, enregistrés dans son profil |
| ORIGINAL | processeur en sortie directe, aucun filtre actif |
| Non-régression (arrière-plan, reprise, crossfade, Bluetooth, vidéo, Genre IQ) | OK |

## Défauts trouvés et corrigés pendant les tests
- Mesures du morceau précédent arrivant après un changement de titre (messages et tampon du lecteur, ~0,5 s mesuré
  sur Chromium) → numérotation des remises à zéro, 1,2 s sans mesure, contrôle de cohérence du True Peak.
- Référence des sections faussée par une intro / outro calme → médiane.
- Compression déclenchée par une grande dynamique musicale → retirée d'AUTO (choix d'écoute seulement).

## Limites
Écran verrouillé : iOS suspend Web Audio, le lecteur natif joue sans traitement. Les sections sont une estimation.
Rien ne restaure une information perdue (compression avec pertes, écrêtage). **Non validé sur iPhone.**
Version native future : `AVAudioEngine` (traitement conservé écran verrouillé).
