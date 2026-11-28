# VibeGuard — Phase 2 brief: the Cursor agent

Phase 1 built the deterministic harness (facts, readiness, risk, rules loader) with a fake agent. Phase 2 puts the real agent behind the same `AgentProvider` interface: **Cursor SDK** assesses each PR against the repo's own rules and answers questions about it, with the active model always visible. Full design doc: https://claude.ai/artifact/VgVMRgg7namRW2kEdkDT53

## Constraints
- `@cursor/sdk` **1.5.2**, pinned exactly. The SDK is ESM + CJS, needs Node ≥ 22.13, and is loaded lazily in main (20 MB; never loaded in the fake demo).
- **A Cursor Free plan cannot drive the SDK.** `Cursor.models.list()` and local `Agent.create()` return `403 plan_required` (reported as `UnknownAgentError`); Cursor staff confirmed in Aug 2026 that the SDK needs Pro or higher ([forum](https://forum.cursor.com/t/agent-create-local-apikey-model-fails-for-free-users-because-local-model-validation-calls-cloud-v1-models/160839)). The dev Mac has only Free, so everything is built and tested against a scripted mock SDK; live runs happen on the work Mac (Teams plan).
- Models come from the user's Cursor catalog only (no BYOK). Grok is the default review model; the company has plenty of Grok tokens.
- UI stays in the phase 1 design world (DESIGN.md): no new chips or status dots, colour only for what needs action.

## Architecture
- `providers/agent/sdk.ts` — `CursorSdk` port: the slice of the SDK we use (`Agent.create/resume`, `send → Run.stream/wait`, `getUsage`, `Cursor.models.list`, `Cursor.me`, `Cursor.auth.login`). `loadCursorSdk()` adapts the real package; `VG_CURSOR_SDK=mock` swaps in `MockCursorSdk`.
- `providers/agent/mockSdk.ts` — scripted SDK for tests and for running the app without a paid plan. Keys starting with `free` behave like a Free plan, `bad` like a revoked key.
- `providers/agent/cursor.ts` — `CursorAgentProvider`:
  - **Local agent** with `cwd` = the PR worktree, tools limited to `read`, `grep`, `glob`, `ls`, `settingSources: []` (rules come from our loader, which also reads `.agents/`, so the agent loads none itself and no hooks from an untrusted branch run).
  - **Assessment**: one single-use agent per run. Prompt = PR meta, diffstat, unified diff (from the worktree, capped at 60 k chars), open review comments, every rule with `id`, source and body (capped). Reply must be one JSON object `{summary, rules[{id, verdict, evidence}], riskFactors[{points, text}]}`; validated with zod. One repair turn on the same conversation if it is not valid JSON. Rules without a verdict become `warn` ("the agent returned no verdict"), unknown ids are dropped, risk factors are clamped to ±20 and at most 3.
  - **Chat**: one agent per PR, kept in memory and its `agentId` saved, so a conversation resumes after restart (`Agent.resume`). The first turn carries the PR context and the failing rules of the last assessment. Replies stream to the renderer (`chat-delta` events); the final text is `RunResult.result`. The model can change per message.
  - Tokens and cost come from `agent.getUsage()` (`rawCostCents`, because plan-included usage is charged at 0 but still counts toward the daily budget).
- `providers/agent/errors.ts` — SDK errors → stable codes (`cursor-plan-required`, `cursor-auth`, `cursor-rate-limit`, `cursor-network`, `cursor-model`, `cursor-bad-output`, …). The renderer shows each as one sentence in the UI language.
- `worktree.ts` — `WorktreeManager`: one `git worktree` per PR at `~/.vibeguard/wt/<workspace>-<repo>-<id>`, detached at the head commit, after a best-effort `git fetch origin <src> <dest>`. Moves to a new head with a plain checkout and refuses when the worktree has local edits (`worktree-dirty`). Missing commit → `commit-missing`. A folder that is not the root of its own repo (demo fixtures) is used as is. Per-PR lock so two clicks cannot race.
- **Cache by commit SHA**: `PrService.assess()` skips a PR whose latest assessment has the same head commit, model and rules hash (`cached` in the result). "reassess" passes `force`.
- **Auto-assess**: listing my open PRs queues those whose head has no assessment, per repo trigger (`commit-no-draft` skips drafts, `manual` never). Runs one at a time in the background, only with the real agent, stops for the day at the repo's daily budget, and tries each head once per launch. The list button shows "Assessing new commits: N".
- **Merge-risk agent factors**: the agent's `riskFactors` feed the existing `agent` factor in `domain/risk.ts` (phase 1 already sums and caps them).
- Main → renderer events over `vg:event`: `chat-delta`, `assessed` (refreshes queries), `auto-assess`, `login-url`.

## Connections
- **Sign in with Cursor**: `Cursor.auth.login({ store: null, apiKeyName: 'VibeGuard' })` opens the browser, polls, and mints a 90-day user API key. The key goes to safeStorage (Keychain), never to `~/.cursor/sdk/auth.json`. Email and expiry are shown. While waiting, the login URL is shown as a fallback link and the login can be cancelled.
- **Or paste a key** from Cursor Dashboard → API Keys.
- **Test**: `Cursor.me()` + `Cursor.models.list()`; the second call is exactly what a Free plan is refused on, so the check tells a Free plan apart from a bad key.
- **Assess demo PRs with real Cursor** (demo mode only): fixture PRs, real agent. Lets the agent be tried before Bitbucket is connected.
- Which agent answers is always visible: title bar "Review grok-4.20 / Chat composer-2.5 · via Cursor | demo agent | Cursor not connected", the verdict line, each chat message, and the settings rail.

## Screens
- Connections: Cursor section with sign-in, test, disconnect, paste key, demo-with-Cursor switch (`docs/screenshots/5-cursor-connection.png`).
- PR detail: "Open in Cursor" creates or updates the worktree and opens it (`open -a Cursor` on macOS, `cursor` CLI elsewhere); assessment errors in words; streamed chat (`docs/screenshots/6-pr-with-cursor.png`).
- Repo settings: model pickers list the account's catalog and warn when a saved model is not in it.

## Done when
- `pnpm test` passes: prompt and JSON parsing, error mapping (incl. the Free plan 403), provider on the mock SDK (read-only tools, repair turn, resume, streaming), worktrees on a real temp git repo, controller end to end (login, test, cache by SHA, auto-assess, budget, chat, open in Cursor). 81 tests.
- `pnpm typecheck`, `pnpm lint`, `pnpm build` pass.
- `VG_CURSOR_SDK=mock pnpm dev` runs the whole real-agent path in the app without a Cursor account.

## Live check on the work Mac (not possible here)
1. Pull, `pnpm install`, `pnpm dev`.
2. Connections → **Sign in with Cursor** (or paste a Teams key) → **Test**: expect your name and the model count.
3. Keep demo mode, switch on **Assess demo PRs with real Cursor**, open #414, **reassess**. Expect 9 rule verdicts from grok-4.20 and a cost in the verdict line. Ask something in the chat.
4. Turn demo mode off, connect Bitbucket, add a real repo with its local clone path. Check that a worktree appears in `~/.vibeguard/wt/` and that auto-assess picks up new commits.
5. On a real PR switch the chat to **Change**, ask for a small fix and check that the edits land only in `~/.vibeguard/wt/…-edit` (the SDK's edit tool is meant to stay inside `cwd`), then apply it to the clone on the PR branch.
6. Note anything off in the Bitbucket mapping against live responses (phase 1 only saw recorded JSON) and in the SDK behaviour: whether assistant stream messages are deltas or whole messages, the real model ids for Grok, `getUsage().cost` on a Teams plan.

## Not in phase 2 (next)
- Jira and Confluence (acceptance criteria, company/team rule layers, ADRs), probably via the Atlassian MCP server passed to the agent as `mcpServers`.
- Auto-update.
- The "Company rules" settings page.

## Follow-up in the same phase
- **Packaging**: electron-builder builds unsigned DMGs for Apple Silicon and Intel (`pnpm dist:mac`). `better-sqlite3` is rebuilt for Electron per arch; the SDK's per-platform binaries (`@cursor/sdk-darwin-*`: ripgrep, tree-sitter) are installed for both Mac arches via `pnpm.supportedArchitectures` and unpacked from the asar.
- **Release workflow**: Actions → Release → Run workflow (optional version). Runs typecheck, lint and tests on macOS, builds both DMGs and attaches them to a **draft** GitHub release, signed and notarized when the Apple secrets are set ([RELEASING.md](RELEASING.md)). CI runs the checks on every PR.
- **English UI by default** with a language switch (Settings → Connections). The agent writes assessments and chat answers in the UI language; prompts are English. Demo data and fixtures are in English.
- **Models and budget** screen: the Cursor model catalog with which repo uses which model, spend per day for 14 days, and per-repo daily limits.
- **Changes from the chat**: Ask / Change modes in the composer and "Make this change" under the latest answer. A single agent per change with tools `read, grep, glob, ls, edit, delete` (no shell) works in a scratch copy of the PR head (`WorktreeManager.sandbox`: a second worktree, or a throwaway repo for a plain folder). The diff (`git diff --binary` after `git add -A`) is parsed by `domain/diff.ts` into files, hunks and numbered lines, stored as a `ChangeProposal` and shown as a card in the chat and on a review screen (`#/pr/<key>/change/<id>`: file list with checkboxes, unified diff with word highlights, apply band, "Ask for changes"). A revision resets the copy, applies the earlier patch and continues the same agent. Apply runs `git apply --check` then `git apply` on the selected files in the local clone, only on the PR branch or a GitButler workspace; nothing is staged or committed.
