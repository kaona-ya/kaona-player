# Kaolu Player — consignes pour les contributeurs

Lecteur de musique : fichiers locaux, serveurs Subsonic et Jellyfin, catalogue
Uppwind, SoundCloud. Un seul frontend web (Vite, modules ES, sans framework),
emballé par Tauri 2 (Windows, macOS, Linux, iOS, Android). Le code de Kaona Video
vit dans `video/` (son propre `package.json`, ses tests et ses dépendances).

## Architecture

- `src/` : l'application (écrans, bibliothèque, sources, règle d'écoute) ;
  `src/hosts/` : l'adaptateur vers la plateforme (l'objet `platform`).
- `src-tauri/` : le côté natif (Rust, projets Xcode et Android générés).
- `packages/music-player/` : le lecteur, une dépendance copiée d'un autre dépôt.
- `scripts/` : tests (`check-*.mjs`), construction et publication.

## Règles

- **Rien de natif en dehors de `src/hosts/` et `src-tauri/`.** Les écrans, la
  bibliothèque et les sources ne connaissent que l'objet `platform`, pour que le
  même code tourne dans le navigateur et dans Tauri.
- **Le lecteur est une dépendance** : `packages/music-player/` ne se modifie pas
  ici. Une correction se fait dans son dépôt d'origine et revient par
  `npm run player:pull`. Kaona n'écrit que l'adaptateur `src/hosts/host-common.js`.
- **Jamais d'extraction audio ni de scraping** d'un service. Les embeds (YouTube,
  Spotify) restent visibles et au premier plan. Une évolution qui demanderait de
  lire l'audio d'une vidéo, de la télécharger ou d'utiliser un outil de type
  yt-dlp est refusée.
- **Le mot de passe d'un serveur n'est jamais enregistré** : seulement le jeton
  (salé pour Subsonic) et ce qu'il faut pour le refaire. Rien de cela ne part
  vers l'API Kaona : une source synchronisée ne porte que son adresse, son nom
  et son utilisateur. Seule exception : quand l'hôte ouvre une écoute à
  plusieurs (Jam, « Écouter ensemble »), le jeton de son serveur Jellyfin part
  vers l'API Kaona, avec son accord, et seulement pour le serveur nommé à la
  construction (`VITE_KAONA_JELLYFIN_ID`, `src/app/nas-probe.js`).
- **Une adresse de serveur venue du compte n'est jamais suivie seule** : elle est
  proposée dans Sources, et la session du serveur n'y part qu'après un oui
  (`askAddress`, `acceptAddress` dans `src/app/library.js`).
- **La règle d'écoute** (moitié du morceau ou 4 minutes, morceau d'au moins 30 s)
  vit dans `src/listens/listen-rule.js` et nulle part ailleurs.
- **Migrations SQLite** : `schema.sql` est la version 1, figée. Tout changement
  est une `Migration` de plus dans `src-tauri/src/lib.rs` et son équivalent dans
  `local-db.js`.
- **Identifiants stables, à ne jamais renommer** : `local:` + hash du chemin pour
  un titre local, `sub:<serveur>:<id>` pour un titre de serveur ; les
  identifiants d'application publiés (`fr.lucasmoreau.kaona.player` et, pour la
  vidéo, `fr.lucasmoreau.kaona.video`), les schémas d'URL (`kaona://`,
  `kaona-video://`), les clés de réglages et les noms de bases existants.
- **Le nom de la marque et de l'appli** : `player/brand.js` (pages, copié dans
  `video/src/app/brand.js`) et `src-tauri/src/brand.rs` (natif) ; `check-brand.mjs`
  y compare les fichiers de Tauri, d'Xcode, d'Android et les 15 langues.
- Pas de secret dans le dépôt : les clés de signature et jetons de publication
  passent par l'environnement ou par les secrets du workflow CI.
- **Licence GPL 3** : `LICENSE`, `NOTICE` et les textes de `licenses/` partent avec
  chaque appli. Le code exact d'une version va dans le dépôt public avant l'appli
  elle-même. Un nouveau module non libre demande une ligne dans la permission de
  `NOTICE`.
- Commits petits ; pas de `--force` sur `main`.

## Vérifier avant de proposer un changement

```bash
npm run verify        # avant chaque pull request : check, check:player, check:video et gitleaks, comme la CI
npm run check         # tests sans Tauri : règle d'écoute, sources, base locale, bibliothèque…
npm run build         # la version web doit construire
npm run check:layout  # après un changement de CSS : téléphone et bureau (Chrome ou Edge sans tête)
npm run tauri dev     # avec Rust installé : l'app doit démarrer
npm run check:video   # après un changement dans video/ (après `npm run setup:video`)
```

Le serveur de dev Vite écoute sur le port 1420 (HMR 1421).
