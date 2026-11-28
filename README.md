# VibeGuard

A desktop app (Electron) that acts as a per-repo agent harness over **your** Bitbucket Cloud pull requests: it collects pipeline, review, Bugbot and merge facts, checks PRs against the repo's own rules, and shows one deterministic readiness answer plus an explained merge risk. UI is in Russian.

Briefs: [phase 1](docs/PHASE1.md) (harness, demo mode), [phase 2](docs/PHASE2.md) (Cursor agent). Visual source of truth: [docs/design/mockups-v2.html](docs/design/mockups-v2.html). Product and design notes: [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md).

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
| `VG_CURSOR_SDK=mock pnpm dev` | Use the scripted mock instead of `@cursor/sdk` (no Cursor account needed) |

If SQLite fails to load after an Electron upgrade, run `pnpm rebuild:native`. Without it the app still runs, but nothing persists between launches.

## Demo mode

Default on. PRs, pipelines and comments come from fixtures and Bitbucket is never called. Cursor is called only if you switch on **Оценивать демо-PR настоящим Cursor** (see below).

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

## Connecting Cursor

Assessments and chat run through [`@cursor/sdk`](https://cursor.com/docs/api/sdk/typescript) 1.5.2 as a local agent that only reads a git worktree of the PR (`~/.vibeguard/wt/…`). **A Pro, Business or Teams plan is required**: on Free the SDK answers `403 plan_required`, and the app says so.

1. Avatar → **Подключения** → **Войти через Cursor**. The browser opens, you sign in, and the app gets a 90-day API key (named "VibeGuard" in Cursor Dashboard → API Keys). Or paste an API key from the dashboard.
2. **Проверить** shows your name and how many models your plan has.
3. To try the agent before Bitbucket: keep demo mode on and switch on **Оценивать демо-PR настоящим Cursor**, then open a PR and click **переоценить**.
4. Pick models per repo in the repo settings (Grok is the default for assessment). Assessments are cached per head commit, rule set and model; new commits are assessed automatically within the repo's daily budget (trigger "На новый коммит, кроме draft" by default).

The key is stored with `safeStorage` like the Bitbucket token; the SDK's own `~/.cursor/sdk/auth.json` is not used. Without a key, real PRs show the "rules" gate as pending.

No paid Cursor account at hand? `VG_CURSOR_SDK=mock pnpm dev` runs the same code path on a scripted SDK: any key works, keys starting with `free` behave like a Free plan, `bad` like a revoked key.

![Cursor connection](docs/screenshots/5-cursor-connection.png)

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
  providers/agent      AgentProvider, FakeAgentProvider, CursorAgentProvider (+ SDK port, mock SDK, prompt/JSON)
  worktree.ts          one git worktree per PR for the agent
  providers/git        GitProvider (stack detection, plan lookup)
src/preload/       contextBridge exposing the typed API as window.vibe
src/renderer/      React + TanStack Query; all strings in src/renderer/src/i18n/ru.ts
fixtures/          recorded Bitbucket JSON, sample repos for the rules loader
```

## Known gaps

- The Cursor agent has run only against the mock SDK so far: the live check on a Teams plan is listed in [docs/PHASE2.md](docs/PHASE2.md#live-check-on-the-work-mac-not-possible-here).
- The real Bitbucket provider has not been run against live Bitbucket yet; it is tested on recorded JSON only.
- No Confluence/Jira: company/team rule layers and acceptance criteria are demo-only.
- Chat is read-only: the agent describes fixes but does not apply them.
- "Модели и бюджет" and "Правила компании" settings pages are placeholders.
- No packaging/signing yet (electron-builder config exists, the tool is not installed).
