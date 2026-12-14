#!/bin/sh
# Someone who had Kaona Music before Kaona Player: kaona:// and FLAC open in Kaona Music, MP3 in another
# player they chose (a desktop entry of the trial's), the other types as the desktop finds them.
# Run by player-trial.sh before the app starts, as the trial's user (linux-player.mjs --run defaults --deb).
set -u
apps="$HOME/.local/share/applications"
mkdir -p "$apps"
printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=Autre lecteur' 'Exec=true %U' 'MimeType=audio/mpeg;' >"$apps/autre-lecteur.desktop"
update-desktop-database "$apps"
echo "entrées installées : $(ls /usr/share/applications | grep -i '^kaona' | tr '\n' ' ')"
music=$(ls /usr/share/applications | grep -i '^kaona' | grep -v 'Player' | head -1)
gio mime x-scheme-handler/kaona "$music" >/dev/null
gio mime audio/flac "$music" >/dev/null
gio mime audio/mpeg autre-lecteur.desktop >/dev/null
for t in x-scheme-handler/kaona audio/flac audio/mpeg audio/ogg; do
    echo "avant : $t -> $(gio mime "$t" | head -1)"
done
