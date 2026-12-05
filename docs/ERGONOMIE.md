# Organisation et ergonomie de SIMBA PLAYER (audit v33)

## Principes retenus (lecteurs de musique et recommandations des plateformes)
- **3 à 5 destinations principales** dans la barre du bas, avec des libellés courts ; le titre de la page doit
  correspondre à son onglet.
- **Mini-lecteur persistant** au-dessus de la barre du bas, visible sur tous les écrans ; il ouvre le lecteur complet.
- **Bibliothèque toujours facile à rejoindre** ; une navigation en profondeur (Artistes › Artiste › titres) doit
  permettre de remonter facilement.
- **Les gestes complètent les commandes visibles**, ils ne les remplacent pas.
- **Zones tactiles d'au moins 44 × 44 points.**

Sources : [Apple HIG, Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars),
[Apple, Formatting Content (44 pt)](https://developer.apple.com/design/tips),
[Android for Cars, media apps navigation](https://developers.google.com/cars/design/create-apps/media-apps/navigation-tabs),
[Canonical, Music app design](https://ubuntu.com/blog/music-app-focus-on-the-content),
[UXPin, Mobile navigation 2026](https://www.uxpin.com/studio/blog/mobile-navigation-examples/),
[iMore, mini-lecteur Apple Music](https://imore.com/how-use-mini-player-apples-new-music-app).

## Constats mesurés et corrections (v33)
| Constat | Correction |
|---|---|
| L'onglet « Accueil » affichait le titre « Bibliothèque » ; la fenêtre Bibliothèque s'appelait « Mes titres » | Titres : « Accueil », « Bibliothèque » (section « Mes titres ») |
| Mini-lecteur et onglets masqués quand la fenêtre latérale est ouverte | Ils restent visibles et utilisables au-dessus ; toucher un onglet ferme la fenêtre |
| Bibliothèque accessible seulement depuis l'accueil | Glisser depuis le bord gauche l'ouvre depuis n'importe quel onglet (glisser à gauche la referme) ; le bouton reste |
| Boutons de 36 à 42 px, « Voir tout » de 16 px de haut | Zones tactiles portées à 44 px, sans changer l'apparence |
| Onglet actif non annoncé aux lecteurs d'écran | `aria-current="page"` |
Rien n'a été supprimé.

## Le son : un seul endroit (v37)
**Constat** : six écrans réglaient le son (Sound Studio, Genre IQ, Studio audio, « Sound Intelligence » du lecteur,
Égaliseur avancé, page Son & Audio). Deux détecteurs de style s'additionnaient : l'ancien détecteur (en Auto par défaut)
posait un égaliseur de style (ex. Hip-Hop, +6 dB de basses) **avant** le Studio, qui calcule ses corrections d'après le
fichier d'origine. Ses corrections et son contrôle qualité portaient donc sur un son différent de celui entendu.

**Réparation** : en AUTO / HYBRID, l'égaliseur posé automatiquement par l'ancien détecteur n'est plus appliqué.
Un égaliseur réglé par l'utilisateur (mode manuel) et les effets activés par lui restent appliqués, et le Studio les affiche
(« Tes réglages appliqués en plus : … »). MANUAL garde le comportement d'avant.

**Organisation** : SIMBA SOUND STUDIO regroupe tout, de haut en bas : Son (AUTO / ORIGINAL, ce que SIMBA a fait,
comparaison), À ton goût (graves / voix / aigus du morceau), Style (Genre IQ en simple : style reconnu, autres styles,
choix pour le morceau), Écouteurs, Effets, Volume égal, Réglages avancés (Mastering et mesures, Genre IQ complet,
Égaliseur 10 bandes, Studio audio, ancienne détection de genre). Le bouton casque du lecteur ouvre ce Studio.
Rien n'a été supprimé.

## Lecteur plein écran (v39)
| Constat | Correction |
|---|---|
| Le lecteur monte du bas et se ferme en glissant vers le bas, mais le bouton de fermeture était une flèche ‹ | Flèche ⌄ « Réduire le lecteur » |
| Deux menus en points (⋮ en haut, ⋯ à côté du titre) aux contenus qui se recoupaient | Un seul menu ⋯ : actions du titre, puis lecture (minuteur, vitesse, AirPlay), puis fonctions (Studio, Genre IQ, vinyle, voix, DJ, partage, réveil, égaliseur, style du visualiseur) ; suppression en dernier |
| Rangée d'icônes sans libellé ; « EQ » en texte ; style du visualiseur (cosmétique) en accès direct | Paroles · Son · Minuteur · File d'attente, avec libellés ; le minuteur actif affiche le temps restant ; égaliseur et style du visualiseur dans le menu |
| Barre de progression : zone tactile de 24 px | 44 px, même rendu |
Rien n'a été supprimé.
