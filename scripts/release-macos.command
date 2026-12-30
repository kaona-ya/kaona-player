#!/bin/zsh -l
# Builds Kaona Music for this Mac from main, signs it with the Developer ID
# certificate and notarizes it (scripts/release-desktop.mjs). The update is
# then signed and published as a separate step, by the --artifact command it
# prints. Run from Terminal, not over ssh:
# codesign and the notarization password need the unlocked login keychain.
# scripts/release-all.mjs opens it with `open` and reads the log.
#
#   open scripts/release-macos.command          build, sign for Apple, notarize
#
# Needs: the « Developer ID Application » certificate in the keychain,
# notarytool's keychain profile (KAONA_NOTARY_PROFILE; xcrun notarytool
# store-credentials, once). The updater's key and its password must not be in
# the login shell's environment: nothing is installed or built with them.

cd "${0:A:h}/.." || exit 1
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$HOME/homebrew/bin:$PATH"
export LANG=en_US.UTF-8
LOG=~/kaona-macos-release.log
{
  echo "== $(date) Kaona macOS, $(git rev-parse --short HEAD)"
  # Another build on this Mac (the iPhone's): wait for it, never two at once.
  for i in $(seq 1 60); do pgrep -q xcodebuild || break; echo "un build iPhone tourne, j'attends…"; sleep 30; done
  # release-desktop.mjs empties the keychain list while it signs and puts it
  # back; if it were killed hard, this does.
  keychains=($(security list-keychains -d user | tr -d '"'))
  # Before npm ci, which runs the dependencies' install scripts.
  present=()
  for v in TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD TAURI_SIGNING_PRIVATE_KEY_PASSWORD_FILE KAONA_UPDATE_SIGNING_KEY KAONA_VIDEO_UPDATE_SIGNING_KEY \
    TAURI_PRIVATE_KEY TAURI_KEY_PASSWORD KAONA_ANDROID_KEYSTORE_PASSWORD KAONA_ANDROID_KEYSTORE_PASSWORD_FILE; do
    [[ -n "${(P)v}" ]] && present+=$v
  done
  unset -m 'KAONA_UPDATES_TOKEN*' 'KAONA_API_ADMIN_URL*' 'KAONA_ANDROID_KEY*'
  if (( ${#present} )); then
    echo "✗ construction refusée : ${present} dans l’environnement. Les retirer, puis relancer."
    echo "MACOS ECHEC"
  elif npm ci --no-audit --no-fund && node scripts/release-desktop.mjs "$@"; then echo "MACOS OK"; else echo "MACOS ECHEC"; fi
  (( ${#keychains} )) && security list-keychains -d user -s "${keychains[@]}"
} 2>&1 | tee $LOG
echo "Termine. Tu peux fermer cette fenetre."
