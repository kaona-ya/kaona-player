#!/bin/sh
# Kaona Player's finished AppImage, read in the build image (scripts/linux-player.mjs --build release): the
# GStreamer plugins the pages need are in it, every library they ask for is found, and its FFmpeg is the LGPL
# build of scripts/linux/Dockerfile, with its sources named. Stops the build otherwise.
set -eu
app=$1
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp "$app" "$dir/a.AppImage"
cd "$dir"
chmod +x a.AppImage
./a.AppImage --appimage-extract >/dev/null
lib=squashfs-root/usr/lib
bad=0
no() { echo "AppImage : $*" >&2; bad=1; }
for p in app autodetect coreelements flac isomp4 libav mpg123 ogg opus playback pulseaudio typefindfunctions volume vorbis wavparse; do
    [ -f "$lib/gstreamer-1.0/libgst$p.so" ] || no "module $p absent"
done
grep -q GST_PLUGIN_SYSTEM_PATH squashfs-root/apprun-hooks/*gstreamer* 2>/dev/null || no "réglage des modules absent"
for f in "$lib"/gstreamer-1.0/*.so; do
    missing=$(LD_LIBRARY_PATH="$lib" ldd "$f" | grep 'not found' || true)
    [ -z "$missing" ] || no "$(basename "$f") : $missing"
done
grep -aq 'LGPL version 2.1 or later' "$lib"/libavcodec.so.* 2>/dev/null || no "FFmpeg absent, ou pas sous LGPL"
if grep -aqE -- '--enable-(gpl|nonfree)' "$lib"/libavcodec.so.* 2>/dev/null; then no "FFmpeg compilé avec ses parties GPL ou non libres"; fi
for p in alsa plugins-base plugins-good; do
    [ -s "squashfs-root/usr/share/doc/gstreamer1.0-$p/copyright" ] || no "licence de gstreamer1.0-$p absente"
done
[ -s squashfs-root/usr/share/doc/kaona-sound/SOURCE.txt ] || no "adresse des sources de FFmpeg absente"
[ $bad = 0 ] || exit 1
echo "AppImage : $(ls "$lib/gstreamer-1.0" | wc -l) modules du son, FFmpeg sous LGPL"
