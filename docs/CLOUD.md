# Cloud Library & Playlist Hub — architecture

## Aujourd'hui (sans serveur, gratuit)
- **Fichier de synchronisation** (Paramètres › SIMBA Studio › Cloud & playlists › Exporter) : infos des titres,
  playlists, statistiques et réglages, sans les fichiers audio. On le dépose sur iCloud Drive ou on l'envoie par AirDrop,
  puis on l'importe sur l'autre appareil.
- **Fusion sans perte** : rien n'est supprimé. Favoris = union ; infos modifiées = la modification la plus récente
  gagne (`editedAt`) et le conflit est signalé ; playlists fusionnées par identifiant puis par nom ; statistiques
  fusionnées jour par jour (maximum). Les réglages locaux sont conservés.
- **Playlists** : import / export M3U (compatible avec d'autres lecteurs) et JSON.
- **Sauvegarde / restauration** : une copie de l'état actuel est enregistrée (`simba:prerestore`) avant toute restauration.

## Synchronisation automatique en ligne (à venir — nécessite un backend)
Le code de l'application est public : **aucune clé secrète ne doit s'y trouver**. Architecture proposée :

```
iPhone (PWA) ──HTTPS──▶ API (ex. Cloudflare Workers / Supabase Edge Functions)
                          ├─ Auth : connexion par e-mail (lien magique) ou « Se connecter avec Apple »,
                          │         jetons de session courts (httpOnly) — jamais de clé d'API dans le front
                          ├─ Base : documents par utilisateur { tracks_meta, playlists, stats, updatedAt }
                          │         règles d'accès par ligne (RLS) : chacun ne lit que ses données
                          └─ Stockage audio (optionnel) : bucket privé, URL signées à durée limitée,
                                    uniquement pour les fichiers appartenant à l'utilisateur
```

- Synchronisation incrémentale par horodatage (`updatedAt` par élément), même règle de conflit que la fusion par fichier.
- Les secrets (clé de service de la base, clé de signature) restent côté serveur, dans les variables d'environnement
  de l'hébergeur — jamais dans ce dépôt ni dans GitHub Pages.
- Offres gratuites possibles : Supabase (free tier), Cloudflare Workers + D1/R2. L'envoi des fichiers audio vers un cloud
  consomme beaucoup de stockage et doit rester un choix explicite de l'utilisateur.
