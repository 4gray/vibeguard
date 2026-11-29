// Demo history for the metrics: half a year of merged PRs with their activity, and the repo's
// pipeline runs. Seeded, so every launch shows the same numbers; times are relative to "now".
import type { DiffStat, Pipeline, PipelineStep, PrActivity, PrComment, PullRequest, UserRef } from '@shared/types'
import { WORKSPACE, ME, type DemoPr } from './data'

const H = 3_600_000
const DAY = 24 * H

const ANNA: UserRef = { id: '{demo-anna}', displayName: 'Anna K.', nickname: 'anna.k' }
const DMITRI: UserRef = { id: '{demo-dmitri}', displayName: 'Dmitri P.', nickname: 'dpetrov' }
const LENA: UserRef = { id: '{demo-lena}', displayName: 'Lena S.', nickname: 'lena.s' }
const BUGBOT: UserRef = { id: '{demo-bugbot}', displayName: 'Cursor Bugbot', nickname: 'cursor-bugbot' }

/** mulberry32: small, seeded, good enough for demo data */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hex(r: () => number, n = 12): string {
  let s = ''
  for (let i = 0; i < n; i++) s += Math.floor(r() * 16).toString(16)
  return s
}

const iso = (t: number) => new Date(t).toISOString()

interface RepoShape {
  slug: string
  /** merged PRs per week */
  perWeek: number
  firstId: number
  titles: string[]
  people: UserRef[]
  /** a step that turned flaky some weeks ago */
  flaky?: { step: string; sinceWeeks: number }
}

const SHAPES: RepoShape[] = [
  {
    slug: 'payments-api',
    perWeek: 7,
    firstId: 200,
    people: [ME, ANNA, DMITRI, LENA],
    flaky: { step: 'test:integration', sinceWeeks: 5 },
    titles: [
      'Ledger client retries',
      'Refund idempotency keys',
      'Money type everywhere',
      'Payout batch retries',
      'PSP webhook timeouts',
      'Statement export CSV',
      'Chargeback states',
      'Payout fees',
      'Pipeline cache',
      'Charge logger cleanup',
      'pg 16 upgrade',
      'Ledger currency rounding',
      'Settlement report',
      'Refund reasons',
      'Index on payment_id',
      'Outbox for refund events'
    ]
  },
  {
    slug: 'web-checkout',
    perWeek: 4,
    firstId: 600,
    people: [ME, LENA, ANNA],
    titles: ['Coupon field', 'Address autocomplete', 'Checkout A/B flag', 'Saved cards', 'Receipt page', 'Error states', 'Wallet buttons']
  },
  {
    slug: 'shared-ui',
    perWeek: 2,
    firstId: 20,
    people: [ME, LENA],
    titles: ['Button sizes', 'Dark theme tokens', 'Table density', 'Toast timing', 'Focus rings']
  }
]

const STEPS = ['install', 'lint and typecheck', 'test:unit', 'test:integration', 'build image']

export interface DemoFlowData {
  prs: { pr: PullRequest; diff: DiffStat; activity: PrActivity[] }[]
  pipelines: Pipeline[]
}

/** 30 weeks of merged PRs per demo repo, plus activity and pipelines for the PRs the dataset already has. */
export function buildDemoFlows(dataset: readonly DemoPr[], now = Date.now()): Record<string, DemoFlowData> {
  const out: Record<string, DemoFlowData> = {}
  for (const shape of SHAPES) {
    const r = rng(shape.firstId * 7919)
    const data: DemoFlowData = { prs: [], pipelines: [] }
    let id = shape.firstId
    let build = 1200 + shape.firstId
    const weeks = 30
    for (let w = weeks; w >= 1; w--) {
      const count = Math.max(1, Math.round(shape.perWeek * (0.7 + r() * 0.6)))
      for (let n = 0; n < count; n++) {
        id++
        const author = shape.people[Math.floor(r() * shape.people.length)] as UserRef
        const others = shape.people.filter((p) => p.id !== author.id)
        const lines = Math.round(Math.exp(3.2 + r() * 3.6)) // ~25 … ~900
        const big = lines > 400
        // reviews got slower lately, and big PRs wait longer
        const slow = w <= 8 ? 1.6 : 1
        const wait = (2 + r() * 9) * slow * (big ? 2.4 : 1)
        const review = 1 + r() * (big ? 30 : 14)
        const toMerge = 0.3 + r() * 5
        const merged = now - (w - 1) * 7 * DAY - r() * 6 * DAY - 2 * H
        const created = merged - (wait + review + toMerge) * H
        const firstReview = created + wait * H
        const approvedAt = firstReview + review * H
        const head0 = hex(r)
        const pr: PullRequest = {
          key: `${WORKSPACE}/${shape.slug}#${id}`,
          workspace: WORKSPACE,
          repo: shape.slug,
          id,
          title: shape.titles[id % shape.titles.length] as string,
          description: '',
          state: 'MERGED',
          draft: false,
          author,
          sourceBranch: `feat/${shape.slug.split('-')[0]}-${id}`,
          destinationBranch: 'main',
          headCommit: head0,
          createdOn: iso(created),
          updatedOn: iso(merged),
          url: `https://bitbucket.org/${WORKSPACE}/${shape.slug}/pull-requests/${id}`,
          reviewers: others.slice(0, 2).map((user) => ({ user, state: 'approved' as const })),
          commentCount: 0
        }
        const activity: PrActivity[] = [{ kind: 'update', at: iso(created), user: author, state: 'OPEN', commit: head0 }]
        let cid = id * 100
        const say = (user: UserRef, t: number, body: string, extra: Partial<PrComment> = {}): void => {
          const comment: PrComment = { id: cid++, author: user, body, createdOn: iso(t), resolved: true, deleted: false, ...extra }
          activity.push({ kind: 'comment', at: iso(t), user, comment })
        }
        say(BUGBOT, created + 0.1 * H, r() < 0.25 ? '### Bug: Possible double write\n\n<!-- **Medium Severity** -->' : 'Bugbot reviewed your changes and found no bugs!', r() < 0.25 ? { inline: { path: 'src/refunds/refund.service.ts', line: 80 } } : {})
        const [first, second] = others
        if (first) say(first, firstReview, 'A few notes inline.')
        const pushes = Math.floor(r() * (big ? 4 : 2.4))
        let head = head0
        for (let p = 0; p < pushes; p++) {
          head = hex(r)
          activity.push({ kind: 'update', at: iso(firstReview + ((p + 1) / (pushes + 1)) * review * H), user: author, state: 'OPEN', commit: head })
        }
        if (second) activity.push({ kind: 'approval', at: iso(approvedAt - 0.5 * H), user: second })
        if (first) activity.push({ kind: 'approval', at: iso(approvedAt), user: first })
        activity.push({ kind: 'update', at: iso(merged), user: author, state: 'MERGED', commit: head })
        data.prs.push({
          pr: { ...pr, headCommit: head },
          diff: { files: [{ path: `src/${shape.slug}/${id}.ts`, status: 'modified', linesAdded: Math.round(lines * 0.8), linesRemoved: lines - Math.round(lines * 0.8) }], linesAdded: Math.round(lines * 0.8), linesRemoved: lines - Math.round(lines * 0.8) },
          activity
        })
        // one run per push, the flaky step fails now and then since it turned flaky
        for (const [t, commit] of [[created + 0.05 * H, head0] as const, [approvedAt - 0.2 * H, head] as const]) {
          if (t === approvedAt - 0.2 * H && head === head0) continue
          const flakyNow = shape.flaky && w <= shape.flaky.sinceWeeks && r() < 0.35
          data.pipelines.push(run(++build, commit, pr.sourceBranch, t, flakyNow ? shape.flaky?.step : undefined, r))
          if (flakyNow) data.pipelines.push(run(++build, commit, pr.sourceBranch, t + 0.4 * H, undefined, r))
        }
      }
    }
    out[`${WORKSPACE}/${shape.slug}`] = data
  }
  // the dataset's own PRs: their pipelines, and a feed made from their comments and reviewers
  for (const d of dataset) {
    const repoId = `${d.pr.workspace}/${d.pr.repo}`
    const data = out[repoId]
    if (!data) continue
    data.pipelines.push(...d.pipelines.map((p) => ({ ...structuredClone(p), branch: d.pr.sourceBranch })))
    data.prs.push({ pr: d.pr, diff: d.diff, activity: feedOf(d) })
  }
  return out
}

function run(build: number, commit: string, branch: string, t: number, failStep: string | undefined, r: () => number): Pipeline {
  let clock = t + 10_000
  const steps: PipelineStep[] = []
  let failed = false
  for (const name of STEPS) {
    if (failed) {
      steps.push({ id: `{s-${build}-${name}}`, name, status: 'stopped' })
      continue
    }
    const dur = name === 'test:integration' ? 480 + Math.round(r() * 240) : 40 + Math.round(r() * 120)
    const status = name === failStep ? 'failed' : 'passed'
    steps.push({ id: `{s-${build}-${name}}`, name, status, durationSec: dur, startedOn: iso(clock), completedOn: iso(clock + dur * 1000) })
    clock += dur * 1000
    failed = status === 'failed'
  }
  return {
    id: `{pipe-${build}}`,
    buildNumber: build,
    status: failed ? 'failed' : 'passed',
    commit,
    branch,
    durationSec: Math.round((clock - t) / 1000),
    createdOn: iso(t),
    completedOn: iso(clock),
    steps
  }
}

/** The dataset keeps comments and reviewer states, not a feed: rebuild one in time order. */
function feedOf(d: DemoPr): PrActivity[] {
  const pr = d.pr
  const created = Date.parse(pr.createdOn)
  // the dataset's comments can be newer than updatedOn: the feed runs until the last of them
  const end = Math.max(Date.parse(pr.updatedOn), ...d.comments.map((c) => Date.parse(c.createdOn) + 5 * 60_000))
  const feed: PrActivity[] = [{ kind: 'update', at: pr.createdOn, user: pr.author, state: 'OPEN', commit: `${pr.headCommit.slice(0, 10)}00` }]
  for (const c of d.comments) feed.push({ kind: 'comment', at: c.createdOn, user: c.author, comment: c })
  const reviewed = d.comments.filter((c) => c.author.id !== pr.author.id && !/bugbot/i.test(c.author.displayName)).map((c) => Date.parse(c.createdOn))
  const firstReview = reviewed.length ? Math.min(...reviewed) : created + (end - created) * 0.3
  // the author pushed fixes after the first review; the head is the PR's current commit
  if (reviewed.length) feed.push({ kind: 'update', at: new Date(firstReview + (end - firstReview) * 0.4).toISOString(), user: pr.author, state: 'OPEN', commit: pr.headCommit })
  pr.reviewers
    .filter((rv) => rv.state === 'approved')
    .forEach((rv, n) => feed.push({ kind: 'approval', at: new Date(firstReview + (end - firstReview) * (0.7 + n * 0.1)).toISOString(), user: rv.user }))
  if (pr.state !== 'OPEN') feed.push({ kind: 'update', at: new Date(end).toISOString(), user: pr.author, state: pr.state, commit: pr.headCommit })
  return feed
}
