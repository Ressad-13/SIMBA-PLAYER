# Design de SIMBA PLAYER : audit et retouches (v55)

Mission : retirer ce qui donne à l'interface un air « généré par une IA », sans refaire l'app, sans retirer de
fonction et sans toucher au moteur audio, aux données ou à la navigation.

## À propos de /unslop
Le skill `unslop` installé dans `.claude/skills/unslop/` sert à réécrire de la **prose en anglais** (ses scanners
refusent les autres langues : `input appears non-English; scanner declined`). Il ne traite ni le design, ni le texte
français de l'interface. Le travail visuel suit donc le skill `frontend-design` et l'audit manuel ci-dessous.

## Défauts relevés (par priorité)

### Priorité 1 : ce qui fait « IA » au premier regard
1. **Tout est une carte lumineuse.** Accueil : SIMBA Sound Studio, SIMBA MIX et SIMBA Lab sont trois cartes
   identiques à bord dégradé violet → cyan et halo extérieur. Même traitement pour la rétrospective, les groupes de
   réglages, le mini-lecteur, la file d'attente, les feuilles.
2. **Néon décoratif sur le lecteur** : anneau cyan en orbite devant la pochette, bord violet autour de la pochette,
   halo violet fixe en plus de l'ombre teintée, bouton Lecture à double anneau lumineux, point de la barre de
   progression qui brille, barres du visualiseur avec lueur.
3. **Capitales espacées** utilisées comme style : « SIMBA SOUND STUDIO », « SIMBA LAB », « EN COURS » (file
   d'attente), « Le meilleur son… » sous un titre en capitales, intitulés de sections du Lab et de SIMBA Dance.
4. **Illustration décorative** : grand engrenage lumineux qui tourne en haut des Paramètres (150 px sans information).
5. **Dégradés partout** : sur les interrupteurs, les sélecteurs (7j / 30j / 12m, ORIGINAL / SIMBA, AUTO / MANUEL),
   les icônes, le fond de page (trois halos de couleur), les feuilles. Le dégradé ne veut plus rien dire.

### Priorité 2 : cohérence
6. **Flèche « ↗ » en texte** sur les entrées Studio et Lab, alors que le reste de l'app utilise un chevron dessiné.
7. **Rayons d'angle sans logique** : 9, 11, 12, 13, 14, 15, 18, 20, 22, 24 px selon les écrans.
8. **Gris de texte multiples** (#b6bad8, #b8bcdc, #b9bddc, #c3c6e2, #c4c7e4, #c9cce8…) pour un même rôle.
9. **Carrousel « Récemment ajoutés »** : la première pochette se cale contre le bord de l'écran au lieu de s'aligner
   sur la marge des titres.
10. **Onglet actif** signalé par une lueur bleue au lieu d'un simple changement de couleur.
11. **En-tête du lecteur** surchargé : « Lecture en cours » + format + mode + BPM sur deux lignes au-dessus de la
    pochette.

### Priorité 3 : SIMBA Dance 3D
12. Studio très violet (fond dégradé violet, faisceaux colorés forts, anneau au sol très lumineux) : la lumière
    concurrence l'avatar.
13. Sélecteur AUTO / MANUEL en dégradé, intitulés de feuilles en capitales espacées.

## Direction retenue
- **Une seule chose spectaculaire : la pochette.** Grande, nette, avec l'ombre teintée par ses propres couleurs
  (déjà calculée par l'app). Tout le reste se tait.
- **Le dégradé SIMBA (violet → bleu → cyan) a un seul sens : le temps écoulé.** Il ne reste que sur la barre de
  progression du lecteur et du mini-lecteur.
- **Couleur d'accent du thème** (aplat, sans lueur) pour la sélection : onglet actif, interrupteurs, sélecteurs.
- **Surfaces plates** : un fond, deux niveaux de surface, un filet fin. Pas de halo extérieur.
- **Trois rayons** : 10 px (pochettes en liste, puces), 16 px (surfaces), 22 px (feuilles) ; ronds pour les boutons.
- **Typographie système iPhone** (SF Pro), casse normale, graisses 700 / 600 / 400, gris de texte ramenés à deux.
- Les animations liées à la musique et les réglages *Expérience visuelle* restent ; seules les lueurs fixes partent.

Les retouches sont regroupées dans `css/refine.css`, chargé après `css/style.css` : on peut les retirer d'un coup
en supprimant une ligne dans `index.html`.
