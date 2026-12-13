# Review workflows

## Readiness, risk, and stacked PRs

VibeGuard evaluates five [readiness gates](../src/shared/domain/readiness.ts) in order.

1. **Pipeline.** The head commit needs a passing pipeline. A running or outdated build leaves the gate pending.
2. **Review.** The approval count must reach the required minimum. A request for changes blocks the PR.
3. **Bugbot.** An open finding at a configured blocking severity blocks the PR. The defaults are high and medium. The gate waits for the first Bugbot review.
4. **Repository rules.** A failing rule in the current assessment blocks the PR. A missing or outdated assessment leaves the gate pending. Warnings allow it to pass.
5. **Conflicts.** Any merge conflict reported in the diffstat blocks the PR.

The list shows the failing gate or the total number of blockers. When there are no blockers, it shows the first pending gate or **Ready**.

The [risk score](../src/shared/domain/risk.ts) is the sum of visible factors, clamped to 0–100. Factors include critical paths, the worst open Bugbot finding, diff size, dependent PRs, migrations, and the agent’s findings. Scores below 35 are low, 35–64 are medium, and 65 or higher are high.

A [stack](../src/shared/domain/stack.ts) forms when one PR targets another open PR’s source branch. A matching `plans/<branch-prefix>*.md` file supplies the stack title.

VibeGuard [loads rules](../src/main/rules/loader.ts) from `.cursor/rules/**/*.mdc`, nested `AGENTS.md` files, and Markdown in `.agents/` outside its `skills/` folder. For duplicates it prefers `.mdc`, then `.agents/`, then the deepest `AGENTS.md`.

## Propose and apply changes

1. In PR chat, switch to **Change** or choose **Make this change** beneath an answer. The agent prepares edits in a scratch worktree based on the PR head.
2. Choose **Review and apply** to inspect the diff. Select the files to apply or use **Ask for changes** to revise the patch.
3. **Apply** writes the selected files as unstaged edits in your local clone. Use the PR branch or a GitButler workspace. The patch must apply cleanly. **Copy patch** is also available.
4. **Commit** then commits only the applied files, as you (your git name, hooks and signing), with a suggested message: the ticket key, what the agent did, the review notes or follow-up it answers and a link to the PR. Edit it, and leave **Push** on to push the branch. A failed push keeps the commit and shows what git said; **Push** tries again. In a GitButler workspace, commit in GitButler.

To ask about a line or range, select it in **Files changed** or a proposed diff. **Ask** answers in the thread and chat. **Change this** requests a patch for the selection.

Use **Fix** on an open review comment or Bugbot note to draft a patch based on the note and its replies. **Fix all blocking** and **Fix all** combine notes into one request. [Fix on notes](PHASE9.md)

Changes count against the same daily budget as assessments and chat. In demo mode, supported sample PRs return scripted patches and **Apply** records a simulated application.

## Follow-ups and memory

The **Inbox** collects deferred work from assessments, chat, review comments, and non-blocking Bugbot notes. **Do now** prepares a patch. **Prepare handoff** creates Markdown with files, relevant rules, and completion criteria. **Open in Cursor** opens the worktree with the handoff on the clipboard. Use **Later** to defer an item and **Dismiss** to remove it from the queue. [Inbox details](PHASE4.md)

After a PR merges or is declined, VibeGuard can propose short notes based on review comments and ticket criteria. Accept a proposal in **Memory** to use it as context for future assessments and chat. Type `remember: …` in chat to save a note directly. VibeGuard stores notes in its local database. [Memory details](PHASE5.md)

![Inbox showing deferred PR follow-ups](screenshots/9-inbox.png)

## Repository health and metrics

**Metrics** shows review and merge times, throughput, PR size, pipeline outcomes, frequently flagged rules, and reviewers. It uses Bitbucket data and saved assessments. The **Path** tab shows an individual PR’s timeline and agent cost.

**Health** checks for tracked secrets, test gaps, uncovered paths, stale TODOs, flaky pipelines, recurring Bugbot findings, and open Jira bugs. An optional read-only agent scan has a 250,000-token ceiling. **Check changes** scans changes since the last main-branch snapshot. P0–P1 findings with at least medium confidence go to the Inbox. [Health and metrics details](PHASE7.md)

Use **Health exclusions** in the repository settings to skip paths such as `locales/**` in Hot files, churn checks and agent scan selection. Open a Hot files row to exclude that file or its parent folder. The built-in credential check still scans committed files. Mark a verified test value as a false positive from the Health finding or from **Dismiss** in the Inbox item. Restore the warning from **False positives** in Health or from the dismissed Inbox item.

## Notifications

VibeGuard checks for ready PRs, failed builds, change requests, comments, high-severity Bugbot notes, and new review requests while it runs. **Settings → Notifications** controls what appears and how often the app checks. The Dock badge counts PRs ready to merge. [Notification details](PHASE9.md)

## Imported requirements

Open **Inbox → Add material** and select a repository. Paste Jira keys or links from the connected Jira site, source text, or both. **Save and analyze** checks the material against the checkout and available pull requests. Saved imports keep source versions, findings, and your decisions. Use **Refresh and analyze** to see later Jira changes. In demo mode, try `DEMO-101 DEMO-102`.

From a finding you can create an Inbox task, link an existing one, propose a Memory note, or record a decision. Use **Link requirements** in the import or PR to select the criteria to assess for that PR. When selected criteria change, reassess to see the current results.

On macOS, use **Settings → Agent → Send to VibeGuard from Cursor** to copy the local MCP configuration. Add it in Cursor and ask the agent to add a task or analyze requirements for the open workspace. Set up the local clone in VibeGuard and turn off demo mode first. The tool starts VibeGuard if needed and returns a link to the saved task or import.
