// Pure builders from provider data to the view models the renderer shows.
import type { PrRow } from '@shared/ipc'
import type { Assessment, DiffStat, MergeChecks, Pipeline, PrComment, PullRequest, RepoSettings, Stack } from '@shared/types'
import { prRepoId } from '@shared/domain/repoIdentity'
import { computeReadiness } from '@shared/domain/readiness'
import { computeRisk } from '@shared/domain/risk'
import { countBySeverity, extractBugbotNotes } from '@shared/domain/bugbot'
import { findJiraKey } from '@shared/domain/jira'
import { countStackedAbove } from '@shared/domain/stack'

export interface PrSnapshot {
  pr: PullRequest
  diff: DiffStat
  comments: PrComment[]
  pipeline: Pipeline | null
  mergeChecks: MergeChecks
  githubUnavailable?: { files: boolean; comments: boolean }
}

export function shortLabel(branch: string): string {
  const last = branch.split('/').pop() ?? branch
  return last.replace(/^\d+[-_]/, '')
}

export function buildRow(
  snap: PrSnapshot,
  settings: RepoSettings,
  stack: Stack | undefined,
  assessment: Assessment | null
): PrRow {
  const { pr } = snap
  const readiness = computeReadiness({
    pr,
    pipeline: snap.pipeline,
    comments: snap.comments,
    mergeChecks: snap.mergeChecks,
    assessment,
    bugbotAuthor: settings.bugbotAuthor,
    bugbotBlocking: settings.bugbotBlocking
  })
  const notes = extractBugbotNotes(snap.comments, settings.bugbotAuthor)
  const risk = computeRisk({
    diff: snap.diff,
    stackedAbove: stack ? countStackedAbove(pr.key, stack) : 0,
    bugbot: notes,
    criticalPaths: settings.criticalPaths,
    migrationGlobs: settings.migrationGlobs,
    agentFactors: assessment && assessment.commit === pr.headCommit ? assessment.riskFactors : []
  })
  const review = readiness.gates[1]?.detail
  const pipe = readiness.gates[0]?.detail
  let stackPos: PrRow['stackPos'] = 'single'
  if (stack && stack.prKeys.length > 1) {
    const i = stack.prKeys.indexOf(pr.key)
    stackPos = i === 0 ? 'first' : i === stack.prKeys.length - 1 ? 'last' : 'middle'
  }
  return {
    key: pr.key,
    repoId: prRepoId(pr),
    repo: pr.repo,
    id: pr.id,
    title: pr.title,
    sourceBranch: pr.sourceBranch,
    destinationBranch: pr.destinationBranch,
    shortLabel: shortLabel(pr.sourceBranch),
    state: pr.state,
    draft: pr.draft,
    updatedOn: pr.updatedOn,
    readiness,
    risk,
    pipeline:
      pipe?.gate === 'pipeline'
        ? { status: pipe.status, ...(pipe.failedStep ? { failedStep: pipe.failedStep } : {}) }
        : { status: 'none' },
    review:
      review?.gate === 'review'
        ? { approved: review.approved, required: review.required, changesRequested: review.changesRequested }
        : { approved: 0, required: 0, changesRequested: false },
    bugbot: countBySeverity(notes),
    comments: pr.commentCount,
    jiraKey: findJiraKey(settings.jiraKeyPattern, pr.sourceBranch, pr.title, pr.description),
    assessed: assessment !== null,
    assessmentStale: assessment !== null && assessment.commit !== pr.headCommit,
    stackId: stack?.id ?? `stack:${pr.key}`,
    stackPos
  }
}

/** Needs action first (more blockers first), then waiting, then ready; newest first inside each band. */
export function compareByReadiness(a: PrRow, b: PrRow): number {
  const band = (r: PrRow) => (r.readiness.blockers > 0 ? 0 : r.readiness.ready ? 2 : 1)
  return (
    band(a) - band(b) ||
    b.readiness.blockers - a.readiness.blockers ||
    Date.parse(b.updatedOn) - Date.parse(a.updatedOn)
  )
}

export function compareByUpdated(a: PrRow, b: PrRow): number {
  return Date.parse(b.updatedOn) - Date.parse(a.updatedOn)
}

export function matchesQuery(row: PrRow, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/^#/, '')
  if (!q) return true
  return [row.title, row.sourceBranch, row.destinationBranch, row.jiraKey ?? '', String(row.id), row.repo].some((s) =>
    s.toLowerCase().includes(q)
  )
}
