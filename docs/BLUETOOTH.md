# Écouteurs sans fil & Bluetooth — SIMBA PLAYER (v22)

## Diagnostic (causes trouvées dans le code)
1. **Changements d'écouteurs invisibles** : la seule détection était l'évènement `devicechange`. Or Safari iOS
   ne l'envoie qu'aux pages autorisées à utiliser le micro ou la caméra. Brancher ou retirer des AirPods ne
   déclenchait donc aucune remise en état du moteur audio.
2. **Moteur « running » mais muet** : après un changement de sortie, l'AudioContext d'iOS peut rester à l'état
   `running` sans plus produire de son, ou rester sur l'ancienne sortie (haut-parleur). Le code ne surveillait
   que l'état, pas le rendu réel.
3. **Commande « lecture » écran verrouillé** : elle passait par le moteur Web Audio (suspendu par iOS en arrière-plan)
   et pouvait démarrer le 2e lecteur du crossfade, qui risquait de « voler » la carte En cours de lecture.
4. **Écran verrouillé** : la pochette était fournie en URL `blob:` (pas toujours affichée par iOS), pas de
   gestionnaire `stop`, état de lecture et position non réaffirmés après un changement de lecteur.
5. **Commande vocale** : le micro passe la session audio en « lecture + enregistrement » (AirPods en mode appel,
   son mono et faible) ; la session « lecture » n'était pas redemandée ensuite.

## Corrections
- `js/route.js` : surveillance de **tous** les signaux disponibles sans permission (`navigator.audioSession`,
  `devicechange` quand il arrive, état du moteur, pauses imposées par iOS) et **chien de garde** : l'horloge du moteur
  doit avancer pendant la lecture. Sinon, bascule immédiate sur le lecteur natif d'iOS (qui suit toujours la sortie
  choisie par le système), puis retour sur SIMBA Sound quand le moteur refonctionne.
- À chaque changement de sortie probable, la sortie du moteur est **rouverte** (`suspend`/`resume`) pour suivre l'appareil
  choisi par iOS. Aucune sortie n'est imposée, aucune permission Bluetooth demandée.
- Media Session : `play`, `pause`, `stop`, `nexttrack`, `previoustrack`, `seekto` ; pochette en `data:` 256/512 px ;
  état et position réaffirmés après chaque relais. Pas de `seekforward/seekbackward` (sur iOS ils remplaceraient
  suivant/précédent par ±10 s).
- Commande « lecture » écran verrouillé : jouée directement par le lecteur natif.
- Pause automatique quand les écouteurs sont retirés (comportement iOS), reprise par le bouton des écouteurs.
- Session « lecture » redemandée après la commande vocale.
- Paramètres › Son & Audio : état de la sortie et **test Bluetooth guidé** avec rapport à copier.

## Statut — à confirmer sur iPhone
Simulé et testé dans un navigateur de bureau (horloge figée, changement d'appareil, boutons, déconnexion, arrière-plan).
**Pas encore validé sur un vrai iPhone avec des AirPods** : utiliser le test guidé puis envoyer le rapport.

## Limites de Safari / iOS (version web)
| Fonction | Statut web | Détail |
|---|---|---|
| Choix de la sortie | iOS uniquement | Une page web ne peut ni lister ni choisir les écouteurs : Centre de contrôle › AirPlay. |
| Volume depuis les écouteurs | ✅ par iOS | Volume système ; une page web ne peut pas le lire ni le modifier sur iPhone (`volume` est en lecture seule). |
| Lecture/pause, suivant, précédent | ✅ si iOS les transmet | Via Media Session. Les gestes des AirPods se règlent dans Réglages › Bluetooth › AirPods. |
| Retrait d'un AirPod (détection auto de l'oreille) | dépend d'iOS | iOS envoie « pause » / « lecture » à la page quand il le fait pour les apps web. |
| Égaliseur / effets écran verrouillé | ❌ | iOS suspend Web Audio en arrière-plan : le lecteur natif prend le relais sans effets. |
| Commande vocale | ⚠️ | Passe les AirPods en mode appel pendant l'écoute. |
| Bascule automatique entre appareils Apple | iOS | Gérée par le système, non contrôlable par une page web. |

## Version native iOS (future) — solution prévue
- `AVAudioSession` catégorie `.playback`, mode `.default`, options `.allowAirPlay` / `.allowBluetoothA2DP`.
- `AVAudioSession.routeChangeNotification` : pause sur `.oldDeviceUnavailable`, reprise de l'`AVAudioEngine` après
  `AVAudioEngineConfigurationChange` (reconnexion des nœuds au nouveau format de sortie).
- `AVAudioSession.interruptionNotification` (appels, Siri) avec option `.shouldResume`.
- `MPRemoteCommandCenter` (play/pause/toggle, next/previous, changePlaybackPosition) et `MPNowPlayingInfoCenter`.
- `AVRoutePickerView` pour choisir la sortie depuis l'app ; `AVAudioEngine` pour garder l'égaliseur écran verrouillé.
