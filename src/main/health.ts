import type { FollowUp, HealthFinding, HealthReport, RepoRule, RepoSettings, UiLanguage } from '@shared/types'
import { autoInbox, freeChecks, sortFindings, type FreeFinding, type RepoFacts } from '@shared/domain/health'
import { defaultProject } from '@shared/domain/jiraDraft'
import type { FoundFollowUp } from '@shared/domain/followups'
import type { FollowUpBox } from './followups'
import type { MetricsBox } from './metrics'
import type { Store } from './store/types'

export interface HealthDeps {
  store: () => Store
  repos: () => RepoSettings[]
  language: () => UiLanguage
  metrics: MetricsBox
  followUps: FollowUpBox
  /** git facts of the repo's clone; null without one (the git checks are skipped) */
  facts: (settings: RepoSettings) => Promise<RepoFacts | null>
  rules: (settings: RepoSettings) => Promise<RepoRule[]>
  /** issue count for a JQL query; null without Jira */
  countIssues: (jql: string) => Promise<number | null>
  now?: () => number
}

/** What is kept per repo between checks. */
interface Stored {
  checkedAt: string
  head: string | null
  findings: (FreeFinding & { firstSeen: string })[]
  checks: HealthReport['checks']
  hotspots: HealthReport['hotspots']
  trend: HealthReport['trend']
  autoInboxed: number
}

/** a check is redone when the tab opens after this */
const STALE_MS = 30 * 60_000
const HISTORY_WEEKS = 12
const TREND_POINTS = 12
const OPEN: ReadonlySet<FollowUp['status']> = new Set(['new', 'queued', 'later', 'handed-off'])

const key = (repoId: string) => `health:${repoId}`

/**
 * Repo health, layer 1: the free checks. They read the clone, the metrics history and Jira, and
 * never call the agent. P0–P1 findings with medium or high confidence go to the Inbox by themselves.
 */
export class HealthBox {
  private running = new Map<string, Promise<HealthReport>>()

  constructor(private readonly d: HealthDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private settings(repoId: string): RepoSettings {
    const s = this.d.repos().find((r) => r.id === repoId)
    if (!s) throw new Error(`Unknown repo ${repoId}`)
    return s
  }

  report(repoId: string, opts: { refresh?: boolean } = {}): Promise<HealthReport> {
    const stored = this.d.store().getJson<Stored>(key(repoId))
    if (stored && !opts.refresh && this.now() - Date.parse(stored.checkedAt) < STALE_MS) return Promise.resolve(this.view(repoId, stored))
    const busy = this.running.get(repoId)
    if (busy) return busy
    const p = this.check(repoId, stored).finally(() => this.running.delete(repoId))
    this.running.set(repoId, p)
    return p
  }

  private async check(repoId: string, prev: Stored | null | undefined): Promise<HealthReport> {
    const settings = this.settings(repoId)
    const now = this.now()
    const project = defaultProject(settings, null)
    const [facts, rules, history, jira] = await Promise.all([
      this.d.facts(settings).catch(() => null),
      this.d.rules(settings).catch(() => [] as RepoRule[]),
      this.d.metrics.data(repoId, HISTORY_WEEKS).catch(() => ({ flows: [], runs: [] })),
      this.jira(project)
    ])
    const r = freeChecks({ repoId, facts, rules, flows: history.flows, runs: history.runs, jira, language: this.d.language(), now })
    const seen = new Map((prev?.findings ?? []).map((f) => [f.id, f.firstSeen]))
    const at = new Date(now).toISOString()
    const findings = r.findings.map((f) => ({ ...f, firstSeen: seen.get(f.id) ?? at }))

    const added = this.d.followUps.ingest(repoId, null, findings.filter(autoInbox).map(toFollowUp))
    const stored: Stored = {
      checkedAt: at,
      head: facts?.head ?? null,
      findings,
      checks: r.checks,
      hotspots: r.hotspots,
      trend: prev?.trend ?? [],
      autoInboxed: (prev?.autoInboxed ?? 0) + added.length
    }
    // one trend point per day: a later check that day replaces it
    const open = this.view(repoId, stored).findings.filter((f) => f.priority <= 1 && (!f.followUp || OPEN.has(f.followUp.status))).length
    const day = at.slice(0, 10)
    stored.trend = [...stored.trend.filter((p) => p.at.slice(0, 10) !== day), { at, open }].slice(-TREND_POINTS)
    this.d.store().setJson(key(repoId), stored)
    return this.view(repoId, stored)
  }

  private async jira(project: string): Promise<{ project: string; open: number; highest: number } | null> {
    if (!project) return null
    const base = `project = "${project}" AND issuetype = Bug AND statusCategory != Done`
    try {
      const [open, highest] = await Promise.all([this.d.countIssues(base), this.d.countIssues(`${base} AND priority = Highest`)])
      return open == null ? null : { project, open, highest: highest ?? 0 }
    } catch {
      return null
    }
  }

  /** The stored report with each finding's follow-up as the Inbox has it now. */
  private view(repoId: string, s: Stored): HealthReport {
    const byKey = new Map(this.d.followUps.all().filter((f) => f.repoId === repoId).map((f) => [f.dedupeKey, f]))
    const findings: HealthFinding[] = s.findings.map((f) => {
      const fu = byKey.get(f.dedupeKey)
      return fu ? { ...f, followUp: { id: fu.id, status: fu.status } } : f
    })
    return { repoId, checkedAt: s.checkedAt, head: s.head, findings: sortFindings(findings), checks: s.checks, hotspots: s.hotspots, trend: s.trend, autoInboxed: s.autoInboxed }
  }

  /** "To Inbox" on chosen findings; ones already there (or dismissed there) are left as they are. */
  toInbox(repoId: string, ids: string[]): HealthReport {
    const s = this.d.store().getJson<Stored>(key(repoId))
    if (!s) throw new Error('health-not-checked')
    const want = new Set(ids)
    this.d.followUps.ingest(repoId, null, s.findings.filter((f) => want.has(f.id)).map(toFollowUp))
    return this.view(repoId, s)
  }
}

function toFollowUp(f: FreeFinding): FoundFollowUp {
  const body = f.evidence ? `${f.body}\n\n${f.evidence}` : f.body
  return {
    draft: { title: f.title, body, category: f.category, priority: f.priority, ...(f.where.length ? { where: f.where } : {}), done: f.done },
    origin: { kind: 'health', author: f.source }
  }
}
