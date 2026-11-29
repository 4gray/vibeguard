import { describe, expect, it } from 'vitest'
import type { Assessment, PipelineRun, PrActivity, PrComment, PrFlow, PullRequest, UserRef } from '../types'
import { computeMetrics, firstTryRate, flakySteps, flowFrom, journeyFrom, median, stagesOf } from './metrics'

const H = 3_600_000
const NOW = Date.parse('2026-11-29T12:00:00Z')
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * H).toISOString()

const me: UserRef = { id: 'me', displayName: 'Me' }
const anna: UserRef = { id: 'anna', displayName: 'Anna K.' }
const dmitri: UserRef = { id: 'dmitri', displayName: 'Dmitri P.' }
const bot: UserRef = { id: 'bb', displayName: 'Cursor Bugbot', nickname: 'cursor-bugbot' }

const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  key: 'acme/api#1', workspace: 'acme', repo: 'api', id: 1, title: 'Refunds', description: '', state: 'MERGED', draft: false,
  author: me, sourceBranch: 'feat/x', destinationBranch: 'main', headCommit: 'c3', createdOn: at(100), updatedOn: at(1),
  url: '', reviewers: [], commentCount: 0, ...over
})
const comment = (user: UserRef, hoursAgo: number, body = 'looks fine', extra: Partial<PrComment> = {}): PrActivity => ({
  kind: 'comment', at: at(hoursAgo), user, comment: { id: hoursAgo, author: user, body, createdOn: at(hoursAgo), resolved: false, deleted: false, ...extra }
})
const approval = (user: UserRef, hoursAgo: number): PrActivity => ({ kind: 'approval', at: at(hoursAgo), user })
const update = (hoursAgo: number, commit: string, state: PullRequest['state'] = 'OPEN'): PrActivity => ({ kind: 'update', at: at(hoursAgo), user: me, state, commit })
const diff = (lines: number) => ({ files: [{ path: 'a.ts', status: 'modified' as const, linesAdded: lines, linesRemoved: 0 }], linesAdded: lines, linesRemoved: 0 })

describe('flowFrom', () => {
  const activity: PrActivity[] = [
    update(100, 'c1'),
    comment(bot, 99, '### Bug: Race\n\n**High Severity**', { inline: { path: 'src/a.ts', line: 3 } }),
    comment(anna, 90),
    update(80, 'c2'),
    update(79, 'c2'), // title edit: same head, not a push
    update(70, 'c3'),
    approval(dmitri, 60),
    approval(anna, 50),
    comment(me, 45, 'thanks'),
    update(40, 'c3', 'MERGED')
  ]
  const f = flowFrom(pr(), activity, diff(420), 'cursor-bugbot')

  it('takes the close from the MERGED update and the first review from a person, not Bugbot', () => {
    expect(f.closedOn).toBe(at(40))
    expect(f.firstReviewOn).toBe(at(90))
    expect(f.lastApprovalOn).toBe(at(50))
  })

  it('counts pushes after the first review and skips updates that kept the head', () => {
    expect(f.pushesAfterReview).toBe(2)
  })

  it('lists reviewers without the author and keeps Bugbot notes with their severity', () => {
    expect(f.reviewers.map((r) => [r.user.id, r.approved, r.bot])).toEqual([
      ['bb', false, true],
      ['anna', true, false],
      ['dmitri', true, false]
    ])
    expect(f.bugbot).toEqual([{ severity: 'high', title: 'Race', path: 'src/a.ts' }])
    expect(f.lines).toBe(420)
  })

  it('splits the time into waiting, review and to-merge', () => {
    expect(stagesOf(f, NOW)).toEqual([10, 40, 10])
  })

  it('falls back to updatedOn for a closed PR without a close in the feed, and runs to now while open', () => {
    expect(flowFrom(pr(), [], null, 'cursor-bugbot').closedOn).toBe(at(1))
    const open = flowFrom(pr({ state: 'OPEN' }), [comment(anna, 50)], null, 'cursor-bugbot')
    expect(open.closedOn).toBeUndefined()
    expect(stagesOf(open, NOW)).toEqual([50, 50, 0])
  })
})

const flow = (n: number, over: Partial<PrFlow> = {}): PrFlow => ({
  key: `acme/api#${n}`, id: n, title: `PR ${n}`, author: me, state: 'MERGED', branch: `b${n}`, destination: 'main',
  createdOn: at(30), closedOn: at(6), firstReviewOn: at(24), lastApprovalOn: at(12), lines: 100, files: 3, pushesAfterReview: 1,
  reviewers: [{ user: anna, firstOn: at(24), approved: true, bot: false }], bugbot: [], ...over
})
const run = (id: string, commit: string, status: PipelineRun['status'], hoursAgo: number, failed?: string): PipelineRun => ({
  id, build: Number(id.replace(/\D/g, '')) || 1, branch: 'b', commit, status, createdOn: at(hoursAgo),
  steps: [{ name: 'install', status: 'passed', durationSec: 40 }, { name: failed ?? 'test', status: failed ? 'failed' : 'passed', durationSec: 300 }]
})

describe('computeMetrics', () => {
  const flows = [
    flow(1),
    flow(2, { lines: 900, createdOn: at(80), firstReviewOn: at(40) }),
    flow(3, { author: anna, lines: 30 }),
    flow(4, { lines: 500, createdOn: at(60), firstReviewOn: at(30) }),
    flow(5, { lines: 600, createdOn: at(70), firstReviewOn: at(35) }),
    // previous period: faster
    flow(9, { createdOn: at(24 * 7 * 5 + 10), closedOn: at(24 * 7 * 5), firstReviewOn: at(24 * 7 * 5 + 8), lastApprovalOn: at(24 * 7 * 5 + 2) }),
    flow(10, { state: 'OPEN', closedOn: undefined })
  ]
  const runs = [run('p1', 'a', 'failed', 50, 'test:integration'), run('p2', 'a', 'passed', 49), run('p3', 'b', 'passed', 30), run('p4', 'c', 'failed', 20, 'lint')]
  const assessment = (n: number, verdicts: [string, 'pass' | 'warn' | 'fail'][]): Assessment => ({
    prKey: `acme/api#${n}`, commit: 'x', model: 'm', createdOn: at(1), summary: '', acceptance: [], riskFactors: [], context: [], tokens: 0, costUsd: 0,
    rules: verdicts.map(([title, verdict]) => ({ title, verdict, source: 's', level: 'repo' }))
  })
  const base = {
    repoId: 'acme/api', flows, runs, me, weeks: 4, now: NOW,
    assessments: [assessment(1, [['Money', 'fail'], ['Logs', 'pass']]), assessment(2, [['Money', 'warn']]), assessment(77, [['Other', 'fail']])]
  }

  it('counts the team or only my PRs', () => {
    expect(computeMetrics({ ...base, scope: 'team' }).merged).toBe(5)
    expect(computeMetrics({ ...base, scope: 'mine' }).merged).toBe(4)
  })

  it('gives medians, merges per week and marks what got worse than the period before', () => {
    const m = computeMetrics({ ...base, scope: 'team' })
    const k = Object.fromEntries(m.kpis.map((x) => [x.id, x]))
    expect(k.cycle?.value).toBe(54) // 24, 74, 24, 54, 64 → 54
    expect(k.cycle?.previous).toBe(10)
    expect(k.cycle?.worse).toBe(true)
    expect(k.merged?.value).toBe(1.3)
    expect(k.size?.value).toBe(500)
    expect(k.firstTry?.value).toBeCloseTo(1 / 3)
  })

  it('fills the timetable newest first and buckets sizes', () => {
    const m = computeMetrics({ ...base, scope: 'team' })
    expect(m.timetable).toHaveLength(5)
    expect(m.timetable[0]?.stages).toEqual([6, 12, 6])
    expect(m.sizes.map((s) => s.count)).toEqual([1, 1, 0, 2, 1])
  })

  it('says where the time went and that big PRs wait longer for a first review', () => {
    const m = computeMetrics({ ...base, scope: 'team' })
    expect(m.insight?.stage).toBe(0)
    expect(m.insight?.bigSlower).toBeNull() // only 3 big and 2 small: not enough small ones
    const more = [...flows, flow(11), flow(12)]
    expect(computeMetrics({ ...base, flows: more, scope: 'team' }).insight?.bigSlower).toBe(5.8)
  })

  it('reads flagged rules from the latest assessment of the period PRs only', () => {
    const m = computeMetrics({ ...base, scope: 'team' })
    expect(m.assessed).toBe(2)
    expect(m.rules).toEqual([{ title: 'Money', prs: 2, share: 1 }])
  })

  it('ranks reviewers, people before bots', () => {
    const m = computeMetrics({ ...base, scope: 'team' })
    expect(m.reviewers[0]).toEqual({ name: 'Anna K.', bot: false, reviews: 5, medianFirstHours: 36, approvals: 5 })
  })
})

describe('pipelines', () => {
  it('counts a commit once, by its first finished run', () => {
    expect(firstTryRate([run('1', 'a', 'failed', 3), run('2', 'a', 'passed', 2), run('3', 'b', 'passed', 1)])).toBe(0.5)
    expect(firstTryRate([])).toBeNull()
  })

  it('marks a failed step flaky when a rerun of the same commit passed', () => {
    const f = flakySteps([run('1', 'a', 'failed', 3, 'e2e'), run('2', 'a', 'passed', 2), run('3', 'b', 'failed', 1, 'lint')])
    expect(f.map((x) => [x.step, x.failed, x.rerunHelped])).toEqual([
      ['e2e', 1, 1],
      ['lint', 1, 0]
    ])
    expect(f[0]?.medianSec).toBeNull()
  })

  it('finds the week a step started to fail', () => {
    const runs = [run('1', 'a', 'failed', 24 * 7 + 5, 'test:integration'), run('2', 'b', 'failed', 3, 'test:integration')]
    const m = computeMetrics({ repoId: 'r', flows: [], runs, assessments: [], scope: 'team', me, weeks: 4, now: NOW })
    expect(m.onset?.step).toBe('test:integration')
    expect(m.weekly).toHaveLength(4)
  })
})

describe('journeyFrom', () => {
  it('folds pushes and repeated failures into one stop and compares with the repo', () => {
    const f = flowFrom(pr({ state: 'OPEN' }), [update(100, 'c1'), comment(anna, 80), update(70, 'c2'), update(69, 'c3'), approval(anna, 20)], diff(660), 'cursor-bugbot')
    const runs = [run('1', 'c1', 'failed', 99, 'test'), run('2', 'c1', 'failed', 98, 'test'), run('3', 'c3', 'passed', 60)]
    const history = [flow(5), flow(6, { lines: 900 }), flow(7, { lines: 50 })]
    const j = journeyFrom({ flow: f, activity: [update(100, 'c1'), comment(anna, 80), update(70, 'c2'), update(69, 'c3'), approval(anna, 20)], runs, history, spend: { assess: { runs: 2, tokens: 9000, usd: 0.02 } }, bugbotAuthor: 'cursor-bugbot', now: NOW })
    expect(j.stops.map((s) => [s.kind, s.count ?? 1])).toEqual([
      ['opened', 1],
      ['pipeline-failed', 2],
      ['review', 1],
      ['push', 2],
      ['pipeline-passed', 1],
      ['approval', 1],
      ['now', 1]
    ])
    expect(j.rounds).toBe(3)
    expect(j.failedRuns).toBe(2)
    expect(j.failedStep).toBe('test')
    expect(j.repo?.sizePercentile).toBeCloseTo(2 / 3)
    expect(j.repo?.openHours).toBe(24)
    expect(j.spend).toEqual([{ kind: 'assess', runs: 2, tokens: 9000, usd: 0.02 }])
  })
})

describe('median', () => {
  it('handles odd, even and empty lists', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(2.5)
    expect(median([])).toBeNull()
  })
})
