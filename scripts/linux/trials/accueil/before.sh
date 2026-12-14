#!/bin/sh
# Une petite bibliothèque muette pour voir l'accueil sous WebKitGTK (essai « accueil ») : 12 albums de 6
# artistes, 3 titres de 20 s chacun en FLAC à échantillons nuls (aucun son), une pochette de 600 px par album
# (dans le fichier et en cover.jpg), de couleurs différentes.
set -u
root="$HOME/Musique"
colors="0x6d28d9 0xdb2777 0x059669 0xd97706 0x2563eb 0xdc2626 0x0891b2 0x7c3aed 0x65a30d 0xea580c 0x4f46e5 0xbe123c"
n=0
for c in $colors; do
    n=$((n + 1))
    artist="Artiste $(( (n + 1) / 2 ))"
    album="Album $n"
    dir="$root/$artist/$album"
    mkdir -p "$dir"
    ffmpeg -nostdin -loglevel error -y -f lavfi -i "color=c=$c:s=600x600,drawbox=x=60:y=60:w=480:h=480:color=white@0.25:t=24" -frames:v 1 "$dir/cover.jpg"
    for t in 1 2 3; do
        ffmpeg -nostdin -loglevel error -y -f lavfi -i "anullsrc=r=44100:cl=stereo" -i "$dir/cover.jpg" -t 20 \
            -map 0:a -map 1:v -c:a flac -c:v mjpeg -disposition:v attached_pic \
            -metadata title="Titre $t" -metadata artist="$artist" -metadata album="$album" -metadata track="$t" -metadata date="202$((n % 6))" \
            "$dir/0$t - Titre $t.flac"
    done
done
echo "bibliothèque d'essai : $(find "$root" -name '*.flac' | wc -l) titres, $(find "$root" -name cover.jpg | wc -l) pochettes"
