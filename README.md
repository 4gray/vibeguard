<div align="center">
  <img src="build/icon.png" width="128" height="128" alt="VibeGuard icon">
  <h1>VibeGuard</h1>
  <p><b>A per-repo agent harness over your Bitbucket Cloud pull requests.</b><br>
  One deterministic answer to “can I merge this?”, an explained merge risk, and a Cursor agent that knows your repo’s rules.</p>
  <p>
    <a href="https://github.com/4gray/vibeguard/actions/workflows/ci.yml"><img src="https://github.com/4gray/vibeguard/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <a href="https://github.com/4gray/vibeguard/releases"><img src="https://img.shields.io/github/v/release/4gray/vibeguard?include_prereleases&label=release" alt="Release"></a>
    <img src="https://img.shields.io/badge/platform-macOS-lightgrey" alt="macOS">
    <img src="https://img.shields.io/badge/Electron-45-47848f" alt="Electron 45">
  </p>
</div>

VibeGuard is a desktop app (Electron) for the PRs you author and review. It collects pipeline, review, Bugbot and merge facts from Bitbucket Cloud, has a Cursor agent check each PR against the repository’s own rules (`.cursor/rules`, `AGENTS.md`, `.agents/`), and turns all of it into a readiness verdict plus a merge risk score where every point has a reason. Stacked PRs are detected from branches, with or without GitButler.

![PR list](docs/screenshots/1-pr-list.png)

- **Readiness, not vibes**: five gates in fixed order (pipeline, review, Bugbot, repo rules, merge conflicts), computed without an LLM.
- **Merge risk 0–100**: a sum of listed factors (critical paths, Bugbot severity, diff size, PRs stacked on top, migrations, and the agent’s own factors).
- **Cursor agent**: assesses each new commit against your rules with strict JSON output, cached per commit; per-PR chat in a read-only git worktree; models from your Cursor catalog (Grok by default).
- **Changes you review first**: in **Change** mode the agent edits a scratch copy of the PR head; you read the diff, pick files, ask for another revision, and apply it to your checkout as uncommitted edits.
- **Stays on your machine**: tokens live in the macOS Keychain; the agent reads a worktree, never your checkout.

Briefs: [phase 1](docs/PHASE1.md) (harness, demo mode), [phase 2](docs/PHASE2.md) (Cursor agent, packaging), [phase 3](docs/PHASE3.md) (Jira and Confluence), [phase 4](docs/PHASE4.md) (follow-ups and the Inbox), [phase 5](docs/PHASE5.md) (memory), [phase 6](docs/PHASE6.md) (rule suggestions), [phase 7](docs/PHASE7.md) (metrics and repo health), [phase 8](docs/PHASE8.md) (self-check) and [phase 9](docs/PHASE9.md) (notifications, Fix on notes). What comes next: [ROADMAP.md](docs/ROADMAP.md). Product and design notes: [PRODUCT.md](PRODUCT.md), [DESIGN.md](DESIGN.md).

## Install

Download the DMG for your Mac (Apple Silicon `arm64` or Intel `x64`) from [Releases](https://github.com/4gray/vibeguard/releases). If a build is not notarized (no Apple secrets in the repo yet), open it once with System Settings → Privacy & Security → **Open Anyway**, or run `xattr -dr com.apple.quarantine /Applications/VibeGuard.app`. See [docs/RELEASING.md](docs/RELEASING.md).

To cut a release: **Actions → Release → Run workflow** (optionally enter a version). It runs the checks, builds both DMGs and attaches them to a **draft** release; publish the draft when it looks right. With the Apple secrets set, the DMGs are signed and notarized: see [docs/RELEASING.md](docs/RELEASING.md).

## Develop

```bash
pnpm install
pnpm dev
```

Requires Node 22.13+ and pnpm 10 (`corepack enable`). The app opens in **demo mode**.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run the app with hot reload |
| `pnpm build` | Production build into `out/` |
| `pnpm dist:mac` | Build unsigned DMGs (arm64 and x64) into `dist/` |
| `pnpm test` | Vitest: domain, rules loader, Bitbucket mapping, Cursor agent on a mock SDK, worktrees, end to end |
| `pnpm typecheck` | `tsc` for main/preload and renderer (strict) |
| `pnpm lint` | ESLint |
| `VG_CURSOR_SDK=mock pnpm dev` | Use the scripted mock instead of `@cursor/sdk` (no Cursor account needed) |
| `VG_SCREENSHOTS=docs/screenshots pnpm dev` | Capture the main screens to PNG and quit; add `VG_APPEARANCE=slate:dark` to pick a theme |

If SQLite fails to load after an Electron upgrade, run `pnpm rebuild:native`. Without it the app still runs, but nothing persists between launches.

The UI is in English by default; switch to Russian in **Settings → Appearance → Interface language**. The agent answers in the same language.

A fresh install opens in **Midnight, dark**. **Settings → Appearance** picks light, dark or the macOS setting and one of six themes, each with a light and a dark side: Midnight (default), Cream and graphite, Paper, Slate, Colour-blind friendly (blue and orange instead of green and red, diffs included) and High contrast. Palettes live in `src/shared/themes.ts`; `themes.test.ts` holds every palette to the same contrast floors for text and diffs. UI rules for people and agents: [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md), checked by `pnpm design:check`.

![Appearance](docs/screenshots/7-appearance.png)

## Demo mode

On by default. PRs, pipelines and comments come from fixtures and Bitbucket is never called. Cursor is called only if you switch on **Assess demo PRs with real Cursor**.

- PRs, pipelines, comments and merge checks: `src/main/demo/data.ts` (the Refunds v2 stack #412–#414, plus #866, #409, #871, #97; 37 merged, 3 declined; 4 PRs waiting for your review).
- Canned assessments and chat: `src/main/demo/assessments.ts`, served by `FakeAgentProvider`.
- Repo rules are read from sample repos in `fixtures/sample-repos/` (payments-api has 9 rules and 2 hidden duplicates).
- Demo assessments and chat live in memory and never mix with real data.

Turn it off in **Settings → Connections → Demo mode** (click the avatar in the title bar).

## Connect Bitbucket Cloud

1. Create an Atlassian **API token with scopes** for the **Bitbucket** app with **read:repository:bitbucket, read:pullrequest:bitbucket, read:pipeline:bitbucket, read:user:bitbucket** (the last one is for `/2.0/user`, used to find your PRs): <https://id.atlassian.com/manage-profile/security/api-tokens>. Branch restrictions (required approvals) need repo admin; without it the app assumes 0.
2. Avatar → **Connections**. Turn **Demo mode** off, enter the Atlassian account email, workspace and token, then **Save** and **Test**.
3. **Add repository** → workspace, repo slug and the local clone folder. If the clone contains `.agents/harness.yaml`, its settings are applied.
4. The list shows your open PRs from those repos, and **Waiting for my review** shows PRs where you are a reviewer.

The token is encrypted with Electron `safeStorage` (macOS Keychain) and stored in the app’s SQLite file. It is never written in plain text, and the app refuses to save it if encryption is unavailable.

## Connect Cursor

Assessments and chat run through [`@cursor/sdk`](https://cursor.com/docs/api/sdk/typescript) 1.5.2 as a local agent that only reads a git worktree of the PR (`~/.vibeguard/wt/…`). **A Pro, Business or Teams plan is required**: on Free the SDK answers `403 plan_required`, and the app says so.

1. Avatar → **Connections** → **Sign in with Cursor**. The browser opens, you sign in, and the app gets a 90-day API key (named “VibeGuard” in Cursor Dashboard → API Keys). Or paste an API key from the dashboard.
2. **Test** shows your name and how many models your plan has.
3. To try the agent before Bitbucket: keep demo mode on, switch on **Assess demo PRs with real Cursor**, open a PR and click **reassess**.
4. Pick models per repo in the repo settings. Assessments are cached per head commit, rule set and model; new commits are assessed automatically within the repo’s daily budget. **Settings → Models and budget** shows your catalog, spend per day and the limits.

The key is stored with `safeStorage` like the Bitbucket token; the SDK’s own `~/.cursor/sdk/auth.json` is not used.

![Cursor connection](docs/screenshots/5-cursor-connection.png)

## Changes from the chat

Switch the chat composer to **Change** (or click **Make this change** under the agent’s latest answer) and describe what to do.

1. The agent edits a scratch copy of the PR head (`~/.vibeguard/wt/…-edit`, a second git worktree). It may read and edit files there but cannot run commands, and it never touches your checkout.
2. The diff appears in the chat as a card: files, lines added and removed. **Review and apply** opens the full diff with line numbers and word-level highlights.
3. Untick files you don’t want, or **Ask for changes**: the agent revises the same change and you get revision 2.
4. **Apply** writes the selected files into your local clone as uncommitted edits (plain `git apply`, nothing staged or committed). The clone must be on the PR branch or a GitButler workspace; if a file doesn’t apply cleanly nothing is written. **Copy patch** is always there.

**Ask about lines.** In any diff (a proposed change, or the PR's own **Files changed** tab) click a line number or the **+** in the gutter, drag or shift-click for a range, and type a question. **Ask** answers under those lines and in the chat; **Change this** has the agent rewrite just those lines (a new revision when it is a proposed change). The agent gets the file, the line numbers and the selected diff as context.

**Fix a note.** Each Bugbot note and each open comment by a reviewer has a **Fix** link, and there are **Fix all blocking** and **Fix all**. The agent gets the comments in full with their replies, and the change opens as above. Details: [docs/PHASE9.md](docs/PHASE9.md).

Changes count toward the daily budget like assessments and chat. In demo mode, #413, #866 and #97 have canned changes, and Apply only marks them as applied.

## Follow-ups and the Inbox

Things worth doing that a PR does **not** need to merge go to the **Inbox** (top of the rail): findings from the assessment, the *Next* lines under the agent's latest chat answer (hover for **Do now** or **Save**), review comments that defer work ("in a follow-up", "separate PR", "nit", "в отдельном PR"…) and Bugbot notes the repo does not block on. Each has a priority (P0–P3) and a category.

For each item: **Do now** (a change in a scratch copy of the PR branch, reviewed like any other; applying it marks the item done), **Prepare handoff** (Markdown with the files, matching rules and done-when checks; copy it or save it to `plans/`), **Open in Cursor** (opens the worktree, handoff on the clipboard), **Later** (until a date or until the PR merges) or **Dismiss**. A dismissed item does not come back when the agent finds it again. Details: [docs/PHASE4.md](docs/PHASE4.md).

![Inbox](docs/screenshots/9-inbox.png)

## Memory

VibeGuard learns from reviews: after one of your PRs merges or is declined, the chat model reads the new review comments and ticket criteria and proposes short notes ("New endpoints need a contract test in test/contract"), each with the quotes it came from. Categories of follow-ups you keep dismissing become proposals too, for free. Nothing is used until you **accept** it in **Memory**; then it goes into review and chat prompts as a note, never as a rule, and never changes readiness. Write "remember: …" in a PR chat to save one directly (with Undo). Memory stays on your computer; to share one with the team, turn it into a rule. Details: [docs/PHASE5.md](docs/PHASE5.md).

![Memory](docs/screenshots/memory.png)

## Metrics and repo health

A repo page has three tabs: **Pull requests · Health · Metrics**.

**Metrics** are read from Bitbucket only (PRs, their activity and pipelines) plus local assessments, so they cost no tokens. The tab shows time to merge and to first review, merges per week, PR size, first-try pipeline rate, flaky steps, the rules flagged most, and the reviewers. Each PR also gets a **Path** tab: its stops, how it compares with the repo, and what the agent cost on it.

**Health** has two layers:
- **Free checks.** These look for secrets, tracked `.env` files, hot files without tests, folders no rule covers, old TODOs, flaky steps, recurring Bugbot notes and open Jira bugs.
- **Agent scan.** Read-only, run on a click only, with a 250k-token ceiling. **Check changes** then rescans only what changed in main. The agent also suggests **where to dig next**.

P0–P1 findings with medium or higher confidence go to the Inbox by themselves. Details: [docs/PHASE7.md](docs/PHASE7.md).

![Health](docs/screenshots/health.png)

## Notifications

While the app runs, it looks at your open PRs and the PRs waiting for your review every few minutes. A PR that turns ready, a failed build, changes requested, new comments, a high Bugbot note or a new review request becomes a macOS notification, or a note in the corner when the app is in front. The Dock badge counts PRs ready to merge. Settings → Notifications picks the kinds and the interval. Details: [docs/PHASE9.md](docs/PHASE9.md).

## Self-check

**Settings → Self-check** runs the live checks against Bitbucket, Cursor, Jira and Confluence and your clones, row by row. It also compares every Bitbucket response with the fields the app reads. **Copy report** gives an English Markdown report with no tokens, emails or code. Run it first on a new machine. Details: [docs/PHASE8.md](docs/PHASE8.md).

## How readiness and risk work

**Readiness** (`src/shared/domain/readiness.ts`): five gates in fixed order, no LLM.

1. Pipeline green for the head commit (running or an older commit → waiting).
2. Approvals ≥ required; any “changes requested” fails.
3. No open Bugbot comments with a blocking severity (default high and medium; author `cursor-bugbot`; severity parsed from the comment text). No Bugbot comment at all → waiting.
4. No rule FAIL in the latest assessment (WARN never blocks; no or outdated assessment → waiting).
5. No merge conflicts (from diffstat conflict statuses).

Only failing gates count as blockers. The list shows “Ready”, the single failing gate (“Conflict”), “N blockers”, or what it waits for (“Building”).

**Risk** (`src/shared/domain/risk.ts`): 0–100, a sum of listed factors. Critical paths from repo settings (+20 each, cap 30), worst open Bugbot severity (critical 20, high 14, medium 7, low 2), diff size (medium 12, large 20, huge 28), PRs stacked above (+12, then +6 each, cap 24), migrations (+15), plus the agent’s own factors (±20 each, at most 3). Low < 35 ≤ medium < 65 ≤ high.

**Stacks** (`src/shared/domain/stack.ts`): a PR whose destination branch is another open PR’s source branch is stacked on it; a stack’s title comes from a matching plan file (`plans/<branch-prefix>*.md`).

**Rules** (`src/main/rules/loader.ts`): `.cursor/rules/**/*.mdc`, every `AGENTS.md` (nested too; top-level bullets become rules) and `.agents/**` Markdown except `.agents/skills/`. Duplicates by meaning are hidden; the `.mdc` copy wins, then `.agents/`, then the deepest `AGENTS.md`.

## Layout

```
src/shared/            domain (pure, tested), types, IPC contract
src/main/              Electron main: providers, rules loader, store, service, IPC
  providers/bitbucket  BitbucketProvider, FixtureBitbucketProvider, CloudBitbucketProvider (+ mapping)
  providers/agent      AgentProvider, FakeAgentProvider, CursorAgentProvider (+ SDK port, mock SDK, prompt/JSON)
  providers/git        GitProvider (stack detection, plan lookup)
  providers/atlassian  AtlassianProvider: Jira issues and Confluence pages over REST (+ demo fixtures)
  atlassianContext.ts  cached Jira issues and Confluence rule layers for assessments
  worktree.ts          one git worktree per PR for the agent
src/preload/           contextBridge exposing the typed API as window.vibe
src/renderer/          React + TanStack Query; strings in src/renderer/src/i18n/{en,ru}.ts
fixtures/              recorded Bitbucket JSON, sample repos for the rules loader
build/                 app icons (icns, ico, png) used by electron-builder
.github/workflows/     CI on PRs, manual Release → draft GitHub release with DMGs
```

## Known gaps

- Assessment, chat and changes work with Cursor on a Teams plan; the edit tool staying inside the scratch copy is still to be confirmed ([docs/PHASE2.md](docs/PHASE2.md#live-check-on-the-work-mac-not-possible-here)).
- The real Bitbucket provider has been tested on recorded JSON only, not against live Bitbucket. Settings → Self-check shows where live responses differ.
- Jira and Confluence have been tested on recorded shapes and fixtures only; the live check is in [docs/PHASE3.md](docs/PHASE3.md#live-check-on-the-work-mac).
- Signing needs the Apple secrets in the repo ([docs/RELEASING.md](docs/RELEASING.md)). No auto-update: postponed while the repository is private.
- Screenshots still show the Russian UI.
