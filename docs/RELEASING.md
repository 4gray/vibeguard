# Releasing VibeGuard

Use [the local build](#locally) for private repositories. To build on GitHub, use **Actions → Release → Run workflow** and optionally enter a stable version. The workflow runs typecheck, lint, the design check and tests on macOS. It attaches two DMGs and two update ZIPs for Apple Silicon and Intel to a draft release after verification.

## In-app release notes

In [`releaseNotes.ts`](../src/renderer/src/lib/releaseNotes.ts), replace `null` on the prepared entry with the version you are about to package. Use the same version as the workflow input or local `extraMetadata.version` override, including when it differs from `package.json`. The app looks up notes by the version installed in its bundle. For later releases, add another entry with the exact version and put the matching title, summary and any image descriptions in both [`en.ts`](../src/renderer/src/i18n/en.ts) and [`ru.ts`](../src/renderer/src/i18n/ru.ts).

For optional screenshots, import local PNG or WebP files from the renderer with `?url` and include them in the entry as `images: [{ src, alt }]`, with `alt` from the localized strings. Use the English interface and synthetic data for every screenshot. Verify the notes in a packaged build using **VibeGuard → What’s new**. A version without a matching entry shows an empty state from the menu and opens without a dialog at startup.

## Publishing automatic updates

Confirm the draft has both DMGs and both `VibeGuard-<version>-mac-<arch>.zip` files, then publish it as a stable release with the matching `v<version>` tag. The [Electron update service](https://github.com/electron/update.electronjs.org#asset-naming-convention) selects the ZIP for the installed architecture from public GitHub Releases. Drafts and prereleases are excluded. The workflow uses the VibeGuard Developer ID team (`CSX8YFB2DM`). If the signing team changes, existing installations need a migration plan because Squirrel checks the incoming signature against the installed app.

Existing users need to install the first update-enabled release from its DMG. On subsequent releases, packaged macOS builds check at startup and every four hours. The VibeGuard menu also has **Check for Updates…**. Once an update is downloaded, **Restart and Update** applies it immediately and **Later** applies it the next time the app starts.

After publishing, check both architecture feeds. An older version should return the new ZIP URL. The newly published version should return HTTP 204.

```bash
for arch in arm64 x64; do
  curl -i "https://update.electronjs.org/4gray/vibeguard/darwin-$arch/OLDER_VERSION"
  curl -i "https://update.electronjs.org/4gray/vibeguard/darwin-$arch/PUBLISHED_VERSION"
done
```

## Signing and notarization

Set the secrets below in the repository (Settings → Secrets and variables → Actions). The workflow signs both the app and the DMG with Developer ID and submits each signed DMG to Apple. It staples the tickets to the disk image and to the matching app before archiving that app in its update ZIP. It verifies both distribution formats before uploading them.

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
bash scripts/prepare-mac-release.sh "$version" --keychain-profile vibeguard
```

Attach the two verified DMGs and two ZIPs from `dist/` to the draft release.
