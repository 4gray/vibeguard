# Roadmap

Phases 1–7 are done (see the briefs in this folder). This file lists what comes next, in the agreed order, so nothing gets lost. Sizes: **S** is a day or less, **M** a few days, **L** a week or more.

Status: ✅ done · 🔨 in progress · ⏳ next · 💡 idea, not scheduled

## Phase 8: self-check before the live test (✅, [brief](PHASE8.md))
| | Item | Size | Why |
|---|---|---|---|
| ✅ | **Self-check screen.** One button runs the live checks from phases 2–7 (Bitbucket, Cursor, Jira and Confluence, clone and worktree, rules). Writes a Markdown report with no tokens, emails or code, including where live API responses differ from what the mapping expects. | S–M | Nothing has run against the real services yet. The report says what to fix without a long debugging session on the work Mac. |

## Phase 9: quick wins (✅, [brief](PHASE9.md))
| | Item | Size | Why |
|---|---|---|---|
| ✅ | **Background watcher and notifications:** "PR is Ready", "pipeline failed", "new comment or changes requested", "Bugbot found a high". Dock badge. A menu bar item is still open. | S–M | Today the only notification is for a finished assessment, and the list refreshes only while the window has focus. |
| ✅ | **"Fix" on a Bugbot note or a reviewer comment** starts the existing change flow with the note in the prompt. Also "Fix all blocking". | S | The notes are plain text now, even though the change flow can already fix them. |
| ✅ | **Commit (and push) after Apply,** with a message that links the note or follow-up. | S | Apply writes the patch into the clone and stops there. |
| ✅ | **⌘K palette:** PRs, tickets, branches, screens and actions. | S | Faster than the rails once there are many repos. |
| 💡 | **Small leftovers:** "Do now" on a merged PR (branch from the destination), a Cursor deeplink instead of the clipboard handoff if Cursor supports one, and refreshing PRODUCT.md. | S | Listed as "not in phase" in the earlier briefs. |

## Phase 10: write access to Bitbucket (⏳)
| | Item | Size | Why |
|---|---|---|---|
| ⏳ | **Merge from the app when every gate is green:** merge strategy, close the source branch, confirm first. Needs the `write:pullrequest` scope. | M | The product is about trusting "Ready" enough to merge on it, yet merging still happens in the browser. |
| 💡 | **Reviewer mode:** for PRs waiting for my review, a pass through the files in order of risk, a check against the ticket's criteria, and draft comments that I post myself. | M | "Waiting for my review" is only a filter today, and the PR screen is built for the author. |

## Game changers (💡)
| | Item | Size | Why |
|---|---|---|---|
| 💡 | **Autopilot "Get it to Ready".** Collects every blocker (Bugbot, a failed step, a broken rule, a reviewer comment), fixes each one in the worktree, and asks me to approve the diff. Then it commits, pushes, answers "fixed" in the thread, resolves it and waits for the pipeline. | L | Closes the loop: no tabs, no copying between tools. Builds on phases 9 and 10. |
| 💡 | **Pre-flight before the PR.** Runs the same gates, rules, criteria and risk on a local branch or a GitButler stack before a PR exists. Then it splits the work into a stack by `plans/*.md`, writes the descriptions and opens the PRs. | L | Matches the plan → Cursor → stack workflow, and Bugbot finds less after the fact. |
| 💡 | **VibeGuard in Bitbucket Pipelines.** A headless mode with the same `.agents/harness.yaml` and rules that posts its report as a PR comment. | M–L | Turns a personal tool into a team one without installing the app on 100 machines. |

## macOS automatic updates

Publishing a stable GitHub Release should let an installed VibeGuard download the correct build and offer to restart when the user is ready. The first release containing the updater requires a one-time DMG install for existing users. Phases [2](PHASE2.md) and [3](PHASE3.md) deferred this while the repository was private. The repository is now public.

Electron 45's built-in updater reads the public GitHub Releases feed through `update.electronjs.org` and downloads full ZIPs. VibeGuard checks at startup and every four hours and lets the user choose when to restart. The [release instructions](RELEASING.md#publishing-automatic-updates) cover the four assets and production feed checks. Confirm the first production version transition when the second update-enabled release ships.

## Owner to-dos
- Set the Apple signing secrets ([RELEASING.md](RELEASING.md)).
- Run the self-check on the work Mac and send the report.
