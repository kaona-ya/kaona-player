#!/bin/bash
# Lance build.sh dans un conteneur Debian épinglé (Docker Desktop sur Windows, ou Docker sous Linux/macOS).
#
#   bash scripts/android-ffmpeg/docker.sh [dossier de sortie]   (défaut : vendor/media3-ffmpeg)
#
# Les licences du SDK Android déjà acceptées sur la machine sont reprises (lecture seule), s'il y en a.
set -euo pipefail
IMAGE="debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OUT="${1:-$ROOT/vendor/media3-ffmpeg}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"

LIC=()
for d in "${ANDROID_HOME:-}" "${LOCALAPPDATA:-}/Android/Sdk" "$HOME/Android/Sdk" "$HOME/Library/Android/sdk"; do
    if [[ -n "$d" && -f "$d/licenses/android-sdk-license" ]]; then LIC=(-v "$d/licenses:/sdk-licenses:ro"); break; fi
done

# Sous Git Bash : chemins Windows pour Docker, et MSYS ne doit pas réécrire ceux du conteneur.
hostpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else echo "$1"; fi; }
export MSYS_NO_PATHCONV=1
if [[ ${#LIC[@]} -gt 0 ]]; then LIC=(-v "$(hostpath "${LIC[1]%%:/sdk-licenses:ro}"):/sdk-licenses:ro"); fi
docker run --rm \
    -v "$(hostpath "$HERE"):/build:ro" \
    -v "$(hostpath "$OUT"):/out" \
    "${LIC[@]}" \
    -e BUILD_HOST="docker $IMAGE" \
    "$IMAGE" \
    bash /build/build.sh /out --install-deps
