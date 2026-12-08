# Lecture en arrière-plan sur iPhone (v57)

## 1. Ce que fait iOS (la contrainte de départ)
- Un `<audio>` **simple** (non branché sur Web Audio) peut continuer à jouer écran verrouillé ou dans une autre
  app, dans Safari comme dans la PWA installée, avec les commandes de l'écran verrouillé (Media Session).
- Le moteur **Web Audio** (`AudioContext`) est **suspendu par WebKit** dès que la page passe en arrière-plan.
  Tout `<audio>` branché dessus via `createMediaElementSource` devient muet avec lui. Le réglage
  `navigator.audioSession.type = 'playback'` aide pour le bouton silencieux, mais ne suffit pas pour
  l'arrière-plan (WebKit bugs 220879, 251532, 261554).
- Le branchement `createMediaElementSource` est **définitif** : un lecteur branché ne peut plus jouer « en direct ».
- Après la sortie de l'app, iOS **gèle la page** en quelques instants, puis peut la **fermer** pour libérer
  de la mémoire. Le code JavaScript ne tourne plus : rien ne peut être « rattrapé » après coup.

SIMBA passe tout son son (égaliseur, mastering, spatial, visualiseur) par Web Audio. D'où l'architecture
existante de `js/player.js` : deux lecteurs, `fx` (branché sur SIMBA, audible au premier plan) et `nat`
(jamais branché, joué en muet en parallèle). À la sortie, le son est rendu à `nat`.

## 2. Causes des bugs trouvées dans le code
| # | Cause | Effet |
|---|---|---|
| C1 | Au relais vers le lecteur natif, l'app envoyait un faux événement **« pause »** tant qu'iOS n'avait pas confirmé le démarrage du natif. Ce « pause » enregistrait la position du natif (parfois 0 s), mettait l'interface et les statistiques en pause et le fondu en pause. | Position perdue ; après fermeture de l'app par iOS, reprise **à 0:00**. |
| C2 | Si le lecteur natif n'avait pas le titre chargé (miroir vidé par iOS), le relais le chargeait et lançait `play()` **avant** de pouvoir le positionner ; le positionnement était prévu au chargement, mais la page est gelée juste après. | Le morceau **recommence au début** en arrière-plan. |
| C3 | La position n'était enregistrée **que toutes les 5 s** pendant la lecture, jamais à la sortie de l'app (`visibilitychange`, `pagehide`, `freeze`), et arrondie à la seconde inférieure. | Quand iOS ferme l'app, reprise jusqu'à **5 s en arrière** (ou à 0 avec C1). |
| C4 | Mise à jour du service worker : l'app se **rechargeait** si `audio.paused`. Une pause imposée par iOS (autre app, appel) ou le faux « pause » de C1 passent ce test. | Rechargement au retour dans l'app : **session perdue**, titre relancé. |
| C5 | Commande **Lecture de l'écran verrouillé** alors que le son était resté sur le moteur SIMBA (relais impossible) : `play()` relançait le lecteur branché sur un moteur suspendu. | Lecture « en cours » mais **sans son**. |
| C6 | (iOS, non corrigeable par le code) Moteur Web Audio suspendu à la sortie ; si le relais vers le natif ne se fait pas à temps, iOS met la musique en pause puis **la relance d'elle-même au retour** dans l'app (reprise après interruption gérée par WebKit). | « La musique s'arrête dans l'autre app et reprend toute seule au retour. » |

## 3. Corrections (ciblées, sans réécrire le moteur)
- `js/player.js`
  - `position` : position fiable du titre (dernière position connue si le lecteur affiche 0 à cause d'un
    rechargement par iOS). Mise à jour à chaque déplacement demandé et remise à 0 seulement au changement de titre.
  - Relais à la sortie : plus de faux « pause » (état annoncé d'après l'intention) et `paused` reste faux pendant
    le démarrage du natif (**C1**).
  - Relais à la sortie : si le lecteur natif n'a pas le titre prêt, **pas de chargement suivi d'une lecture à
    0:00** ; le titre est mis en pause **à sa position** (**C2**). La lecture peut reprendre depuis l'écran verrouillé.
  - `prepareNative()` : sur une commande système avec l'app masquée, le son passe au lecteur natif **calé sur la
    position actuelle** avant `play()` (**C5**).
- `js/app.js`
  - Position enregistrée au dixième de seconde, **à la sortie de l'app** (`visibilitychange`, `pagehide`,
    `freeze`) et à chaque pause (**C3**).
  - Nouvelle version du service worker : **aucun rechargement** tant qu'un titre est chargé ; elle s'applique
    au prochain lancement (**C4**).
- `sw.js` : version `simba-v57`.

Inchangés : égaliseur, mastering, Sound Intelligence, visualiseur, paroles, statistiques, file d'attente,
commandes des écouteurs. Aucun nouvel élément audio, aucun nouveau moteur, aucune minuterie ni son silencieux
ajoutés. L'`AudioContext` reste unique (création protégée dans `Engine.ensure`, reprise sans recréation).

## 4. Tests automatisés
`python3 tests/lecture_arriere_plan.py [dossier_app] [navigateur]` (Playwright + Chrome). 25 vérifications :
sortie et retour, allers-retours rapides, pause volontaire respectée, commandes de l'écran verrouillé (lecture,
pause, suivant, précédent), lecteur natif vidé, mise à jour du service worker en pleine session, moteur audio
unique, fermeture de l'app par le système puis relancement (page gelée via le protocole de Chrome).

Résultats : version corrigée **25/25** ; version précédente **23/25** (échecs : lecture du natif non calée quand
il n'est pas prêt, reprise 3,8 s en arrière après fermeture par le système).

Limite : Chrome ne suspend pas le moteur Web Audio comme iOS et ne coupe pas la sortie audio. Ces tests
prouvent la logique de l'app, **pas** le comportement d'iOS.

## 5. Tests à faire sur un vrai iPhone
Avant chaque série : *Paramètres › Son & Audio › Diagnostic lecture en arrière-plan* garde un **journal** (« APP MASQUÉE », « relais →
natif », « ⚠ PAUSE IMPOSÉE », « moteur audio : interrupted »…). Le recopier après chaque scénario raté.

Faire chaque scénario dans la **PWA installée** puis dans **Safari**, avec « Traitement audio SIMBA »
activé, puis désactivé. Pour chacun, noter : la lecture continue ? coupure (durée) ? retour à 0:00 ?
position conservée ? file d'attente intacte ?

1. Lancer un titre (≥ 10 s), revenir à l'écran d'accueil.
2. Rester 5 minutes sur l'écran d'accueil.
3. Verrouiller l'iPhone ; 4. le déverrouiller.
5. Ouvrir Safari ; 6. ouvrir une autre app (Messages, Instagram…) ; 7. revenir dans SIMBA.
8. Écran verrouillé : Pause, Lecture, Suivant, Précédent, déplacement dans la barre.
9. AirPods : double tape / pression (lecture, pause, suivant) ; retirer un écouteur, le remettre.
10. Laisser enchaîner 3 titres écran verrouillé.
11. Pause volontaire, quitter l'app 1 min, revenir : la musique doit rester en pause.
12. Interruption système : appel ou alarme pendant la lecture, puis fin de l'interruption.
13. Mise à jour : publier une version pendant qu'un titre est chargé, rouvrir l'app : pas de rechargement.

## 6. Ce qui reste impossible en PWA (limites d'iOS)
- **Pas de traitement SIMBA en arrière-plan.** Écran verrouillé ou dans une autre app, le son sort du lecteur
  natif, **sans** égaliseur, mastering ni spatialisation. Aucune API web ne permet de garder Web Audio actif.
- **Le relais à la sortie reste une course contre le gel de la page.** Il repose sur un lecteur natif joué en
  muet en parallèle (architecture existante). iOS peut, selon la version et la mémoire, le mettre en pause ou le
  vider : la musique s'arrête alors en arrière-plan. Avec les corrections, elle s'arrête **à sa position** et ne
  repart plus de 0:00.
- **Mode le plus stable dès aujourd'hui** : désactiver *Paramètres › Son & Audio › Traitement audio SIMBA*. SIMBA utilise
  alors un seul lecteur natif, jamais branché sur Web Audio : la lecture en arrière-plan est celle de Safari,
  sans relais. Prix : pas d'égaliseur, de mastering ni de visualiseur réactif.
- **En pause depuis plus de 30 s écran verrouillé**, iOS peut ne plus répondre aux commandes de la PWA jusqu'au
  retour dans l'app (comportement d'iOS signalé aux développeurs Apple).
- **Fermeture par iOS** : impossible à empêcher. L'app reprend au titre et à la position enregistrés.

## 7. Architecture native proposée (sans migrer maintenant)
Pour garder le son SIMBA en arrière-plan, il faut une app iOS native (ou une coque native autour de la PWA) :
- `AVAudioSession` en catégorie `.playback` + mode d'arrière-plan « Audio » (Info.plist `UIBackgroundModes: audio`).
- `AVAudioEngine` : `AVAudioPlayerNode` → `AVAudioUnitEQ` (égaliseur 10 bandes, paramétrique) → effets /
  limiteur (`AVAudioUnitEffect`, ou `AUAudioUnit` maison pour le mastering) → sortie. Le moteur tourne en
  arrière-plan, sans relais.
- `MPNowPlayingInfoCenter` + `MPRemoteCommandCenter` : écran verrouillé, AirPods, CarPlay.
- Notifications `AVAudioSession.interruptionNotification` (appel, alarme) et `routeChangeNotification`
  (AirPods retirés → pause) pour reprendre ou non selon `shouldResume`.
- Bibliothèque : fichiers importés copiés dans le conteneur de l'app ; l'interface web peut être conservée dans une
  `WKWebView` qui pilote le moteur natif par un pont JavaScript (Capacitor ou équivalent).
