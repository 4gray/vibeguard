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
