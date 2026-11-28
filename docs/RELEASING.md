# Releasing VibeGuard

**Actions → Release → Run workflow** (optionally enter a version). The workflow runs typecheck, lint and tests on macOS, builds DMGs for Apple Silicon and Intel and attaches them to a **draft** GitHub release. Publish the draft when it looks right.

## Signing and notarization

When all six secrets below are set in the repository (Settings → Secrets and variables → Actions), the DMGs are signed with the Developer ID and notarized, so Gatekeeper opens them without a warning. With none of them set, the build is unsigned and the run shows a warning. With only some set, the run fails, so a typo never ships an unsigned build by accident.

| Secret | Value |
| --- | --- |
| `MAC_CSC_LINK` | Base64 of a `.p12` with the **Developer ID Application** certificate and its private key |
| `MAC_CSC_KEY_PASSWORD` | Password of that `.p12` |
| `APPLE_API_KEY_BASE64` | Base64 of the App Store Connect API key `.p8` |
| `APPLE_API_KEY_ID` | Key ID of that API key |
| `APPLE_API_ISSUER` | Issuer ID (App Store Connect → Users and Access → Integrations) |
| `APPLE_TEAM_ID` | Apple Developer Team ID |

The certificate and the API key are per developer account, not per app: the same ones as in other apps of the same account work here. GitHub secrets cannot be read back, so copy them from the original files:

```bash
base64 -i DeveloperIDApplication.p12 | tr -d '\n' | pbcopy
base64 -i AuthKey_XXXXXXXXXX.p8 | tr -d '\n' | pbcopy
```

If the `.p12` is gone, export it again from Keychain Access → My Certificates → "Developer ID Application: …" → Export. If the `.p8` is gone (Apple lets you download it only once), create a new key in App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys with the Developer role.

The app runs with the hardened runtime and `build/entitlements.mac.plist` (JIT for V8, library validation off for better-sqlite3 and the Cursor SDK binaries).

## Locally

`pnpm dist:mac` builds into `dist/`. With a Developer ID in your keychain electron-builder signs automatically; notarization runs only in the workflow.
