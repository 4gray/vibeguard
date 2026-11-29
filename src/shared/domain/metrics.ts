// Repo and PR metrics, counted from Bitbucket's PR activity and pipeline history plus the
// assessments VibeGuard already stored. No agent, no tokens: every number has a source.
import type {
  Assessment,
  DiffStat,
  FlowReviewer,
  JourneyStop,
  Kpi,
  MetricsScope,
  PipelineRun,
  PrActivity,
  PrFlow,
  PrJourney,
  PullRequest,
  RepoMetrics,
  SpendKind,
  Stages,
  TimetableRow,
  UserRef,
  WeekPoint
} from '../types'
import { parseSeverity, parseTitle } from './bugbot'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const WEEK = 7 * DAY

/** PRs above this many changed lines count as big, like the "large" diff in the risk score. */
export const BIG_PR_LINES = 400
/** how many merged PRs the timetable shows */
export const TIMETABLE_ROWS = 12
const SIZE_BUCKETS: { bucket: RepoMetrics['sizes'][number]['bucket']; max: number }[] = [
  { bucket: '<50', max: 50 },
  { bucket: '50-200', max: 200 },
  { bucket: '200-400', max: 400 },
  { bucket: '400-800', max: 800 },
  { bucket: '800+', max: Infinity }
]

const ms = (iso: string): number => Date.parse(iso)
const hours = (from: string, to: string | number): number => Math.max(0, ((typeof to === 'number' ? to : ms(to)) - ms(from)) / HOUR)

export function median(values: readonly number[]): number | null {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2
}

/** The weeks are rolling: seven days back from now, then the seven before. Labelled by their first day. */
const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10)

/** Bots review too (Bugbot answers in minutes); they never count as the first review. */
export function isBot(u: UserRef, bugbotAuthor: string): boolean {
  const a = bugbotAuthor.toLowerCase()
  const names = [u.nickname, u.displayName, u.id].map((x) => (x ?? '').toLowerCase())
  return names.includes(a) || names.some((n) => /(^|[\s_-])bot\b|\bbot$/.test(n))
}

function userOf(a: PrActivity): UserRef {
  return a.kind === 'comment' ? a.comment.author : a.user
}

/** Condenses one PR and its activity feed into what the metrics count. */
export function flowFrom(pr: PullRequest, activity: readonly PrActivity[], diff: DiffStat | null, bugbotAuthor: string): PrFlow {
  const feed = [...activity].sort((a, b) => ms(a.at) - ms(b.at))
  const closing = feed.find((a) => a.kind === 'update' && (a.state === 'MERGED' || a.state === 'DECLINED'))
  const closedOn = closing?.at ?? (pr.state !== 'OPEN' ? pr.updatedOn : undefined)
  const until = closedOn ? ms(closedOn) : Infinity

  const reviewers = new Map<string, FlowReviewer>()
  let lastApprovalOn: string | undefined
  for (const a of feed) {
    if (a.kind === 'update' || ms(a.at) > until) continue
    const user = userOf(a)
    if (user.id === pr.author.id) continue
    if (a.kind === 'comment' && a.comment.deleted) continue
    const r = reviewers.get(user.id) ?? { user, firstOn: a.at, approved: false, bot: isBot(user, bugbotAuthor) }
    if (a.kind === 'approval') {
      r.approved = true
      if (!r.bot) lastApprovalOn = a.at
    }
    reviewers.set(user.id, r)
  }
  const people = [...reviewers.values()].filter((r) => !r.bot)
  const firstReviewOn = people.map((r) => r.firstOn).sort((a, b) => ms(a) - ms(b))[0]

  // a push is an update that moved the source head; title or reviewer edits keep the commit
  let pushesAfterReview = 0
  let head: string | undefined
  for (const a of feed) {
    if (a.kind !== 'update' || !a.commit || ms(a.at) > until) continue
    if (head && a.commit !== head && firstReviewOn && ms(a.at) > ms(firstReviewOn)) pushesAfterReview++
    head = a.commit
  }

  const bugbot: PrFlow['bugbot'] = []
  for (const a of feed) {
    if (a.kind !== 'comment' || a.comment.deleted || a.comment.parentId !== undefined) continue
    if (!isBot(a.comment.author, bugbotAuthor)) continue
    const severity = parseSeverity(a.comment.body)
    if (severity) bugbot.push({ severity, title: parseTitle(a.comment.body), ...(a.comment.inline ? { path: a.comment.inline.path } : {}) })
  }

  return {
    key: pr.key,
    id: pr.id,
    title: pr.title,
    author: pr.author,
    state: pr.state,
    branch: pr.sourceBranch,
    destination: pr.destinationBranch,
    createdOn: pr.createdOn,
    ...(closedOn ? { closedOn } : {}),
    ...(firstReviewOn ? { firstReviewOn } : {}),
    ...(lastApprovalOn ? { lastApprovalOn } : {}),
    lines: diff ? diff.linesAdded + diff.linesRemoved : 0,
    files: diff?.files.length ?? 0,
    pushesAfterReview,
    reviewers: [...reviewers.values()],
    bugbot
  }
}

/** Waiting for a first review, review and fixes, last approval to merge; hours, until now for an open PR. */
export function stagesOf(f: PrFlow, now: number): Stages {
  const end = f.closedOn ? ms(f.closedOn) : now
  const review = f.firstReviewOn ? Math.min(ms(f.firstReviewOn), end) : end
  const approval = f.lastApprovalOn ? Math.max(review, Math.min(ms(f.lastApprovalOn), end)) : end
  return [Math.max(0, review - ms(f.createdOn)) / HOUR, Math.max(0, approval - review) / HOUR, Math.max(0, end - approval) / HOUR]
}

export function roundsOf(f: PrFlow): number {
  return f.firstReviewOn ? 1 + f.pushesAfterReview : 0
}

/** Share of commits whose first finished run passed; reruns on the same commit do not count. */
export function firstTryRate(runs: readonly PipelineRun[]): number | null {
  const first = new Map<string, PipelineRun>()
  for (const r of [...runs].sort((a, b) => ms(a.createdOn) - ms(b.createdOn))) {
    if (r.status !== 'passed' && r.status !== 'failed') continue
    if (!first.has(r.commit)) first.set(r.commit, r)
  }
  if (!first.size) return null
  return [...first.values()].filter((r) => r.status === 'passed').length / first.size
}

export interface MetricsInput {
  repoId: string
  flows: readonly PrFlow[]
  runs: readonly PipelineRun[]
  /** the latest assessment of each PR of the repo */
  assessments: readonly Assessment[]
  scope: MetricsScope
  me: UserRef
  weeks: number
  now: number
}

/** Everything the metrics tab shows, for one period and scope. */
export function computeMetrics(i: MetricsInput): Omit<RepoMetrics, 'synced'> {
  const to = i.now
  const from = to - i.weeks * WEEK
  const prevFrom = from - i.weeks * WEEK
  const scoped = i.flows.filter((f) => i.scope === 'team' || f.author.id === i.me.id)
  const mergedIn = (a: number, b: number) =>
    scoped.filter((f) => f.state === 'MERGED' && f.closedOn && ms(f.closedOn) > a && ms(f.closedOn) <= b)
  const cur = mergedIn(from, to)
  const prev = mergedIn(prevFrom, from)
  const runsIn = (a: number, b: number) => i.runs.filter((r) => ms(r.createdOn) > a && ms(r.createdOn) <= b)
  const runs = runsIn(from, to)

  const kpi = (id: Kpi['id'], value: number | null, previous: number | null, higherIsWorse: boolean, tolerance: number): Kpi => {
    const worse =
      value !== null && previous !== null && (higherIsWorse ? value > previous * (1 + tolerance) : value < previous * (1 - tolerance))
    return { id, value, previous, worse }
  }
  const cycle = (l: PrFlow[]) => median(l.map((f) => hours(f.createdOn, f.closedOn as string)))
  const firstReview = (l: PrFlow[]) => median(l.flatMap((f) => (f.firstReviewOn ? [hours(f.createdOn, f.firstReviewOn)] : [])))
  const size = (l: PrFlow[]) => median(l.map((f) => f.lines))
  const perWeek = (l: PrFlow[]) => Math.round((l.length / i.weeks) * 10) / 10
  const firstTryCur = firstTryRate(runs)
  const firstTryPrev = firstTryRate(runsIn(prevFrom, from))
  const kpis: Kpi[] = [
    kpi('cycle', cycle(cur), cycle(prev), true, 0.1),
    kpi('firstReview', firstReview(cur), firstReview(prev), true, 0.1),
    kpi('merged', cur.length ? perWeek(cur) : 0, prev.length ? perWeek(prev) : null, false, 0.1),
    kpi('size', size(cur), size(prev), true, 0.1),
    {
      id: 'firstTry',
      value: firstTryCur,
      previous: firstTryPrev,
      worse: firstTryCur !== null && firstTryPrev !== null && firstTryCur < firstTryPrev - 0.05
    }
  ]

  const byClose = [...cur].sort((a, b) => ms(b.closedOn as string) - ms(a.closedOn as string))
  const timetable: TimetableRow[] = byClose.slice(0, TIMETABLE_ROWS).map((f) => ({
    key: f.key,
    id: f.id,
    title: f.title,
    closedOn: f.closedOn as string,
    stages: stagesOf(f, to)
  }))

  const totals = cur.reduce<Stages>((s, f) => {
    const st = stagesOf(f, to)
    return [s[0] + st[0], s[1] + st[1], s[2] + st[2]]
  }, [0, 0, 0])
  const all = totals[0] + totals[1] + totals[2]
  let insight: RepoMetrics['insight'] = null
  if (cur.length >= 3 && all > 0) {
    const stage = totals.indexOf(Math.max(...totals)) as 0 | 1 | 2
    const wait = (l: PrFlow[]) => median(l.map((f) => stagesOf(f, to)[0]))
    const big = cur.filter((f) => f.lines > BIG_PR_LINES)
    const small = cur.filter((f) => f.lines <= BIG_PR_LINES)
    const wb = big.length >= 3 ? wait(big) : null
    const ws = small.length >= 3 ? wait(small) : null
    const bigSlower = wb !== null && ws !== null && ws > 0 && wb / ws >= 1.2 ? Math.round((wb / ws) * 10) / 10 : null
    insight = { stage, share: totals[stage] / all, bigSlower }
  }

  const weekly: WeekPoint[] = []
  for (let w = i.weeks - 1; w >= 0; w--) {
    const end = to - w * WEEK
    const start = end - WEEK
    weekly.push({ start: dayOf(start), merged: mergedIn(start, end).length, firstTry: firstTryRate(runsIn(start, end)) })
  }

  const sizes = SIZE_BUCKETS.map((b, n) => ({
    bucket: b.bucket,
    count: cur.filter((f) => f.lines < b.max && (n === 0 || f.lines >= (SIZE_BUCKETS[n - 1] as { max: number }).max)).length
  }))

  const flaky = flakySteps(runs)
  const onset = onsetOf(flaky[0]?.step, runs, to, i.weeks)

  const keys = new Set(cur.map((f) => f.key))
  const assessed = i.assessments.filter((a) => keys.has(a.prKey))
  const flagged = new Map<string, number>()
  for (const a of assessed) {
    for (const r of a.rules) if (!r.outOfScope && r.verdict !== 'pass') flagged.set(r.title, (flagged.get(r.title) ?? 0) + 1)
  }
  const rules = [...flagged.entries()]
    .map(([title, prs]) => ({ title, prs, share: prs / assessed.length }))
    .sort((a, b) => b.prs - a.prs || a.title.localeCompare(b.title))
    .slice(0, 5)

  const people = new Map<string, { name: string; bot: boolean; reviews: number; first: number[]; approvals: number }>()
  for (const f of cur) {
    for (const r of f.reviewers) {
      const p = people.get(r.user.id) ?? { name: r.user.displayName, bot: r.bot, reviews: 0, first: [], approvals: 0 }
      p.reviews++
      p.first.push(hours(f.createdOn, r.firstOn))
      if (r.approved) p.approvals++
      people.set(r.user.id, p)
    }
  }
  const reviewers = [...people.values()]
    .map((p) => ({ name: p.name, bot: p.bot, reviews: p.reviews, medianFirstHours: median(p.first), approvals: p.approvals }))
    .sort((a, b) => Number(a.bot) - Number(b.bot) || b.reviews - a.reviews)
    .slice(0, 8)

  return {
    repoId: i.repoId,
    scope: i.scope,
    weeks: i.weeks,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    merged: cur.length,
    kpis,
    timetable,
    insight,
    weekly,
    sizes,
    onset,
    flaky,
    rules,
    reviewers,
    assessed: assessed.length
  }
}

/** Steps that failed in the period, most failures first; a rerun "helped" when the same commit later passed. */
export function flakySteps(runs: readonly PipelineRun[]): RepoMetrics['flaky'] {
  const passedLater = (r: PipelineRun) =>
    runs.some((x) => x.commit === r.commit && x.status === 'passed' && ms(x.createdOn) > ms(r.createdOn))
  const out = new Map<string, { failed: number; rerunHelped: number }>()
  for (const r of runs) {
    if (r.status !== 'failed') continue
    const names = (r.steps ?? []).filter((s) => s.status === 'failed').map((s) => s.name)
    const helped = passedLater(r)
    for (const name of new Set(names)) {
      const e = out.get(name) ?? { failed: 0, rerunHelped: 0 }
      e.failed++
      if (helped) e.rerunHelped++
      out.set(name, e)
    }
  }
  const durations = (name: string) =>
    runs.flatMap((r) => (r.steps ?? []).filter((s) => s.name === name && s.status === 'passed' && s.durationSec != null).map((s) => s.durationSec as number))
  return [...out.entries()]
    .map(([step, e]) => ({ step, ...e, medianSec: median(durations(step)) }))
    .sort((a, b) => b.rerunHelped - a.rerunHelped || b.failed - a.failed || a.step.localeCompare(b.step))
    .slice(0, 6)
}

/** The week a step started failing, if it was green for at least two weeks before that. */
function onsetOf(step: string | undefined, runs: readonly PipelineRun[], to: number, weeks: number): RepoMetrics['onset'] {
  if (!step) return null
  const fails: number[] = []
  for (let w = weeks - 1; w >= 0; w--) {
    const end = to - w * WEEK
    fails.push(
      runs.filter(
        (r) => ms(r.createdOn) > end - WEEK && ms(r.createdOn) <= end && (r.steps ?? []).some((s) => s.name === step && s.status === 'failed')
      ).length
    )
  }
  const first = fails.findIndex((n) => n > 0)
  if (first < 2) return null
  return { week: dayOf(to - (weeks - first) * WEEK), step }
}

export interface JourneyInput {
  flow: PrFlow
  activity: readonly PrActivity[]
  /** runs on the PR's source branch */
  runs: readonly PipelineRun[]
  /** merged PRs of the repo, for the comparison */
  history: readonly PrFlow[]
  spend: Partial<Record<SpendKind, { runs: number; tokens: number; usd: number }>>
  bugbotAuthor: string
  now: number
}

/** One PR's stops on a line, folded so a busy day stays readable, and how it compares to the repo. */
export function journeyFrom(i: JourneyInput): PrJourney {
  const f = i.flow
  const end = f.closedOn ? ms(f.closedOn) : i.now
  const stops: JourneyStop[] = [{ at: f.createdOn, kind: 'opened' }]
  const runs = i.runs
    .filter((r) => ms(r.createdOn) >= ms(f.createdOn) - HOUR && ms(r.createdOn) <= end && (r.status === 'passed' || r.status === 'failed'))
    .sort((a, b) => ms(a.createdOn) - ms(b.createdOn))
  const events: JourneyStop[] = []
  for (const r of runs) {
    const failed = r.steps?.find((s) => s.status === 'failed')?.name
    events.push({ at: r.createdOn, kind: r.status === 'failed' ? 'pipeline-failed' : 'pipeline-passed', ...(failed ? { who: failed } : {}) })
  }
  const seen = new Set<string>()
  let head: string | undefined
  for (const a of [...i.activity].sort((x, y) => ms(x.at) - ms(y.at))) {
    if (ms(a.at) > end) continue
    if (a.kind === 'update') {
      if (a.commit && head && a.commit !== head && f.firstReviewOn && ms(a.at) > ms(f.firstReviewOn)) events.push({ at: a.at, kind: 'push' })
      if (a.commit) head = a.commit
      continue
    }
    const u = userOf(a)
    if (u.id === f.author.id || isBot(u, i.bugbotAuthor)) continue
    if (a.kind === 'approval') events.push({ at: a.at, kind: 'approval', who: u.displayName })
    else if (a.kind === 'changes-requested') events.push({ at: a.at, kind: 'changes-requested', who: u.displayName })
    else if (!seen.has(u.id)) events.push({ at: a.at, kind: 'review', who: u.displayName })
    seen.add(u.id)
  }
  events.sort((a, b) => ms(a.at) - ms(b.at))
  for (const e of events) {
    const last = stops[stops.length - 1] as JourneyStop
    // a burst of pushes, or reruns that failed the same way, is one stop
    if (last.kind === e.kind && (e.kind === 'push' || (e.kind.startsWith('pipeline') && last.who === e.who))) {
      last.count = (last.count ?? 1) + 1
      continue
    }
    stops.push(e)
  }
  stops.push(f.closedOn ? { at: f.closedOn, kind: f.state === 'DECLINED' ? 'declined' : 'merged' } : { at: new Date(i.now).toISOString(), kind: 'now' })

  const failedRuns = runs.filter((r) => r.status === 'failed')
  const failedStep = mostCommon(failedRuns.flatMap((r) => (r.steps ?? []).filter((s) => s.status === 'failed').map((s) => s.name)))
  const merged = i.history.filter((h) => h.state === 'MERGED' && h.closedOn && h.key !== f.key)
  const repo: PrJourney['repo'] =
    merged.length >= 3
      ? {
          openHours: median(merged.map((h) => hours(h.createdOn, h.closedOn as string))) as number,
          sizePercentile: merged.filter((h) => h.lines < f.lines).length / merged.length,
          rounds: median(merged.filter((h) => h.firstReviewOn).map(roundsOf)) ?? 0,
          stages: [0, 1, 2].map((n) => median(merged.map((h) => stagesOf(h, i.now)[n] as number)) ?? 0) as Stages,
          prs: merged.length
        }
      : null
  const kinds: SpendKind[] = ['assess', 'chat', 'change', 'other']
  return {
    key: f.key,
    stops,
    openHours: hours(f.createdOn, end),
    lines: f.lines,
    rounds: roundsOf(f),
    runs: runs.length,
    failedRuns: failedRuns.length,
    ...(failedStep ? { failedStep } : {}),
    stages: stagesOf(f, i.now),
    repo,
    spend: kinds.flatMap((kind) => {
      const s = i.spend[kind]
      return s && s.runs ? [{ kind, ...s }] : []
    })
  }
}

function mostCommon(list: readonly string[]): string | undefined {
  const n = new Map<string, number>()
  for (const x of list) n.set(x, (n.get(x) ?? 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** Weeks the metrics tab offers. */
export const METRICS_WEEKS = [4, 12, 26] as const
