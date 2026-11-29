# Releasing VibeGuard

**Actions → Release → Run workflow** (optionally enter a version). The workflow runs typecheck, lint and tests on macOS, builds DMGs for Apple Silicon and Intel and attaches them to a **draft** GitHub release. Publish the draft when it looks right.

## Signing and notarization

Set the secrets below in the repository (Settings → Secrets and variables → Actions) and the next run signs the app with the Developer ID and notarizes it, so Gatekeeper opens it without a warning. The run's summary says which way the build was signed, and a "Verify signature" step checks the result with `codesign`, `stapler` and `spctl`.

With no Apple secrets at all, the app is only **ad-hoc signed**: it has a valid signature, so Apple Silicon does not call it damaged, but it is not notarized and macOS blocks the first launch (see below). With only some of the secrets set, the run fails, so a typo never ships an unnotarized build by accident.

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

The certificate and the API key are per developer account, not per app: the same ones as in other apps of the same account work here. GitHub secrets cannot be read back, so copy them from the original files:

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

`pnpm dist:mac` builds into `dist/`. With a Developer ID in your keychain electron-builder signs automatically; notarization runs only in the workflow.
