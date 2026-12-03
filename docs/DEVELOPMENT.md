# Development

## Run from source

Use macOS, Node.js 22.13 or later, and pnpm 10. With Corepack installed, run `corepack enable` to expose pnpm.

```bash
pnpm install
pnpm dev
```

VibeGuard starts in [demo mode](GETTING_STARTED.md#demo-mode). If SQLite fails to load after an Electron upgrade, run `pnpm rebuild:native` to restore persistence.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the app with hot reload |
| `pnpm build` | Build the app into `out/` |
| `pnpm test` | Run the Vitest suite |
| `pnpm typecheck` | Check TypeScript for main, preload, and renderer |
| `pnpm lint` | Run ESLint |
| `pnpm design:check` | Check renderer code against the design system |
| `VG_CURSOR_SDK=mock pnpm dev` | Exercise Cursor connection and agent flows with the scripted SDK |
| `VG_SCREENSHOTS=docs/screenshots pnpm dev` | Capture screenshots and quit. Add `VG_APPEARANCE=slate:dark` to pick a theme |
| `pnpm dist:mac` | Build Apple Silicon and Intel DMGs into `dist/`. See [release instructions](RELEASING.md) for signing and notarization |

Before opening a pull request, run `pnpm typecheck && pnpm lint && pnpm design:check && pnpm test`.

Before capturing screenshots, enable **Demo mode**, set the interface to English, and turn off **Assess demo PRs with real Cursor**.

## Project layout

| Path | Contents |
| --- | --- |
| [src/shared](../src/shared) | Domain logic, shared types, IPC contract, and theme palettes |
| [src/main](../src/main) | Electron main process, provider adapters, rules loader, SQLite store, and Git worktrees |
| [src/preload](../src/preload) | Typed `window.vibe` API exposed through Electron’s context bridge |
| [src/renderer](../src/renderer) | React and TanStack Query UI, with English and Russian strings under `src/i18n/` |
| [fixtures](../fixtures) | Anonymized Bitbucket response fixtures and sample repositories |
| [build](../build) | Icons and macOS entitlements used by Electron Builder |
| [.github/workflows](../.github/workflows) | Pull request checks and the manual macOS release workflow |

Demo data lives in [`src/main/demo`](../src/main/demo), canned responses are served by `FakeAgentProvider`, and the rules loader reads [sample repositories](../fixtures/sample-repos).

Follow the [design system](DESIGN_SYSTEM.md) when editing the renderer. Palette contrast is covered by [the theme tests](../src/shared/themes.test.ts).

## Implementation notes

- Harness and demo mode · [Phase 1](PHASE1.md)
- Cursor agent and packaging · [Phase 2](PHASE2.md)
- Jira and Confluence · [Phase 3](PHASE3.md)
- Inbox, memory, and rule suggestions · [Phase 4](PHASE4.md), [Phase 5](PHASE5.md), [Phase 6](PHASE6.md)
- Repository health and diagnostics · [Phase 7](PHASE7.md), [Phase 8](PHASE8.md)
- Notifications and fixes from review comments · [Phase 9](PHASE9.md)

Automated integration tests use Bitbucket, Jira, and Confluence fixtures. To validate live responses for your account and local clones, use [Self-check](GETTING_STARTED.md#diagnostics). The [Cursor integration notes](PHASE2.md#live-check-on-the-work-mac-not-possible-here) describe the outstanding live edit-tool check.

## GitHub.com device flow

Register a GitHub App on GitHub.com. Enable **Device Flow** and **Expire user authorization tokens**. Disable webhooks and leave callback and setup URLs empty. Choose where the app can be installed. For a first installation on a repository owned by the registering account, an owner-only registration is enough. An organization may require an owner’s approval.

Grant these repository permissions as **Read-only**.

| Permission | What VibeGuard reads |
| --- | --- |
| Metadata | Repositories and their installation access. GitHub grants this automatically. |
| Pull requests | Pull requests, files, reviews, review and discussion comments, and merge signals. |
| Checks | Check runs for the PR head commit. |
| Commit statuses | Commit status contexts for the PR head commit. |
| Actions | Optional. Workflow attempts, jobs, steps and log downloads. A private repository needs this permission for any Actions data. |

For local development, set the public client ID from the app registration and the app’s installation URL when starting VibeGuard.

```bash
VG_GITHUB_APP_CLIENT_ID='<client-id>' \
VG_GITHUB_APP_INSTALL_URL='https://github.com/apps/<app-slug>/installations/new' \
pnpm dev
```

To include this public configuration in a distributable build, set `MAIN_VITE_GITHUB_APP_CLIENT_ID` and `MAIN_VITE_GITHUB_APP_INSTALL_URL` during the build. VibeGuard uses GitHub App user access tokens and saves the access and refresh tokens in the encrypted desktop vault. A client secret, private key, server, and GitHub CLI are unnecessary.

In **Settings → Integrations → GitHub**, start sign-in, copy the one-time code, and open GitHub in the browser. Under **Choose repositories**, select **Install or request access** and grant access to **Only select repositories**. Select **Refresh access** back in VibeGuard, choose a repository, and open it. For an existing installation, use **Manage access** beside its account. Open an existing checkout through **Attach folder** under that repository’s settings. VibeGuard checks that one of its fetch remotes points to the imported GitHub repository.

For private repositories or if GitHub denies the log download, edit the app under **Developer settings → GitHub Apps → Permissions & events → Repository permissions** and set **Actions → Read-only**. Save the change and approve the updated permissions for the installation on GitHub. In VibeGuard expand a workflow under **GitHub Actions** in a PR and open a job log. Choose an individual step to read its log. VibeGuard shows the current attempt for each workflow on the PR head commit and opens an exact attempt’s jobs. Check runs and commit statuses remain available through their own permissions. Opening a workflow or reading a log makes read-only requests.

For a live smoke check, select VibeGuard first, followed by IPTVnator. In each repository, open a PR with reviews and CI results. Compare the changed files, review decision, comments, and the head commit’s checks with GitHub. Verify that pending or unavailable merge signals leave the PR waiting. Restart VibeGuard and re-open the repository to check that the sign-in and import persist. Verify a known Bitbucket PR in the same session if Bitbucket is connected.

[Registering a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) · [Device flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app#using-the-device-flow-to-generate-a-user-access-token) · [Changing installation access](https://docs.github.com/en/apps/using-github-apps/reviewing-and-modifying-installed-github-apps)
