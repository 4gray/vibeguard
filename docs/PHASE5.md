# VibeGuard — Phase 5 brief: memory

Phase 4 keeps work that should not be lost. Phase 5 keeps what the app *learns*: what reviewers keep asking for, how this repo writes code, how tickets state acceptance, and how you triage. It is a personal notebook the agent reads as context, never a rule.

Next phase in the same design: **rule suggestions** (new rules and fixes to existing ones as a diff, and turning a memory into a committed rule).

## Decisions
- **Nothing learned is used until you accept it.** Learned notes wait in *To review*. The one exception is "remember …" in a PR chat: you said it, so it is saved at once, with *Undo* right under it.
- **Memory never changes readiness.** It goes into the assessment and chat prompts as "Notes from earlier PRs (not rules)"; the agent is told they never decide a verdict alone.
- **Personal and local.** Stored next to the follow-ups (SQLite `memories` table; demo memories in memory). Scope is a repo or all repos, optionally narrowed to file globs or a Jira project. No team scope: sharing means turning it into a rule (phase C; for now *Copy as a .mdc rule*).
- **Evidence or nothing.** The learning run numbers every comment and ticket (`c1`, `j1`…) and the agent must cite them; a note without a valid citation is dropped. Every memory shows the quotes it came from, with links to the PRs.
- **One note, more evidence.** The same note seen again (same text, or near-equal wording in the same scope) gets the new quotes instead of a copy. A rejected note stays archived and is never proposed again.
- **Cheap.** Learning runs once after one of your PRs merges or is declined (at most hourly, one repo per refresh), with the repo's chat model, over at most 40 new comments and 5 tickets since the last run, and counts toward the daily budget. The first look at a repo only sets the starting point. Demo mode learns only on *Learn now*. Each repo can switch learning off (Repo settings → Agent).
- **Your decisions teach for free.** A category of agent follow-ups you dismissed at least three times, and almost always, becomes a proposed preference ("You dismiss style follow-ups in test files") without an agent call. Items you added yourself do not count.
- **Cache key.** The notes an assessment carried are part of its cache key: accepting or editing a note makes the next *Assess* run again for an unchanged commit (auto-assess still only runs on new commits).

## What it does
- **Rail**: *Memory · 3 to review* under *Inbox*, on the list and PR screens (hidden while there is nothing at all).
- **Memory screen** (`#/memory/<proposed|active|archived>/<id>`): tabs *To review* / *In use* / *Archived*; table with the note, where it applies, its evidence (comments, PRs) or its use count; detail pane with kind and source, *Applies to*, *Used in*, *Confidence* (comments, reviewers, dismissals), evidence quotes (3 shown, *+N more*), *Accept* / *Edit* / *Reject*, *Archive*, *Restore*, and *Copy as a .mdc rule*. Header: stored locally, last learning run ("after #369 merged, 11 days ago"), *Learn now*. *Export as Markdown…* for a backup.
- **Chat**: "remember: …" / "запомни: …" (add "for all repos:" / "для всех репозиториев:" for user scope) saves a convention for the PR's repo without calling the agent; the line under it says where it was saved, with *Undo* and *Open in Memory*.
- **Assessments**: up to 20 matching notes (2 000 characters), most used first; the agent returns `notesUsed: ["n1"]`; the verdict footnote says "notes from memory: 1 of 2 helped" and links to the first one; each used note counts a use.
- **Chat prompts**: the first message of a conversation carries the same notes.

## Agent contracts
- Assessment JSON gains `"notesUsed": ["n1", …]` when notes were sent (unknown ids dropped).
- Learning run: `{"memories": [{"text", "kind": "convention"|"reviewer"|"requirement", "scope": "repo"|"user", "globs"?, "jiraProject"?, "evidence": ["c1", "j2"]}]}`, at most 5, validated loosely.

## Live check on the work Mac
1. Merge or decline one of your PRs that had review comments, refresh the list: within a minute *Memory* shows new proposals that quote those comments (or "nothing new").
2. *Learn now* on a repo with a few weeks of reviews: are the proposals useful, or one-off noise? Note examples either way.
3. Accept one, reassess a PR it applies to: the prompt carries it and the footnote says whether it helped.
4. "remember: …" in a chat, then *Undo*.
5. Check the cost of one learning run in Models and budget.

## Not in phase 5
- Turning a memory into a committed rule through the diff flow (phase C, with rule suggestions).
- Learning from rule verdicts you mark "not relevant" (needs that input, phase C).
- Team memory: by design, sharing goes through rules.
