# SIMBA Dual Playback — VIDEO & AUDIO ONLY (v23)

## Principe
- **Un seul fichier, jamais modifié** : la vidéo importée est stockée telle quelle (IndexedDB). Aucune conversion,
  aucune extraction, aucun fichier audio créé. Seule une **miniature** (image JPEG) est générée pour l'affichage.
- **Une seule source média pour le son** : le lecteur audio de SIMBA (le même que pour la musique) lit le fichier
  vidéo. Il porte la position, la file d'attente, la reprise, l'historique, l'écran verrouillé, les écouteurs
  Bluetooth, l'égaliseur et les statistiques.
- **Mode VIDEO** : un élément `<video>` muet affiche l'image du **même fichier (même URL)**, recalé en continu sur la
  position du son (saut si l'écart dépasse 0,35 s, sinon micro-ajustement de vitesse ±6 %). La latence du traitement
  audio et des écouteurs Bluetooth est compensée quand iOS la communique ; réglage manuel dans
  Paramètres › Son & Audio › Vidéos.
- **Bascule instantanée** : passer en AUDIO ONLY masque l'image et libère son décodage ; le son ne s'arrête pas.
  Revenir en VIDEO recharge l'image à la position actuelle.
- En AUDIO ONLY, les lecteurs audio désactivent la piste image (`videoTracks`), sans toucher au fichier.

## Testé (navigateur de bureau, simulation)
Import WebM/MOV avec miniature et définition, rejet d'un fichier illisible avec message, grille Vidéos, lecture,
VIDEO → AUDIO ONLY → VIDEO sans interruption du son (écart image/son 20–130 ms), saut, pause/lecture par les
commandes système, plein écran, écran verrouillé (le son continue, l'image se met en pause puis se recale),
enchaînement audio → vidéo, filtres Audio / Vidéos.
**Non validé sur iPhone** : utiliser Paramètres › Son & Audio › Tests guidés.

## Limites Safari / iOS
| Point | Statut | Détail |
|---|---|---|
| Formats | selon l'appareil | iPhone : MP4 / MOV / M4V en H.264 ou HEVC. WebM selon la version d'iOS. Vérifié à l'import (`canPlay` réel), fichier refusé avec message sinon. |
| AUDIO ONLY écran verrouillé | ⚠️ à confirmer | iOS peut traiter un fichier contenant une piste vidéo comme une vidéo et le mettre en pause en arrière-plan. SIMBA désactive la piste image côté lecteur audio pour l'éviter ; à vérifier sur iPhone (journal : « PAUSE IMPOSÉE »). |
| Mode VIDEO écran verrouillé | son seul | L'image s'arrête (iOS), le son continue ; au retour, l'image se recale. |
| Plein écran | plein écran SIMBA | Plein écran dans l'app (commandes SIMBA, rotation de l'image). Le plein écran natif d'iOS n'est pas utilisé : il piloterait l'image seule, sans le son. |
| Luminosité | de l'image | Une page web ne peut pas régler la luminosité de l'écran : SIMBA règle celle de l'image. |
| Volume | iOS | Boutons de l'iPhone / des écouteurs ; une page web ne peut pas modifier le volume sur iPhone. |
| Picture-in-Picture | ❌ | Désactivé : l'image est muette et pilotée par le son ; un PiP nécessiterait la version native. |
| Analyse BPM / niveau | ❌ vidéos | Décoder une vidéo entière en mémoire serait trop lourd pour l'iPhone. |

## Version native (future)
`AVPlayer` unique : `AVPlayerLayer` attaché en mode VIDEO, détaché en AUDIO ONLY avec
`AVPlayerItemTrack.isEnabled = false` sur la piste vidéo (lecture en arrière-plan garantie), PiP via
`AVPictureInPictureController`, `MPNowPlayingInfoCenter` / `MPRemoteCommandCenter` partagés avec la musique.
