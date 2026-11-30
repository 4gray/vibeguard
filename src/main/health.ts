import type {
  FollowUp,
  HealthFinding,
  HealthLens,
  HealthReport,
  HealthScan,
  HealthScanMode,
  HealthSuggestion,
  RepoRule,
  RepoSettings,
  UiLanguage,
  VibeEvent
} from '@shared/types'
import { autoInbox, freeChecks, healthPathExcluded, hotspotsOf, isTestFile, sortFindings, type FreeFinding, type RepoFacts } from '@shared/domain/health'
import { DEFAULT_LENSES, DEFAULT_SCAN_CAP, estimateScan, MAX_DEEPER, MAX_DEPTH, QUICK_FILES, type ScanFinding } from '@shared/domain/healthScan'
import { followUpKey, type FoundFollowUp } from '@shared/domain/followups'
import { globToRegExp } from '@shared/domain/glob'
import { defaultProject } from '@shared/domain/jiraDraft'
import { normalise } from './rules/loader'
import type { AgentProvider } from './providers/agent/types'
import { AgentError } from './providers/agent/errors'
import { BudgetExceededError, today } from './prService'
import type { FollowUpBox } from './followups'
import type { MetricsBox } from './metrics'
import type { Store } from './store/types'

export interface HealthDeps {
  store: () => Store
  repos: () => RepoSettings[]
  language: () => UiLanguage
  metrics: MetricsBox
  followUps: FollowUpBox
  agent: () => AgentProvider
  /** git facts of the repo's clone; null without one (the git checks are skipped) */
  facts: (settings: RepoSettings) => Promise<RepoFacts | null>
  /** files changed in main since a commit; null when it cannot tell */
  changedSince: (settings: RepoSettings, commit: string) => Promise<string[] | null>
  rules: (settings: RepoSettings) => Promise<RepoRule[]>
  /** issue count for a JQL query; null without Jira */
  countIssues: (jql: string) => Promise<number | null>
  emit?: (e: VibeEvent) => void
  now?: () => number
}

/** `focus`: found by a suggested scan, which a later quick or changes scan does not replace */
type Kept = FreeFinding & { firstSeen: string; focus?: boolean }

/** What is kept per repo between checks and scans. */
interface Stored {
  checkedAt: string
  head: string | null
  findings: Kept[]
  /** the agent's findings; a later scan of the same file replaces them */
  agentFindings?: Kept[]
  checks: HealthReport['checks']
  hotspots: HealthReport['hotspots']
  exclusions?: string[]
  /** Tracked paths eligible for suggested scans when exclusions are set. */
  scanPaths?: string[]
  /** the quick scan's file list, read at the last check */
  quickFiles?: string[]
  /** files changed in main since the last scan */
  changed?: string[] | null
  trend: HealthReport['trend']
  autoInboxed: number
  scans?: HealthScan[]
  deeper?: HealthSuggestion[]
  /** dismissed suggestion titles: a later scan does not bring them back */
  dismissed?: string[]
  /** Confirmed credential finding IDs and the Inbox state to restore. */
  falsePositives?: Record<string, (Pick<FollowUp, 'id' | 'status' | 'later'> & { dismissedOn: string }) | null>
}

/** a check is redone when the tab opens after this */
const STALE_MS = 30 * 60_000
const HISTORY_WEEKS = 12
const TREND_POINTS = 12
const SCANS_KEPT = 20
const OPEN: ReadonlySet<FollowUp['status']> = new Set(['new', 'queued', 'later', 'handed-off'])

const key = (repoId: string) => `health:${repoId}`

/**
 * Repo health. Layer 1, the free checks, read the clone, the metrics history and Jira. Layer 2 is
 * a read-only agent scan, never started by itself, with a token ceiling and an incremental mode.
 * P0–P1 findings with medium or high confidence go to the Inbox by themselves.
 */
export class HealthBox {
  private running = new Map<string, Promise<HealthReport>>()
  private scans = new Map<string, AbortController>()
  private seq = 0

  constructor(private readonly d: HealthDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private settings(repoId: string): RepoSettings {
    const s = this.d.repos().find((r) => r.id === repoId)
    if (!s) throw new Error(`Unknown repo ${repoId}`)
    return s
  }

  private load(repoId: string): Stored | null {
    return this.d.store().getJson<Stored>(key(repoId)) ?? null
  }

  private save(repoId: string, s: Stored): void {
    this.d.store().setJson(key(repoId), s)
  }

  report(repoId: string, opts: { refresh?: boolean } = {}): Promise<HealthReport> {
    const stored = this.load(repoId)
    const exclusions = JSON.stringify(this.settings(repoId).healthExclusions ?? [])
    if (stored && JSON.stringify(stored.exclusions ?? []) === exclusions && !opts.refresh && this.now() - Date.parse(stored.checkedAt) < STALE_MS) return Promise.resolve(this.view(repoId, stored))
    const busy = this.running.get(repoId)
    if (busy) return busy.then(() => this.report(repoId))
    const p = this.check(repoId, stored).finally(() => this.running.delete(repoId))
    this.running.set(repoId, p)
    return p
  }

  private async check(repoId: string, prev: Stored | null): Promise<HealthReport> {
    const settings = this.settings(repoId)
    const now = this.now()
    const project = defaultProject(settings, null)
    const lastScan = prev?.scans?.[prev.scans.length - 1]
    const [rawFacts, rules, history, jira] = await Promise.all([
      this.d.facts(settings).catch(() => null),
      this.d.rules(settings).catch(() => [] as RepoRule[]),
      this.d.metrics.data(repoId, HISTORY_WEEKS).catch(() => ({ flows: [], runs: [] })),
      this.jira(project)
    ])
    const changed = lastScan?.head ? await this.d.changedSince(settings, lastScan.head).catch(() => null) : null
    const exclusions = settings.healthExclusions ?? []
    const excluded = healthPathExcluded(exclusions)
    const facts = rawFacts && exclusions.length
      ? { ...rawFacts, churn: Object.fromEntries(Object.entries(rawFacts.churn).filter(([path]) => !excluded(path))) }
      : rawFacts
    const latest = this.load(repoId)
    if (JSON.stringify(this.settings(repoId).healthExclusions ?? []) !== JSON.stringify(exclusions)) {
      return this.check(repoId, latest)
    }
    const r = freeChecks({ repoId, facts, rules, flows: history.flows, runs: history.runs, jira, language: this.d.language(), now })
    const seen = new Map((latest?.findings ?? []).map((f) => [f.id, f.firstSeen]))
    const at = new Date(now).toISOString()
    const findings = r.findings.map((f) => ({ ...f, firstSeen: seen.get(f.id) ?? at }))
    const added = this.ingest(repoId, findings.filter((f) => !Object.hasOwn(latest?.falsePositives ?? {}, f.id) && autoInbox(f)))
    const stored: Stored = {
      ...(latest ?? { trend: [], autoInboxed: 0 }),
      exclusions,
      scanPaths: exclusions.length ? (facts?.files ?? []).map((f) => f.path).filter((path) => !excluded(path)) : [],
      checkedAt: at,
      head: facts?.head ?? null,
      findings,
      checks: r.checks,
      hotspots: r.hotspots,
      quickFiles: facts ? hotspotsOf(facts, QUICK_FILES).map((h) => h.path) : [],
      changed: changed ? changed.filter((f) => !isTestFile(f) && !excluded(f)) : null,
      autoInboxed: (latest?.autoInboxed ?? 0) + added
    }
    this.pointTrend(repoId, stored)
    this.save(repoId, stored)
    return this.view(repoId, stored)
  }

  /** One trend point per day: a later check or scan that day replaces it. */
  private pointTrend(repoId: string, s: Stored): void {
    const at = new Date(this.now()).toISOString()
    const open = this.view(repoId, s).findings.filter((f) => f.priority <= 1 && (!f.followUp || OPEN.has(f.followUp.status))).length
    s.trend = [...s.trend.filter((p) => p.at.slice(0, 10) !== at.slice(0, 10)), { at, open }].slice(-TREND_POINTS)
  }

  private ingest(repoId: string, list: FreeFinding[]): number {
    return this.d.followUps.ingest(repoId, null, list.map(toFollowUp)).length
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
    const all = new Map<string, Kept>()
    for (const f of [...(s.agentFindings ?? []), ...s.findings]) if (!all.has(f.id)) all.set(f.id, f)
    const findings: HealthFinding[] = [...all.values()].map(({ focus: _focus, ...f }) => {
      const fu = byKey.get(f.dedupeKey)
      return fu ? { ...f, followUp: { id: fu.id, status: fu.status } } : f
    })
    const falsePositives = findings.filter((f) => Object.hasOwn(s.falsePositives ?? {}, f.id))
    const active = findings.filter((f) => !Object.hasOwn(s.falsePositives ?? {}, f.id))
    const scans = s.scans ?? []
    const quick = s.quickFiles?.length ?? 0
    const changes = scans.length && s.changed ? s.changed.length : null
    return {
      repoId,
      checkedAt: s.checkedAt,
      head: s.head,
      findings: sortFindings(active),
      falsePositives: sortFindings(falsePositives),
      checks: s.checks.map((check) => {
        if (check.id !== 'secrets' || !falsePositives.length) return check
        const count = Math.max(0, check.count - falsePositives.length)
        return { ...check, count, status: count ? 'found' : 'clean' }
      }),
      hotspots: s.hotspots,
      trend: s.trend,
      autoInboxed: s.autoInboxed,
      scan: scans[scans.length - 1] ?? null,
      deeper: this.suggestions(s),
      estimate: {
        quick: { files: quick, tokens: estimateScan(quick, scans) },
        changes: changes === null ? null : { files: changes, tokens: changes ? estimateScan(changes, scans) : 0 }
      },
      capTokens: DEFAULT_SCAN_CAP,
      scanning: this.scans.has(repoId)
    }
  }

  private suggestions(s: Stored): HealthSuggestion[] {
    return (s.deeper ?? []).filter((d) => d.status === 'open').flatMap((d) => {
      if (!s.exclusions?.length) return [d]
      const patterns = d.files.map(globToRegExp)
      const files = (s.scanPaths ?? []).filter((path) => d.files.includes(path) || patterns.some((pattern) => pattern.test(path)))
      return files.length ? [{ ...d, files, tokens: estimateScan(files.length, s.scans ?? []) }] : []
    })
  }

  /** "To Inbox" on chosen findings; ones already there (or dismissed there) are left as they are. */
  toInbox(repoId: string, ids: string[]): HealthReport {
    const s = this.load(repoId)
    if (!s) throw new Error('health-not-checked')
    const want = new Set(ids)
    this.ingest(repoId, this.view(repoId, s).findings.filter((f) => want.has(f.id)))
    return this.view(repoId, s)
  }

  credentialWarnings(items: FollowUp[]): Record<string, 'active' | 'false-positive'> {
    const reports = new Map<string, Stored | null>()
    const warnings: Record<string, 'active' | 'false-positive'> = {}
    for (const f of items) {
      if (f.origin.kind !== 'health' || f.origin.author !== 'git') continue
      if (!reports.has(f.repoId)) reports.set(f.repoId, this.load(f.repoId))
      const report = reports.get(f.repoId)
      if (Object.hasOwn(report?.falsePositives ?? {}, f.dedupeKey)) {
        warnings[f.id] = 'false-positive'
      } else if (report?.findings.some((finding) => finding.canMarkFalsePositive && finding.id === f.dedupeKey)) {
        warnings[f.id] = 'active'
      }
    }
    return warnings
  }

  setCredentialFalsePositive(repoId: string, id: string, ignored: boolean): HealthReport {
    const s = this.load(repoId)
    if (!s) throw new Error('health-not-checked')
    const finding = s.findings.find((f) => f.id === id && f.canMarkFalsePositive)
    if (ignored && !finding) throw new Error('health-credential-gone')
    const falsePositives = s.falsePositives ??= {}
    if (Object.hasOwn(falsePositives, id) === ignored) return this.view(repoId, s)

    if (ignored) {
      const item = this.d.followUps.all().find((f) => f.dedupeKey === id && OPEN.has(f.status))
      const dismissed = item && this.d.followUps.update(item.id, { status: 'dismissed' })
      falsePositives[id] = item && dismissed
        ? { id: item.id, status: item.status, ...(item.later ? { later: item.later } : {}), dismissedOn: dismissed.updatedOn }
        : null
    } else {
      const previous = falsePositives[id]
      const item = previous && this.d.followUps.all().find((f) => f.id === previous.id && f.status === 'dismissed' && f.updatedOn === previous.dismissedOn)
      if (item) this.d.followUps.update(item.id, { status: previous.status, ...(previous.later ? { later: previous.later } : {}) })
      delete falsePositives[id]
      if (finding) s.autoInboxed += this.ingest(repoId, [finding])
    }
    this.pointTrend(repoId, s)
    this.save(repoId, s)
    return this.view(repoId, s)
  }

  /** "Not needed" on a suggestion: hidden now and not suggested again. */
  dismissSuggestion(repoId: string, id: string): HealthReport {
    const s = this.load(repoId)
    if (!s) throw new Error('health-not-checked')
    const d = s.deeper?.find((x) => x.id === id)
    if (d) {
      d.status = 'dismissed'
      s.dismissed = [...new Set([...(s.dismissed ?? []), normalise(d.title)])]
      this.save(repoId, s)
    }
    return this.view(repoId, s)
  }

  cancelScan(repoId: string): void {
    this.scans.get(repoId)?.abort()
  }

  /**
   * Runs the agent over the hot files (quick), the files changed in main since the last scan
   * (changes), or what a suggestion names (focus). Only on a click; checks the daily budget first.
   */
  async scan(repoId: string, opts: { mode: HealthScanMode; suggestionId?: string; lenses?: HealthLens[] }): Promise<HealthReport> {
    if (this.scans.has(repoId)) throw new AgentError('cursor-busy')
    await this.report(repoId)
    if (this.scans.has(repoId)) throw new AgentError('cursor-busy')
    const settings = this.settings(repoId)
    if (!settings.localPath) throw new AgentError('no-local-clone')
    if (this.d.store().getUsage(today(this.now())).usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
    const s = this.load(repoId) as Stored
    const suggestion = opts.mode === 'focus' ? this.suggestions(s).find((d) => d.id === opts.suggestionId) : undefined
    if (opts.mode === 'focus' && !suggestion) throw new Error('health-suggestion-gone')
    const files = opts.mode === 'quick' ? (s.quickFiles ?? []) : opts.mode === 'changes' ? (s.changed ?? []) : (suggestion?.files ?? [])
    if (!files.length) throw new Error('health-nothing-to-scan')

    const ctrl = new AbortController()
    this.scans.set(repoId, ctrl)
    const depth = suggestion ? suggestion.depth : 0
    const emit = (p: { read: number; tokens: number; target?: string; done?: boolean }) =>
      this.d.emit?.({ type: 'health-progress', repoId, files: files.length, ...p })
    let read = 0
    let tokens = 0
    try {
      const rules = await this.d.rules(settings).catch(() => [] as RepoRule[])
      const known = [...(s.agentFindings ?? []), ...s.findings].map((f) => `${f.title}${f.where[0] ? ` (${f.where[0].path})` : ''}`)
      const lenses = suggestion ? [suggestion.lens] : (opts.lenses?.length ? opts.lenses : DEFAULT_LENSES)
      const reply = await this.d.agent().scanHealth({
        repo: settings.slug,
        files,
        ...(s.exclusions?.length ? { exclusions: s.exclusions } : {}),
        lenses,
        rules: rules.map((r) => ({ title: r.title, ...(r.globs?.length ? { globs: r.globs } : {}) })),
        known,
        ...(suggestion ? { focus: { title: suggestion.title, why: suggestion.why } } : {}),
        suggest: depth < MAX_DEPTH,
        model: settings.reviewModel,
        language: this.d.language(),
        cwd: settings.localPath,
        capTokens: DEFAULT_SCAN_CAP,
        signal: ctrl.signal,
        onProgress: (step) => {
          if (step.kind === 'tool' && step.status !== 'running') emit({ read: ++read, tokens, ...(step.target ? { target: step.target } : {}) })
          if (step.kind === 'tokens') tokens = step.total
        }
      })
      this.d.store().addUsage(today(this.now()), reply.tokens, reply.costUsd)
      return this.merge(repoId, settings, { mode: opts.mode, files, suggestion, reply })
    } finally {
      this.scans.delete(repoId)
      emit({ read, tokens, done: true })
    }
  }

  private merge(
    repoId: string,
    settings: RepoSettings,
    r: { mode: HealthScanMode; files: string[]; suggestion: HealthSuggestion | undefined; reply: Awaited<ReturnType<AgentProvider['scanHealth']>> }
  ): HealthReport {
    // the free checks may have run while the agent worked: build on what is stored now
    const s = this.load(repoId) as Stored
    const at = new Date(this.now()).toISOString()
    const scan: HealthScan = {
      id: `scan-${this.now().toString(36)}-${++this.seq}`,
      at,
      mode: r.mode,
      head: s.head,
      files: r.files.length,
      model: settings.reviewModel,
      tokens: r.reply.tokens,
      usd: r.reply.costUsd,
      capped: r.reply.capped,
      found: r.reply.findings.length,
      ...(r.suggestion ? { focus: r.suggestion.title } : {})
    }
    const seen = new Map((s.agentFindings ?? []).map((f) => [f.id, f.firstSeen]))
    const fresh: Kept[] = r.reply.findings.map((f) => ({ ...this.kept(repoId, f, seen.get(followUpKey(repoId, f)) ?? at), ...(r.mode === 'focus' ? { focus: true } : {}) }))
    // a scan of the same files replaces what an earlier scan said about them; a focused scan only adds
    const scanned = new Set(r.files)
    const keep = (s.agentFindings ?? []).filter((f) => r.mode === 'focus' || f.focus || !(f.where[0] && scanned.has(f.where[0].path)))
    const ids = new Set(fresh.map((f) => f.id))
    s.agentFindings = [...keep.filter((f) => !ids.has(f.id)), ...fresh]
    s.autoInboxed += this.ingest(repoId, fresh.filter(autoInbox))

    const dismissed = new Set(s.dismissed ?? [])
    const open = (s.deeper ?? []).filter((d) => d.status === 'open' && d.id !== r.suggestion?.id)
    const taken = new Set([...(s.deeper ?? []).map((d) => normalise(d.title)), ...dismissed])
    const depth = (r.suggestion?.depth ?? 0) + 1
    const added: HealthSuggestion[] = []
    for (const d of r.reply.deeper) {
      if (depth > MAX_DEPTH || open.length + added.length >= MAX_DEEPER || taken.has(normalise(d.title))) continue
      taken.add(normalise(d.title))
      added.push({ ...d, id: `dig-${this.now().toString(36)}-${++this.seq}`, depth, tokens: estimateScan(Math.max(4, d.files.length * 4), s.scans ?? []), status: 'open', scanId: scan.id })
    }
    s.deeper = [...(s.deeper ?? []).map((d) => (d.id === r.suggestion?.id ? { ...d, status: 'done' as const } : d)), ...added]
    s.scans = [...(s.scans ?? []), scan].slice(-SCANS_KEPT)
    s.changed = []
    this.pointTrend(repoId, s)
    this.save(repoId, s)
    return this.view(repoId, s)
  }

  private kept(repoId: string, f: ScanFinding, firstSeen: string): Kept {
    const k = followUpKey(repoId, f)
    return { ...f, id: k, dedupeKey: k, source: 'agent', firstSeen }
  }
}

function toFollowUp(f: FreeFinding): FoundFollowUp {
  const body = f.evidence ? `${f.body}\n\n${f.evidence}` : f.body
  return {
    dedupeKey: f.dedupeKey,
    draft: { title: f.title, body, category: f.category, priority: f.priority, ...(f.where.length ? { where: f.where } : {}), done: f.done },
    origin: { kind: 'health', author: f.source }
  }
}
