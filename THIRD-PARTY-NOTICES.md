# Code tiers dans Kaona Player

Le code de Kaona Player, © Lucas Moreau (Kaonaya), est sous la licence décrite dans le fichier de licence
du dépôt (voir aussi [`NOTICE`](NOTICE)). Les composants ci-dessous gardent leur propre licence ; les textes
sont dans [`licenses/`](licenses/). Ce fichier, `NOTICE` et `licenses/` sont joints à chaque application :
installés avec les applications d'ordinateur (Kaona Player, Kaona Music et le build seul de Kaona Video), dans
l'APK Android (`assets/notices/`, les deux projets `gen/android`) et dans l'appli iPhone (ressources de l'app,
une fois le projet Xcode régénéré par `xcodegen generate`).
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
- Kaona Player charge la bibliothèque au lancement d'un film (`video/src-tauri/src/mpv.rs`) : vous
  pouvez la remplacer par une autre `libmpv-2.dll`.
- Sur Mac, la libmpv vient de l'appli IINA, avec les bibliothèques qu'elle charge (FFmpeg et les autres).
  `video/scripts/setup-mpv.mjs` et `scripts/release-player-macos-build.mjs` les contrôlent une à une
  (`video/scripts/libmpv-licence.mjs`) et s'arrêtent si l'une d'elles n'est pas distribuable avec Kaona
  Player (mpv compilée avec `-Dgpl=true`, FFmpeg avec `--enable-gpl` ou `--enable-nonfree`, bibliothèque
  sous GPL seule ou inconnue) : aucune version Mac ne part sans ce contrôle réussi.
- Les versions Mac déjà distribuées embarquent la libmpv d'IINA et ses bibliothèques, sous GPL. Leurs
  sources : IINA (GPL-3.0) sur [github.com/iina/iina](https://github.com/iina/iina) ; les scripts qui
  construisent sa libmpv et ses dépendances (FFmpeg, libplacebo, libass…), avec l'adresse et la version de
  chaque source dans `versions.env`, sur [github.com/iina/deps-buildscripts](https://github.com/iina/deps-buildscripts) ;
  [mpv](https://github.com/mpv-player/mpv) et [FFmpeg](https://ffmpeg.org/download.html). Une libmpv LGPL
  construite pour Kaona Player la remplacera sur Mac.
- Sous Linux, c'est la libmpv du système, installée par l'utilisateur.

## mkvmerge (MKVToolNix) — GPL-2.0 ; MediaInfo — BSD-2-Clause

Programmes séparés de l'Atelier (Windows), lancés par Kaona Player et non intégrés à son code. Leur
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

## SDK Spotify pour iOS

Sur iPhone, Kaona Player utilise le [SDK Spotify pour iOS](https://github.com/spotify/ios-sdk)
(`SpotifyiOS`, 5.0.1) pour ouvrir l'appli Spotify. Il est fourni par Spotify sous ses
[conditions d'utilisation pour les développeurs](https://developer.spotify.com/terms) et n'est pas couvert par
la licence de Kaona Player. Il contient [MPMessagePack](https://github.com/gabriel/MPMessagePack), dont la
licence (MIT) est fournie avec le SDK (dossier `Licenses` de son dépôt) et jointe à l'appli
([texte](licenses/MIT-MPMessagePack.txt)).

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
reconnaître chaque station et **ne sont pas couverts** par la licence de Kaona Player ni par aucune autre
licence de ce dépôt.

## Autres dépendances

Sous des licences permissives (MIT, Apache-2.0, BSD, ISC, Zlib), listées dans `package-lock.json` et
les `Cargo.lock`.

Sur Android, les bibliothèques déclarées dans les `build.gradle.kts` (AndroidX, Material Components, Media3,
WorkManager, Kotlin, OkHttp et Okio) sont sous licence Apache 2.0 ([texte](licenses/Apache-2.0.txt)) ;
la liste des suffixes publics fournie avec OkHttp est sous MPL 2.0 ([texte](licenses/MPL-2.0.txt)). Le SDK
Google Cast (`play-services-cast-framework`) est fourni par Google sous ses propres conditions et n'est pas
couvert par la licence de Kaona Player.
