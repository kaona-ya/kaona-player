#!/bin/zsh -l
# Builds Kaolu Player for this Mac, signs it with the Developer ID certificate and has Apple
# notarize it (scripts/release-player-macos-build.mjs). The update is then signed and published as a
# separate step, on the PC, by the --artifact command it prints. Run from Terminal, not over ssh:
# codesign and the notarization password need the unlocked login keychain. On the PC,
# scripts/release-player-macos.mjs sends the code, opens this file with `open`, reads the log and
# takes the built files back.
#
#   scripts/release-player-macos.command             (in Terminal) build what is here
#   scripts/release-player-macos.command --dry-run   the same, files not committed are accepted
#
# The PC's script holds /tmp/kaona-mac.lock while this runs; by hand, nothing takes it: see
# first that the Mac is free (the iPhone builds on it too).
#
# Needs: the « Developer ID Application » certificate in the keychain, notarytool's keychain
# profile (KAONA_NOTARY_PROFILE; xcrun notarytool store-credentials, once), and, in the login
# shell's environment (Terminal passes no other): KAONA_VIDEO_MAC_DIR, the folder of Kaona Video
# for Mac whose src-tauri/lib holds libmpv (scripts/release-player-macos-build.mjs). Nothing of it
# is in the repository. The updater's key and its password must not be in that environment: nothing
# is installed or built with them.

cd "${0:A:h}/.." || exit 1
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$HOME/homebrew/bin:$PATH"
export LANG=en_US.UTF-8
LOG=~/kaona-player-macos-release.log
OPTS=~/kaona-player-macos-release.options

# The options the PC wrote just before opening this file (open passes none), one per line,
# read once. A file older than 10 minutes is left from a launch that never started: it is
# thrown away and nothing runs, so that it never changes a later run.
opts=()
if [[ -f $OPTS ]]; then
  if [[ -z $(find $OPTS -mmin -10) ]]; then
    rm -f $OPTS
    { echo "! options anciennes ($OPTS) jetées : rien n'est lancé, relance depuis le PC"; echo "PLAYER MACOS ECHEC"; } | tee $LOG
    exit 1
  fi
  opts=(${(f)"$(<$OPTS)"})
  rm -f $OPTS
fi

{
  echo "== $(date) Kaolu Player macOS, $(git rev-parse --short HEAD) ${opts[*]} $*"
  # Another build on this Mac (the iPhone's): wait for it, never two at once.
  for i in $(seq 1 60); do pgrep -q xcodebuild || break; echo "! un build iPhone tourne, j'attends…"; sleep 30; done
  # release-player-macos-build.mjs empties the keychain list while tauri signs, and puts it
  # back; if it were killed hard, this does. One keychain per line: a path may hold a space.
  keychains=(${(f)"$(security list-keychains -d user | sed -e 's/^[[:space:]]*"//' -e 's/"[[:space:]]*$//')"})
  # Before npm ci, which runs the dependencies' install scripts.
  present=()
  for v in TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE KAONA_UPDATE_SIGNING_KEY KAONA_VIDEO_UPDATE_SIGNING_KEY \
    TAURI_PRIVATE_KEY TAURI_KEY_PASSWORD KAONA_ANDROID_KEYSTORE_PASSWORD KAONA_ANDROID_KEYSTORE_PASSWORD_FILE; do
    [[ -n "${(P)v}" ]] && present+=$v
  done
  unset -m 'KAONA_UPDATES_TOKEN*' 'KAONA_API_ADMIN_URL*' 'KAONA_ANDROID_KEY*'
  if (( ${#present} )); then
    echo "✗ construction refusée : ${present} dans l’environnement. Les retirer, puis relancer."
    ok=1
  else
    npm ci --no-audit --no-fund && node scripts/release-player-macos-build.mjs "${opts[@]}" "$@"
    ok=$?
  fi
  (( ${#keychains} )) && security list-keychains -d user -s "${keychains[@]}"
  # The last line, the one the PC waits for.
  if (( ok == 0 )); then echo "PLAYER MACOS OK"; else echo "PLAYER MACOS ECHEC"; fi
} 2>&1 | tee $LOG
echo "Termine. Tu peux fermer cette fenetre."
