# VibeGuard

A desktop app (Electron) that acts as a per-repo agent harness over **your** Bitbucket Cloud pull requests: it collects pipeline, review, Bugbot and merge facts, checks PRs against the repo's own rules, and shows one deterministic readiness answer plus an explained merge risk. UI is in Russian.

Phase 1 brief: [docs/PHASE1.md](docs/PHASE1.md). Visual source of truth: [docs/design/mockups-v2.html](docs/design/mockups-v2.html). Product and design notes: [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md).

![PR list](docs/screenshots/1-pr-list.png)

## Quick start

```bash
pnpm install
pnpm dev
```

Requires Node 22+ and pnpm 10 (`corepack enable`). The app opens in **demo mode**.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the app with hot reload |
| `pnpm build` | Production build into `out/` |
| `pnpm test` | Vitest: stacks, readiness, risk, rules loader, Bitbucket mapping, demo end-to-end |
| `pnpm typecheck` | `tsc` for main/preload and renderer (strict) |
| `pnpm lint` | ESLint |
| `VG_SCREENSHOTS=docs/screenshots pnpm dev` | Capture the main screens to PNG and quit |

If SQLite fails to load after an Electron upgrade, run `pnpm rebuild:native`. Without it the app still runs, but nothing persists between launches.

## Demo mode

Default on. Everything comes from fixtures; Bitbucket and Cursor are never called.

- PRs, pipelines, comments and merge checks: `src/main/demo/data.ts` (mirrors the mockups: the Refunds v2 stack #412–#414, plus #866, #409, #871, #97; 37 merged, 3 declined; 4 PRs waiting for your review).
- Agent assessments and chat: `src/main/demo/assessments.ts`, served by `FakeAgentProvider`.
- Repo rules are read from real sample repos in `fixtures/sample-repos/` (payments-api has 9 rules and 2 hidden duplicates).
- Demo assessments and chat live in memory and never mix with real data.

Turn it off in **Настройки → Подключения → Демо-режим** (click the avatar in the title bar).

## Connecting real Bitbucket (on the work Mac)

1. Create an Atlassian **API token with scopes**, app **Bitbucket**, scopes **read:repository:bitbucket, read:pullrequest:bitbucket, read:pipeline:bitbucket, read:user:bitbucket** (the last one is for `/2.0/user`, used to find your PRs). Optional: `read:project:bitbucket` is not needed; branch restrictions (required approvals) need repo admin, without it the app assumes 0: <https://id.atlassian.com/manage-profile/security/api-tokens>.
2. In the app: avatar → **Подключения**. Turn **Демо-режим** off, enter the Atlassian account email, workspace and the token, then **Сохранить** and **Проверить**.
3. Add repositories: **Добавить репозиторий** → workspace, repo slug and the local clone folder. If the clone contains `.agents/harness.yaml`, its settings are applied.
4. The list now shows your open PRs from those repos (`author.uuid = you`), and **Ждут моего ревью** shows PRs where you are a reviewer.

The token is encrypted with Electron `safeStorage` (macOS Keychain) and stored in the app's SQLite file; it is never written in plain text, and the app refuses to save it if encryption is unavailable. Required approvals come from branch restrictions; if your token cannot read them (needs admin), the requirement is treated as 0.

Cursor: the API key can be saved now, but assessments and chat outside demo mode wait for the Cursor SDK integration (phase 2). Until then real PRs show the "rules" gate as pending.

## How readiness and risk work

**Readiness** (`src/shared/domain/readiness.ts`) — five gates in fixed order, no LLM:

1. Pipeline green for the head commit (running/old commit → waiting).
2. Approvals ≥ required; any "changes requested" fails.
3. No open Bugbot comments with a blocking severity (default high, medium; author `cursor-bugbot`; severity parsed from the comment text). No Bugbot comment at all → waiting.
4. No rule FAIL in the latest assessment (WARN never blocks; no or outdated assessment → waiting).
5. No merge conflicts (from diffstat conflict statuses).

Only failing gates count as blockers. The list shows "Готов", the single failing gate ("Конфликт"), "N блокера", or what it waits for ("Идёт сборка").

**Risk** (`src/shared/domain/risk.ts`) — 0–100, sum of listed factors: critical paths from repo settings (+20 each, cap 30), worst open Bugbot severity (critical 20, high 14, medium 7, low 2), diff size (medium 12, large 20, huge 28), PRs stacked above (+12, then +6 each, cap 24), migrations (+15), plus the agent's own factors (±20 each). Low < 35 ≤ medium < 65 ≤ high.

**Stacks** (`src/shared/domain/stack.ts`) — a PR whose destination branch is another open PR's source branch is stacked on it; a stack's title comes from a matching plan file (`plans/<branch-prefix>*.md`).

**Rules** (`src/main/rules/loader.ts`) — `.cursor/rules/**/*.mdc`, every `AGENTS.md` (nested too, top-level bullets become rules) and `.agents/**` Markdown except `.agents/skills/`. Duplicates by meaning are hidden; the `.mdc` copy wins, then `.agents/`, then the deepest `AGENTS.md`.

## App icon

- `build/icon.icns` — macOS bundle icon (all sizes 16–1024, used by electron-builder).
- `build/icon.ico` — Windows (16–256, PNG-in-ICO), `build/icon.png` — Linux and source (1024×1024).
- `resources/icon.png` — runtime: window icon on Windows/Linux and the Dock icon during `pnpm dev` on macOS.

Packaging config is in `electron-builder.yml`; electron-builder itself is not installed yet.

## Layout

```
src/shared/        domain (pure, tested), types, IPC contract
src/main/          Electron main: providers, rules loader, store, service, IPC
  providers/bitbucket  BitbucketProvider, FixtureBitbucketProvider, CloudBitbucketProvider (+ mapping)
  providers/agent      AgentProvider, FakeAgentProvider, UnavailableAgentProvider
  providers/git        GitProvider (stack detection, plan lookup)
src/preload/       contextBridge exposing the typed API as window.vibe
src/renderer/      React + TanStack Query; all strings in src/renderer/src/i18n/ru.ts
fixtures/          recorded Bitbucket JSON, sample repos for the rules loader
```

## Known gaps (phase 1)

- No Cursor SDK: assessment and chat work only in demo mode.
- No Confluence/Jira: company/team rule layers and acceptance criteria are demo-only.
- "Открыть в Cursor" is disabled; the worktree path is shown but not created.
- "Модели и бюджет" and "Правила компании" settings pages are placeholders.
- The real provider has not been run against live Bitbucket yet; it is tested on recorded JSON only.
- No packaging/signing config yet.
