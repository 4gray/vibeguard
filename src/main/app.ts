import { inside, Requirements } from './requirements'
import type { CaptureInput, CaptureResult } from '@shared/requirements'
import { findJiraKey } from '@shared/domain/jira'
import { createHash, randomBytes } from 'node:crypto'
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import type { RulesOverview, VibeApi } from '@shared/ipc'
import { homedir } from 'node:os'
import type { CompanyRules, PullRequest, RecentPr, UiLanguage, AccountState, AgentSelection, CursorTestResult, RepoSettings, RuleLayer, Severity, UserRef, VibeEvent } from '@shared/types'
import { SEVERITIES } from '@shared/types'
import { HARNESS_PATH, toHarnessYaml, triggerFromYaml } from '@shared/domain/harness'
import { githubRepoId, isGitHubRepo, prRepoId } from '@shared/domain/repoIdentity'
import { GitHubProvider } from './providers/github/cloud'
import { repoRef } from './providers/pullRequests'
import { DEVICE_URL, GitHubSession, type GitHubRegistration } from './providers/github/session'
import type { BitbucketProvider } from './providers/bitbucket/types'
import { FixtureBitbucketProvider } from './providers/bitbucket/fixture'
import { CloudBitbucketProvider } from './providers/bitbucket/cloud'
import type { AgentProvider } from './providers/agent/types'
import { UnavailableAgentProvider } from './providers/agent/types'
import { FakeAgentProvider } from './providers/agent/fake'
import { CursorAgentProvider } from './providers/agent/cursor'
import { CODEX_DEFAULT_MODEL, CodexAgentProvider } from './providers/agent/codex'
import type { CodexRpc } from './providers/agent/codexRpc'
import { AgentError, classifyAgentError } from './providers/agent/errors'
import { loadCursorSdk, type CursorSdk } from './providers/agent/sdk'
import { WorktreeManager, type SweepResult } from './worktree'
import { LocalGitProvider } from './providers/git/local'
import { loadRepoRules } from './rules/loader'
import { MemoryStore } from './store/memory'
import type { Store } from './store/types'
import type { SecretVault } from './secrets'
import { PrService, today } from './prService'
import { buildDemoDataset, demoRepoSettings, ME, WORKSPACE } from './demo/data'
import { CANNED_ASSESSMENTS, DEMO_EPICS, demoChat } from './demo/assessments'
import { DEMO_COMPANY_RULES, FixtureAtlassianProvider } from './demo/atlassian'
import { AtlassianContext } from './atlassianContext'
import { CloudAtlassianProvider, siteUrl } from './providers/atlassian/cloud'
import { AtlassianNotConfigured, type AtlassianProvider } from './providers/atlassian/types'
import { parseConfluenceRef } from '@shared/domain/atlassianText'
import { normalizeAppearance, type Appearance } from '@shared/themes'
import { FollowUpBox } from './followups'
import { RuleAdvisor } from './ruleAdvisor'
import { MetricsBox } from './metrics'
import { HealthBox } from './health'
import { changedSince, readRepoFacts } from './healthGit'
import { DEMO_CHANGED_FILES, demoRepoFacts } from './demo/health'
import { doNowRequest, handoffMarkdown, slugify } from '@shared/domain/followups'
import type { FollowUp, MemoryStatus } from '@shared/types'
import { MEMORY_STATUSES } from '@shared/types'
import { MemoryBox } from './memory'
import { demoLearnRuns, demoMemories } from './demo/memories'
import { demoRuleDecisions, demoRuleHistory } from './demo/rules'
import { memoriesMarkdown } from '@shared/domain/memory'
import type { LearnRun } from '@shared/ipc'
import type { SelfCheckReport } from '@shared/types'
import { SelfCheck, recordingFetch } from './selfCheck'
import { Watcher } from './watcher'
import { normalizeWatchPrefs, type WatchPrefs } from '@shared/domain/watch'
import { demoWatchEvents } from './demo/watch'
import type { RecordedResponse } from '@shared/domain/shapes'

/** Things only the Electron shell can do; injected so the controller stays testable. */
export interface Platform {
  durableCapture?: boolean
  captureConfig?: () => string | null
  pickFolder(): Promise<string | null>
  /** kind picks the dialog's file filter */
  saveFile(defaultPath: string, content: string, kind?: 'yaml' | 'markdown'): Promise<string | null>
  /** puts text on the clipboard; absent in tests */
  writeClipboard?(text: string): void
  openExternal(url: string): Promise<void>
  /** opens a folder in the Cursor app */
  openInCursor(path: string): Promise<void>
  revealPath?(path: string): void
  /** native theme and window background follow the chosen appearance */
  applyAppearance?(appearance: Appearance): void
  /** app, electron, os and arch for the self-check report */
  env?(): Record<string, string>
  /** whether the Cursor app can be opened */
  cursorApp?(): Promise<boolean>
}

export interface AppDeps {
  store: Store
  vault: SecretVault
  githubRegistration?: GitHubRegistration
  githubFetch?: typeof fetch
  platform: Platform
  /** folder with fixtures/sample-repos */
  fixturesDir: string
  agentDelayMs?: number
  /** @cursor/sdk or the mock; loaded on first use */
  cursorSdk?: () => Promise<CursorSdk>
  codexConnect?: () => Promise<CodexRpc>
  /** where PR worktrees go, default ~/.vibeguard/wt */
  worktreeBase?: string
  /** fetch before creating a worktree; off in tests */
  gitFetch?: boolean
  emit?: (e: VibeEvent) => void
  /** start the background watcher in real mode (the app does; tests do not) */
  watch?: boolean
  /** clean up PR worktrees shortly after start and then daily (the app does; tests do not) */
  worktreeSweep?: boolean
  /** when to ask Cursor again for a cost it had not reported; short in tests */
  lateCostDelaysMs?: number[]
}

/** how many recently viewed PRs are kept */
const RECENT_KEEP = 12

const K = {
  demo: 'account.demoMode',
  email: 'bitbucket.email',
  workspace: 'bitbucket.workspace',
  repos: 'repos',
  demoRepos: 'demo.repos',
  demoCursor: 'demo.withCursor',
  demoCodex: 'demo.withCodex',
  agent: 'agent.selection',
  lang: 'ui.language',
  appearance: 'ui.appearance',
  cursorMeta: 'cursor.meta',
  atlSite: 'atlassian.site',
  atlEmail: 'atlassian.email',
  company: 'company.rules',
  demoCompany: 'demo.company.rules',
  recent: 'recent.prs',
  demoRecent: 'demo.recent.prs',
  selfCheck: 'selfcheck.last',
  demoSelfCheck: 'demo.selfcheck.last',
  watch: 'watch.prefs'
}

interface CursorMeta {
  via: 'login' | 'key'
  email?: string
  expiresAt?: number
}

/** Calls the loader once, on the first SDK call, so the 20 MB SDK never loads in the fake demo. */
function lazySdk(load: () => Promise<CursorSdk>): CursorSdk {
  let p: Promise<CursorSdk> | null = null
  const get = () => (p ??= load().catch((e: unknown) => {
    p = null
    throw e
  }))
  return {
    kind: 'real',
    createAgent: async (o) => (await get()).createAgent(o),
    resumeAgent: async (id, o) => (await get()).resumeAgent(id, o),
    agentUsage: async (id, k) => (await get()).agentUsage(id, k),
    listModels: async (k) => (await get()).listModels(k),
    me: async (k) => (await get()).me(k),
    login: async (o) => (await get()).login(o)
  }
}

export function defaultRepoSettings(workspace: string, slug: string, localPath: string): RepoSettings {
  return {
    id: `${workspace}/${slug}`,
    workspace,
    slug,
    localPath,
    reviewModel: 'grok-4.20',
    chatModel: 'composer-2.5',
    evalTrigger: 'commit-no-draft',
    dailyBudgetUsd: 2,
    ruleLayers: [
      { level: 'company', source: 'Company rules', enabled: false },
      { level: 'team', source: 'Confluence', enabled: false },
      { level: 'repo', source: '.cursor/rules/*.mdc · AGENTS.md · .agents/', enabled: true },
      { level: 'skills', source: '.agents/skills/ · .cursor/skills/', enabled: false }
    ],
    bugbotAuthor: 'cursor-bugbot',
    bugbotBlocking: ['high', 'medium'],
    jiraKeyPattern: '[A-Z][A-Z0-9]+-\\d+',
    criticalPaths: [],
    migrationGlobs: ['migrations/**', '**/migrations/**'],
    plansGlob: 'plans/*.md'
  }
}

/** Applies a committed .agents/harness.yaml on top of defaults. Unknown keys are ignored. */
export function applyHarnessYaml(base: RepoSettings, text: string): RepoSettings {
  let y: Record<string, unknown>
  try {
    const parsed: unknown = parseYaml(text)
    if (!parsed || typeof parsed !== 'object') return base
    y = parsed as Record<string, unknown>
  } catch {
    return base
  }
  const out = structuredClone(base)
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const models = obj(y.models)
  out.reviewModel = str(models.review) ?? out.reviewModel
  out.chatModel = str(models.chat) ?? out.chatModel
  out.evalTrigger = triggerFromYaml(y.assess_on) ?? out.evalTrigger
  out.jiraKeyPattern = str(obj(y.jira).key) ?? out.jiraKeyPattern
  const acField = str(obj(y.jira).acceptance_field)
  if (acField) out.jiraAcceptanceField = acField
  if (Array.isArray(y.rules)) {
    for (const entry of y.rules.map(obj)) {
      const ref = str(entry.confluence)
      if (ref === 'company') out.ruleLayers = out.ruleLayers.map((l) => (l.level === 'company' ? { ...l, enabled: true } : l))
      else if (ref && parseConfluenceRef(ref)) {
        out.ruleLayers = out.ruleLayers.map((l) => (l.level === 'team' ? { ...l, enabled: true, ref, source: `Confluence ${ref}` } : l))
      }
    }
  }
  const bugbot = obj(y.bugbot)
  out.bugbotAuthor = str(bugbot.author) ?? out.bugbotAuthor
  if (Array.isArray(bugbot.blocking)) {
    out.bugbotBlocking = bugbot.blocking.filter((s): s is Severity => SEVERITIES.includes(s as Severity))
  }
  if (Array.isArray(y.critical_paths)) {
    out.criticalPaths = y.critical_paths
      .map(obj)
      .map((c) => ({ glob: str(c.glob) ?? '', label: str(c.label) ?? '' }))
      .filter((c) => c.glob)
  }
  if (Array.isArray(y.migrations)) out.migrationGlobs = y.migrations.map(String)
  out.plansGlob = str(y.plans) ?? out.plansGlob
  const budget = Number(obj(y.budget).daily_usd)
  if (Number.isFinite(budget) && budget > 0) out.dailyBudgetUsd = budget
  return out
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const SWEEP_FIRST_MS = 2 * 60_000
const SWEEP_EVERY_MS = DAY
/** what the worktree cleanup keeps; see `WorktreeManager.sweep` */
const SWEEP_POLICY = { closedIdleMs: DAY, idleMs: 14 * DAY, recentMs: HOUR, maxBytes: 10 * 1024 ** 3 }

function add(total: SweepResult, r: SweepResult): void {
  total.removed += r.removed
  total.freedBytes += r.freedBytes
}

export class AppController {
  private service!: PrService
  private bitbucket!: BitbucketProvider
  private readonly githubSession: GitHubSession
  private readonly github: GitHubProvider
  private agent!: AgentProvider
  private codex!: CodexAgentProvider
  private demoSnapshots?: Store
  private atlassian!: AtlassianContext
  private me: UserRef | null = null
  private readonly sdk: CursorSdk
  private readonly worktrees: WorktreeManager
  private readonly worktreeBase: string
  private readonly changesInProgress = new Set<string>()
  private sweepTimers: NodeJS.Timeout[] = []
  private login: AbortController | null = null
  private snapshots!: Store
  private requirements!: Requirements
  private readonly box = new FollowUpBox({ store: () => this.snapshots })
  private readonly memory = new MemoryBox({ store: () => this.snapshots })
  private readonly advisor = new RuleAdvisor({
    store: () => this.snapshots,
    agent: () => this.agent,
    repos: () => this.repos(),
    rules: (s) => this.service.rulesFor(s),
    memory: this.memory,
    demo: () => this.demoMode
  })
  private readonly metrics = new MetricsBox({
    store: () => this.snapshots,
    provider: (repoId) => isGitHubRepo(repoId) ? this.github : this.bitbucket,
    repos: () => this.repos()
  })
  private readonly health = new HealthBox({
    store: () => this.snapshots,
    repos: () => this.repos(),
    language: () => this.language,
    metrics: this.metrics,
    followUps: this.box,
    facts: async (s) => {
      // demo repos point into the app's fixtures, which are not clones: canned facts
      if (this.demoMode) return demoRepoFacts(s.id)
      if (!s.localPath || !(await this.worktrees.isGitRepo(s.localPath))) return null
      const storeKey = `health-credential-key:${s.id}` as const
      let key = this.d.vault.get(storeKey)
      if (!key && this.d.vault.available()) {
        try {
          const generated = randomBytes(32).toString('base64')
          this.d.vault.set(storeKey, generated)
          key = generated
        } catch {
          // Credential detection still runs if the encryption provider cannot save the key.
        }
      }
      return readRepoFacts(s.localPath, {
        ...(key ? { credentialKey: Buffer.from(key, 'base64') } : {}),
        ...(s.healthExclusions ? { exclusions: s.healthExclusions } : {})
      })
    },
    changedSince: async (s, commit) => {
      if (this.demoMode) return s.slug === 'payments-api' ? [...DEMO_CHANGED_FILES] : []
      return s.localPath && (await this.worktrees.isGitRepo(s.localPath)) ? changedSince(s.localPath, commit) : null
    },
    rules: async (s) => (s.localPath ? (await loadRepoRules(s.localPath)).rules : []),
    countIssues: (jql) => this.atlassian.countIssues(jql),
    agent: () => this.agent,
    emit: (e) => this.d.emit?.(e)
  })

  constructor(private readonly d: AppDeps) {
    this.githubSession = new GitHubSession(d.vault, d.githubRegistration, d.githubFetch)
    this.github = new GitHubProvider(this.githubSession)
    this.sdk = lazySdk(d.cursorSdk ?? (() => loadCursorSdk()))
    this.worktreeBase = d.worktreeBase ?? join(homedir(), '.vibeguard', 'wt')
    this.worktrees = new WorktreeManager({
      baseDir: this.worktreeBase,
      fetch: d.gitFetch ?? true
    })
    this.rebuild()
    if (d.worktreeSweep) {
      const run = (): void => void this.sweepWorktrees().catch(() => undefined)
      this.sweepTimers = [setTimeout(run, SWEEP_FIRST_MS), setInterval(run, SWEEP_EVERY_MS)]
      for (const timer of this.sweepTimers) timer.unref?.()
    }
  }

  /**
   * The daily cleanup of PR worktrees: a closed PR's go after a day unused, any after two
   * weeks, then the oldest until they fit the size cap. Repos whose PRs could not be listed
   * keep their worktrees from the closed rule.
   */
  async sweepWorktrees(): Promise<SweepResult> {
    const total: SweepResult = { removed: 0, freedBytes: 0, kept: 0, keptBytes: 0 }
    if (this.demoMode) return total
    const open = await this.service.openPrsForCleanup().catch(() => new Map<string, PullRequest[]>())
    const repos = this.repos().filter((r) => r.localPath)
    // the size cap is for all repos together: sweep each repo by the closed and idle rules, then the cap across all
    for (const repo of repos) {
      const prs = open.get(repo.id)
      const paths = prs ? new Set(prs.flatMap((pr) => [this.worktrees.pathFor(pr), this.worktrees.editPathFor(pr)])) : undefined
      add(total, await this.worktrees.sweep([repo.localPath], { ...SWEEP_POLICY, now: Date.now(), maxBytes: Infinity, ...(paths ? { open: paths } : {}) }))
    }
    const capped = await this.worktrees.sweep(repos.map((r) => r.localPath), { ...SWEEP_POLICY, now: Date.now(), idleMs: Infinity, closedIdleMs: Infinity })
    total.removed += capped.removed
    total.freedBytes += capped.freedBytes
    total.kept = capped.kept
    total.keptBytes = capped.keptBytes
    return total
  }

  dispose(): void {
    for (const timer of this.sweepTimers) clearTimeout(timer)
    this.watcher?.stop()
    this.requirements?.cancelAll()
    this.service?.cancelAgentRuns()
    this.login?.abort()
    if (this.agent?.kind !== 'codex') this.agent?.dispose?.()
    this.codex.dispose()
  }

  /** last appearance the window chose; main paints the window background with it before the renderer loads */
  appearance(): Appearance {
    return normalizeAppearance(this.d.store.getJson<Appearance>(K.appearance))
  }

  get language(): UiLanguage {
    return this.d.store.getJson<UiLanguage>(K.lang) ?? 'en'
  }

  private get demoWithCursor(): boolean {
    return this.d.store.getJson<boolean>(K.demoCursor) ?? false
  }

  private get selectedAgent(): AgentSelection {
    return this.d.store.getJson(K.agent) === 'codex' ? 'codex' : 'cursor'
  }

  private get demoWithCodex(): boolean {
    return this.d.store.getJson<boolean>(K.demoCodex) ?? false
  }

  private get useCodexModels(): boolean {
    return this.selectedAgent === 'codex' && (!this.demoMode || this.demoWithCodex)
  }

  private cursorAgent(snapshots: Store): AgentProvider | null {
    const apiKey = this.d.vault.get('cursor.apiKey')
    if (!apiKey) return null
    return new CursorAgentProvider({
      sdk: this.sdk,
      apiKey,
      language: () => this.language,
      ...(this.d.lateCostDelaysMs ? { lateCostDelaysMs: this.d.lateCostDelaysMs } : {}),
      chatIds: {
        get: (k) => snapshots.getJson<string>(`chatAgent:${k}`) ?? undefined,
        set: (k, id) => snapshots.setJson(`chatAgent:${k}`, id)
      }
    })
  }

  get demoMode(): boolean {
    return this.d.store.getJson<boolean>(K.demo) ?? true
  }

  private storedRepos(): RepoSettings[] {
    if (this.demoMode) return this.d.store.getJson<RepoSettings[]>(K.demoRepos) ?? demoRepoSettings(this.d.fixturesDir)
    return this.d.store.getJson<RepoSettings[]>(K.repos) ?? []
  }

  private codexModelsKey(repoId: string): string {
    return `${this.demoMode ? 'demo.' : ''}codex.models:${repoId}`
  }

  private repos(): RepoSettings[] {
    const repos = this.storedRepos()
    if (!this.useCodexModels) return repos
    return repos.map((repo) => ({
      ...repo,
      reviewModel: CODEX_DEFAULT_MODEL,
      chatModel: CODEX_DEFAULT_MODEL,
      ...this.d.store.getJson<Pick<RepoSettings, 'reviewModel' | 'chatModel'>>(this.codexModelsKey(repo.id))
    }))
  }

  private saveRepos(list: RepoSettings[]): void {
    const original = this.useCodexModels ? new Map(this.storedRepos().map((repo) => [repo.id, repo])) : null
    const saved = original ? list.map((repo) => {
      const cursor = original.get(repo.id)
      return cursor ? { ...repo, reviewModel: cursor.reviewModel, chatModel: cursor.chatModel } : repo
    }) : list
    this.d.store.setJson(this.demoMode ? K.demoRepos : K.repos, saved)
    this.service.invalidateRepos()
  }

  private rebuild(): void {
    this.me = null
    this.requirements?.cancelAll()
    this.service?.cancelAgentRuns()
    if (this.agent?.kind !== 'codex') this.agent?.dispose?.()
    this.codex?.dispose()
    const chatStore = this.demoMode ? (this.demoSnapshots ??= new MemoryStore()) : this.d.store
    this.codex = new CodexAgentProvider({
      connect: this.d.codexConnect,
      language: () => this.language,
      chats: {
        get: (key) => chatStore.getJson(`codex.chat:${key}`) ?? undefined,
        set: (key, session) => chatStore.setJson(`codex.chat:${key}`, session)
      }
    })
    let snapshots: Store
    if (this.demoMode) {
      const data = buildDemoDataset()
      this.bitbucket = new FixtureBitbucketProvider(data)
      // demo snapshots live in memory so demo assessments never mix with real ones
      snapshots = chatStore
      const firstDemo = !snapshots.getJson('demo.seeded')
      this.snapshots = snapshots
      const realAgent = this.selectedAgent === 'codex'
        ? this.demoWithCodex && this.codex
        : this.demoWithCursor && this.cursorAgent(snapshots)
      this.agent = realAgent || new FakeAgentProvider(this.d.agentDelayMs ?? 0)
      const repos = this.storedRepos()
      if (firstDemo) for (const { pr } of data) {
        const ref = `${pr.repo}#${pr.id}`
        const canned = CANNED_ASSESSMENTS[ref]
        if (canned && pr.state === 'OPEN') {
          const model = repos.find((r) => r.slug === pr.repo)?.reviewModel ?? 'grok-4.20'
          snapshots.putAssessment({ ...structuredClone(canned), prKey: pr.key, commit: pr.headCommit, model, createdOn: pr.updatedOn })
          const drafts = canned.followUps ?? []
          this.box.ingest(
            prRepoId(pr),
            pr,
            drafts.map((draft) => ({ draft, origin: { kind: 'assessment' as const, author: model, commit: pr.headCommit } }))
          )
        }
        const epic = DEMO_EPICS[ref]
        if (epic) snapshots.setJson(`epic:${pr.key}`, epic)
        const chat = demoChat(ref)
        if (chat.length) snapshots.appendChat(pr.key, chat)
        if (canned && pr.state === 'OPEN') {
          const answers = chat.filter((m) => m.role === 'agent').length
          snapshots.setJson(`spend:${pr.key}`, {
            assess: { runs: 1, tokens: canned.tokens, usd: canned.costUsd },
            ...(answers ? { chat: { runs: answers, tokens: answers * 7_400, usd: answers * 0.015 } } : {})
          })
        }
      }
      if (firstDemo) {
        for (const m of demoMemories()) snapshots.putMemory(m)
        for (const run of demoLearnRuns()) snapshots.setJson(`learn.run:${run.repoId}`, run)
        for (const a of demoRuleHistory()) snapshots.putAssessment(a)
        snapshots.setJson(`rules.notRelevant:${WORKSPACE}/payments-api`, demoRuleDecisions())
        snapshots.addUsage(today(Date.now()), 412_000, 0.31)
        snapshots.setJson('demo.seeded', true)
      }
      this.atlassian = new AtlassianContext(new FixtureAtlassianProvider(), snapshots, () => this.companyRules())
    } else {
      const email = this.d.store.getJson<string>(K.email)
      const token = this.d.vault.get('bitbucket.token')
      this.bitbucket = email && token ? new CloudBitbucketProvider({ email, token }) : new NotConfiguredBitbucket()
      snapshots = this.d.store
      this.demoSnapshots = undefined
      this.agent = this.selectedAgent === 'codex' ? this.codex : this.cursorAgent(snapshots) ?? new UnavailableAgentProvider()
      this.atlassian = new AtlassianContext(this.atlassianProvider(), snapshots, () => this.companyRules())
    }
    this.snapshots = snapshots
    this.service = new PrService({
      followUps: this.box,
      memory: this.memory,
      autoLearn: !this.demoMode,
      bitbucket: this.bitbucket,
      github: this.github,
      agent: this.agent,
      git: new LocalGitProvider(),
      snapshots,
      repos: () => this.repos(),
      loadRules: loadRepoRules,
      atlassian: this.atlassian,
      workspaces: this.worktrees,
      changesInProgress: this.changesInProgress,
      language: () => this.language,
      ...(this.d.emit ? { emit: this.d.emit } : {})
    })
    const service = this.service
    this.requirements = new Requirements({
      store: snapshots, repo: (id) => this.repoById(id), agent: this.agent, provider: this.atlassian.provider,
      jiraOrigin: this.demoMode ? 'https://acme.atlassian.net' : siteUrl(this.d.store.getJson<string>(K.atlSite) ?? ''),
      prs: (id) => service.openPullRequests(id), language: () => this.language, fallbackCwd: this.d.fixturesDir,
      onChange: () => this.d.emit?.({ type: 'requirements-changed' })
    })
    this.watcher?.stop()
    this.watcher = new Watcher({
      store: snapshots,
      list: async (role) => {
        const r = await this.service.listPrs({ state: 'OPEN', filter: { kind: role === 'author' ? 'mine' : 'review' }, sort: 'updated', refresh: true })
        return r.groups.flatMap((g) => g.rows)
      },
      stateOf: (key) => this.service.currentPrState(key),
      prefs: () => this.watchPrefs(),
      emit: (events, ready) => this.d.emit?.({ type: 'watch', events, badge: this.watchPrefs().badge && !this.demoMode ? ready : 0 })
    })
    if (this.demoMode) snapshots.setJson('watch.events', demoWatchEvents(Date.now()))
    else if (this.d.watch) {
      this.watcher.schedule()
      // a first look sets the baseline, so the next one can tell what changed
      void this.watcher.tick().catch(() => undefined)
    }
  }

  private watchPrefs(): WatchPrefs {
    return normalizeWatchPrefs(this.d.store.getJson<WatchPrefs>(K.watch))
  }

  private atlassianProvider(token = this.d.vault.get('atlassian.token')): AtlassianProvider {
    const site = this.d.store.getJson<string>(K.atlSite)
    const email = this.d.store.getJson<string>(K.atlEmail)
    return site && email && token ? new CloudAtlassianProvider({ site, email, token }) : new AtlassianNotConfigured()
  }

  private companyRules(): CompanyRules {
    if (this.demoMode) return this.d.store.getJson<CompanyRules>(K.demoCompany) ?? DEMO_COMPANY_RULES
    return this.d.store.getJson<CompanyRules>(K.company) ?? { sources: [] }
  }

  private cursorMeta(): CursorMeta | undefined {
    return this.d.store.getJson<CursorMeta>(K.cursorMeta) ?? undefined
  }

  private saveCursor(apiKey: string | null, meta: CursorMeta | null): void {
    this.d.vault.set('cursor.apiKey', apiKey)
    this.d.store.setJson(K.cursorMeta, meta)
    this.rebuild()
  }

  private async testCursor(): Promise<CursorTestResult> {
    const apiKey = this.d.vault.get('cursor.apiKey')
    if (!apiKey) return { ok: false, error: 'not-configured' }
    try {
      const me = await this.sdk.me(apiKey)
      // models.list is what a Free plan is refused on, so it is the real test
      const models = await this.sdk.listModels(apiKey)
      const name = [me.userFirstName, me.userLastName].filter(Boolean).join(' ') || me.userEmail || me.apiKeyName || ''
      return { ok: true, user: name, models: models.length }
    } catch (e) {
      const err = classifyAgentError(e)
      return { ok: false, error: err.message }
    }
  }

  private async account(): Promise<AccountState> {
    if (!this.me) {
      this.me = this.demoMode
        ? ME
        : await this.bitbucket.whoAmI().catch(async () =>
          (this.githubSession.status().login ? await this.github.whoAmI().catch(() => null) : null) ?? { id: '', displayName: this.d.store.getJson<string>(K.email) ?? '' })
    }
    const email = this.d.store.getJson<string>(K.email)
    const workspace = this.d.store.getJson<string>(K.workspace)
    const selectedAgent = this.selectedAgent
    const codex = selectedAgent === 'codex' ? await this.codex.connection() : undefined
    return {
      demoMode: this.demoMode,
      me: this.me,
      connections: {
        github: this.githubSession.status(),
        bitbucket: {
          configured: this.d.vault.has('bitbucket.token') && !!email,
          ...(email ? { email } : {}),
          ...(workspace ? { workspace } : {})
        },
        cursor: {
          configured: this.d.vault.has('cursor.apiKey'),
          ...(this.cursorMeta()?.via ? { via: this.cursorMeta()?.via } : {}),
          ...(this.cursorMeta()?.email ? { email: this.cursorMeta()?.email } : {}),
          ...(this.cursorMeta()?.expiresAt ? { expiresAt: this.cursorMeta()?.expiresAt } : {})
        },
        ...(codex ? { codex } : {}),
        atlassian: {
          configured: this.d.vault.has('atlassian.token') && !!this.d.store.getJson<string>(K.atlSite),
          ...(this.d.store.getJson<string>(K.atlSite) ? { site: this.d.store.getJson<string>(K.atlSite) } : {}),
          ...(this.d.store.getJson<string>(K.atlEmail) ? { email: this.d.store.getJson<string>(K.atlEmail) } : {})
        },
        secureStorage: this.d.vault.available()
      },
      demoWithCursor: this.demoWithCursor,
      demoWithCodex: this.demoWithCodex,
      selectedAgent,
      agent: this.agent.kind === 'codex' && codex?.status !== 'connected' ? 'unavailable' : this.agent.kind,
      language: this.language
    }
  }

  private async rulesOverview(repoId: string): Promise<RulesOverview> {
    const repo = this.repoById(repoId)
    const loaded = repo.localPath ? await loadRepoRules(repo.localPath) : { rules: [], duplicatesHidden: 0, skills: [] }
    const layers = repo.ruleLayers.map((l: RuleLayer) => {
      if (l.level === 'repo') {
        return { ...l, available: true, found: `${loaded.rules.length}|${loaded.duplicatesHidden}` }
      }
      if (l.level === 'skills') return { ...l, available: true, found: `skills|${loaded.skills.length}` }
      return { ...l, available: this.atlassian.configured, found: 'confluence' }
    })
    // Confluence layers: count the pages each one finds (cached, so this is cheap after the first look)
    for (const layer of layers) {
      if (layer.level !== 'company' && layer.level !== 'team') continue
      if (!this.atlassian.configured) {
        layer.found = 'no-atlassian'
        continue
      }
      const sources = layer.level === 'company' ? this.companyRules().sources : [parseConfluenceRef(layer.ref)].filter((x) => x !== null)
      if (!sources.length) {
        layer.found = layer.level === 'company' ? 'no-sources' : 'no-ref'
        continue
      }
      let pages = 0
      let failed = false
      for (const src of sources) {
        try {
          pages += (await this.atlassian.pages(src)).length
        } catch {
          failed = true
        }
      }
      layer.found = failed && !pages ? 'error' : `pages|${pages}`
    }
    return { loaded, layers }
  }

  /** plans/<slug>.md in a real clone; demo fixtures are never written to */
  private planTarget(f: FollowUp, clone: string): string | null {
    if (this.demoMode || !clone) return null
    const repo = this.repoById(f.repoId)
    const dir = (repo.plansGlob.split('/').slice(0, -1).join('/') || 'plans').replace(/[*?[\]{}]/g, '')
    return join(clone, dir || 'plans', `${slugify(f.title)}.md`)
  }

  private repoById(repoId: string): RepoSettings {
    const r = this.repos().find((x) => x.id === repoId)
    if (!r) throw new Error(`Unknown repo ${repoId}`)
    return r
  }

  /** Recently viewed PRs live in the main store, demo and real apart, so they survive restarts. */
  private recentKey(): string {
    return this.demoMode ? K.demoRecent : K.recent
  }

  private recordView(pr: PullRequest): void {
    const entry: RecentPr = {
      key: pr.key,
      repoId: prRepoId(pr),
      repo: pr.repo,
      id: pr.id,
      title: pr.title,
      state: pr.state,
      viewedAt: new Date().toISOString()
    }
    const rest = (this.d.store.getJson<RecentPr[]>(this.recentKey()) ?? []).filter((r) => r.key !== pr.key)
    this.d.store.setJson(this.recentKey(), [entry, ...rest].slice(0, RECENT_KEEP))
  }

  private recentPrs(): RecentPr[] {
    const repos = new Set(this.repos().map((r) => r.id))
    return (this.d.store.getJson<RecentPr[]>(this.recentKey()) ?? []).filter((r) => repos.has(r.repoId))
  }

  private selfChecking: Promise<SelfCheckReport> | null = null
  private watcher: Watcher | undefined

  /** One run at a time; a second call joins the one in progress. */
  private runSelfCheck(agentRun: boolean): Promise<SelfCheckReport> {
    this.selfChecking ??= this.selfCheckOnce(agentRun).finally(() => {
      this.selfChecking = null
      this.d.emit?.({ type: 'self-check', done: true })
    })
    return this.selfChecking
  }

  private async selfCheckOnce(agentRun: boolean): Promise<SelfCheckReport> {
    const records: RecordedResponse[] = []
    let bitbucket = this.bitbucket
    if (!this.demoMode) {
      const email = this.d.store.getJson<string>(K.email)
      const token = this.d.vault.get('bitbucket.token')
      // a fresh client of its own, so the responses are recorded and no cache hides a call
      if (email && token) bitbucket = new CloudBitbucketProvider({ email, token, fetch: recordingFetch(globalThis.fetch as never, records) })
    }
    const apiKey = this.d.vault.get('cursor.apiKey')
    const useCursor = this.selectedAgent === 'cursor' && apiKey && (!this.demoMode || this.demoWithCursor)
    const meta = this.cursorMeta()
    const report = await new SelfCheck({
      demo: this.demoMode,
      repos: this.repos(),
      bitbucket,
      records,
      worktrees: this.worktrees,
      loadRules: loadRepoRules,
      secureStorage: this.d.vault.available(),
      cursor: useCursor ? { sdk: this.sdk, apiKey, ...(meta?.via ? { via: meta.via } : {}), ...(meta?.expiresAt ? { expiresAt: meta.expiresAt } : {}) } : null,
      ...(this.selectedAgent === 'codex' ? { codex: this.codex } : {}),
      demoAgent: this.agent.kind === 'fake',
      atlassian: this.atlassian.provider,
      companySources: this.companyRules().sources,
      env: this.d.platform.env?.() ?? { os: process.platform, arch: process.arch },
      cursorApp: () => this.d.platform.cursorApp?.() ?? Promise.resolve(false),
      emit: (result) => this.d.emit?.({ type: 'self-check', result })
    }).run({ agentRun })
    this.d.store.setJson(this.demoMode ? K.demoSelfCheck : K.selfCheck, report)
    return report
  }

  /** The object exposed over IPC. */
  async capture(input: CaptureInput): Promise<CaptureResult> {
    if (this.demoMode) throw new Error('capture-exit-demo')
    if (!this.d.platform.durableCapture) throw new Error('capture-needs-sqlite')
    if (!isAbsolute(input.workspacePath)) throw new Error('capture-workspace-missing')
    const store = this.d.store
    const key = `requirements.capture:${input.requestId}`
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    const replay = () => {
      const saved = store.getJson<{ fingerprint: string; result: CaptureResult }>(key)
      if (saved && saved.fingerprint !== fingerprint) throw new Error('capture-id-reused')
      return saved?.result
    }
    const hit = replay()
    if (hit) return hit
    const requirements = this.requirements
    const workspace = await realpath(input.workspacePath).catch(() => '')
    if (!workspace) throw new Error('capture-workspace-missing')
    const candidates = await Promise.all(this.repos().map(async (repo) => {
      const paths = await this.worktrees.paths(repo.localPath)
      const roots = await Promise.all(paths.map((path) => realpath(path).catch(() => '')))
      return roots.some((root) => root && inside(root, workspace)) ? repo.id : null
    }))
    if (requirements !== this.requirements) throw new Error('capture-workspace-changed')
    const repos = candidates.filter((id): id is string => !!id)
    const repoId = input.repoId ? repos.find((id) => id === input.repoId) : repos.length === 1 ? repos[0] : undefined
    if (!repos.length) throw new Error('capture-workspace-unconfigured')
    if (!repoId) return { repos }
    const retry = replay()
    if (retry) return retry
    const { text, jira = '', url, instruction } = input
    const result = store.transaction(() => {
      const batch = requirements.create({
        repoId, text: text.trim() ? text : input.title ?? '', jira, ...(url ? { url } : {}), ...(instruction ? { instruction } : {})
      })
      const record = input.intent === 'task' ? this.box.add({
        repoId, title: input.title ?? (text.trim().split('\n')[0] || jira),
        body: [text, jira, url].filter(Boolean).join('\n\n'),
        category: 'refactor', priority: 2, origin: { kind: 'manual', requirementImportId: batch.id }
      }, null, key) : batch
      const host = input.intent === 'task' ? 'task' : 'import'
      const result = { id: record.id, url: `vibeguard://${host}/${record.id}` }
      store.setJson(key, { fingerprint, result })
      return result
    })
    this.d.emit?.({ type: 'requirements-changed' })
    if (input.intent === 'analyze') {
      try {
        await requirements.analyze(result.id, instruction ? { instruction } : {})
      } catch (error) {
        const analysisError = error instanceof Error && /^[a-z][a-z-]{1,60}$/.test(error.message) ? error.message : 'capture-analysis-failed'
        return { ...result, analysisError }
      } finally {
        this.d.emit?.({ type: 'requirements-changed' })
      }
    }
    return result
  }

  private followUpWithRequirements(f: FollowUp): FollowUp {
    const requirements = this.requirements.forFollowUp(f.repoId, f.id)
    if (!requirements.length) return f
    return {
      ...f,
      done: [...new Set([...(f.origin.requirementImportId ? [] : f.done ?? []), ...requirements.map((item) => item.text)])],
      body: [f.body, '## Imported requirements', ...requirements.flatMap((item) => [
        item.text, ...item.sources.map((source) => [source.title, source.url, source.quote].filter(Boolean).join(' · '))
      ])].join('\n\n')
    }
  }

  captureRoute(raw: string): string | null {
    const url = URL.parse(raw)
    const id = url?.pathname.slice(1)
    if (url?.protocol !== 'vibeguard:' || !id || !/^[a-z0-9-]+$/.test(id) || url.search || url.hash || url.username || url.password || url.port) return null
    try {
      if (url.host === 'task') {
        const f = this.box.get(id)
        return `/inbox/${f.status}/${f.id}`
      }
      if (url.host === 'import') {
        const batch = this.requirements.get(id)
        return `/inbox/imports/${batch.id}/${encodeURIComponent(batch.repoId)}`
      }
    } catch {
      return null
    }
    return null
  }

  api(): VibeApi {
    return {
      listPrs: (args) => this.service.listPrs(args),
      getPr: async (key) => {
        const d = await this.service.getPr(key)
        this.recordView(d.pr)
        return d
      },
      summarizeDescription: (key, opts) => this.service.summarizeDescription(key, opts),
      recentPrs: async () => this.recentPrs(),
      assess: (keys, opts) => this.service.assess(keys, opts),
      cancelAssess: async (key) => this.service.cancelAssess(key),
      assessing: async () => this.service.assessing(),
      recentAssessments: async () => this.service.recentAssessments(),
      markAssessmentsSeen: async (key) => this.service.markAssessmentsSeen(key),
      sendChat: (key, text, model, ref, threadId) => this.service.sendChat(key, text, model, ref, threadId),
      cancelChat: async (key) => this.service.cancelChat(key),
      proposeChange: (key, request, model, revises, ref, threadId) =>
        this.service.proposeChange(key, request, model, revises, ref, threadId),
      fixComments: (key, ids, model) => this.service.fixComments(key, ids, model),
      getChange: (key, id) => this.service.getChange(key, id),
      getPrDiff: (key) => this.service.prDiff(key),
      getStepLog: (key, pipelineId, stepId) => this.service.stepLog(key, pipelineId, stepId),
      listGitHubWorkflows: async (key) => {
        const pr = await this.service.pullRequest(key)
        return this.github.listWorkflows(repoRef(this.repoById(prRepoId(pr))), pr)
      },
      listGitHubJobs: async (key, runId) => {
        const pr = await this.service.pullRequest(key)
        return this.github.listWorkflowJobs(repoRef(this.repoById(prRepoId(pr))), pr, runId)
      },
      applyTarget: (key) => this.service.applyTarget(key),
      applyChange: (key, id, files) => this.service.applyChange(key, id, files),
      commitDraft: (key, id) => this.service.commitDraft(key, id),
      commitChange: (key, id, message, push) => this.service.commitChange(key, id, message, push),
      pushChange: (key, id) => this.service.pushChange(key, id),
      discardChange: (key, id) => this.service.discardChange(key, id),
      listModels: () => this.agent.listModels().catch(() => []),

      getRepos: async () => this.repos(),
      saveRepo: async (settings) => {
        const list = this.repos()
        const i = list.findIndex((r) => r.id === settings.id)
        if (i < 0) throw new Error(`Unknown repo ${settings.id}`)
        const repo = list[i]!
        const saved = isGitHubRepo(repo.id) ? { ...settings, workspace: repo.workspace, slug: repo.slug, localPath: repo.localPath } : settings
        if (this.useCodexModels) this.d.store.setJson(this.codexModelsKey(saved.id), { reviewModel: saved.reviewModel, chatModel: saved.chatModel })
        list[i] = saved
        this.saveRepos(list)
        return saved
      },
      addRepo: async ({ workspace, slug, localPath }) => {
        const demo = this.demoMode
        if (![workspace, slug].every((part) => /^[\w.-]+$/.test(part.trim()))) throw new Error('repo-name-invalid')
        let settings = defaultRepoSettings(workspace.trim(), slug.trim(), localPath)
        const yaml = localPath ? await readFile(join(localPath, HARNESS_PATH), 'utf8').catch(() => '') : ''
        if (yaml) settings = applyHarnessYaml(settings, yaml)
        if (this.demoMode !== demo) throw new Error('repo-mode-changed')
        const list = this.repos()
        if (list.some((r) => r.id === settings.id)) throw new Error('repo-exists')
        this.saveRepos([...list, settings])
        return settings
      },
      pickFolder: () => this.d.platform.pickFolder(),
      startGitHubLogin: () => this.githubSession.begin(),
      openGitHubDevicePage: () => this.d.platform.openExternal(DEVICE_URL),
      finishGitHubLogin: async () => {
        await this.githubSession.finish()
        this.github.resetAccess()
        this.service.invalidateRepos()
        this.me = null
        return this.account()
      },
      cancelGitHubLogin: async () => this.githubSession.cancel(),
      disconnectGitHub: async () => {
        this.githubSession.disconnect()
        this.github.resetAccess()
        this.service.invalidateRepos()
        this.me = null
        return this.account()
      },
      listGitHubInstallations: () => this.github.installations(true),
      openGitHubInstallation: async (id) => {
        const registration = this.githubSession.registration
        if (!registration) throw new Error('github-registration-missing')
        if (id === undefined) return this.d.platform.openExternal(registration.installUrl)
        const found = (await this.github.installations()).find((install) => install.id === id)
        if (!found) throw new Error('github-access')
        return this.d.platform.openExternal(found.settingsUrl)
      },
      importGitHubRepository: async (id) => {
        if (!Number.isSafeInteger(id) || id < 1) throw new Error('github-access')
        const repoId = githubRepoId(id)
        await this.github.installations(true)
        const { owner, name } = await this.github.repository(repoId)
        const repos = this.d.store.getJson<RepoSettings[]>(K.repos) ?? []
        const previous = repos.find((r) => r.id === repoId)
        const repo = { ...(previous ?? defaultRepoSettings(owner, name, '')), id: repoId, workspace: owner, slug: name }
        this.d.store.setJson(K.repos, previous ? repos.map((r) => r.id === repoId ? repo : r) : [...repos, repo])
        if (this.demoMode) {
          this.d.store.setJson(K.demo, false)
          this.rebuild()
        } else this.service.invalidateRepos()
        return repo
      },
      attachGitHubFolder: async (repoId) => {
        if (!isGitHubRepo(repoId) || this.demoMode) throw new Error('github-access')
        this.repoById(repoId)
        const folder = await this.d.platform.pickFolder()
        if (!folder) return null
        const localPath = await realpath(folder)
        const { owner, name } = await this.github.repository(repoId)
        if (!(await this.worktrees.githubRemote(localPath, owner, name))) throw new Error('github-remote-mismatch')
        const yaml = await readFile(join(localPath, HARNESS_PATH), 'utf8').catch(() => '')
        if (this.demoMode) throw new Error('repo-mode-changed')
        const current = this.repoById(repoId)
        const next = { ...current, workspace: owner, slug: name, localPath }
        const updated = yaml && !current.localPath ? applyHarnessYaml(next, yaml) : next
        this.saveRepos(this.repos().map((r) => r.id === repoId ? updated : r))
        return updated
      },

      getRulesOverview: (repoId) => this.rulesOverview(repoId),
      harnessYaml: async (repoId) => toHarnessYaml(this.repoById(repoId)),
      exportHarness: async (repoId) => {
        const repo = this.repoById(repoId)
        // demo repos point into the app's fixtures: never write there by default
        const dir = this.demoMode ? '' : repo.localPath
        const path = await this.d.platform.saveFile(dir ? join(dir, HARNESS_PATH) : 'harness.yaml', toHarnessYaml(repo))
        return path ? { path } : null
      },

      getAccount: () => this.account(),
      setAgent: async (agent) => {
        if (agent !== 'cursor' && agent !== 'codex') throw new Error('agent-unavailable')
        if (this.selectedAgent !== agent) {
          this.login?.abort()
          this.d.store.setJson(K.agent, agent)
          this.rebuild()
        }
        return this.account()
      },
      codexLogin: async () => {
        if (this.selectedAgent !== 'codex') throw new AgentError('agent-unavailable')
        await this.codex.login((url) => this.d.platform.openExternal(url))
        return this.account()
      },
      codexLoginCancel: async () => this.codex.cancelLogin(),
      setDemoWithCodex: async (on) => {
        this.d.store.setJson(K.demoCodex, on)
        this.rebuild()
        return this.account()
      },
      setDemoMode: async (on) => {
        this.d.store.setJson(K.demo, on)
        this.rebuild()
        return this.account()
      },
      saveBitbucket: async ({ email, token, workspace }) => {
        this.d.store.setJson(K.email, email.trim())
        this.d.store.setJson(K.workspace, workspace.trim())
        if (token) this.d.vault.set('bitbucket.token', token.trim())
        this.rebuild()
        return this.account()
      },
      saveCursorKey: async (key) => {
        this.saveCursor(key.trim(), { via: 'key' })
        return this.account()
      },
      clearConnection: async (kind) => {
        if (kind === 'bitbucket' || kind === 'atlassian') {
          this.d.vault.set(kind === 'bitbucket' ? 'bitbucket.token' : 'atlassian.token', null)
          this.rebuild()
        } else {
          this.saveCursor(null, null)
        }
        return this.account()
      },
      cursorLogin: async () => {
        if (!this.d.vault.available()) throw new Error('secure-storage-unavailable')
        this.login?.abort()
        const ctrl = new AbortController()
        this.login = ctrl
        try {
          const r = await this.sdk.login({
            openBrowser: (url) => this.d.platform.openExternal(url),
            onLoginUrl: (url) => this.d.emit?.({ type: 'login-url', url }),
            signal: ctrl.signal,
            store: null,
            apiKeyName: 'VibeGuard'
          })
          this.saveCursor(r.apiKey, { via: 'login', ...(r.email ? { email: r.email } : {}), expiresAt: r.apiKeyExpiresAtMs })
          return this.account()
        } catch (e) {
          throw ctrl.signal.aborted ? new AgentError('cursor-login-cancelled') : classifyAgentError(e)
        } finally {
          if (this.login === ctrl) this.login = null
        }
      },
      cursorLoginCancel: async () => {
        this.login?.abort()
      },
      testCursor: () => this.testCursor(),
      setDemoWithCursor: async (on) => {
        this.d.store.setJson(K.demoCursor, on)
        this.rebuild()
        return this.account()
      },
      setLanguage: async (lang) => {
        this.d.store.setJson(K.lang, lang === 'ru' ? 'ru' : 'en')
        return this.account()
      },
      setAppearance: async (next) => {
        const a = normalizeAppearance(next)
        this.d.store.setJson(K.appearance, a)
        this.d.platform.applyAppearance?.(a)
        return a
      },
      getUsageHistory: async (days) => this.service.usageHistory(Math.max(1, Math.min(90, days))),
      openInCursor: async (key) => {
        const path = await this.service.prepareWorkspace(key)
        await this.d.platform.openInCursor(path)
        return { path }
      },
      listWorktrees: async (repoId) => this.worktrees.list(this.repoById(repoId).localPath),
      worktreeUsage: async (repoId) => ({
        dir: this.worktreeBase,
        ...(await this.worktrees.usage(this.repoById(repoId).localPath))
      }),
      cleanWorktrees: async (repoId) => {
        const r = await this.worktrees.sweep([this.repoById(repoId).localPath], { ...SWEEP_POLICY, now: Date.now(), all: true })
        return { removed: r.removed, freedBytes: r.freedBytes, kept: r.kept }
      },
      openWorktree: async (repoId, path, app) => {
        const paths = await this.worktrees.paths(this.repoById(repoId).localPath)
        if (!paths.includes(path)) throw new AgentError('no-local-clone')
        if (app === 'cursor') await this.d.platform.openInCursor(path)
        if (app === 'finder') this.d.platform.revealPath?.(path)
      },
      saveAtlassian: async ({ site, email, token }) => {
        const host = siteUrl(site).replace(/^https:\/\//, '')
        if (!/^[\w-]+(\.[\w-]+)+$/.test(host)) throw new Error('atlassian-bad-site')
        this.d.store.setJson(K.atlSite, host)
        this.d.store.setJson(K.atlEmail, email.trim())
        if (token) this.d.vault.set('atlassian.token', token.trim())
        this.rebuild()
        return this.account()
      },
      testAtlassian: async () => {
        const provider = this.atlassianProvider()
        if (provider.kind === 'none') return { ok: false, error: 'not-configured' }
        try {
          const me = await provider.whoAmI()
          return { ok: true, user: me.displayName }
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : String(e) }
        }
      },
      getCompanyRules: (opts) => this.atlassian.overview(opts?.refresh ?? false),
      saveCompanyRules: async (rules) => {
        const sources = rules.sources
          .map((s) => ({ space: s.space.trim(), ...(s.label?.trim() ? { label: s.label.trim() } : {}) }))
          .filter((s) => /^[A-Za-z0-9_~-]+$/.test(s.space) && (!s.label || /^[\w.-]+$/.test(s.label)))
        this.d.store.setJson(this.demoMode ? K.demoCompany : K.company, { sources })
        return this.atlassian.overview()
      },
      previewConfluence: async (ref) => {
        const src = parseConfluenceRef(ref)
        if (!src) return { error: 'confluence-bad-ref' }
        if (!this.atlassian.configured) return { error: 'atlassian-not-configured' }
        try {
          return { pages: (await this.atlassian.pages(src)).length }
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) }
        }
      },
      getWatchPrefs: async () => this.watchPrefs(),
      saveWatchPrefs: async (prefs) => {
        this.d.store.setJson(K.watch, normalizeWatchPrefs(prefs))
        if (!this.demoMode) this.watcher?.schedule()
        return this.watchPrefs()
      },
      recentWatchEvents: async () => this.watcher?.recent() ?? [],
      watchNow: async () => (this.demoMode ? [] : ((await this.watcher?.tick()) ?? [])),
      testNotification: async () => {
        await this.watcher?.test()
      },
      runSelfCheck: (opts) => this.runSelfCheck(!!opts?.agentRun),
      lastSelfCheck: async () => this.d.store.getJson<SelfCheckReport>(this.demoMode ? K.demoSelfCheck : K.selfCheck) ?? null,
      selfCheckRunning: async () => this.selfChecking !== null,
      saveSelfCheckReport: async (markdown) => {
        const path = await this.d.platform.saveFile('vibeguard-self-check.md', markdown, 'markdown')
        return path ? { path } : null
      },
      copyText: async (text) => {
        this.d.platform.writeClipboard?.(text)
        return !!this.d.platform.writeClipboard
      },
      testBitbucket: async () => {
        const email = this.d.store.getJson<string>(K.email)
        const token = this.d.vault.get('bitbucket.token')
        if (!email || !token) return { ok: false, error: 'not-configured' }
        try {
          const me = await new CloudBitbucketProvider({ email, token }).whoAmI()
          return { ok: true, user: me.displayName }
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : String(e) }
        }
      },

      listRequirementImports: async (id) => this.requirements.ids(id).map((key) => this.requirements.get(key)),
      createRequirementImport: async (input) => this.requirements.create(input),
      analyzeRequirements: (id, options) => this.requirements.analyze(id, options),
      cancelRequirements: async (id) => this.requirements.cancel(id),
      decideRequirements: async (id, actions) => this.requirements.decide(id, actions),
      requirementPrs: async (id) => {
        const repo = this.repoById(id)
        return (await this.service.openPullRequests(id)).map((pr) => ({
          key: pr.key, title: pr.title, jiraKey: findJiraKey(repo.jiraKeyPattern, pr.sourceBranch, pr.title, pr.description)
        }))
      },
      linkRequirements: async (key, id, items) => {
        const requirements = this.requirements
        const pr = await this.service.pullRequest(key)
        if (pr.state !== 'OPEN') throw new Error('followup-pr-closed')
        requirements.link(key, prRepoId(pr), id, items)
      },
      listFollowUps: async () => {
        const prs = await this.service.prStates().catch(() => ({ open: new Set<string>(), merged: new Set<string>(), titles: new Map<string, string>() }))
        this.box.wake((k) => prs.merged.has(k))
        const items = this.box.all()
        return {
          items,
          credentialWarnings: this.health.credentialWarnings(items),
          counts: this.box.counts(),
          urgent: items.filter((f) => f.priority === 0 && (f.status === 'new' || f.status === 'queued')).length,
          repos: this.repos().map((r) => ({ id: r.id, slug: r.slug })),
          openPrs: items.flatMap((f) => (f.prKey && prs.open.has(f.prKey) ? [f.prKey] : [])).filter((k, i, a) => a.indexOf(k) === i),
          prTitles: Object.fromEntries(items.flatMap((f) => (f.prKey && prs.titles.has(f.prKey) ? [[f.prKey, prs.titles.get(f.prKey) as string]] : [])))
        }
      },
      addFollowUp: async (input) => {
        this.repoById(input.repoId)
        const pr = input.prKey ? await this.service.prRef(input.prKey) : null
        return this.box.add(input, pr)
      },
      updateFollowUp: async (id, patch) => this.box.update(id, patch),
      followUpHandoff: async (id) => {
        const f = this.box.get(id)
        const { ctx, clone } = await this.service.handoffContext(f)
        return { markdown: handoffMarkdown(this.followUpWithRequirements(f), ctx), target: this.planTarget(f, clone) }
      },
      saveFollowUpHandoff: async (id) => {
        const f = this.box.get(id)
        const { ctx, clone } = await this.service.handoffContext(f)
        const md = handoffMarkdown(this.followUpWithRequirements(f), ctx)
        const target = this.planTarget(f, clone)
        let path: string | null
        if (target) {
          await mkdir(join(target, '..'), { recursive: true })
          path = await uniquePath(target)
          await writeFile(path, md, 'utf8')
        } else {
          path = await this.d.platform.saveFile(`${slugify(f.title)}.md`, md, 'markdown')
        }
        if (!path) return null
        this.box.mark(id, { status: 'handed-off', handoff: { at: new Date().toISOString(), savedTo: path } })
        return { path }
      },
      startFollowUp: async (id, model) => {
        const f = this.box.get(id)
        if (!f.prKey) throw new Error('followup-no-pr')
        const pr = await this.service.prRef(f.prKey)
        if (pr.state !== 'OPEN') throw new Error('followup-pr-closed')
        const settings = this.repoById(f.repoId)
        const r = await this.service.proposeChange(f.prKey, doNowRequest(this.followUpWithRequirements(f)), model || settings.chatModel)
        this.box.mark(id, { status: 'queued', ...(r.change ? { changeId: r.change.id } : {}) })
        return { prKey: f.prKey, changeId: r.change?.id ?? null }
      },
      openFollowUpInCursor: async (id) => {
        const f = this.box.get(id)
        const { ctx, clone } = await this.service.handoffContext(f)
        const pr = f.prKey ? await this.service.prRef(f.prKey) : null
        const path = pr?.state === 'OPEN' ? await this.service.prepareWorkspace(pr.key) : clone
        if (!path) throw new Error('no-local-clone')
        await this.d.platform.openInCursor(path)
        const copied = !!this.d.platform.writeClipboard
        this.d.platform.writeClipboard?.(handoffMarkdown(this.followUpWithRequirements(f), ctx))
        this.box.mark(id, { status: 'handed-off', handoff: { at: new Date().toISOString() } })
        return { path, copied }
      },
      jiraDraft: async (id, draft) => this.service.jiraDraft(this.box.get(id), draft),
      rewriteJiraDraft: async (id, draft) => this.service.rewriteJiraDraft(this.box.get(id), draft),
      createJiraIssue: async (id, draft) => {
        const r = await this.service.createJiraIssue(this.box.get(id), draft)
        const item = this.box.mark(id, { status: 'handed-off', jira: { key: r.key, url: r.url, at: new Date().toISOString() } })
        return { ...r, item }
      },
      markRuleNotRelevant: async (prKey, rule, on) => this.advisor.markNotRelevant(prKey, rule, on),
      listRuleSuggestions: (repoId) => this.advisor.list(repoId),
      writeRuleSuggestion: (repoId, id) => this.advisor.write(repoId, id),
      applyRuleSuggestion: (repoId, id, edited) => this.advisor.apply(repoId, id, edited),
      dismissRuleSuggestion: (repoId, id, on) => this.advisor.dismiss(repoId, id, on),
      ruleFromMemory: (memoryId, repoId) => this.advisor.fromMemory(memoryId, repoId),

      listMemories: async () => {
        const items = this.memory.all()
        const runs = this.repos()
          .map((r) => this.service.lastLearnRun(r.id))
          .filter((x): x is LearnRun => !!x)
          .sort((a, b) => b.at.localeCompare(a.at))
        const counts = Object.fromEntries(MEMORY_STATUSES.map((s) => [s, 0])) as Record<MemoryStatus, number>
        for (const m of items) counts[m.status]++
        const lastRun = runs[0]
        return {
          items,
          counts,
          repos: this.repos().map((r) => {
            const run = this.service.lastLearnRun(r.id)
            return { id: r.id, slug: r.slug, learning: r.learning !== false, ...(run ? { lastRun: run } : {}) }
          }),
          ...(lastRun ? { lastRun } : {}),
          running: this.service.learningNow
        }
      },
      updateMemory: async (id, patch) => {
        if (patch.repoId) this.repoById(patch.repoId)
        return this.memory.update(id, patch)
      },
      forgetMemory: async (id) => this.memory.forget(id),
      learnMemories: (repoId) => this.service.learn(repoId ? { repoId } : {}),
      setLearning: async (repoId, on) => {
        const list = this.repos()
        const i = list.findIndex((r) => r.id === repoId)
        if (i < 0) throw new Error(`Unknown repo ${repoId}`)
        list[i] = { ...(list[i] as RepoSettings), learning: on }
        this.saveRepos(list)
      },
      exportMemories: async () => {
        const slug = (id: string) => this.repos().find((r) => r.id === id)?.slug ?? id
        const path = await this.d.platform.saveFile('vibeguard-memory.md', memoriesMarkdown(this.memory.all(), slug), 'markdown')
        return path ? { path } : null
      },

      getRepoMetrics: async (repoId, opts) => this.metrics.metrics(repoId, opts),
      getPrJourney: async (key) => this.metrics.journey(await this.service.pullRequest(key)),
      getHealth: async (repoId, opts) => this.health.report(repoId, opts ?? {}),
      healthToInbox: async (repoId, ids) => this.health.toInbox(repoId, ids),
      scanHealth: async (repoId, opts) => this.health.scan(repoId, opts),
      cancelHealthScan: async (repoId) => this.health.cancelScan(repoId),
      setHealthCredentialFalsePositive: async (repoId, id, ignored) => this.health.setCredentialFalsePositive(repoId, id, ignored),
      dismissHealthSuggestion: async (repoId, id) => this.health.dismissSuggestion(repoId, id),
      getCursorCaptureConfig: async () => this.d.platform.captureConfig?.() ?? null,
      openRequirementSource: async (id, url) => {
        const batch = this.requirements.get(id)
        if (URL.parse(url)?.protocol !== 'https:' || !batch.revisions.some((r) => r.sources.some((s) => s.url === url))) {
          throw new Error('blocked-url')
        }
        await this.d.platform.openExternal(url)
      },
      openExternal: async (url) => {
        const site = this.d.store.getJson<string>(K.atlSite)
        const ownSite = !!site && url.startsWith(`https://${site}/`)
        if (!ownSite && !/^https:\/\/(github\.com|bitbucket\.org|[\w-]+\.atlassian\.net|id\.atlassian\.com|cursor\.com)\//.test(url)) {
          throw new Error('blocked-url')
        }
        await this.d.platform.openExternal(url)
      }
    }
  }
}

/** a.md → a-2.md → a-3.md: a handoff never overwrites an earlier one */
async function uniquePath(path: string): Promise<string> {
  const exists = (p: string) => access(p).then(() => true, () => false)
  if (!(await exists(path))) return path
  for (let n = 2; n < 100; n++) {
    const p = path.replace(/\.md$/, `-${n}.md`)
    if (!(await exists(p))) return p
  }
  return path
}

/** Real mode without credentials: every call fails with a code the UI turns into "connect Bitbucket". */
class NotConfiguredBitbucket implements BitbucketProvider {
  readonly kind = 'cloud' as const
  private fail(): never {
    throw new Error('bitbucket-not-configured')
  }
  whoAmI = async () => this.fail()
  listMyPullRequests = async () => this.fail()
  getPullRequest = async () => this.fail()
  getDiffStat = async () => this.fail()
  listComments = async () => this.fail()
  listPipelines = async () => this.fail()
  listPipelineSteps = async () => this.fail()
  getStepLog = async () => this.fail()
  getMergeChecks = async () => this.fail()
  listRepoPullRequests = async () => this.fail()
  listActivity = async () => this.fail()
  listRepoPipelines = async () => this.fail()
}
