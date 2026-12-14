#!/bin/zsh -l
# Publishes Kaona Music for this Mac: builds from main, signs with the
# Developer ID certificate, notarizes, and sends the signed update to
# kaona-api (scripts/release-desktop.mjs). Run from Terminal, not over ssh:
# codesign and the notarization password need the unlocked login keychain.
# scripts/release-all.mjs opens it with `open` and reads the log.
#
#   open scripts/release-macos.command          build + publish
#   scripts/release-macos.command --dry-run     (in Terminal) build, sign,
#                                               notarize, publish nothing
#
# Needs: the « Developer ID Application » certificate in the keychain,
# notarytool's keychain profile (KAONA_NOTARY_PROFILE; xcrun notarytool
# store-credentials, once), and, in the login shell's environment (Terminal
# passes no other): KAONA_UPDATE_SIGNING_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD
# (or _FILE) and the channel's token KAONA_UPDATES_TOKEN_ROOT (or _FILE, else
# the shared KAONA_UPDATES_TOKEN). Nothing of it is in the repository.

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
  if npm ci --no-audit --no-fund && node scripts/release-desktop.mjs "$@"; then echo "MACOS OK"; else echo "MACOS ECHEC"; fi
  (( ${#keychains} )) && security list-keychains -d user -s "${keychains[@]}"
} 2>&1 | tee $LOG
echo "Termine. Tu peux fermer cette fenetre."
