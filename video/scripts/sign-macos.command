#!/bin/zsh -l
# Signs the Kaona Video built on this Mac with the Developer ID and packs it for the Tauri
# updater (Kaona Video.app.tar.gz). Run from Terminal (the keychain is open here, not over
# SSH): scripts/release-macos.mjs, on the PC, opens it with `open` and reads the log.
cd "${0:A:h}/.." || exit 1
export LANG=en_US.UTF-8
LOG=~/kaona-video-sign.log
BUNDLE="src-tauri/target/release/bundle/macos"
{
  echo "== $(date) Kaona Video, signature"
  ID="$(security find-identity -v -p codesigning | awk '/Developer ID Application/ {print $2; exit}')"
  if [ -n "$ID" ] && codesign --force --deep -s "$ID" "$BUNDLE/Kaona Video.app" \
     && codesign -dv "$BUNDLE/Kaona Video.app" 2>&1 | grep -q "TeamIdentifier=[A-Z0-9]\{10\}"; then
    rm -f "$BUNDLE/Kaona Video.app.tar.gz"
    COPYFILE_DISABLE=1 tar -czf "$BUNDLE/Kaona Video.app.tar.gz" -C "$BUNDLE" "Kaona Video.app" && echo "SIGN OK"
  else
    echo "SIGN ECHEC : Developer ID indisponible (trousseau verrouillé ?)"
  fi
} 2>&1 | tee $LOG
echo "Terminé. Tu peux fermer cette fenêtre."
