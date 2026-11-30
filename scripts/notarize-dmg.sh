#!/bin/bash
set -euo pipefail

dmg=${1:?Usage: bash scripts/notarize-dmg.sh FILE.dmg [notarytool credentials]}
shift

codesign --verify --strict --verbose=2 "$dmg"
submission=$(xcrun notarytool submit "$dmg" "$@" --wait --output-format json)
printf '%s\n' "$submission"
if [ "$(plutil -extract status raw -o - - <<< "$submission")" != Accepted ]; then
  echo "Notarization failed for $dmg. Use notarytool log with the submission ID above." >&2
  exit 1
fi
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
