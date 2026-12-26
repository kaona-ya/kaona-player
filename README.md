<p align="center">
  <img src="src-tauri/icons-player/128x128@2x.png" alt="Kaona Player" width="112" height="112">
</p>

<h1 align="center">Kaona Player</h1>

<p align="center">
  Votre musique et vos films au même endroit : vos fichiers, votre serveur Jellyfin ou Subsonic, sur tous vos écrans.
</p>

<p align="center">
  <img alt="Windows | macOS | Ubuntu" src="https://img.shields.io/badge/desktop-Windows%20%7C%20macOS%20%7C%20Ubuntu-2b2b2b?style=flat-square">
  <img alt="iPhone | Android | Google TV" src="https://img.shields.io/badge/mobile-iPhone%20%7C%20Android%20%7C%20Google%20TV-2b2b2b?style=flat-square">
  <img alt="Tauri 2" src="https://img.shields.io/badge/tauri-2-2b2b2b?style=flat-square">
  <a href="LICENSE"><img alt="Licence GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-2b2b2b?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://kaona.lucasmoreau.fr/kaona-player"><b>Télécharger</b></a> ·
  <a href="#compiler-depuis-le-code">Compiler</a> ·
  <a href="#english">English</a>
</p>

![L'accueil de Kaona Player : mix du jour, albums récents et playlists](docs/screenshots/accueil.webp)

| En cours de lecture | Un album |
| --- | --- |
| ![Le titre en cours en plein écran, avec sa pochette et son format](docs/screenshots/en-cours.webp) | ![La page d'un album, ses titres et ses actions](docs/screenshots/album.webp) |

<sub>Captures prises avec des données de démonstration.</sub>

---

## Ce qu'il fait

- **Toutes vos sources dans une bibliothèque** : fichiers locaux, Jellyfin, serveurs Subsonic (Navidrome, Gonic…), SoundCloud et le catalogue Uppwind.
- **Un onglet Vidéo** : films et séries de votre Jellyfin, HDR et Dolby Vision, sous-titres, reprise là où vous en étiez.
- **Des mix qui se renouvellent** : mix du jour, découvertes, classiques oubliés et radios à partir d'un titre.
- **Le son soigné** : formats sans perte, normalisation du volume, fondu enchaîné, égaliseur et effets de vitesse.
- **Hors ligne** : téléchargez albums et playlists pour les écouter sans réseau.
- **D'un appareil à l'autre** : reprenez la lecture ailleurs et pilotez un autre appareil avec Kaona Connect.
- **Paroles, crédits et statistiques** de vos écoutes, avec Last.fm et ListenBrainz en option.
- **Partout** : Windows, macOS, Ubuntu, iPhone, Android et Google TV, en 15 langues.

![La grille des albums de la bibliothèque](docs/screenshots/albums.webp)

## Installer

Téléchargez la dernière version sur **[kaona.lucasmoreau.fr/kaona-player](https://kaona.lucasmoreau.fr/kaona-player)**.

## Aide

- **Sous-titres automatiques** : Kaona les demande à Bazarr, si votre serveur en a un, avec votre propre compte
  OpenSubtitles réglé dans Bazarr. Rien d'autre n'est envoyé.
- **Réinitialiser l'accueil de la box** : Réglages › Box › « Réinitialiser l'accueil » remet l'accueil Kaona comme
  accueil de la télé.

## Compiler depuis le code

```bash
git clone https://github.com/kaonaya-studio/kaona-player.git
cd kaona-player
npm ci && npm run setup:video
npm run tauri dev
```

Il faut Node.js 22, Rust stable et les prérequis de [Tauri 2](https://tauri.app/start/prerequisites/) pour votre
système. `npm run dev` lance la seule version web sur `http://localhost:1420`.

| Commande | Rôle |
| --- | --- |
| `npm run dev` | Version web, avec rechargement à chaud |
| `npm run tauri dev` | Application de bureau en développement |
| `npm run check` | Tests sans Tauri (sources, bibliothèque, règle d'écoute…) |
| `npm run check:video` | Tests de l'onglet Vidéo |
| `npm run verify` | Tous ces tests et le contrôle des secrets (gitleaks requis), à lancer avant une pull request |
| `npm run check:layout` | Mise en page téléphone et bureau, dans Chrome sans tête |
| `npm run build` | Construit la version web |
| `npm run tauri build` | Construit l'application de bureau |

Avant de commiter, un crochet facultatif lance gitleaks sur ce qui est indexé : `sh scripts/gitleaks-pre-commit.sh --install` (la CI fait le même contrôle de toute façon).

## Licence

Kaona Player est un logiciel libre, sous [licence publique générale GNU, version 3](LICENSE) (`GPL-3.0-only`).
Vous pouvez l'utiliser, lire son code, le modifier et le redistribuer, modifié ou non. Si vous distribuez votre
version, donnez aussi son code source, sous la même licence.

Une [permission supplémentaire](NOTICE) couvre les modules de Spotify et de Google Cast, qui ne sont pas libres.
Les noms et logos « Kaona », ceux des radios et ceux des autres services ne sont pas couverts par cette licence.
Le serveur des comptes Kaona n'est pas dans ce dépôt. Les polices Inter sont sous licence SIL OFL
([`src/assets/fonts/OFL.txt`](src/assets/fonts/OFL.txt)). Failles de sécurité : [SECURITY.md](SECURITY.md).

---

## English

**Kaona Player** brings your music and your films together: local files, Jellyfin and Subsonic servers
(Navidrome, Gonic…), SoundCloud and the Uppwind catalog, on every screen.

- One library for all your sources, with a Video tab for your Jellyfin films and series (HDR, Dolby Vision).
- Daily mixes, discoveries and song radios.
- Lossless playback, volume normalization, crossfade, equalizer and speed effects.
- Offline downloads, playback handoff between devices, lyrics, credits and listening stats.
- Windows, macOS, Ubuntu, iPhone, Android and Google TV, in 15 languages.

Download it from [kaona.lucasmoreau.fr/kaona-player](https://kaona.lucasmoreau.fr/kaona-player), or build it with
`npm ci && npm run setup:video && npm run tauri dev` (Node.js 22+, Rust, Tauri 2 prerequisites).

Kaona Player is free software under the [GNU General Public License, version 3](LICENSE) (`GPL-3.0-only`):
use it, read its code, change it and share it, changed or not. If you distribute your version, give its source
code too, under the same licence. An [additional permission](NOTICE) covers the Spotify and Google Cast modules,
which are not free software. The Kaona name and logo are not licensed, and the Kaona account server is not in
this repository.
