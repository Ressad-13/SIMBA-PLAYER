# SIMBA SOUND INTELLIGENCE — optimisation morceau par morceau (v26, contrôle qualité v27)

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

---

# v27 — contrôle qualité réel, profils complets, MANUAL par morceau

## Architecture (aucun double signal)
`js/sound-intelligence.js` (classe `SimbaSoundIntelligence`) est un **contrôleur** : il ne crée aucun nœud audio et ne se
connecte jamais à la sortie. Il pilote la chaîne existante (une source MediaElement, un AudioContext, SIMBA MASTERING
ENGINE entre `masterIn` et `masterOut`). Changer de mode modifie des paramètres, jamais le graphe.
Vérifié : en ORIGINAL, sortie − entrée = 0,00 dB, y compris après 8 changements de mode rapides (un signal doublé
donnerait environ +6 dB).

API : `setMode('ORIGINAL'|'AUTO'|'HYBRID'|'MANUAL')`, `setTrack(t)`, `analyze()`, `getRecommendations()`,
`setManualEQ({low, lowmid, presence, air})`, `resetEQ()`, `saveManualForTrack()`, `clearManualForTrack()`,
`runQualityCheck(t)`, `saveProfile(t)`, `getSavedProfile(id)`, `getAllProfiles()`, `getStatus()`, `destroy()`.

## Contrôle qualité (AUTO / HYBRID)
À la première écoute d'un morceau (quelques secondes après le début, si rien d'autre ne calcule), un **extrait de 20 s**
(passage le plus fort d'après les sections) est rendu hors ligne **à travers la vraie chaîne** (filtres natifs +
processeur), à 22 kHz :
1. original, puis traitement décidé ;
2. chaque traitement actif **retiré à son tour** pour mesurer son effet réel :
   - EQ corrective, graves, clarté vocale : conservées seulement si elles **rapprochent réellement de la cible tonale**
     (gain ≥ 0,1 dB d'écart moyen) sans réduire la dynamique de plus de 1 dB ;
   - EQ dynamique, de-esser : conservés s'ils ne dégradent rien de mesurable ;
   - image / compatibilité mono : conservée seulement si la perte en mono diminue réellement ;
3. **loudness** : si le limiteur réduit de plus de 1 dB plus de 1 % du temps, ou de plus de 3 dB, ou si la dynamique
   baisse de plus de 1,5 dB, le gain est réduit par paliers et **plafonné** pour ce morceau ;
4. vérification finale contre l'original ; si l'ensemble des corrections tonales éloigne de la cible, elles sont retirées
   (« équilibre d'origine conservé »).

Mesures, toutes indépendantes du volume : écart à la cible tonale (6 bandes, décalage moyen retiré, tolérance 1,5 dB),
PLR, LRA, perte en mono, crête vraie, activité du limiteur, écrêtage ajouté. Verdict affiché : « Amélioration mesurée »
seulement au-delà de 0,25 dB d'écart tonal (ou 0,5 dB de perte mono) en moins ; sinon « Aucune dégradation mesurée ».
Ce sont des mesures objectives : elles ne prouvent pas qu'un son « plaît » ; le bouton A/B à niveau égal reste la référence
d'écoute. Les traitements **choisis par l'utilisateur** (HYBRID) ne sont jamais retirés.
Le contrôle est refait si le fichier ou les réglages changent (cible, plafond, profil Genre IQ, réglages du morceau) ;
sinon il est réutilisé, y compris après redémarrage de l'app.

**Contrôle en écoute** : pendant la lecture, si le limiteur réduit de plus de 1 dB plus de 3 % du temps sur 20 s, le gain
du morceau baisse de 1 dB (jusqu'à −4 dB), avec l'historique affiché.

## Profil du morceau (`track.sip`, v2)
Identifiant, empreinte rapide (taille | durée | nom) et **empreinte du contenu SHA-256** (début et fin du fichier),
date de la dernière analyse, analyse, paramètres DSP appliqués (mode, traitements, EQ, gain, plafond), contrôle qualité,
contrôle en écoute, comparaison original / optimisé, **réglages manuels** (HYBRID : modules et EQ ; MANUAL : préréglage,
modules, EQ CUSTOM, corrections, genre). Si le fichier change, les mesures sont refaites ; **les réglages de
l'utilisateur sont conservés**.

## MANUAL par morceau
« Enregistrer pour ce morceau » : les réglages MANUAL actuels deviennent propres au morceau ; ensuite, les modifications
faites dans le Studio pendant sa lecture ne concernent que lui (les réglages globaux restent intacts). Cible de loudness,
plafond True Peak et mode léger restent communs. « Revenir aux réglages globaux » demande confirmation.

## Défauts trouvés et corrigés pendant les tests v27
- Rendus du contrôle sans aucune mesure : en rendu hors ligne, le message de remise à zéro arrivait après la fin du
  rendu et effaçait les mesures → plus envoyé (le gain initial est transmis à la création du processeur).
- Mesure tonale relative aux seuls médiums : une coupe de présence qui touche un peu les médiums décalait toutes les
  bandes → décalage moyen des 6 bandes retiré.
- **Défaut hérité de v26** : une mesure en direct de la première seconde (intro calme, −38,9 LUFS) l'emportait quelques
  secondes sur l'analyse du fichier (−20,3 LUFS) → gain visé de +18 dB. L'analyse du fichier fait désormais foi ; la crête
  mesurée sur une écoute partielle n'est retenue que si elle atteint celle de l'analyse ; avant toute analyse, le gain
  montant est limité à +6 dB.
- « Amélioration » annoncée dès 0,1 dB → seuil relevé à 0,25 dB.

## Validation (Chromium de bureau, 13 fichiers : MP3, AAC/M4A, FLAC, WAV 44,1 et 48 kHz)
| Fichier | Résultat du contrôle |
|---|---|
| Bas-médiums chargés | clarté vocale conservée : écart 1,16 → 0,34 dB ; EQ générale retirée (sans bénéfice) |
| Aigus agressifs | EQ dynamique + de-esser + EQ : écart 1,35 → 0,57 dB, dynamique conservée |
| Hors phase (corrélation −0,6) | image resserrée conservée : perte en mono 17 → 3,3 dB |
| Graves très lourds | correction des graves conservée : écart 5,38 → 4,92 dB |
| Voix (podcast) | clarté vocale conservée : écart 4,38 → 3,83 dB |
| Sans graves (coupés sous 200 Hz) | renfort des graves **retiré** : aucun bénéfice mesuré (rien à restaurer) |
| Déjà masterisé, Hi-Res, MP3 64k | « aucune dégradation mesurée » : corrections minimes, pas d'amélioration annoncée |
| Écrêté, trop compressé | aucun gain montant, dynamique non réduite |
| Chanson très dynamique | gain limité par la crête ; limiteur jamais au-delà de 1 dB |
| Tous | crête vraie traitée ≤ plafond, 5 à 9 rendus, 1,8 à 3,4 s de calcul (bureau) |
Tests fonctionnels : QC automatique à la lecture, réutilisation après rechargement, HYBRID respecté, MANUAL par morceau
(globaux intacts), empreinte (fichier modifié → analyse refaite, réglages conservés), contrôle en écoute, boutons du Studio.
Non-régression : arrière-plan, reprise, crossfade, Bluetooth, vidéo, Genre IQ, mastering v24, sections v26.

## Limites v27
- **Non validé sur iPhone** : durée du contrôle (estimée 2 à 4 fois plus longue), absence de coupure pendant le calcul,
  écouteurs Bluetooth, consommation. Le contrôle ne tourne pas écran verrouillé (lecteur natif, aucun traitement).
- L'extrait est analysé à 22 kHz (aigus au-delà de 11 kHz non évalués ; crête vraie indicative — le limiteur en direct, à la
  fréquence native, reste la référence).
- 6 bandes et quelques indicateurs : c'est une **validation partielle** de la qualité, pas une écoute. Distorsion
  harmonique, artefacts de compression et timbre ne sont pas mesurés.
- MP3 de plus de 12 Mo : seul le début du fichier est décodé (comme l'analyse).

## Test sur iPhone (à faire)
1. Ouvrir SIMBA, lancer un morceau non analysé, ouvrir Paramètres › SIMBA Sound Studio : « Analyse du morceau : analysé »
   puis « Contrôle qualité : en cours… » puis « vérifié ». Noter la durée et toute coupure du son.
2. Comparer avec le bouton « Écouter l'original » (A/B à niveau égal).
3. Changer de mode plusieurs fois pendant la lecture : aucun saut de volume, aucun doublement.
4. MANUAL : « Enregistrer pour ce morceau », changer de préréglage, passer à un autre morceau : il garde les réglages globaux.
5. Écouteurs Bluetooth, écran verrouillé puis retour : la lecture continue, le Studio indique de nouveau « Signal traité ».
