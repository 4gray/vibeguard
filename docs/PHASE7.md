# Phase 7: repo metrics, a PR's path, and repo health

A repo page now has three tabs: **Pull requests · Health · Metrics**. A PR has a third tab, **Path**, next to Overview and Files changed. The metrics cost no tokens. A health scan by the agent only runs when you click it, and it has a token ceiling.

## Metrics (0 tokens)
- **Source:** Bitbucket only. That means merged and declined PRs with their activity feed (`/pullrequests/{id}/activity`), diffstats, and pipelines with their steps. The rest comes from VibeGuard's own assessments in the local store.
- **Cache:** history is cached per repo under `metrics:<repoId>`. The first look reads the chosen period twice over: 12 weeks of history plus the 12 weeks before them for comparison. Later looks read only what is new. Merged PRs never change, so each one is read once. A sync reads at most 300 PRs and fetches the steps of failed runs plus 30 passed ones. Data older than 52 weeks is dropped.
- **Header:** five KPIs compared with the previous period:
  - time from open to merge;
  - time to first review;
  - merges per week;
  - median PR size;
  - share of commits whose first pipeline run passed.
  
  A KPI that got worse is shown in the warning colour.
- **Timetable:** the last 12 merged PRs, each split into three stages:
  1. waiting for the first review (by a person, not Bugbot);
  2. review and fixes;
  3. from the last approval to the merge.
  
  Under it, one line says where most of the time went, and whether PRs over 400 lines wait longer.
- **Charts:**
  - merges per week;
  - a PR size histogram, with buckets over 400 lines in the warning colour;
  - first-try pipeline rate per week, with a marker on the week a step started failing after at least two green weeks.
- **Tables:**
  - flaky steps, meaning a step that failed and then passed on a rerun of the same commit;
  - the rules flagged most often in assessments;
  - reviewers, people before bots.
- **Scope:** *My PRs* or *Whole team*; 4, 12 or 26 weeks.

## A PR's path
- **Stops on one line:**
  - opened;
  - pipeline failed or passed;
  - review;
  - changes requested;
  - fixes (pushes after the first review, folded into one stop);
  - approval;
  - merged, declined, or now.
  
  Repeated identical failures fold into one stop with a count.
- **Comparison:** four numbers against the repo medians from the metrics cache (last 12 weeks):
  - how long the PR has been open;
  - size percentile;
  - review rounds;
  - pipeline runs.
- **Time split:** this PR's split next to the repo's median split.
- **Agent cost:** what the agent cost on this PR, from a new per-PR ledger (`spend:<prKey>`) that summaries, assessments, chat and changes now write to.

## Health, layer 1: free checks
They run when the tab opens (cached for 30 minutes) or on **Check again**.

| Check | Source | Finding |
|---|---|---|
| Lines that look like a credential (AWS, private key, GitHub, Slack, Atlassian, quoted key/password) | `git grep` on HEAD | P0 security |
| Env files tracked in git (not `.example`/`.sample`/`.template`) | `git ls-files` | P1 security |
| Hot files: commits in 90 days × lines, no test with the file's name | `git log`, file sizes | P2 tests, top 3 |
| Folders that changed 6+ times with no rule glob over them | `git log`, repo rules | P3 docs |
| TODO / FIXME / HACK older than 180 days, in hot files only | `git grep`, `git blame -L` | P3 quick win |
| Pipeline steps where a rerun on the same commit passed (2+ times) | metrics cache | P1 tests |
| A file Bugbot flagged in 3+ merged PRs | metrics cache | P2 bugfix |
| Open bugs in the repo's Jira project, and how many are Highest | `/rest/api/3/search/approximate-count` | shown, no finding |

- **Without a clone:** without a local clone, the git checks show as skipped. Without Jira, the Jira row is skipped too.
- **Wording:** finding text follows the UI language.

## Health, layer 2: the agent scan
- **Read-only:**
  - The agent gets read, grep and glob only, in the repo's clone, with no repo settings loaded.
  - The instructions travel inside the message: no `systemPrompt`.
  - It gets:
    - the files to read;
    - the repo's rule titles;
    - what is already known (free findings and earlier scans), so it does not repeat them.
  - It answers with JSON: findings plus up to 4 `deeper` suggestions.
- **Quick scan:** reads up to 24 hot files. The lenses are bugs, security and quick wins. Improvements can be added with a checkbox; they cost more.
- **Check changes:** after a scan, this action reads only the files that changed in main since that scan's commit (`git diff --name-only`). Findings on files it did not read are kept.
- **Ceiling:**
  - Every scan stops at 250k tokens. The same agent is then asked for the findings it has so far, and the scan line says it was stopped.
  - A scan does not start when the daily budget is spent.
  - Its usage counts toward the daily budget.
- **Forecast:** comes from the median tokens per file of earlier scans, or 20k + 7k per file before the first one.
- **Where to dig next:**
  - These are the agent's narrower scans, at most 4 open at a time, each tied to something it saw.
  - **Check** runs one. Its findings are added, and a scan by a later quick or changes run does not replace them.
  - A suggested scan does not suggest more (depth ≤ 2).
  - **Not needed** hides one for good.
- **Never automatic:** a scan never starts by itself.

## Inbox
- **Automatic:** findings at P0–P1 with medium or high confidence go to the Inbox by themselves. Their origin is `health`.
- **By hand:** the rest have a **To Inbox** button. **Send P0–P1 to Inbox** sends the urgent ones that are not there yet.
- **Dedupe:** the Inbox dedupe key is shared, so an item that is already there, or was dismissed there, does not come back.
- **Status:** each row shows where its follow-up is now (in Inbox, queued, done, dismissed…).

## Demo
- **History:** the demo has 30 weeks of seeded history.
  - payments-api has about 7 merges a week; web-checkout and shared-ui have fewer.
  - Reviews got slower over the last 8 weeks, and big PRs wait longer.
  - `test:integration` in payments-api started failing 5 weeks ago, and a rerun on the same commit fixes it.
- **Git facts:** the fixtures are not clones, so payments-api's git facts are canned. They include:
  - a tracked `deploy/staging.env`;
  - `src/payouts/batch.ts` without a test;
  - `scripts/payouts/` with no rule glob;
  - two old TODOs.
- **Demo agent:** answers a quick scan with six findings and three suggestions. Two of the suggestions have canned focused results.
- **Read-only fixtures:** demo fixtures are never written to.

## Live check on the work Mac
1. **Metrics:** open Metrics on a busy repo. The first sync takes a minute and the second one is instant. Spot-check one PR's stages against Bitbucket.
2. **Path tab:** open the Path tab of an open PR. The stops match the PR's activity.
3. **Health:** open Health. Every row of *What was checked* has a sensible count or a reason it was skipped.
4. **Quick scan:**
   - Check the forecast against the real token count.
   - The findings point at real lines.
   - P0–P1 items land in the Inbox.
5. **Check changes:** after a few merges to main, *Check changes* reads only the changed files.

## Screens
![Health](screenshots/health.png)
![Metrics](screenshots/metrics.png)
![A PR's path](screenshots/pr-path.png)
