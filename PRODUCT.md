# Product

<!-- impeccable:product-schema 1 -->

> Written from the Phase 1 brief (`docs/PHASE1.md`) and the chosen mockups (`docs/design/mockups-v2.html`) without a separate interview round. Facts marked *(inferred)* come from the brief, not from a direct answer; correct them here if they are wrong.

## Platform

web

(An Electron desktop app for macOS; the design language is the app's own, not native AppKit.)

## Stack

electron-vite + React + TypeScript (strict), pnpm, Vitest, TanStack Query in the renderer, typed IPC over contextBridge, SQLite (better-sqlite3) in main, secrets via Electron `safeStorage`. Decided in the brief.

## Users

A developer who opens many pull requests on Bitbucket Cloud, often as stacks, and has them reviewed by people and by Cursor Bugbot. They work on a company Mac with Bitbucket, Jira and Confluence access and use Cursor as their coding agent. The job: know, without opening five tabs, which of *my* PRs can be merged, what blocks the rest, and what to do next. *(inferred: single primary user, the author of the PRs)*

## Product Purpose

VibeGuard is a per-repo agent harness over the user's own Bitbucket Cloud pull requests. It collects facts (pipeline, reviews, Bugbot notes, merge checks), checks each PR against the repo's own rules and the ticket's acceptance criteria through an agent, and turns that into one deterministic readiness answer and an explained merge risk. Success: the user trusts "Ready" enough to merge on it, and every "not ready" names the exact blocker.

## Positioning

Readiness is decided by fixed, inspectable gates, not by an LLM: pipeline · review · Bugbot · repo rules · merge without conflicts. The agent contributes rule verdicts and risk factors with sources, but never the final yes/no. Rules come from the repo itself (`.cursor/rules/*.mdc`, `AGENTS.md`, `.agents/`), so the harness is shared through a committed `.agents/harness.yaml`.

## Operating Context

- Bitbucket Cloud REST 2.0, read-only, Basic auth with email + Atlassian API token (scopes read:repository:bitbucket, read:pullrequest:bitbucket, read:pipeline:bitbucket, read:user:bitbucket).
- Cursor Bugbot posts review comments with a severity in the text; author `cursor-bugbot` by default.
- Stacked PRs: a PR whose destination branch is another open PR's source branch. Stack plans live in `plans/*.md`.
- Jira keys appear in branch, title or description.
- Phase 1 runs on a Mac with no Bitbucket or Cursor access: demo mode on fixtures is the default.

## Capabilities and Constraints

- Phase 1: demo mode with fixture data; the real Bitbucket provider is implemented and unit-tested against recorded JSON only.
- The agent provider is an interface plus a fake. Cursor SDK, Confluence and Jira come later.
- UI language: English by default, Russian as a switch in Settings → Connections. Strings live in `src/renderer/src/i18n/en.ts` and `ru.ts` with the same shape.
- Tokens are stored only encrypted via `safeStorage`; no plaintext fallback.
- Undecided: GitButler metadata for stacks; how "Waiting for my review" and "Blocking me" should behave beyond simple filters.

## Brand Commitments

Name: VibeGuard. Visual direction chosen in mockups v2 ("timetable"), recorded in DESIGN.md.

## Evidence on Hand

- `docs/PHASE1.md` — the brief.
- `docs/design/mockups-v2.html` and `v2-*.png` — approved screens.
- No real customer data, testimonials or metrics exist; demo data is invented and must stay clearly labelled as demo.

## Product Principles

1. Deterministic first: the merge answer is computed, the agent only explains and adds evidence.
2. Every claim has a source: a rule shows its file or page, a risk factor shows its points.
3. Quiet when fine: only what needs action draws attention.
4. Read-only by default: anything that changes code or posts comments needs explicit confirmation.
5. The active model is always visible, and so is what it cost.
