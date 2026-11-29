import type { DiffFile, DiffStat, Pipeline, PipelineStatus, PipelineStep, PrActivity, PrComment, PullRequest, Reviewer, UserRef } from '@shared/types'
import type {
  RawActivity,
  RawBranchRestriction,
  RawComment,
  RawDiffStat,
  RawParticipant,
  RawPipeline,
  RawPipelineState,
  RawPipelineStep,
  RawPullRequest,
  RawUser
} from './raw'

export function mapUser(u: RawUser): UserRef {
  return { id: u.uuid, displayName: u.display_name, ...(u.nickname ? { nickname: u.nickname } : {}) }
}

export function mapPullRequest(raw: RawPullRequest, workspace: string, repo: string): PullRequest {
  const reviewers: Reviewer[] = (raw.participants ?? [])
    .filter((p) => p.role === 'REVIEWER' || p.approved || p.state === 'changes_requested')
    .map((p: RawParticipant) => ({
      user: mapUser(p.user),
      state: p.state === 'changes_requested' ? 'changes_requested' : p.approved || p.state === 'approved' ? 'approved' : 'none'
    }))
  return {
    key: `${workspace}/${repo}#${raw.id}`,
    workspace,
    repo,
    id: raw.id,
    title: raw.title,
    description: raw.description ?? '',
    state: raw.state === 'SUPERSEDED' ? 'DECLINED' : raw.state,
    draft: raw.draft ?? false,
    author: mapUser(raw.author),
    sourceBranch: raw.source.branch.name,
    destinationBranch: raw.destination.branch.name,
    headCommit: raw.source.commit.hash,
    createdOn: raw.created_on,
    updatedOn: raw.updated_on,
    url: raw.links.html.href,
    reviewers,
    commentCount: raw.comment_count ?? 0
  }
}

const CONFLICT_STATUSES = new Set(['merge conflict', 'local deleted', 'remote deleted'])

export function mapDiffStat(values: readonly RawDiffStat[]): DiffStat {
  const files: DiffFile[] = values.map((d) => ({
    path: d.new?.path ?? d.old?.path ?? '',
    status: CONFLICT_STATUSES.has(d.status) ? 'conflict' : (d.status as DiffFile['status']),
    linesAdded: d.lines_added,
    linesRemoved: d.lines_removed
  }))
  return {
    files,
    linesAdded: files.reduce((s, f) => s + f.linesAdded, 0),
    linesRemoved: files.reduce((s, f) => s + f.linesRemoved, 0)
  }
}

export function mapComment(c: RawComment): PrComment {
  const line = c.inline?.to ?? c.inline?.from ?? undefined
  return {
    id: c.id,
    author: mapUser(c.user),
    body: c.content.raw,
    createdOn: c.created_on,
    ...(c.parent ? { parentId: c.parent.id } : {}),
    resolved: Boolean(c.resolution),
    deleted: c.deleted ?? false,
    ...(c.inline ? { inline: { path: c.inline.path, ...(line != null ? { line } : {}) } } : {})
  }
}

export function mapPipelineStatus(s: RawPipelineState): PipelineStatus {
  switch (s.name) {
    case 'PENDING':
    case 'READY':
      return 'pending'
    case 'IN_PROGRESS':
    case 'PAUSED':
      return 'running'
    case 'HALTED':
      return 'stopped'
    case 'COMPLETED':
      switch (s.result?.name) {
        case 'SUCCESSFUL':
          return 'passed'
        case 'STOPPED':
        case 'EXPIRED':
        case 'NOT_RUN':
        case 'SKIPPED':
          return 'stopped'
        default:
          return 'failed'
      }
    case 'NOT_RUN':
      return 'stopped'
    default:
      return 'pending'
  }
}

/** `web`: the repo on bitbucket.org, e.g. https://bitbucket.org/acme/payments-api */
export function mapPipeline(p: RawPipeline, web?: string): Pipeline {
  return {
    id: p.uuid,
    buildNumber: p.build_number,
    status: mapPipelineStatus(p.state),
    commit: p.target.commit?.hash ?? '',
    ...(p.duration_in_seconds != null ? { durationSec: p.duration_in_seconds } : {}),
    createdOn: p.created_on,
    ...(p.completed_on ? { completedOn: p.completed_on } : {}),
    ...(web ? { url: `${web}/pipelines/results/${p.build_number}` } : {}),
    ...(p.target.ref_name ? { branch: p.target.ref_name } : {}),
    steps: []
  }
}

const UNKNOWN: UserRef = { id: '', displayName: '' }

/** null for entries VibeGuard does not count (e.g. an update without a date). */
export function mapActivity(a: RawActivity): PrActivity | null {
  if (a.approval) return { kind: 'approval', at: a.approval.date, user: mapUser(a.approval.user) }
  if (a.changes_requested) return { kind: 'changes-requested', at: a.changes_requested.date, user: mapUser(a.changes_requested.user) }
  if (a.comment) {
    const comment = mapComment(a.comment)
    return { kind: 'comment', at: comment.createdOn, user: comment.author, comment }
  }
  if (a.update?.date) {
    const state = a.update.state === 'SUPERSEDED' ? 'DECLINED' : (a.update.state ?? 'OPEN')
    const commit = a.update.source?.commit?.hash
    return { kind: 'update', at: a.update.date, user: a.update.author ? mapUser(a.update.author) : UNKNOWN, state, ...(commit ? { commit } : {}) }
  }
  return null
}

export function mapStep(s: RawPipelineStep): PipelineStep {
  return {
    id: s.uuid,
    name: s.name,
    status: mapPipelineStatus(s.state),
    ...(s.duration_in_seconds != null ? { durationSec: s.duration_in_seconds } : {}),
    ...(s.started_on ? { startedOn: s.started_on } : {}),
    ...(s.completed_on ? { completedOn: s.completed_on } : {})
  }
}

/** Highest required approval count among restrictions matching the destination branch. */
export function requiredApprovals(restrictions: readonly RawBranchRestriction[], branch: string): number {
  let required = 0
  for (const r of restrictions) {
    if (r.kind !== 'require_approvals_to_merge' && r.kind !== 'require_default_reviewer_approvals_to_merge') continue
    const matches =
      r.branch_match_kind === 'branching_model'
        ? r.branch_type === 'development' || r.branch_type === 'production'
        : branchPattern(r.pattern ?? '*').test(branch)
    if (matches) required = Math.max(required, r.value ?? 0)
  }
  return required
}

/** Picks the lines that explain a failure from a step log: assertion lines and their neighbours. */
export function extractFailureExcerpt(log: string, maxLines = 4): string | undefined {
  const lines = log
    .split('\n')
    // strip ANSI colour codes from CI logs
    // eslint-disable-next-line no-control-regex
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').trimEnd())
    .filter((l) => l.trim())
  const idx = lines.findIndex((l) => /(✕|×|FAIL\b|AssertionError|Error:|expected\b)/i.test(l))
  if (idx < 0) return undefined
  const out: string[] = []
  for (const l of lines.slice(idx)) {
    // stack frames and the runner's totals are noise
    if (out.length >= maxLines || /^\s*at\s/.test(l) || /^\s*(Test Files|Tests)\s/.test(l)) break
    out.push(l.trim().replace(/^(✕|×|FAIL)\s*/, ''))
  }
  return out.join('\n')
}

/** Bitbucket branch patterns: `*` matches any characters, slashes included. */
function branchPattern(pattern: string): RegExp {
  return new RegExp('^' + pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$')
}
