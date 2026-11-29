# VibeGuard — Phase 4 brief: follow-ups and the Inbox

The PR screen answers "can this merge?". Phase 4 keeps what is *not* needed for the merge but should not be lost: a bug the agent saw next door, a reviewer's "fine for now, but in a follow-up", a Bugbot note the repo does not block on. They land in one **Inbox** with a priority and a category, and each one can be done now, handed off, opened in Cursor or snoozed.

Next phases, agreed in the same design: **memory** (what the app learns from review comments, requirements and your decisions, reviewed before use) and **rule suggestions** (new rules and fixes to existing ones, as a diff).

## Decisions
- **Follow-ups never touch readiness.** The gates stay deterministic; the PR screen says "not needed for this merge".
- **Sources**: the assessment returns up to five `followUps`; chat answers end with up to three *Next* lines (a question to ask, or a task); review comments that defer work ("follow-up", "separate PR", "later", "nit", "в отдельном PR", "потом"…) and open Bugbot notes whose severity the repo does not block on are picked up when a PR is read. No new agent call for comments: plain matching.
- **One item, one key**: repo + category + normalised title + first file. A reassessment or a reload never brings back an item that was dismissed or done; saving the same thing again re-opens it.
- **Statuses**: New (not triaged) → Queued (you chose it) · Later (until a date or until the PR merges, then back to New) · Handed off (Cursor or a plan) · Done · Dismissed (with an optional reason).
- **Priority** P0–P3 uses the existing signal colours only: P0 brick, P1 ochre, P2 ink, P3 faint. Category is a plain word. No chips, no badges.
- **Stored per mode**: demo follow-ups live in memory with the other demo snapshots; real ones in SQLite (`followups` table).

## What it does
- **Rail**: *Inbox* at the top of the work rail and the PR rail, with the New count (brick while a P0 is open).
- **Inbox screen** (`#/inbox/<status>/<id>`): tabs per status, filters for repo, priority and category (remembered), a table sorted by priority then age (↑/↓ move), and a detail pane: description, where, where it came from (with the reviewer's words), *Done when*, and the actions.
- **Do now**: the follow-up becomes a change request in a scratch copy of the PR branch (the Change flow from phase 2), and the screen opens the diff. Revisions follow the item; applying the change marks it done. Needs an open PR.
- **Prepare handoff**: Markdown with the problem, files, reviewer quote, the repo rules whose globs match those files, and the done-when checks. *Copy*, *Save to plans/* (in the clone's plans folder; a dialog in demo mode, never into fixtures; never overwrites), *Open in Cursor*.
- **Open in Cursor**: opens the PR worktree (or the clone) and puts the handoff on the clipboard to paste into Cursor's chat.
- **PR screen**: a *Follow-ups* block under the acceptance criteria lists the open items from this PR; the latest agent answer shows its *Next* lines, with *Do now* (Change mode) and *Save · P2 bugfix* on hover.
- **Agent contract**: `followUps: [{title, body, category, priority, where: ["path:line"], done: []}]` in the assessment JSON, validated loosely (a bad entry is dropped, never fails the assessment). Chat answers may end with a fenced ```` ```next ```` JSON block, which is cut from the text.

## Live check on the work Mac
1. Reassess a PR with the real agent: follow-ups appear in the block and in Inbox → New, with sensible priorities.
2. Ask something in the chat: the answer ends with Next lines and no raw ```` ```next ```` block. Save one and check Queued.
3. *Do now* on an item from an open PR: the change opens; apply it and the item moves to Done.
4. *Save to plans/* writes `plans/<slug>.md` in the clone; *Open in Cursor* opens the worktree and the clipboard holds the handoff.
5. Note: how noisy the assessment follow-ups are on real PRs, and which reviewer phrasings were missed.

## Not in phase 4
- Memory ([phase 5](PHASE5.md)) and rule suggestions (next).
- *Do now* on a merged PR (would need a branch from the destination).
- Cursor prompt deeplinks: the handoff goes through the clipboard for now.
