# Icônes de SIMBA PLAYER (v56)

## Source
Une seule collection : **Phosphor** (Iconify `ph`, v2.1.1, licence MIT), prise dans les données officielles
d'Iconify (`github.com/iconify/icon-sets`, `json/ph.json`). Les SVG sont écrits dans `js/icons.js` : rien n'est
chargé depuis Internet, tout marche hors connexion. `js/icons.js` est généré par un script ; les clés (`I.home`,
`I.play`…) n'ont pas changé, le code qui les utilise reste le même.

Le serveur MCP Iconify installé dans `.mcp.json` n'a pas pu se charger dans la session qui a fait ce travail
(installations de paquets bloquées) : les données viennent du même catalogue Iconify, lues directement.
Le skill `/unslop` ne traite que la prose en anglais (ses scanners refusent le français) et ne s'applique pas aux
icônes : il n'a pas été utilisé ici.

## Règle de style
| Style Phosphor | Usage |
|---|---|
| **Regular** (contour 1,5 px à 24 px) | toute l'interface |
| **Fill** (plein) | état actif (onglet sélectionné, favori), commandes de lecture |
| **Duotone**, couleur d'accent du thème | uniquement les modules propres à SIMBA |

Modules SIMBA : Sound Studio / Sound Intelligence = baguette (`magic-wand`), Mastering = jauge (`gauge`),
Genre IQ = empreinte (`fingerprint`), Dance 3D = silhouette bras ouverts (`person-arms-spread`), SIMBA MIX =
lecture aléatoire (`shuffle`), Lab = fiole (`flask`), DJ Engine = métronome (`metronome`), rétrospective =
calendrier étoilé (`calendar-star`).

## Défauts corrigés
- Même icône pour des fonctions différentes : `sparkles` pour Sound Studio, Dance 3D, Lab, rétrospective et
  Expérience visuelle ; `wave` pour Genre IQ, égaliseur, Studio audio et l'ancienne détection ; `note` pour la
  vue vinyle ; `headphones` pour « Avatar » ; `back` (chevron) pour « Réinitialiser ».
- Icônes au mauvais sens : « Partager » et « Téléchargements » avec un « + » ; « Cloud » avec une personne ;
  « À propos » avec un éclat.
- Épaisseurs de trait mélangées (1,2 / 1,8 / 2 / 2,2 / 2,4 / 2,6 px) et tuiles en dégradé néon.
- Onglet « Accueil » toujours plein : l'onglet actif ne se distinguait pas par l'icône.
- « Répéter ce titre » signalé par un « 1 » ajouté en texte : icône dédiée `repeat-once`.
- Triangle Lecture décentré optiquement dans le bouton rond.

## Conservées
AirPlay (symbole standard Apple, absent de Phosphor ; trait ramené à 1,5 px) et le symbole Dolby.

## États et mouvements
Onglet : contour → plein avec un léger rebond. Favori : rebond au remplissage. Lecture / pause : fondu court au
changement. Chargement : `I.spinner` (tourne). Succès et avertissement : `I.success`, `I.warning`.
Tout mouvement est coupé si l'iPhone demande de réduire les animations.

## Limite
L'app n'a pas de thème clair : les icônes, en `currentColor`, suivront si un thème clair est ajouté.
