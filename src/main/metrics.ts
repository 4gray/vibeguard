import type { MetricsScope, Pipeline, PipelineRun, PrFlow, PrJourney, PullRequest, RepoMetrics, RepoSettings } from '@shared/types'
import { computeMetrics, flowFrom, journeyFrom } from '@shared/domain/metrics'
import type { PullRequestProvider } from './providers/pullRequests'
import { repoRef } from './providers/pullRequests'
import { prRepoId } from '@shared/domain/repoIdentity'
import type { Store } from './store/types'
import type { SpendLedger } from './prService'

export interface MetricsDeps {
  /** getters: the app swaps them when demo mode is switched */
  store: () => Store
  provider: (repoId: string) => PullRequestProvider
  repos: () => RepoSettings[]
  now?: () => number
}

/** What a sync has read so far, per repo. Merged PRs never change, so they are read once. */
interface MetricsCache {
  syncedAt: string | null
  /** history reaches back to here */
  since: string
  flows: Record<string, PrFlow>
  runs: PipelineRun[]
  error?: string
}

const DAY = 86_400_000
const WEEK = 7 * DAY
/** a sync older than this is redone when the tab opens */
const STALE_MS = 30 * 60_000
/** the most history kept: the previous period of the longest choice */
const MAX_WEEKS = 52
/** PRs read per sync; a busy repo fills its history over a few syncs instead of one burst */
const PRS_PER_SYNC = 300
/** passed runs whose steps are read for the step durations */
const STEP_SAMPLES = 30
const PARALLEL = 4

const cacheKey = (repoId: string) => `metrics:${repoId}`

async function pool<T>(items: readonly T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++] as T)
    })
  )
}

function toRun(p: Pipeline, branch: string): PipelineRun {
  return {
    id: p.id,
    build: p.buildNumber,
    branch: p.branch ?? branch,
    commit: p.commit,
    status: p.status,
    createdOn: p.createdOn,
    ...(p.durationSec != null ? { durationSec: p.durationSec } : {}),
    ...(p.steps.length ? { steps: p.steps.map((s) => ({ name: s.name, status: s.status, ...(s.durationSec != null ? { durationSec: s.durationSec } : {}) })) } : {})
  }
}

/**
 * Repo and PR metrics from Bitbucket's history. No agent: the only cost is Bitbucket requests,
 * and those are cached in the store so the second look reads only what is new.
 */
export class MetricsBox {
  private syncing = new Map<string, Promise<MetricsCache>>()

  constructor(private readonly d: MetricsDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private settings(repoId: string): RepoSettings {
    const s = this.d.repos().find((r) => r.id === repoId)
    if (!s) throw new Error(`Unknown repo ${repoId}`)
    return s
  }

  private cache(repoId: string): MetricsCache {
    return this.d.store().getJson<MetricsCache>(cacheKey(repoId)) ?? { syncedAt: null, since: new Date(this.now()).toISOString(), flows: {}, runs: [] }
  }

  /** The cached history, without asking Bitbucket. */
  history(repoId: string): PrFlow[] {
    return Object.values(this.cache(repoId).flows)
  }

  /** Merged PRs and runs of the last `weeks`, synced if stale; the cached ones when Bitbucket fails. */
  async data(repoId: string, weeks: number): Promise<{ flows: PrFlow[]; runs: PipelineRun[] }> {
    const cache = await this.sync(repoId, weeks, false).catch(() => this.cache(repoId))
    const from = this.now() - weeks * WEEK
    return {
      flows: Object.values(cache.flows).filter((f) => f.closedOn && Date.parse(f.closedOn) >= from),
      runs: cache.runs.filter((r) => Date.parse(r.createdOn) >= from)
    }
  }

  async metrics(repoId: string, opts: { scope: MetricsScope; weeks: number; refresh?: boolean }): Promise<RepoMetrics> {
    const weeks = Math.max(1, Math.min(26, Math.round(opts.weeks)))
    const cache = await this.sync(repoId, weeks * 2, opts.refresh ?? false)
    const assessments = this.d.store().latestAssessments(repoId)
    const m = computeMetrics({
      repoId,
      flows: Object.values(cache.flows),
      runs: cache.runs,
      assessments,
      scope: opts.scope,
      me: await this.d.provider(repoId).whoAmI(),
      weeks,
      now: this.now()
    })
    return {
      ...m,
      synced: {
        at: cache.syncedAt,
        prs: Object.keys(cache.flows).length,
        runs: cache.runs.length,
        ...(cache.error ? { error: cache.error } : {})
      }
    }
  }

  /** Reads what is new since the last sync, and older history when a longer period needs it. One sync per repo at a time. */
  sync(repoId: string, weeks: number, force: boolean): Promise<MetricsCache> {
    const running = this.syncing.get(repoId)
    if (running) return running
    const p = this.doSync(repoId, Math.min(MAX_WEEKS, weeks), force).finally(() => this.syncing.delete(repoId))
    this.syncing.set(repoId, p)
    return p
  }

  private async doSync(repoId: string, weeks: number, force: boolean): Promise<MetricsCache> {
    const settings = this.settings(repoId)
    const repo = repoRef(settings)
    const cache = this.cache(repoId)
    const now = this.now()
    const need = now - weeks * WEEK
    const fresh = cache.syncedAt && now - Date.parse(cache.syncedAt) < STALE_MS
    const covered = Object.keys(cache.flows).length > 0 && Date.parse(cache.since) <= need
    if (!force && fresh && covered) return cache

    // new since the last sync (a day of overlap for clock skew), or the whole window the first time
    const from = covered && cache.syncedAt ? Date.parse(cache.syncedAt) - DAY : need
    const fromIso = new Date(from).toISOString()
    const bb = this.d.provider(repoId)
    try {
      const [merged, declined] = await Promise.all([
        bb.listRepoPullRequests(repo, 'MERGED', fromIso),
        bb.listRepoPullRequests(repo, 'DECLINED', fromIso)
      ])
      const todo = [...merged, ...declined].filter((pr) => !cache.flows[pr.key]).slice(0, PRS_PER_SYNC)
      await pool(todo, PARALLEL, async (pr) => {
        const [activity, diff] = await Promise.all([bb.listActivity(repo, pr.id), bb.getDiffStat(repo, pr.id).catch(() => null)])
        cache.flows[pr.key] = flowFrom(pr, activity, diff, settings.bugbotAuthor)
      })

      const known = new Map(cache.runs.map((r) => [r.id, r]))
      const lastRun = cache.runs.reduce((t, r) => Math.max(t, Date.parse(r.createdOn)), 0)
      const runsFrom = covered && lastRun ? Math.min(from, lastRun - DAY) : need
      for (const p of await bb.listRepoPipelines(repo, new Date(runsFrom).toISOString())) {
        const old = known.get(p.id)
        // a run that was still going last time is read again
        if (!old || old.status === 'pending' || old.status === 'running') known.set(p.id, toRun(p, ''))
      }
      // steps: every failed run (which step broke), and a sample of passed ones (how long steps take)
      const runs = [...known.values()].sort((a, b) => Date.parse(b.createdOn) - Date.parse(a.createdOn))
      const want = [
        ...runs.filter((r) => r.status === 'failed' && !r.steps),
        ...runs.filter((r) => r.status === 'passed').slice(0, STEP_SAMPLES).filter((r) => !r.steps)
      ]
      await pool(want, PARALLEL, async (r) => {
        const steps = await bb.listPipelineSteps(repo, r.id, { excerpts: false }).catch(() => null)
        if (steps) r.steps = steps.map((s) => ({ name: s.name, status: s.status, ...(s.durationSec != null ? { durationSec: s.durationSec } : {}) }))
      })

      const keepFrom = now - MAX_WEEKS * WEEK
      cache.runs = runs.filter((r) => Date.parse(r.createdOn) >= keepFrom)
      for (const [k, f] of Object.entries(cache.flows)) if (f.closedOn && Date.parse(f.closedOn) < keepFrom) delete cache.flows[k]
      cache.since = new Date(Math.min(Date.parse(cache.since), need)).toISOString()
      cache.syncedAt = new Date(now).toISOString()
      delete cache.error
    } catch (e) {
      // keep what was read before; the tab says the sync failed
      cache.error = e instanceof Error ? e.message : String(e)
    }
    this.d.store().setJson(cacheKey(repoId), cache)
    return cache
  }

  /** One PR's path and how it compares; reads its feed fresh, the repo history from the cache. */
  async journey(pr: PullRequest): Promise<PrJourney> {
    const repoId = prRepoId(pr)
    const settings = this.settings(repoId)
    const repo = repoRef(settings)
    const bb = this.d.provider(repoId)
    const [activity, diff, pipelines] = await Promise.all([
      bb.listActivity(repo, pr.id),
      bb.getDiffStat(repo, pr.id).catch(() => null),
      bb.getHeadChecks
        ? bb.getHeadChecks(repo, pr).then((checks) => checks ? [checks] : []).catch(() => [])
        : bb.listPipelines(repo, pr.sourceBranch).catch(() => [] as Pipeline[])
    ])
    const runs = await Promise.all(
      pipelines.map(async (p) => {
        if (p.status !== 'failed' || p.steps.length) return toRun(p, pr.sourceBranch)
        const steps = await bb.listPipelineSteps(repo, p.id, { excerpts: false }).catch(() => [])
        return toRun({ ...p, steps }, pr.sourceBranch)
      })
    )
    let history = this.history(repoId)
    if (!history.length) history = Object.values((await this.sync(repoId, 24, false).catch(() => this.cache(repoId))).flows)
    return journeyFrom({
      flow: flowFrom(pr, activity, diff, settings.bugbotAuthor),
      activity,
      runs,
      history: history.filter((h) => h.closedOn && Date.parse(h.closedOn) >= this.now() - 12 * WEEK),
      spend: this.d.store().getJson<SpendLedger>(`spend:${pr.key}`) ?? {},
      bugbotAuthor: settings.bugbotAuthor,
      now: this.now()
    })
  }
}
