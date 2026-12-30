# Kaona Video Player

> **Depuis le 28 nov. 2026, ce dossier est l'onglet Vidéo de Kaolu Player** (dépôt `kaona-player`, dossier `video/`). L'ancien dépôt `kaona-video` est archivé. Installation depuis la racine de Kaolu Player : `npm run setup:video`, tests : `npm run check:video`. Ce qui suit décrit encore l'appli Kaona Video seule, dont les installations existantes reçoivent une dernière version qui renvoie vers Kaolu Player.

Lecteur vidéo de bureau (**Windows** et **macOS**, propulsé par **Tauri 2** et **`libmpv` `gpu-next` / `libplacebo`**) conçu pour regarder les bibliothèques vidéo d'un serveur **Jellyfin** en **Direct Play** ainsi que les **fichiers vidéo locaux**, avec prise en charge native du **Dolby Vision (Profils 5, 7 et 8)** et du **HDR10** (calibré pour **LG OLED C3**).

## Démarrer

```bash
npm install
npm run setup:mpv      # Télécharge automatiquement libmpv-2.dll (avec libplacebo & libdovi) sur Windows
npm run check          # Tests unitaires (détection Dolby Vision P5/P7/P8, client Jellyfin Direct Play, DB)
npm run build          # Construit le frontend web
npm run tauri dev      # Lance l'application de bureau Kaona Video Player avec le moteur natif libmpv
```

## Publier une mise à jour

Comme Kaona Music, l'appli de bureau installée cherche ses mises à jour sur kaona-api (`/v1/updates/video/`) : peu après le lancement (au plus une fois par jour), chaque heure, et depuis Réglages. Pour en publier une (Windows x64) :

1. monter la version dans `src-tauri/tauri.conf.json` (et `package.json`) ;
2. `node scripts/release-desktop.mjs` : construit l'installeur NSIS, sans clé ni jeton (le script refuse de construire si la clé de mise à jour est dans l'environnement), puis affiche le fichier, son SHA-256 et la commande de l'étape suivante ;
3. `node scripts/release-desktop.mjs --artifact=<fichier>`, dans un terminal à part : signe ce fichier avec la clé nommée par `KAONA_VIDEO_UPDATE_SIGNING_KEY` (mot de passe dans `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` ou le fichier de `TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE`) et l'envoie avec le jeton de publication (`KAONA_UPDATES_TOKEN_VIDEO` ou `KAONA_UPDATES_TOKEN`, ou leur forme `_FILE`). Sans eux, le script s'arrête et dit ce qui manque. Avec `--dry-run`, rien n'est envoyé.

Une appli d'avant les mises à jour (0.2.0) s'installe une fois à la main.

## Fonctionnalités

- **Moteur Dolby Vision & HDR10 natif (`libmpv` + `vo=gpu-next` / `libplacebo` + `libdovi`)** :
  - Décodage matériel **HEVC 10-bit** (`d3d11va` / Vulkan / Metal) et lecture en temps réel des métadonnées dynamiques **RPU Dolby Vision** :
    - **Profil 5** (Streaming Web-DL en espace colorimétrique propriétaire *IPT-PQ-C2*, sans aucune dérive violette/verte).
    - **Profil 8.1** (HDR10 + RPU dynamique scène par scène).
    - **Profil 7** (Remux Blu-ray 4K UHD).
  - Envoi direct de l'espace colorimétrique **BT.2020 PQ (`target-colorspace-hint=yes`)** vers le téléviseur **LG OLED C3** en HDMI 2.1, ou *tone-mapping* dynamique (`ITU-R BT.2446a`, `SMPTE ST 2094-40`, `Spline`).
- **Bibliothèques Jellyfin en 100% Direct Play** :
  - Connexion par identifiant/mot de passe (le mot de passe n'est jamais enregistré) ou par **Quick Connect**.
  - Affichage automatique de toutes les bibliothèques vidéo Jellyfin dans la barre latérale (*Films*, *Séries*, etc.), section **Reprendre la lecture** synchronisée avec Jellyfin, **Ajoutés récemment**, saisons et épisodes.
  - Détection et affichage des badges **`DOLBY VISION P5/P7/P8`**, **`HDR10`**, **`4K UHD`**, **`TRUEHD ATMOS`**, **`DTS-HD`**.
- **Lecteur de fichiers locaux** :
  - Bouton **« Ouvrir un fichier… » (`Ctrl+O`)** et **Glisser-déposer** de n'importe quel fichier `.mkv`, `.mp4`, `.mov`, `.avi`, `.ts`, `.m2ts` (ainsi que des sous-titres `.srt` / `.ass` pendant la lecture).
  - Scan de dossiers vidéo locaux avec détection automatique des tags Dolby Vision / HDR / 4K et mémorisation de la position de lecture.
