# SIMBA PLAYER — ce qui marche, ce qui est limité (version web, iPhone)

SIMBA est une application web installée (PWA). Elle tourne dans WebKit, le moteur de Safari, avec ses règles.
Aucune fonction ci-dessous n'est « simulée » : quand une capacité n'existe pas, SIMBA le dit.

| Fonction | Statut | Détail |
|---|---|---|
| Lecture en arrière-plan / écran verrouillé | ✅ | Le lecteur natif d'iOS prend le relais (sans égaliseur ni effets : iOS met en pause le traitement Web Audio en arrière-plan). |
| Smart Crossfade | ✅ premier plan | Vrai fondu à deux lecteurs. Écran verrouillé, les titres s'enchaînent sans fondu. |
| Volume Intelligence | ✅ | Niveau mesuré par décodage du fichier (sur l'appareil). Appliqué quand le traitement SIMBA est actif. |
| Égaliseur paramétrique, profils d'écouteurs, limiteur | ✅ premier plan | Filtres Web Audio réels. Les profils sont des courbes génériques par famille : une page web ne peut pas savoir quel modèle d'écouteurs est connecté. |
| Spatial Audio SIMBA | ✅ (stéréo) | Élargissement M/S, crossfeed, salle virtuelle. **Pas** de Dolby Atmos ni de son spatial personnalisé Apple (suivi de la tête) : inaccessibles au web. |
| DJ Engine | ✅ partiel | BPM et niveau par analyse locale, conseils et mode DJ. Le beatmatching (calage des temps) et le mix à deux platines sont prévus pour plus tard. |
| Commande vocale | ⚠️ selon iOS | API de reconnaissance de Safari : nécessite Siri et la dictée activés, et parfois Internet. Le micro n'est ouvert que pendant l'écoute. |
| Réveil musical | ⚠️ limité | Ne sonne que si SIMBA est **ouverte au premier plan**. Une app web ne peut pas se réveiller seule : utilise l'app Horloge pour un réveil fiable. |
| Minuteur de sommeil | ✅ | Fonctionne aussi écran verrouillé tant que la musique joue. |
| Metadata Studio | ✅ MP3 | Écriture des tags ID3 dans le fichier stocké par SIMBA et export. Les fichiers d'origine dans l'app Fichiers ne sont jamais modifiés (le web n'y a pas accès en écriture). M4A/FLAC : infos modifiées dans SIMBA seulement. |
| Import de dossier | ⚠️ | Sur iPhone, Safari ne permet que la sélection de fichiers (multiple). Le bouton « Dossier » apparaît sur ordinateur. |
| Téléchargements | ⚠️ | URL directes uniquement, si le site l'autorise (CORS). Aucun contournement de DRM ou de restriction de plateforme. |
| Synchronisation | ✅ par fichier | Export / import d'un fichier de synchronisation (iCloud Drive, AirDrop). La synchro automatique en ligne demande un serveur : voir `CLOUD.md`. |
| Gestes, vinyle 3D, karaoké, thèmes | ✅ | Interface uniquement, respectent « Réduire les animations » et le mode performance. |
| Vibrations (retour haptique) | ❌ | Safari iOS ne propose pas l'API de vibration ; le retour est visuel. |

## Ce que changerait une version native (Swift)
Dolby Atmos / son spatial personnalisé, détection du modèle d'écouteurs, effets audio écran verrouillé,
crossfade en arrière-plan, réveil fiable, écriture dans les fichiers de l'app Fichiers, Siri / Raccourcis, CarPlay.
