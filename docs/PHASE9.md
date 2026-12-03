# Phase 9: quick wins

## Background watcher and notifications
While the app runs, it looks at my open PRs and the PRs waiting for my review every few minutes (1, 3, 5 or 15; 3 by default). It tells what changed since the last look.

![Notifications](screenshots/notifications.png)

- **What it tells:**
  - a PR of mine is ready to merge;
  - a build fails (with the failed step), or passes again;
  - a reviewer requests changes or approves (n of m);
  - people leave new comments (Bugbot's notes do not count);
  - Bugbot finds a high or critical note;
  - someone asks for my review;
  - a PR of mine is merged or declined.
  
  Each kind can be switched off in **Settings → Notifications**.
- **Where:**
  - in the background, a macOS notification: at most three, then one that sums up the rest. A click opens the PR.
  - in front, a note in the corner, in the same stack as the assessment toasts. The PR list refreshes.
  - the **Recently** list on the Notifications screen keeps the last 50.
- **Dock badge:** the number of my open PRs that are ready to merge (can be switched off).
- **First look:** right after start it only remembers the state, so the app is quiet on launch. Merged or declined PRs are found by asking Bitbucket about the PRs that left the open list.
- **Demo mode:** the watcher sleeps, because demo data never changes. The Recently list shows demo events. **Send a test notification** works in both modes. Use it to check that macOS lets VibeGuard notify (System Settings → Notifications).
- **Cost:** none. It reads the same Bitbucket data as a list refresh. The agent is never called.

### Code
- `src/shared/domain/watch.ts`: the snapshot of a PR, `diffSnaps` (the rules), prefs.
- `src/main/watcher.ts`: the timer, the baseline (`watch.snap`), the kept events (`watch.events`) and the test event.
- `src/main/notify.ts`: `watchText` for system notifications (EN and RU). `index.ts` shows them and sets the Dock badge.
- `src/renderer/src/screens/Notifications.tsx`; toasts in `components/AssessNotices.tsx`.
- `PrRow.comments` is new: the PR's comment count from Bitbucket.

### Live check on the work Mac
1. Settings → Notifications → **Send a test notification**. Allow it if macOS asks.
2. Leave the app in the background. Push to one of your PRs or ask a colleague to comment. Within the interval, a notification arrives and a click opens the PR.
3. The Dock badge matches the number of Ready PRs in the list.

## "Fix" on a Bugbot note or a reviewer comment
The PR's notes are no longer plain text. Each one has a **Fix** link that starts the existing change flow with that note in the prompt.

![Fix on review notes](screenshots/fix-notes.png)

- **Where:** every Bugbot note has **Fix**, and the Bugbot block has **Fix all blocking** when more than one note blocks the merge (the severities set in the repo settings). The Review block now lists the open comments by people: not Bugbot, not mine, not resolved. Each has **Fix**, and the list has **Fix all**.
- **What the agent gets:** the selected comments, their file and line, and direct replies in chronological order. Comment text is capped at 4,000 characters and reply text at 1,500 characters. It is told to change only what the comments ask for, and to change nothing (and say why) when a comment is wrong or already handled.
- **What I see:** a short request in the chat and on the change, such as "Fix Bugbot note: The lock is released before the insert commits". Then the change screen opens, the same as **Make this change**: review, untick files, ask for a revision, Apply.
- **Cost:** one change run, counted in the daily budget like any other. Fix is off when no agent is connected.
- **Not yet:** answering "fixed" in the Bitbucket thread and resolving it. That comes with commit after Apply and the autopilot.

![The change a Fix makes](screenshots/fix-change.png)

### Code
- `src/shared/domain/fix.ts`: `reviewNotes` (which comments count), `fixItems`, `fixPrompt` and `fixLabel`.
- `PrService.fixComments` reads the comments fresh, builds the prompt and calls `proposeChange` with it; `proposeChange` takes the prompt as an optional last argument. The API is `fixComments(key, commentIds, model)`.
- `PrDetail.reviewNotes` is new; the links are in `screens/PrDetail.tsx` (`useFix`, `FixLink`).

### Live check on the work Mac
1. Open one of your PRs with a Bugbot note and click **Fix** on it. The change screen opens with a diff for that note.
2. On a PR with a colleague's comment, click **Fix** under the comment. The agent's summary mentions the comment.

## Commit (and push) after Apply
Apply used to stop at uncommitted edits. Now the change screen offers **Commit** right under the applied change.

![Commit after Apply](screenshots/commit-after-apply.png)

- **What is committed:** only the files Apply wrote (and the old path of a rename). Other edits in the checkout stay uncommitted.
- **As whom:** as me. The commit runs plain `git` in my clone, with my name, hooks and signing. The scratch copies keep their own VibeGuard identity. If a pre-commit hook fails, nothing is committed and the screen shows the hook's last lines.
- **The message:** a suggestion I can edit.
  - Subject: the ticket key from the branch or title, then "Fix Bugbot note: …" for a Fix, or the first sentence of the agent's summary otherwise. Up to 72 characters.
  - Body: the summary, one line per note it fixes (with file and line), the follow-up it came from, and the PR link.
  - The message is in English, like the rest of the history.
- **Push:** on by default. Pushes the branch, setting `origin` as upstream if it has none. Git runs with `GIT_TERMINAL_PROMPT=0`, so a missing credential fails instead of hanging. A failed push keeps the commit, shows what git said, and offers **Push** again.
- **Guards:**
  - The change must be applied, and it is committed only once.
  - The checkout must still be on the branch the change was applied to.
  - In a GitButler workspace, the screen says to commit in GitButler.
- **Demo mode:** nothing is committed or pushed. The change is only marked.
- **Not yet:** replying "fixed" in the Bitbucket thread and resolving it. That needs write access (phase 10) and belongs to the autopilot.

### Code
- `src/shared/domain/commitMessage.ts`: the suggested message. `fixLine` in `fix.ts` makes the note lines, and `ChangeProposal.fixes` keeps them, through revisions too.
- `WorktreeManager.commitInCheckout` and `pushCheckout` in `src/main/worktree.ts`.
- `PrService.commitDraft`, `commitChange` and `pushChange`. `ChangeProposal.commit` records the sha, the message and whether the push worked.
- `CommitPanel` in `screens/Change.tsx`.

### Live check on the work Mac
1. Fix a Bugbot note on one of your PRs and apply it with the clone on the PR branch.
2. Check the suggested message and commit with **Push** on. The commit appears in Bitbucket under your name, and the pipeline starts.
3. With a pre-commit hook in the repo, check that it ran.

