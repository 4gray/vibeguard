# VibeGuard — Phase 1 brief

VibeGuard is a desktop app (Electron) that acts as a per-repo agent harness over the user's Bitbucket Cloud pull requests. Full design doc: https://claude.ai/artifact/VgVMRgg7namRW2kEdkDT53

## Constraints
- This Mac has NO Bitbucket access and NO Cursor installed. Everything must run in **demo mode** on fixtures. Real integrations are swapped in on the user's work Mac by entering tokens.
- UI language: Russian (strings in one i18n file so English can be added later).
- Design source of truth: `docs/design/mockups-v2.html` (+ PNGs). Follow it closely: light "timetable" look, no cards/chips/status dots, colour only for things that need action, Geist font (self-host via @fontsource), Geist Mono only for branches/files/SHA. Active model always visible (title bar, verdict, chat).

## Stack
- electron-vite + React + TypeScript (strict), pnpm, Vitest.
- TanStack Query in renderer, typed IPC (contextBridge) to main.
- SQLite (better-sqlite3) in main for snapshots and settings. Secrets via Electron `safeStorage`.
- `@cursor/sdk` is NOT installed in phase 1; only the `AgentProvider` interface + fake.

## Architecture
- `src/main/providers/`:
  - `BitbucketProvider` interface: listMyPullRequests(state), getPullRequest, getDiffStat, listComments, listPipelines/steps, getMergeChecks. Implementations: `FixtureBitbucketProvider` (default) and `CloudBitbucketProvider` (REST 2.0, Basic auth email+Atlassian API token, scopes read:repository/read:pullrequest/read:pipeline). Real one is unit-tested against recorded JSON fixtures, not live.
  - `AgentProvider` interface: assess(pr, rules) -> Assessment JSON; chat(...). `FakeAgentProvider` returns canned assessments from fixtures.
  - `GitProvider`: stack detection.
- Stack detection: a PR whose destination branch equals another open PR's source branch is stacked on it. Single PR = stack of one. GitButler metadata is optional (not in phase 1).
- Readiness (deterministic, no LLM): 5 gates in order — pipeline green, approvals >= required, no open Bugbot comments with blocking severity (default high, medium; author `cursor-bugbot`, severity parsed from comment text), no rule FAIL (from last assessment, if any), no merge conflicts. Output: "Ready" or "N blockers" + per-gate state.
- Merge risk: 0–100 + low/medium/high as a sum of listed factors with contributions (diff size, PRs stacked on top, Bugbot severity, migrations, critical paths from config, plus agent factors). Pure function, unit-tested.
- Rules sources per repo: `.cursor/rules/*.mdc`, `AGENTS.md` (nested too), `.agents/**` — loader with source + dedupe, unit-tested on a sample repo fixture.

## Screens (match mockups v2)
1. PR list: tabs Open/Merged/Declined, grouped by stack with a drawn stack line, columns: PR, readiness gates, risk, pipeline, review, Bugbot severities, Jira key, updated.
2. PR detail: header + stack rail, verdict band (readiness + risk with factors + "assessed by <model> …"), three columns: facts (pipeline, review, Bugbot notes), rules + Jira acceptance criteria, chat (fake provider, model picker).
3. Settings per repo: models, eval trigger, daily budget, rule sources, Bugbot account/blocking severities, Jira key regex, export `.agents/harness.yaml`. Account: connections (Bitbucket email+token, Cursor key) stored with safeStorage; "Demo mode" toggle.

## Done when
- `pnpm dev` opens the app in demo mode showing the three screens with fixture data that mirrors the mockups.
- `pnpm test` passes (stack detection, readiness, risk, rules loader, Bitbucket mapping from recorded JSON).
- `pnpm lint` and `pnpm typecheck` pass. README explains demo mode and how to connect real Bitbucket on the work Mac.
