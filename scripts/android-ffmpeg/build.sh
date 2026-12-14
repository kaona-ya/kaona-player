#!/bin/bash
# Construit l'extension FFmpeg officielle de Media3 (module decoder_ffmpeg d'androidx/media), son seulement,
# avec un FFmpeg en LGPL-2.1 (ni --enable-gpl, ni --enable-version3, ni --enable-nonfree).
#
# Tourne sous Linux (WSL, Docker, une machine Linux). Sur Windows, passer par
#   bash scripts/android-ffmpeg/docker.sh
# qui lance ce script dans un conteneur Debian épinglé.
#
#   build.sh <dossier de sortie> [--install-deps]
#
# Ne télécharge que des sources officielles, à des versions épinglées :
#   - androidx/media (GitHub), étiquette MEDIA3_TAG, commit vérifié ;
#   - FFmpeg (GitHub, miroir officiel), étiquette FFMPEG_TAG, commit vérifié ;
#   - outils Android de Google (cmdline-tools vérifiés par SHA-1, puis sdkmanager, qui vérifie le NDK, la
#     plateforme, les build-tools et CMake) ;
#   - Gradle (wrapper d'androidx/media) et les dépendances Maven du module (Google Maven, Maven Central).
#
# Sortie : media3-ffmpeg-<version>.aar, config-<abi>.h et config-<abi>.mak (preuve de la licence),
# SOURCE.txt. Le contrôle (scripts/check-android-ffmpeg.mjs) relit tout ça dans le dépôt.
set -euo pipefail

# La version de media3-exoplayer de l'appli : le module et Media3 doivent avoir la même.
MEDIA3_TAG=1.8.0
MEDIA3_COMMIT=b7bbc6e2bc3e45ff3ed99884c114c50f03bba5c9
# Branche release/6.0 (celle que recommande le README du module).
FFMPEG_TAG=n6.0.1
FFMPEG_COMMIT=c41ff724ede7da657762d61097e26fac296c53bf
# Outils Android 19.0 : le dernier sdkmanager classique (à partir de la 24, il passe par « Android CLI »,
# qui collecte des statistiques d'usage).
# NDK r26b (celui que le README du module a essayé).
NDK_VERSION=26.1.10909125
CMDLINE_TOOLS_ZIP=commandlinetools-linux-13114758_latest.zip
CMDLINE_TOOLS_SHA1=5fdcc763663eefb86a5b8879697aa6088b041e70
CMAKE_VERSION=3.22.1
PLATFORM=android-35
BUILD_TOOLS=35.0.0
# La plus petite minSdk des deux projets Android (Kaona Player 26, Kaona Video 28).
ANDROID_API=26
ABIS=(armeabi-v7a arm64-v8a)
# Les mêmes décodeurs son que la bibliothèque FFmpeg d'avant (sans l'image) : même couverture.
DECODERS=(vorbis opus flac alac pcm_mulaw pcm_alaw mp3 amrnb amrwb aac ac3 eac3 dca mlp truehd)

OUT="${1:?dossier de sortie}"
INSTALL_DEPS="${2:-}"
WORK="${WORK:-$HOME/media3-ffmpeg-build}"
mkdir -p "$OUT" "$WORK"
OUT="$(cd "$OUT" && pwd)"

if [[ "$INSTALL_DEPS" == "--install-deps" ]]; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -qq
    apt-get install -y -qq --no-install-recommends \
        ca-certificates curl git unzip make pkg-config python3 openjdk-17-jdk-headless >/dev/null
fi

export ANDROID_HOME="$WORK/sdk"
if [[ ! -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" ]]; then
    curl -fsSL "https://dl.google.com/android/repository/$CMDLINE_TOOLS_ZIP" -o "$WORK/cmdline-tools.zip"
    echo "$CMDLINE_TOOLS_SHA1  $WORK/cmdline-tools.zip" | sha1sum -c -
    rm -rf "$WORK/cmdline-tools-tmp" && mkdir -p "$WORK/cmdline-tools-tmp" "$ANDROID_HOME/cmdline-tools"
    unzip -q "$WORK/cmdline-tools.zip" -d "$WORK/cmdline-tools-tmp"
    rm -rf "$ANDROID_HOME/cmdline-tools/latest"
    mv "$WORK/cmdline-tools-tmp/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
fi
SDKM="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
# Les licences du SDK : celles déjà acceptées sur la machine (dossier monté par docker.sh), sinon sdkmanager
# s'arrête et demande de les accepter à la main.
if [[ -d /sdk-licenses ]]; then mkdir -p "$ANDROID_HOME/licenses" && cp /sdk-licenses/* "$ANDROID_HOME/licenses/"; fi
"$SDKM" --install "ndk;$NDK_VERSION" "cmake;$CMAKE_VERSION" "platforms;$PLATFORM" "build-tools;$BUILD_TOOLS" >/dev/null
NDK="$ANDROID_HOME/ndk/$NDK_VERSION"
grep -q "Pkg.Revision = $NDK_VERSION" "$NDK/source.properties"

fetch() { # dépôt, étiquette, commit attendu, dossier
    if [[ ! -d "$4/.git" ]]; then
        git clone -q --depth 1 --branch "$2" "$1" "$4"
    fi
    local got
    got="$(git -C "$4" rev-parse HEAD)"
    if [[ "$got" != "$3" ]]; then echo "$4 : commit $got, attendu $3" >&2; exit 1; fi
}
fetch https://github.com/androidx/media.git "$MEDIA3_TAG" "$MEDIA3_COMMIT" "$WORK/media"
fetch https://github.com/FFmpeg/FFmpeg.git "$FFMPEG_TAG" "$FFMPEG_COMMIT" "$WORK/ffmpeg"

MODULE="$WORK/media/libraries/decoder_ffmpeg"
JNI="$MODULE/src/main/jni"
ln -sfn "$WORK/ffmpeg" "$JNI/ffmpeg"

# Les options de build_ffmpeg.sh du module (étiquette MEDIA3_TAG), pour nos deux ABI seulement, et la copie de
# config.h / config.mak après chaque configure. Rien n'est ajouté à la licence : pas de --enable-gpl,
# --enable-version3 ni --enable-nonfree.
COMMON_OPTIONS=(
    --target-os=android --enable-static --disable-shared --disable-doc --disable-programs
    --disable-everything --disable-avdevice --disable-avformat --disable-swscale --disable-postproc
    --disable-avfilter --disable-symver --enable-swresample --extra-ldexeflags=-pie
    --disable-v4l2-m2m --disable-vulkan
)
for d in "${DECODERS[@]}"; do COMMON_OPTIONS+=("--enable-decoder=$d"); done
TC="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"
JOBS="$(nproc)"
cd "$WORK/ffmpeg"
for abi in "${ABIS[@]}"; do
    case "$abi" in
        armeabi-v7a)
            ARCH_OPTS=(--arch=arm --cpu=armv7-a "--cross-prefix=$TC/armv7a-linux-androideabi$ANDROID_API-"
                "--extra-cflags=-march=armv7-a -mfloat-abi=softfp" "--extra-ldflags=-Wl,--fix-cortex-a8") ;;
        arm64-v8a)
            ARCH_OPTS=(--arch=aarch64 --cpu=armv8-a "--cross-prefix=$TC/aarch64-linux-android$ANDROID_API-") ;;
    esac
    make distclean >/dev/null 2>&1 || true
    ./configure --libdir="android-libs/$abi" "${ARCH_OPTS[@]}" \
        "--nm=$TC/llvm-nm" "--ar=$TC/llvm-ar" "--ranlib=$TC/llvm-ranlib" "--strip=$TC/llvm-strip" \
        "${COMMON_OPTIONS[@]}" >/dev/null
    # La preuve : une licence LGPL-2.1, rien de GPL, de version3 ni de nonfree.
    grep -qx '#define CONFIG_GPL 0' config.h
    grep -qx '#define CONFIG_VERSION3 0' config.h
    grep -qx '#define CONFIG_NONFREE 0' config.h
    grep -qx '#define FFMPEG_LICENSE "LGPL version 2.1 or later"' config.h
    cp config.h "$OUT/config-$abi.h"
    cp ffbuild/config.mak "$OUT/config-$abi.mak"
    make -j"$JOBS" >/dev/null
    make install-libs >/dev/null
done
# Comme le script officiel : « make clean » garde les en-têtes générés (libavutil/avconfig.h, celui de la dernière
# ABI) dont ffmpeg_jni.cc a besoin.
make clean >/dev/null

# Le module : NDK épinglé, nos deux ABI seulement, minSdk = ANDROID_API.
cd "$WORK/media"
git checkout -q -- libraries/decoder_ffmpeg/build.gradle
cat >> libraries/decoder_ffmpeg/build.gradle <<EOF

// Kaona (scripts/android-ffmpeg/build.sh) : NDK épinglé, deux ABI, et la même API que FFmpeg (sinon
// libffmpegJNI.so, lié pour l'API 21, ne trouve pas « stderr » de la libc des API récentes).
android.ndkVersion = '$NDK_VERSION'
android.defaultConfig.minSdkVersion $ANDROID_API
android.defaultConfig.ndk.abiFilters = ['${ABIS[0]}', '${ABIS[1]}']
EOF
./gradlew -q --no-daemon :lib-decoder-ffmpeg:assembleRelease
AAR_SRC="$(ls "$MODULE"/buildout/outputs/aar/*release*.aar 2>/dev/null || ls "$MODULE"/build/outputs/aar/*release*.aar)"
AAR="$OUT/media3-ffmpeg-$MEDIA3_TAG.aar"
cp "$AAR_SRC" "$AAR"

# Ce que l'AAR doit contenir.
LISTING="$(unzip -l "$AAR")"
for abi in "${ABIS[@]}"; do grep -q "jni/$abi/libffmpegJNI.so" <<<"$LISTING"; done
unzip -p "$AAR" classes.jar > "$WORK/classes.jar"
unzip -l "$WORK/classes.jar" | grep -q 'androidx/media3/decoder/ffmpeg/FfmpegAudioRenderer.class'

{
    echo "Extension FFmpeg de Media3 (androidx/media, libraries/decoder_ffmpeg), son seulement."
    echo "Construite par scripts/android-ffmpeg/build.sh (Kaona Player)."
    echo
    echo "androidx/media : https://github.com/androidx/media étiquette $MEDIA3_TAG, commit $MEDIA3_COMMIT (Apache-2.0)"
    echo "FFmpeg : https://github.com/FFmpeg/FFmpeg étiquette $FFMPEG_TAG, commit $FFMPEG_COMMIT (LGPL-2.1 ou ultérieure)"
    echo "  sources : https://ffmpeg.org/releases/ffmpeg-${FFMPEG_TAG#n}.tar.xz"
    echo "NDK : $NDK_VERSION (r26b), API $ANDROID_API ; CMake $CMAKE_VERSION ; plateforme $PLATFORM ; build-tools $BUILD_TOOLS"
    echo "ABI : ${ABIS[*]}"
    echo "Décodeurs : ${DECODERS[*]}"
    echo "FFmpeg lié en statique dans libffmpegJNI.so (comme le prévoit le module)."
    echo "Construction : ${BUILD_HOST:-$(uname -srm)}"
    echo
    echo "Licence de FFmpeg lue dans config.h (une copie par ABI, config-<abi>.h) :"
    for abi in "${ABIS[@]}"; do
        echo "  $abi : $(grep -E '^#define FFMPEG_LICENSE' "$OUT/config-$abi.h" | cut -d' ' -f3-)," \
            "$(grep -E '^#define CONFIG_(GPL|VERSION3|NONFREE) ' "$OUT/config-$abi.h" | awk '{printf "%s=%s ", $2, $3}')"
    done
    echo
    echo "SHA-256 :"
    (cd "$OUT" && sha256sum "media3-ffmpeg-$MEDIA3_TAG.aar" config-*.h config-*.mak | sed 's/^/  /')
} > "$OUT/SOURCE.txt"
cat "$OUT/SOURCE.txt"
