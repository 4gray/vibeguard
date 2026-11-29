import { describe, expect, it } from 'vitest'
import type { Assessment, MergeChecks, Pipeline, PrComment, PullRequest, Reviewer } from '../types'
import { computeReadiness, type ReadinessInput } from './readiness'
import { parseSeverity, parseTitle, extractBugbotNotes } from './bugbot'

const head = 'abc123'
const pr = (reviewers: Reviewer[] = []): PullRequest => ({
  key: 'acme/api#1', workspace: 'acme', repo: 'api', id: 1, title: 't', description: '', state: 'OPEN', draft: false,
  author: { id: 'me', displayName: 'Me' }, sourceBranch: 'f', destinationBranch: 'main', headCommit: head,
  createdOn: '', updatedOn: '', url: '', reviewers, commentCount: 0
})
const approved = (id: string): Reviewer => ({ user: { id, displayName: id }, state: 'approved' })
const pipeline = (status: Pipeline['status'], commit = head): Pipeline => ({
  id: 'p', buildNumber: 1, status, commit, createdOn: '',
  steps: status === 'failed' ? [{ id: '{s1}', name: 'install', status: 'passed' }, { id: '{s2}', name: 'test', status: 'failed' }] : []
})
const bot = { id: 'b', displayName: 'Cursor Bugbot', nickname: 'cursor-bugbot' }
const bugbot = (severity: string, extra: Partial<PrComment> = {}): PrComment => ({
  id: Math.random(), author: bot, body: `### Bug: thing\n\n<!-- **${severity} Severity** -->`, createdOn: '', resolved: false, deleted: false, ...extra
})
const clean: PrComment = { id: 0, author: bot, body: 'Bugbot reviewed your changes and found no bugs!', createdOn: '', resolved: false, deleted: false }
const assessment = (verdicts: ('pass' | 'warn' | 'fail')[], commit = head): Assessment => ({
  prKey: 'acme/api#1', commit, model: 'm', createdOn: '', summary: '',
  rules: verdicts.map((v, i) => ({ title: `r${i}`, verdict: v, source: 's', level: 'repo' })),
  acceptance: [], riskFactors: [], context: [], tokens: 0, costUsd: 0
})
const merge = (hasConflicts = false): MergeChecks => ({ requiredApprovals: 2, hasConflicts, conflictedFiles: hasConflicts ? ['package.json'] : [] })

function input(over: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    pr: pr([approved('a'), approved('b')]),
    pipeline: pipeline('passed'),
    comments: [clean],
    mergeChecks: merge(),
    assessment: assessment(['pass']),
    bugbotAuthor: 'cursor-bugbot',
    bugbotBlocking: ['high', 'medium'],
    ...over
  }
}

describe('computeReadiness', () => {
  it('is ready when all five gates pass, in fixed order', () => {
    const r = computeReadiness(input())
    expect(r.ready).toBe(true)
    expect(r.summary).toEqual({ kind: 'ready' })
    expect(r.gates.map((g) => g.id)).toEqual(['pipeline', 'review', 'bugbot', 'rules', 'merge'])
    expect(r.gates.every((g) => g.state === 'pass')).toBe(true)
  })

  it('counts only failing gates as blockers (mockup PR #413)', () => {
    const r = computeReadiness(
      input({
        pr: pr([approved('a'), { user: { id: 'd', displayName: 'd' }, state: 'none' }]),
        pipeline: pipeline('failed'),
        comments: [bugbot('High'), bugbot('Low')],
        assessment: assessment(['fail', 'warn', 'pass'])
      })
    )
    expect(r.gates.map((g) => g.state)).toEqual(['fail', 'pending', 'fail', 'fail', 'pass'])
    expect(r.blockers).toBe(3)
    expect(r.summary).toEqual({ kind: 'blockers', count: 3 })
    expect(r.gates[0]?.detail).toMatchObject({ failedStep: 'test' })
  })

  it('names the single failing gate', () => {
    const r = computeReadiness(input({ mergeChecks: merge(true) }))
    expect(r.summary).toEqual({ kind: 'gate', gate: 'merge', state: 'fail' })
  })

  it('reports the first pending gate when nothing fails', () => {
    const r = computeReadiness(input({ pipeline: pipeline('running'), assessment: null }))
    expect(r.blockers).toBe(0)
    expect(r.ready).toBe(false)
    expect(r.summary).toEqual({ kind: 'gate', gate: 'pipeline', state: 'pending' })
  })

  it('treats a pipeline for an older commit as pending', () => {
    expect(computeReadiness(input({ pipeline: pipeline('passed', 'old') })).gates[0]?.state).toBe('pending')
    expect(computeReadiness(input({ pipeline: null })).gates[0]?.state).toBe('pending')
  })

  it('fails review on requested changes even with enough approvals', () => {
    const r = computeReadiness(input({ pr: pr([approved('a'), approved('b'), { user: { id: 'c', displayName: 'c' }, state: 'changes_requested' }]) }))
    expect(r.gates[1]?.state).toBe('fail')
    expect(r.summary).toEqual({ kind: 'gate', gate: 'review', state: 'fail' })
  })

  it('blocks only on configured Bugbot severities and only while open', () => {
    expect(computeReadiness(input({ comments: [bugbot('Low')] })).gates[2]?.state).toBe('pass')
    expect(computeReadiness(input({ comments: [bugbot('Medium')] })).gates[2]?.state).toBe('fail')
    expect(computeReadiness(input({ comments: [bugbot('Medium')], bugbotBlocking: ['high'] })).gates[2]?.state).toBe('pass')
    expect(computeReadiness(input({ comments: [bugbot('High', { resolved: true })] })).gates[2]?.state).toBe('pass')
    expect(computeReadiness(input({ comments: [] })).gates[2]?.state).toBe('pending')
  })

  it('ignores Bugbot look-alikes from other authors', () => {
    const human: PrComment = { ...bugbot('High'), author: { id: 'h', displayName: 'Human', nickname: 'human' } }
    expect(computeReadiness(input({ comments: [clean, human] })).gates[2]?.state).toBe('pass')
  })

  it('maps rule verdicts: fail blocks, warn does not, no or stale assessment waits', () => {
    expect(computeReadiness(input({ assessment: assessment(['warn']) })).gates[3]?.state).toBe('warn')
    expect(computeReadiness(input({ assessment: assessment(['warn']) })).ready).toBe(true)
    expect(computeReadiness(input({ assessment: assessment(['fail']) })).gates[3]?.state).toBe('fail')
    expect(computeReadiness(input({ assessment: assessment(['fail'], 'old') })).gates[3]?.state).toBe('pending')
    expect(computeReadiness(input({ assessment: null })).gates[3]?.state).toBe('pending')
  })
})

describe('bugbot parsing', () => {
  it('reads severity in the formats Bugbot uses', () => {
    expect(parseSeverity('<!-- **High Severity** -->')).toBe('high')
    expect(parseSeverity('Severity: medium')).toBe('medium')
    expect(parseSeverity('**Severity:** Critical')).toBe('critical')
    expect(parseSeverity('found no bugs')).toBeNull()
  })

  it('takes the title from the Bug heading', () => {
    expect(parseTitle('### Bug: Lock released **early**\n\n<!-- x -->')).toBe('Lock released early')
    expect(parseTitle('<!-- c -->\nPlain first line')).toBe('Plain first line')
  })

  it('skips replies, deleted and summary comments', () => {
    const notes = extractBugbotNotes(
      [clean, bugbot('High'), bugbot('Low', { parentId: 1 }), bugbot('Medium', { deleted: true })],
      'cursor-bugbot'
    )
    expect(notes.map((n) => n.severity)).toEqual(['high'])
  })
})
