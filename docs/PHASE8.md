# Phase 8: self-check before the live test

Nothing has run against the real Bitbucket, Cursor, Jira or Confluence yet. **Settings → Self-check** runs the live checks from the earlier briefs with one button and writes a report to send back. The report says what to fix without a long debugging session on the work Mac.

![Self-check](screenshots/self-check.png)

## What it checks
| Group | Rows |
|---|---|
| App | version, demo or real mode, safeStorage, whether Cursor.app is installed |
| Bitbucket | sign-in; per repository (first five): my open PRs, PRs waiting for my review and merged PRs (30 days), one PR in full (PR, diffstat, comments, activity), Bugbot comments over up to five PRs, pipelines with steps and one step log, merge checks, history for metrics; then **response shapes** |
| Clones and rules | the clone is a git root, `origin` points at the same workspace/slug, `git ls-remote origin` works without a prompt, the PR worktree can be created, rules and `.agents/harness.yaml` |
| Cursor | the key (and when a sign-in key expires), account and catalog, **whether every model the repos use is in the catalog** (with close matches), and an optional one-line agent run |
| Jira and Confluence | sign-in, the ticket of the first PR with a key (criteria, epic), company and team rule pages with their average length |

Each row is **Fine**, **Look**, **Failed** or **Skipped**, with what was found and, when something is off, what to do. A failing step never stops the rest.

## Response shapes
The self-check talks to Bitbucket through a client of its own that records every response. Each response is compared with what the mapping reads (`providers/bitbucket/raw.ts`, specs in `shared/domain/shapes.ts`):
- **missing:** a field the mapping reads was absent, with the count of items out of all items seen;
- **unknown value:** an enum value the mapping does not know, such as a new pipeline state.

The calls are listed by endpoint and HTTP status. That is how a `403` on `branch-restrictions` shows up: without repo admin, required approvals quietly count as 0, and the merge row says so.

## Things it catches that would otherwise only show as wrong numbers
- Bugbot posting under another name: no comments by the configured author, but bot-like authors are present. The row names them.
- Bugbot notes whose severity the parser cannot read.
- A review or chat model id that is not in the Cursor catalog (for example, the default `grok-4.20`).
- How the SDK streams assistant text (`deltas`, `cumulative` or `single`) and whether Cursor reports the cost of a run. These were open questions in [phase 2](PHASE2.md).
- A clone whose `origin` is another repository, or that needs a password to fetch.

## Cost and safety
- Only reads. The one thing it writes is the PR worktree under `~/.vibeguard/wt`, which the app creates anyway.
- The agent run is off by default. When it is ticked, the review model answers one fixed line in an empty temp folder, with only the `read` tool. That costs about a cent.
- The report is always in English and holds no tokens, emails, code, PR titles or comment text. It has repo slugs, counts, field names, model ids and HTTP statuses. Error messages pass through a redactor for emails, tokens and URL credentials.
- The last report is kept, separately for demo and real mode. A failed count shows next to **Self-check** in the settings rail.

## Live check on the work Mac
1. Turn demo mode off, connect Bitbucket, Cursor and Atlassian, and add the repos with their clones.
2. Settings → Self-check → tick *Include one tiny Cursor run* → **Run checks**.
3. **Copy report** and paste it into the project thread.

## Code
- `src/main/selfCheck.ts`: the runner (`SelfCheck`) and `recordingFetch`.
- `src/shared/domain/shapes.ts`: shape specs and the comparison.
- `src/shared/domain/selfCheck.ts`: stream kind, similar models, bot authors, redaction, remote slug.
- `src/renderer/src/screens/SelfCheck.tsx` and `lib/selfCheckReport.ts`: the screen and the Markdown report.
- The API adds `runSelfCheck`, `lastSelfCheck`, `selfCheckRunning`, `saveSelfCheckReport` and `copyText`. Each row arrives as a `self-check` event as it finishes.
