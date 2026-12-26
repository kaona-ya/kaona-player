# Silent songs, one per format the app takes into its library, and the script the steps use for each.
mkdir -p "$HOME/Musique"
song() { ffmpeg -nostdin -loglevel error -y -f lavfi -i anullsrc=r=44100:cl=stereo -t 60 -metadata title="Essai $1" -c:a "$2" "$HOME/Musique/essai-$1.$3" || echo "essai-$1.$3 : non créé"; }
song flac flac flac
song mp3 libmp3lame mp3
song aac aac m4a
song alac alac m4a
song vorbis libvorbis ogg
song opus libopus opus
song wav pcm_s16le wav
cat > /w/song.sh <<'SH'
# song.sh <file> [ask]: opened by a second launch (single-instance), then what the media controls say, 3 s apart.
get() { dbus-send --session --print-reply --dest="$1" /org/mpris/MediaPlayer2 org.freedesktop.DBus.Properties.Get string:org.mpris.MediaPlayer2.Player "string:$2" 2>/dev/null; }
say() {
    n=$(dbus-send --session --print-reply --dest=org.freedesktop.DBus / org.freedesktop.DBus.ListNames | grep -o 'org\.mpris\.MediaPlayer2\.[^"]*' | head -1)
    [ -n "$n" ] || { echo "aucune commande multimédia"; return; }
    echo "$(get "$n" PlaybackStatus | grep -o '"[A-Z][a-z]*"') « $(get "$n" Metadata | grep -A1 xesam:title | tail -1 | grep -o '"[^"]*"') » $(get "$n" Position | grep -o 'int64 [0-9]*' | cut -c7-)"
}
timeout 20 "$APP" "$HOME/Musique/$1" >/dev/null 2>&1
[ "${2:-}" ] && exit 0
# The song before keeps playing when this one is not read: its title tells them apart.
f=${1%.*}
for i in 1 2; do
    sleep 3
    s=$(say)
    case "$s" in '"Playing"'*"\"Essai ${f#essai-}\""*) echo "$1 : lu, $s" ;; *) echo "$1 : PAS LU, $s" ;; esac
done
SH
