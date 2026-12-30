#!/bin/sh
# Kaolu Player under Xvfb, in the image kaona-player-linux-test
# (scripts/linux-player.mjs --run <trial>). /w/steps says what to do, one step
# a line; /w/js/ holds the trial's scripts; /w/out/ gets what was seen: the
# app's output (app.log: its console, the self-test), the screenshots, and
# this script's own lines (steps.log). Nothing here plays a sound: there is no
# sound server in the image, and no step starts a playback with sound.
#
#   wait <s>                 sleep
#   waitlog <s> <text>       wait until app.log has <text>
#   shot <name>              the whole screen, out/<name>.png
#   js <file>                run js/<file> in the shell's page (test builds: KAONA_TEST_JS_DIR)
#   xdo <args…>              xdotool <args…>; WIN in them is the app's main window
#   geom <name>              the main window's position and size, in steps.log
#   film <name> <s> [i/s]    a silent test film of <s> seconds, out/<name>.mp4 (no audio track; 24 i/s by default)
#   run <command…>           a shell command in the trial's session (display, bus, HOME), its output in steps.log
#   restart                  the app stopped and started again (its first output kept: app-1.log…)
#   note <text…>             a line in steps.log
#
# /w/before.sh, when the trial has one, runs before the app starts, as the trial's user (default applications…).
set -u
# One session bus for the whole trial: a second launch (a link, a song opened by `run gio open …`) reaches
# the Kaolu Player already open through single-instance, as on a desktop.
if [ -z "${TRIAL_BUS:-}" ]; then
    export TRIAL_BUS=1
    exec dbus-run-session -- sh "$0" "$@"
fi
set -f
OUT=/w/out
mkdir -p "$OUT"
log() { echo "$*" | tee -a "$OUT/steps.log"; }

export XDG_RUNTIME_DIR=/tmp/xdg
mkdir -p -m 700 "$XDG_RUNTIME_DIR"
# TRIAL_DISPLAY=wayland (linux-player.mjs --gpu): the host's GPU through its render node, a headless
# Wayland compositor (weston, GL renderer) instead of Xvfb's software X server. No window manager steps there.
DISPLAY_KIND=${TRIAL_DISPLAY:-x11}
if [ "$DISPLAY_KIND" = wayland ]; then
    weston --backend=headless --renderer=gl --width=1600 --height=1000 --debug --idle-time=0 --socket=kaona-wl >"$OUT/weston.log" 2>&1 &
    n=0
    while [ ! -S "$XDG_RUNTIME_DIR/kaona-wl" ]; do n=$((n + 1)); [ $n -gt 100 ] && { log "weston ne démarre pas"; cat "$OUT/weston.log"; exit 1; }; sleep 0.1; done
    unset DISPLAY
    export WAYLAND_DISPLAY=kaona-wl GDK_BACKEND=wayland
    log "affichage : weston sans écran, rendu GL sur le GPU"
elif [ "$DISPLAY_KIND" = host ]; then
    # TRIAL_DISPLAY=host (linux-player.mjs --host-x11, only when its user agrees): the host's own X server and
    # screen (DISPLAY and XAUTHORITY given by the container), GL on the GPU. No window manager of ours:
    # GNOME's. The session bus stays the trial's own: nothing reaches GNOME's tray or media controls.
    log "affichage : l'écran de la machine ($DISPLAY, X11), rendu GL sur le GPU"
else
    export DISPLAY=:99
    Xvfb :99 -screen 0 1600x1000x24 -nolisten tcp >"$OUT/xvfb.log" 2>&1 &
    n=0
    while ! xdpyinfo >/dev/null 2>&1; do n=$((n + 1)); [ $n -gt 100 ] && { log "Xvfb ne démarre pas"; exit 1; }; sleep 0.1; done
    openbox >"$OUT/openbox.log" 2>&1 &
    # Xvfb has no GPU: Mesa's software rendering (llvmpipe).
    export LIBGL_ALWAYS_SOFTWARE=1
    log "affichage : Xvfb, rendu logiciel"
fi

export HOME=/w/home
rm -rf "$HOME"
mkdir -p "$HOME/cmd"
export KAONA_WEBKIT_CONSOLE=1 KAONA_TEST_JS_DIR="$HOME/cmd" NO_AT_BRIDGE=1
# A trial may ask for a diagnosis of the film's layers (linux_render.rs, test builds): KAONA_FILM_DEBUG.
export KAONA_FILM_DEBUG="${KAONA_FILM_DEBUG:-}"
APP=${APP:-/t/debug/kaolu-player}
log "app: $APP"
# An AppImage runs here without FUSE, as Lucas runs it (no libfuse2 on his network drive): extracted, then run.
case "$APP" in *.AppImage) export APPIMAGE_EXTRACT_AND_RUN=1 ;; esac
if [ -f /w/before.sh ]; then
    log "before.sh"
    sh /w/before.sh 2>&1 | tee -a "$OUT/steps.log"
fi
start_app() {
    "$APP" >"$OUT/app.log" 2>&1 &
    PID=$!
}
RUNS=0
start_app

# The app's main window: its biggest visible one (GTK has small helper windows of the same class).
win() {
    best=""
    most=0
    for w in $(xdotool search --onlyvisible --class kaolu-player 2>/dev/null); do
        WIDTH=0
        HEIGHT=0
        eval "$(xdotool getwindowgeometry --shell "$w" 2>/dev/null)"
        if [ $((WIDTH * HEIGHT)) -gt $most ]; then most=$((WIDTH * HEIGHT)); best=$w; fi
    done
    echo "$best"
}

while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in '' | '#'*) continue ;; esac
    set -- $line
    cmd=$1
    shift
    case "$cmd" in
    wait) sleep "$1" ;;
    waitlog)
        t=$1
        shift
        pat="$*"
        n=0
        while [ $n -lt $((t * 10)) ] && ! grep -qF -- "$pat" "$OUT/app.log"; do sleep 0.1; n=$((n + 1)); done
        if grep -qF -- "$pat" "$OUT/app.log"; then log "waitlog ok ($((n / 10)) s): $pat"; else log "waitlog TIMEOUT: $pat"; fi
        ;;
    shot)
        if [ "$DISPLAY_KIND" = wayland ]; then
            # weston --debug: its screenshooter writes wayland-screenshot-*.png where it runs.
            rm -rf /tmp/shot && mkdir -p /tmp/shot
            # (no glob here: set -f)
            (cd /tmp/shot && weston-screenshooter >/dev/null 2>&1)
            f=$(ls /tmp/shot | head -1)
            if [ -n "$f" ] && mv "/tmp/shot/$f" "$OUT/$1.png"; then log "shot $1"; else log "shot $1 : échec"; fi
        else
            import -window root "$OUT/$1.png" && log "shot $1"
        fi
        ;;
    js)
        cp "/w/js/$1" "$HOME/cmd/$(date +%s%N)-$1"
        log "js $1"
        ;;
    xdo)
        [ "$DISPLAY_KIND" = wayland ] && { log "xdo sauté (Wayland)"; continue; }
        W=$(win)
        args=""
        for a in "$@"; do [ "$a" = WIN ] && a=$W; args="$args $a"; done
        # shellcheck disable=SC2086
        xdotool $args && log "xdo$args" || log "xdo FAILED$args"
        ;;
    geom)
        [ "$DISPLAY_KIND" = wayland ] && { log "geom sauté (Wayland)"; continue; }
        W=$(win)
        if [ -n "$W" ]; then log "geom $1: $(xdotool getwindowgeometry "$W" | tr '\n' ' ' | tr -s ' ')"; else log "geom $1: pas de fenêtre"; fi
        ;;
    film)
        # -nostdin: ffmpeg would read the steps that follow as keys. 24 images a second unless said.
        rate=${3:-24}
        ffmpeg -nostdin -loglevel error -y -f lavfi -i "testsrc2=size=1280x720:rate=$rate" -t "$2" -an -c:v libx264 -pix_fmt yuv420p "$OUT/$1.mp4" && log "film $1 ($2 s, $rate i/s, sans piste audio)"
        ;;
    run)
        log "run $*"
        sh -c "$*" 2>&1 | tee -a "$OUT/steps.log"
        ;;
    restart)
        kill "$PID" 2>/dev/null
        sleep 2
        kill -9 "$PID" 2>/dev/null
        RUNS=$((RUNS + 1))
        mv "$OUT/app.log" "$OUT/app-$RUNS.log"
        start_app
        log "restart ($RUNS)"
        ;;
    note) log "note: $*" ;;
    *) log "étape inconnue : $cmd" ;;
    esac
done </w/steps

if kill -0 "$PID" 2>/dev/null; then log "l'app tourne encore : arrêtée"; else log "l'app s'est arrêtée seule"; fi
kill "$PID" 2>/dev/null
sleep 2
kill -9 "$PID" 2>/dev/null
exit 0
