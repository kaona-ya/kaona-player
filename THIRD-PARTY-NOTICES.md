# Code tiers dans Kaolu Player

Le code de Kaolu Player, © Lucas Moreau (Kaonaya), est sous licence GNU GPL 3 ([texte](licenses/GPL-3.0.txt)),
avec la permission et les exclusions décrites dans [`NOTICE`](NOTICE). Les composants ci-dessous gardent leur
propre licence ; les textes sont dans [`licenses/`](licenses/). Ce fichier, `NOTICE` et `licenses/` sont joints
à chaque application : installés avec les applications d'ordinateur (Kaolu Player, Kaona Music et le build seul
de Kaona Video), dans l'APK Android (`assets/notices/`, les deux projets `gen/android`) et dans l'appli iPhone
(ressources de l'app, une fois le projet Xcode régénéré par `xcodegen generate`). La version web en a sa copie
dans `notices/` (`scripts/web-notices.mjs`), sans la liste Rust, qui ne concerne que les applications installées.
`scripts/check-notices.mjs` (lancé par `npm run check`) échoue si l'une de ces configurations en oublie un, et
`scripts/release-android.mjs` refuse de publier un APK qui ne les contient pas.

## libmpv — LGPL-2.1, avec FFmpeg en LGPL-3.0 (lecture des films)

- Sous Windows, `lib/libmpv-2.dll` est la version **LGPL** de [mpv](https://github.com/mpv-player/mpv)
  (compilée avec `-Dgpl=false`), prise dans les versions de
  [zhongfly/mpv-winbuild](https://github.com/zhongfly/mpv-winbuild) par `video/scripts/setup-mpv.mjs`,
  qui refuse toute autre version.
- Cette DLL contient [FFmpeg](https://ffmpeg.org), lié statiquement sous la **LGPL 3** ou ultérieure
  (version LGPL de mpv-winbuild : FFmpeg sans `--enable-gpl`, avec `--enable-version3`).
- À côté de la DLL : `libmpv-LICENSE.txt` (LGPL 2.1), `libmpv-FFmpeg-LGPL-3.0.txt` (LGPL 3),
  `libmpv-FFmpeg-GPL-3.0.txt` (GPL 3, que la LGPL 3 complète) et `libmpv-SOURCE.txt` (commit des sources
  de mpv, archive d'origine et adresse des scripts de compilation, versions de FFmpeg comprises).
- Kaolu Player charge la bibliothèque au lancement d'un film (`video/src-tauri/src/mpv.rs`) : vous
  pouvez la remplacer par une autre `libmpv-2.dll`.
- Sur Mac (Apple Silicon), depuis la version 0.3.11, la libmpv est la version **LGPL** du projet
  [media-kit/libmpv-darwin-build](https://github.com/media-kit/libmpv-darwin-build) (release v0.7.3, archive
  `libmpv-libs_v0.7.3_macos-arm64-video-default.tar.gz`) : mpv 0.36 compilée avec `-Dgpl=false`, FFmpeg 6.0
  sans `--enable-gpl` ni `--enable-nonfree` (licence annoncée par la bibliothèque : « LGPL version 3 or later »).
  Ses scripts de compilation (Nix) sont publiés à cette adresse, avec la version de chaque bibliothèque incluse
  (libass, dav1d, mbedtls, HarfBuzz, FriBidi…). La bibliothèque est copiée telle quelle, sans autre
  modification que son nom (`libmpv.2.dylib`) et ses chemins de chargement (`@loader_path`).
- `video/scripts/libmpv-licence.mjs` contrôle une à une les bibliothèques de la version Mac
  (`scripts/release-player-macos-build.mjs`) et arrête la publication si l'une d'elles n'est pas distribuable avec
  Kaolu Player (mpv compilée avec `-Dgpl=true`, FFmpeg avec `--enable-gpl` ou `--enable-nonfree`, bibliothèque
  sous GPL seule ou inconnue).
- Les versions Mac antérieures à la 0.3.11 embarquent la libmpv de l'appli IINA et ses bibliothèques, sous GPL.
  Leurs sources : IINA (GPL-3.0) sur [github.com/iina/iina](https://github.com/iina/iina) ; les scripts qui
  construisent sa libmpv et ses dépendances, avec l'adresse et la version de chaque source dans `versions.env`,
  sur [github.com/iina/deps-buildscripts](https://github.com/iina/deps-buildscripts) ;
  [mpv](https://github.com/mpv-player/mpv) et [FFmpeg](https://ffmpeg.org/download.html).
- Sous Linux, c'est la libmpv du système, installée par l'utilisateur.

## mkvmerge (MKVToolNix) — GPL-2.0 ; MediaInfo — BSD-2-Clause

Programmes séparés de l'Atelier (Windows), lancés par Kaolu Player et non intégrés à son code. Leur
licence (`mkvtoolnix-COPYING.txt`, `mediainfo-LICENSE.txt`), leur version et l'adresse de leurs sources
(`TOOLS.txt`) sont installées à côté d'eux, dans `lib/`. Les sources de la version de mkvmerge livrée
sont à l'adresse notée dans `TOOLS.txt` (`mkvtoolnix-<version>.tar.xz`).

## Son des films sur Android — extension FFmpeg de Media3 (Apache-2.0), FFmpeg (LGPL-2.1)

- Sur Android, quand l'appareil ne décode pas une piste son (DTS, DTS-HD, TrueHD, Dolby…), elle est
  décodée par l'[extension FFmpeg de Media3](https://github.com/androidx/media/tree/main/libraries/decoder_ffmpeg)
  (Apache-2.0, [texte](vendor/media3-ffmpeg/assets/licenses/media3-ffmpeg/Apache-2.0.txt)), son seulement.
- Elle contient [FFmpeg](https://ffmpeg.org), lié statiquement dans `libffmpegJNI.so`, sous la **LGPL 2.1** ou
  ultérieure ([texte](vendor/media3-ffmpeg/assets/licenses/media3-ffmpeg/LGPL-2.1.txt)) : FFmpeg est
  configuré sans `--enable-gpl`, sans `--enable-version3` et sans `--enable-nonfree`. La preuve est dans
  `vendor/media3-ffmpeg/config-<abi>.h`, que `scripts/check-android-ffmpeg.mjs` relit avant chaque version.
- `vendor/media3-ffmpeg/SOURCE.txt` donne le commit exact de FFmpeg et de Media3, l'adresse des sources, le
  NDK et la liste des décodeurs. `scripts/android-ffmpeg/build.sh` refait la bibliothèque à l'identique : vous
  pouvez la reconstruire avec une autre version de FFmpeg et la remettre dans l'APK.
- Ces textes et `SOURCE.txt` sont joints à l'APK (`assets/licenses/media3-ffmpeg/`).

## Son de l'AppImage Linux — GStreamer (LGPL-2.1), gst-libav (LGPL-2.0), FFmpeg (LGPL-2.1)

- L'AppImage contient les modules de [GStreamer](https://gstreamer.freedesktop.org) (LGPL 2.1 ou ultérieure,
  [texte](licenses/LGPL-2.1.txt)) dont ses pages ont besoin pour lire la musique et les films, pris dans les
  paquets d'Ubuntu 22.04, avec les bibliothèques qu'ils appellent. Leurs licences sont dans l'AppImage, sous
  `usr/share/doc/`.
- Elle contient aussi [FFmpeg](https://ffmpeg.org) (LGPL 2.1 ou ultérieure) et gst-libav (LGPL 2.0 ou
  ultérieure), en bibliothèques séparées. Ils sont compilés à partir des sources d'Ubuntu par
  `scripts/linux/Dockerfile` : FFmpeg est configuré sans `--enable-gpl`, sans `--enable-version3` et sans
  `--enable-nonfree`, décodeurs seulement. `scripts/linux/appimage-sound.sh` relit l'AppImage finie et arrête la
  construction si ce n'est pas le cas.
- `usr/share/doc/kaona-sound/SOURCE.txt`, dans l'AppImage, donne la version et l'adresse de ces sources, et la
  configuration de FFmpeg.
- Le `.deb` n'est pas concerné : il se sert des modules installés sur le système.

## Sous-titres ASS sur Android — ass-kt, ass-media (MIT)

[ass-kt et ass-media](https://github.com/peerless2012/libass-android) 0.5.1 (MIT,
[texte](licenses/MIT-ass-kt-ass-media.txt)) affichent les sous-titres stylés dans l'appli Android. Leur
`libass.so` contient [libass](https://github.com/libass/libass) (ISC, [texte](licenses/ISC-libass.txt)) et
les bibliothèques qu'elle utilise :

- [FreeType](https://freetype.org) : FreeType License ([texte](licenses/FreeType-FTL.txt)), au choix avec la
  GPL 2 ;
- [FriBidi](https://github.com/fribidi/fribidi) : LGPL 2.1 ou ultérieure ([texte](licenses/LGPL-2.1.txt)) ;
- [HarfBuzz](https://github.com/harfbuzz/harfbuzz) : licence « Old MIT » ([texte](licenses/HarfBuzz-Old-MIT.txt)) ;
- [Fontconfig](https://www.freedesktop.org/wiki/Software/fontconfig/) : licence de type MIT
  ([texte](licenses/Fontconfig.txt)) ;
- [Expat](https://github.com/libexpat/libexpat) : MIT ([texte](licenses/MIT-Expat.txt)) ;
- [libunibreak](https://github.com/adah1972/libunibreak) : licence zlib ([texte](licenses/Zlib-libunibreak.txt)).

Les textes viennent des sources de ces bibliothèques aux commits que la version 0.5.1 d'ass-kt compile.
`libass.so` est une bibliothèque séparée de l'APK, chargée au lancement.

## SDK Spotify

Sur iPhone, Kaona Player utilise le [SDK Spotify pour iOS](https://github.com/spotify/ios-sdk)
(`SpotifyiOS`, 5.0.1) pour ouvrir l'appli Spotify. Il est fourni par Spotify sous ses
[conditions d'utilisation pour les développeurs](https://developer.spotify.com/terms) et n'est pas couvert par
la licence de Kaolu Player. Il contient [MPMessagePack](https://github.com/gabriel/MPMessagePack), dont la
licence (MIT) est fournie avec le SDK (dossier `Licenses` de son dépôt) et jointe à l'appli
([texte](licenses/MIT-MPMessagePack.txt)).

Pour jouer Spotify dans l'appli, Kaona Player charge le
[Web Playback SDK](https://developer.spotify.com/documentation/web-playback-sdk) depuis les serveurs de Spotify.
Il n'est pas joint à l'appli et reste sous les mêmes conditions.

La permission supplémentaire de [`NOTICE`](NOTICE) couvre ces deux modules.

## Mozilla Public License 2.0

Utilisés sans modification : [symphonia](https://github.com/pdeljanov/Symphonia) (décodage audio),
[cssparser](https://github.com/servo/rust-cssparser), [selectors](https://github.com/servo/stylo),
[dtoa-short](https://github.com/upsuper/dtoa-short) et [option-ext](https://github.com/soc/option-ext)
(dépendances de Tauri). Licence : [MPL-2.0](licenses/MPL-2.0.txt).

## Inter — SIL Open Font License 1.1

Police [Inter](https://github.com/rsms/inter). Licence : [`licenses/OFL-1.1-Inter.txt`](licenses/OFL-1.1-Inter.txt)
(copie de `src/assets/fonts/OFL.txt`).

## Gradle Wrapper — Apache-2.0

`gradlew`, `gradlew.bat` et `gradle/wrapper/` des projets Android (`src-tauri/gen/android`,
`video/src-tauri/gen/android`) viennent de [Gradle](https://gradle.org) et sont sous licence Apache 2.0
([texte](licenses/Apache-2.0.txt)). Ils servent à la construction et ne sont pas dans les applis.

## Logos des radios

Les logos de `src/app/radio-logos/` sont des marques qui appartiennent à leurs radios. Ils ne servent qu'à
reconnaître chaque station et **ne sont pas couverts** par la licence de Kaolu Player ni par aucune autre
licence de ce dépôt.

## Bibliothèques npm et Rust

Chaque bibliothèque npm et Rust, avec sa version, sa licence, son auteur et le texte de sa licence :

- [`licenses/THIRD-PARTY-npm.txt`](licenses/THIRD-PARTY-npm.txt) (Kaolu Player et Kaona Video, y compris le code
  recopié dans `hls.js` et `@tauri-apps/api`) ;
- [`licenses/THIRD-PARTY-rust.txt`](licenses/THIRD-PARTY-rust.txt) (les deux `Cargo.lock`, toutes plateformes).

`scripts/third-party-licenses.mjs` écrit ces listes ; `scripts/check-notices.mjs` échoue si une bibliothèque des
fichiers lock y manque.

## Autres dépendances

Sur Android, les bibliothèques déclarées dans les `build.gradle.kts` (AndroidX, Material Components, Media3,
WorkManager, Kotlin, OkHttp et Okio) sont sous licence Apache 2.0 ([texte](licenses/Apache-2.0.txt)) ;
la liste des suffixes publics fournie avec OkHttp est sous MPL 2.0 ([texte](licenses/MPL-2.0.txt)). Le SDK
Google Cast (`play-services-cast-framework`) est fourni par Google sous ses propres conditions et n'est pas
couvert par la licence de Kaolu Player ; la permission supplémentaire de [`NOTICE`](NOTICE) le couvre.
