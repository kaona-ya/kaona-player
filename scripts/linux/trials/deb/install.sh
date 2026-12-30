#!/bin/sh
# Kaolu Player's .deb installed beside Kaona Music's in a fresh Ubuntu 24.04 (no network for the apps,
# no display): the two packages must not share a file, and Kaolu Player's must start its program.
# Run by scripts/linux-player.mjs --deb-check, as root in a throwaway container.
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null
apt-get install -y -qq /w/kaona-music.deb /w/kaona-player.deb >/w/apt.log 2>&1 || { tail -20 /w/apt.log; exit 1; }
echo "== paquets"
dpkg-query -W -f '${Package} ${Version} ${Status}\n' kaona kaolu-player
echo "== fichiers de kaolu-player"
dpkg -L kaolu-player | grep -v '^/usr/share/doc' | grep -v '/$' || true
echo "== dépendances et recommandations"
dpkg-query -W -f '${Depends}\n${Recommends}\n' kaolu-player
echo "== fichiers communs aux deux paquets"
dpkg -L kaona | sort > /tmp/a; dpkg -L kaolu-player | sort > /tmp/b
comm -12 /tmp/a /tmp/b | while read -r f; do [ -d "$f" ] || echo "COMMUN : $f"; done
echo "== entrée de bureau"
cat "/usr/share/applications/Kaolu Player.desktop" | grep -E '^(Name|Exec|Icon|StartupWMClass|MimeType|Categories)='
echo "== libmpv2"
dpkg-query -W -f '${Package} ${Version}\n' libmpv2 2>/dev/null || echo "libmpv2 absent"
