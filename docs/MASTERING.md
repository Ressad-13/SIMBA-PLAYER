# SIMBA MASTERING ENGINE (v24)

Chaîne DSP temps réel intégrée au moteur audio existant : **une seule source, une seule sortie**.
Insertion : `… égaliseurs / spatial → compresseur → limiteur → balance → [MASTERING] → fondu → analyseur → sortie`.

## Architecture
| Élément | Où | Rôle |
|---|---|---|
| `js/master-worklet.js` | **AudioWorklet** (thread audio) | mesures BS.1770, EQ dynamique, de-esser, multibande LR4 3 bandes, transitoires, renfort de basses, excitateur, saturation, image M/S, espace, gain de loudness, limiteur True Peak, A/B à niveau égal |
| Filtres natifs (`BiquadFilterNode`) | moteur Web Audio | passe-haut, passe-bas, EQ tonale 4 bandes (90 Hz, 350 Hz, 3,2 kHz, 9 kHz) |
| `js/mastering.js` | thread principal | profils, genres, adaptation au morceau (« SIMBA AI »), analyse avant lecture, rendu hors ligne |
| `js/studio.js` | interface | SIMBA SOUND STUDIO |

- **Pas de double sortie** : en cas d'échec de l'AudioWorklet, liaison directe `masterIn → masterOut` et l'interface l'indique.
- **Bypass** : profil ORIGINAL (chaîne neutre, sortie directe), A/B (original au même loudness), interrupteur du moteur.
- Paramètres lissés (EQ ~1 s, gain ≤ 7 dB/s, A/B fondu 30 ms) : aucun changement brusque.
- **WebAssembly** : étudié, non nécessaire aujourd'hui (chaîne complète ≈ 8 % d'un cœur en JavaScript, mode léger ≈ 3 %). À envisager pour des traitements plus lourds (EQ à phase linéaire, saturation suréchantillonnée).

## Mesures (A. Intelligent Audio Analysis)
- **Loudness** : pondération K (coefficients BS.1770 généralisés à toute fréquence), momentané 400 ms, court terme 3 s,
  intégré avec portes −70 LUFS / −10 LU, **LRA** (EBU Tech 3342 : short-terms, porte −20 LU, P10–P95).
- **True Peak** : suréchantillonnage ×8 (Kaiser, 32 coefficients/phase), échantillon d'origine inclus.
- Crête, PLR (True Peak − loudness), corrélation et largeur S/M, énergie de 6 bandes (sub → air).
- **Analyse avant lecture** : décodage 22 050 Hz stéréo + passage dans le même processeur (rendu hors ligne, autre thread).
  Le True Peak exact est mesuré **en direct à la fréquence native** ; la crête à 22 kHz est signalée comme telle.
- Référence d'équilibre tonal **mesurée** avec les mêmes filtres sur un bruit rose incliné de −1,5 dB/oct (≈ −4,5 dB/oct).

## Validation (navigateur de bureau + banc d'essai, décembre 2026)
| Essai | Résultat |
|---|---|
| EBU Tech 3341 : sinus 1 kHz −23 dBFS stéréo | −23,04 LUFS (M, S, I) — tolérance ±0,1 |
| True Peak, sinus fs/4 déphasé 45° (crête vraie 0 dBTP) | +0,10 dBTP (sur-estimation prudente) |
| True Peak vs référence ×32 sur 3 rendus | écart ≤ 0,04 dB |
| Analyse 22 kHz vs ffmpeg ebur128, 7 sources | loudness intégré à ≤ 0,2 dB |
| Limiteur, signal +12 dB, plafond −1 dBTP | True Peak −1,10 dBTP, crête d'échantillon −1,10 dBFS |
| Rendu hors ligne STUDIO, cible −14, 7 sources (masterisé, faible volume, trop compressé, basses lourdes, voix, FLAC, MP3 64k) mesuré par **ffmpeg** | sortie −14,0 ±0,3 LUFS, True Peak ≤ −1,1 dBTP partout, LRA conservée |
| Transparence (traitement neutre) | écart −240 dB, THD −156 dB |
| Distorsion ajoutée (1 kHz) | STUDIO 0,31 % · STUDIO PRO 0,26 % (saturation/excitateur voulus) |
| A/B à niveau égal (morceau à −31 LUFS, +17 dB de gain) | traité −13,2 / original comparé −12,7 LUFS |
| Charge de calcul (mesure intégrée) | complet ≈ 12× temps réel (≈ 8,6 % d'un cœur), léger ≈ 33× |
| Non-régression : arrière-plan, reprise, crossfade, Bluetooth, vidéo | OK |

**Non validé sur iPhone** (charge CPU réelle, autonomie, AirPods) : à faire avec Paramètres › Son & Audio.

## Règles d'adaptation (C. SIMBA AI Sound Intelligence)
- EQ tonale : écart de chaque bande à la référence (+ inclinaison du genre), zone morte ±1 dB, coupes ≤ −3 dB,
  **renforts ≤ +1,5 dB** ; pas de renfort grave si seul le sub manque (voix) ; aigus très en retrait (fichier compressé)
  non compensés — l'information absente n'est pas restaurée.
- Compression : selon le PLR. PLR < 9 dB → **aucune compression ajoutée** et pas de saturation ; sinon 1,1:1 à ~2:1.
- Largeur : jamais si corrélation < 0,4 ; basses toujours mono sous 120 Hz.
- Loudness : gain = cible − loudness − effet du traitement (mesuré en direct) ; gain montant limité par la crête
  (≤ 1 dB de limitation en mode « Préserver la dynamique ») ; grandes dynamiques (LRA > 14) respectées.
- Genre pris en compte seulement s'il vient du **tag du fichier** (fiable) ou d'un choix manuel.

## Limites
- **Écran verrouillé** : iOS suspend Web Audio, le lecteur natif joue **sans traitement** (le Studio l'affiche).
- Profils d'écouteurs : courbes génériques ; aucune réponse acoustique exacte n'est revendiquée.
- Mastering hors ligne : WAV 16/24 bits ; MP3 / AAC nécessitent un encodeur (WebCodecs `AudioEncoder` à étudier).
  Morceaux ≤ 12 min (mémoire de l'iPhone).

## Version native (future)
`AVAudioEngine` + `AUAudioUnit` personnalisés (même chaîne en C++/Swift, SIMD), traitement conservé écran verrouillé,
rendu hors ligne via `AVAudioEngine.enableManualRenderingMode`, export AAC/ALAC avec `AVAudioFile`.
