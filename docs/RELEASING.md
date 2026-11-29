# Releasing VibeGuard

Use [the local build](#locally) for private repositories. With approval to run GitHub Actions, use **Actions → Release → Run workflow** and optionally enter a version. The workflow runs typecheck, lint, the design check and tests on macOS, then builds DMGs for Apple Silicon and Intel and attaches them to a draft release after verification.

## Signing and notarization

Set the secrets below in the repository (Settings → Secrets and variables → Actions). The workflow signs both the app and the DMG with Developer ID, submits each signed DMG to Apple, and staples the returned ticket. It runs `codesign`, `stapler` and `spctl` before uploading the images.

Missing signing or notarization credentials stop the workflow before packaging. An Apple rejection or failed Gatekeeper check stops it before the draft upload.

Always needed:

| Secret | Value |
| --- | --- |
| `MAC_CSC_LINK` | Base64 of a `.p12` with the **Developer ID Application** certificate and its private key |
| `MAC_CSC_KEY_PASSWORD` | Password of that `.p12` |
| `APPLE_TEAM_ID` | Apple Developer Team ID (developer.apple.com → Account → Membership details) |

Plus one way to notarize. The API key is preferred:

| Secret | Value |
| --- | --- |
| `APPLE_API_KEY_BASE64` | Base64 of the App Store Connect API key `.p8` |
| `APPLE_API_KEY_ID` | Key ID of that API key |
| `APPLE_API_ISSUER` | Issuer ID (App Store Connect → Users and Access → Integrations) |

or

| Secret | Value |
| --- | --- |
| `APPLE_ID` | Apple ID email of the developer account |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password from account.apple.com → Sign-In and Security |

The same Developer ID Application certificate and App Store Connect API key can be used for apps from the same developer team. GitHub Secrets exposes names only. Use the original files to set the values:

```bash
base64 -i DeveloperIDApplication.p12 | tr -d '\n' | pbcopy
base64 -i AuthKey_XXXXXXXXXX.p8 | tr -d '\n' | pbcopy
```

If the `.p12` is gone, export it again from Keychain Access → My Certificates → "Developer ID Application: …" → Export. If the `.p8` is gone (Apple lets you download it only once), create a new key in App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys with the Developer role.

## Opening an ad-hoc signed build

Without notarization macOS says the app "cannot be opened" or "Apple could not verify" it. Either open it once with System Settings → Privacy & Security → **Open Anyway**, or clear the quarantine flag after copying it to Applications:

```bash
xattr -dr com.apple.quarantine /Applications/VibeGuard.app
```

Every new download needs this again. Keychain prompts may also repeat after each update, because an ad-hoc signature changes with every build.

## Entitlements

The app runs with the hardened runtime and `build/entitlements.mac.plist` (JIT for V8, library validation off for better-sqlite3 and the Cursor SDK binaries).

## Locally

Run the release checks and build both signed DMGs into `dist/` using a Developer ID Application certificate already in your keychain.

```bash
pnpm typecheck && pnpm lint && pnpm design:check && pnpm test
pnpm dist:mac -c.mac.forceCodeSigning=true
```

To notarize locally, store your App Store Connect team API key in a `notarytool` profile. Keep the `.p8` outside the repository.

```bash
xcrun notarytool store-credentials vibeguard \
  --key /path/to/AuthKey_KEYID.p8 --key-id YOUR_KEY_ID --issuer YOUR_ISSUER_ID

version=$(node -p "require('./package.json').version")
bash scripts/notarize-dmg.sh "dist/VibeGuard-$version-arm64.dmg" --keychain-profile vibeguard
bash scripts/notarize-dmg.sh "dist/VibeGuard-$version-x64.dmg" --keychain-profile vibeguard
```
