#!/bin/bash
set -euo pipefail

version=${1:?Usage: bash scripts/prepare-mac-release.sh VERSION [notarytool credentials]}
shift
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "Expected a stable version, for example 0.2.0." >&2
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
signature='anchor apple generic and identifier "com.fourgray.vibeguard" and certificate leaf[subject.OU] = "CSX8YFB2DM" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'

for arch in arm64 x64; do
  app_dir=dist/mac
  if [[ "$arch" == arm64 ]]; then app_dir=dist/mac-arm64; fi
  app="$app_dir/VibeGuard.app"
  dmg="dist/VibeGuard-$version-$arch.dmg"
  zip="VibeGuard-$version-mac-$arch.zip"
  mkdir "$tmp/$arch"

  /usr/bin/codesign --verify --deep --strict --verbose=2 "-R=$signature" "$app"
  bash scripts/notarize-dmg.sh "$dmg" "$@"
  # Apple issues a ticket for the app inside the notarized DMG.
  xcrun stapler staple "$app"
  ditto -c -k --keepParent "$app" "$tmp/$zip"
  ditto -x -k "$tmp/$zip" "$tmp/$arch"

  extracted="$tmp/$arch/VibeGuard.app"
  /usr/bin/codesign --verify --deep --strict --verbose=2 "-R=$signature" "$extracted"
  xcrun stapler validate "$extracted"
  spctl --assess --type execute --verbose=2 "$extracted"
  if [[ "$(plutil -extract CFBundleShortVersionString raw -o - "$extracted/Contents/Info.plist")" != "$version" ]]; then
    echo "$zip contains the wrong app version." >&2
    exit 1
  fi
  expected_arch="$arch"
  if [[ "$arch" == x64 ]]; then expected_arch=x86_64; fi
  if [[ "$(lipo -archs "$extracted/Contents/MacOS/VibeGuard")" != "$expected_arch" ]]; then
    echo "$zip contains the wrong executable architecture." >&2
    exit 1
  fi
done

mv "$tmp"/VibeGuard-*-mac-*.zip dist/
