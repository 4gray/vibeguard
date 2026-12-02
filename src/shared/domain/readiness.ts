import type {
  Assessment,
  Gate,
  GateId,
  MergeChecks,
  Pipeline,
  PrComment,
  PullRequest,
  Readiness,
  ReadinessSummary,
  Severity
} from '../types'
import { GATE_ORDER } from '../types'
import { countBySeverity, extractBugbotNotes, hasBugbotReviewed, worstSeverity } from './bugbot'

export interface ReadinessInput {
  pr: PullRequest
  pipeline: Pipeline | null
  comments: readonly PrComment[]
  mergeChecks: MergeChecks
  assessment: Assessment | null
  bugbotAuthor: string
  bugbotBlocking: readonly Severity[]
}

/**
 * Deterministic merge readiness. Five gates, always in the same order:
 * pipeline · review · Bugbot · repo rules · merge without conflicts.
 * Only "fail" counts as a blocker; "pending" means we are waiting for something; "warn" never blocks.
 */
export function computeReadiness(input: ReadinessInput): Readiness {
  const gates: Gate[] = [pipelineGate(input), reviewGate(input), bugbotGate(input), rulesGate(input), mergeGate(input)]
  const fails = gates.filter((g) => g.state === 'fail')
  const pending = gates.filter((g) => g.state === 'pending')

  let summary: ReadinessSummary
  if (fails.length > 1) summary = { kind: 'blockers', count: fails.length }
  else if (fails.length === 1) summary = { kind: 'gate', gate: (fails[0] as Gate).id, state: 'fail' }
  else if (pending.length > 0) summary = { kind: 'gate', gate: (pending[0] as Gate).id, state: 'pending' }
  else summary = { kind: 'ready' }

  return { ready: summary.kind === 'ready', blockers: fails.length, gates, summary }
}

function pipelineGate({ pr, pipeline }: ReadinessInput): Gate {
  if (!pipeline) return { id: 'pipeline', state: 'pending', detail: { gate: 'pipeline', status: 'none' } }
  const failedStep = pipeline.steps.find((s) => s.status === 'failed' || s.status === 'stopped')?.name
  const stale = pipeline.commit !== pr.headCommit
  let state: Gate['state']
  if (stale || pipeline.status === 'pending' || pipeline.status === 'running') state = 'pending'
  else if (pipeline.status === 'passed') state = 'pass'
  else state = 'fail'
  return {
    id: 'pipeline',
    state,
    detail: { gate: 'pipeline', status: stale ? 'pending' : pipeline.status, ...(failedStep ? { failedStep } : {}) }
  }
}

function reviewGate({ pr, mergeChecks }: ReadinessInput): Gate {
  const approved = pr.reviewers.filter((r) => r.state === 'approved').length
  const decision = mergeChecks.reviewDecision
  const changesRequested = decision === 'changes-requested' ||
    ((decision === undefined || decision === 'unknown') && pr.reviewers.some((r) => r.state === 'changes_requested'))
  const required = mergeChecks.requiredApprovals
  const state = changesRequested ? 'fail'
    : decision === 'unknown' || decision === 'required' ? 'pending'
    : decision === 'approved' || approved >= required ? 'pass' : 'pending'
  return { id: 'review', state, detail: { gate: 'review', approved, required, changesRequested, decision } }
}

function bugbotGate({ comments, bugbotAuthor, bugbotBlocking }: ReadinessInput): Gate {
  const reviewed = hasBugbotReviewed(comments, bugbotAuthor)
  const notes = extractBugbotNotes(comments, bugbotAuthor).filter((n) => n.open)
  const blocking = notes.filter((n) => n.severity && bugbotBlocking.includes(n.severity)).length
  const detail = {
    gate: 'bugbot' as const,
    reviewed,
    open: countBySeverity(notes),
    blocking,
    worst: worstSeverity(notes.map((n) => n.severity))
  }
  const state = !reviewed ? 'pending' : blocking > 0 ? 'fail' : 'pass'
  return { id: 'bugbot', state, detail }
}

function rulesGate({ pr, assessment }: ReadinessInput): Gate {
  if (!assessment) {
    return { id: 'rules', state: 'pending', detail: { gate: 'rules', assessed: false, stale: false, fail: 0, warn: 0 } }
  }
  const fail = assessment.rules.filter((r) => r.verdict === 'fail').length
  const warn = assessment.rules.filter((r) => r.verdict === 'warn').length
  const stale = assessment.commit !== pr.headCommit
  const state = stale ? 'pending' : fail > 0 ? 'fail' : warn > 0 ? 'warn' : 'pass'
  return { id: 'rules', state, detail: { gate: 'rules', assessed: true, stale, fail, warn } }
}

function mergeGate({ mergeChecks }: ReadinessInput): Gate {
  const { mergeState, hasConflicts } = mergeChecks
  const state = hasConflicts || mergeState === 'blocked' || mergeState === 'behind' ? 'fail'
    : mergeState === undefined || mergeState === 'clean' ? 'pass' : 'pending'
  return {
    id: 'merge',
    state,
    detail: { gate: 'merge', hasConflicts, files: mergeChecks.conflictedFiles, state: mergeState }
  }
}

export function gateById(r: Readiness, id: GateId): Gate {
  return r.gates.find((g) => g.id === id) ?? (r.gates[GATE_ORDER.indexOf(id)] as Gate)
}
