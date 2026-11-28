import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import type { RulesOverview, VibeApi } from '@shared/ipc'
import { homedir } from 'node:os'
import type { UiLanguage, AccountState, AgentKind, CursorTestResult, RepoSettings, RuleLayer, Severity, UserRef, VibeEvent } from '@shared/types'
import { SEVERITIES } from '@shared/types'
import { HARNESS_PATH, toHarnessYaml, triggerFromYaml } from '@shared/domain/harness'
import type { BitbucketProvider } from './providers/bitbucket/types'
import { FixtureBitbucketProvider } from './providers/bitbucket/fixture'
import { CloudBitbucketProvider } from './providers/bitbucket/cloud'
import type { AgentProvider } from './providers/agent/types'
import { UnavailableAgentProvider } from './providers/agent/types'
import { FakeAgentProvider } from './providers/agent/fake'
import { CursorAgentProvider } from './providers/agent/cursor'
import { AgentError, classifyAgentError } from './providers/agent/errors'
import { loadCursorSdk, type CursorSdk } from './providers/agent/sdk'
import { WorktreeManager } from './worktree'
import { LocalGitProvider } from './providers/git/local'
import { loadRepoRules } from './rules/loader'
import { MemoryStore } from './store/memory'
import type { Store } from './store/types'
import type { SecretVault } from './secrets'
import { PrService, today } from './prService'
import { buildDemoDataset, demoRepoSettings, ME } from './demo/data'
import { CANNED_ASSESSMENTS, DEMO_EPICS, demoChat } from './demo/assessments'

/** Things only the Electron shell can do; injected so the controller stays testable. */
export interface Platform {
  pickFolder(): Promise<string | null>
  saveFile(defaultPath: string, content: string): Promise<string | null>
  openExternal(url: string): Promise<void>
  /** opens a folder in the Cursor app */
  openInCursor(path: string): Promise<void>
}

export interface AppDeps {
  store: Store
  vault: SecretVault
  platform: Platform
  /** folder with fixtures/sample-repos */
  fixturesDir: string
  agentDelayMs?: number
  /** @cursor/sdk or the mock; loaded on first use */
  cursorSdk?: () => Promise<CursorSdk>
  /** where PR worktrees go, default ~/.vibeguard/wt */
  worktreeBase?: string
  /** fetch before creating a worktree; off in tests */
  gitFetch?: boolean
  emit?: (e: VibeEvent) => void
}

const K = {
  demo: 'account.demoMode',
  email: 'bitbucket.email',
  workspace: 'bitbucket.workspace',
  repos: 'repos',
  demoRepos: 'demo.repos',
  demoCursor: 'demo.withCursor',
  lang: 'ui.language',
  cursorMeta: 'cursor.meta'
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
      { level: 'company', source: 'Confluence (later)', enabled: false },
      { level: 'team', source: 'Confluence (later)', enabled: false },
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

export class AppController {
  private service!: PrService
  private bitbucket!: BitbucketProvider
  private agent!: AgentProvider
  private me: UserRef | null = null
  private readonly sdk: CursorSdk
  private readonly worktrees: WorktreeManager
  private login: AbortController | null = null

  constructor(private readonly d: AppDeps) {
    this.sdk = lazySdk(d.cursorSdk ?? (() => loadCursorSdk()))
    this.worktrees = new WorktreeManager({
      baseDir: d.worktreeBase ?? join(homedir(), '.vibeguard', 'wt'),
      fetch: d.gitFetch ?? true
    })
    this.rebuild()
  }

  private get language(): UiLanguage {
    return this.d.store.getJson<UiLanguage>(K.lang) ?? 'en'
  }

  private get demoWithCursor(): boolean {
    return this.d.store.getJson<boolean>(K.demoCursor) ?? false
  }

  private cursorAgent(snapshots: Store): AgentProvider | null {
    const apiKey = this.d.vault.get('cursor.apiKey')
    if (!apiKey) return null
    return new CursorAgentProvider({
      sdk: this.sdk,
      apiKey,
      language: () => this.language,
      chatIds: {
        get: (k) => snapshots.getJson<string>(`chatAgent:${k}`) ?? undefined,
        set: (k, id) => snapshots.setJson(`chatAgent:${k}`, id)
      }
    })
  }

  get demoMode(): boolean {
    return this.d.store.getJson<boolean>(K.demo) ?? true
  }

  private repos(): RepoSettings[] {
    if (this.demoMode) return this.d.store.getJson<RepoSettings[]>(K.demoRepos) ?? demoRepoSettings(this.d.fixturesDir)
    return this.d.store.getJson<RepoSettings[]>(K.repos) ?? []
  }

  private saveRepos(list: RepoSettings[]): void {
    this.d.store.setJson(this.demoMode ? K.demoRepos : K.repos, list)
  }

  private rebuild(): void {
    this.me = null
    this.agent?.dispose?.()
    let snapshots: Store
    if (this.demoMode) {
      const data = buildDemoDataset()
      this.bitbucket = new FixtureBitbucketProvider(data)
      // demo snapshots live in memory so demo assessments never mix with real ones
      snapshots = new MemoryStore()
      this.agent = (this.demoWithCursor && this.cursorAgent(snapshots)) || new FakeAgentProvider(this.d.agentDelayMs ?? 0)
      const repos = this.repos()
      for (const { pr } of data) {
        const ref = `${pr.repo}#${pr.id}`
        const canned = CANNED_ASSESSMENTS[ref]
        if (canned && pr.state === 'OPEN') {
          const model = repos.find((r) => r.slug === pr.repo)?.reviewModel ?? 'grok-4.20'
          snapshots.putAssessment({ ...structuredClone(canned), prKey: pr.key, commit: pr.headCommit, model, createdOn: pr.updatedOn })
        }
        const epic = DEMO_EPICS[ref]
        if (epic) snapshots.setJson(`epic:${pr.key}`, epic)
        const chat = demoChat(ref)
        if (chat.length) snapshots.appendChat(pr.key, chat)
      }
      snapshots.addUsage(today(Date.now()), 412_000, 0.31)
    } else {
      const email = this.d.store.getJson<string>(K.email)
      const token = this.d.vault.get('bitbucket.token')
      this.bitbucket = email && token ? new CloudBitbucketProvider({ email, token }) : new NotConfiguredBitbucket()
      snapshots = this.d.store
      this.agent = this.cursorAgent(snapshots) ?? new UnavailableAgentProvider()
    }
    this.service = new PrService({
      bitbucket: this.bitbucket,
      agent: this.agent,
      git: new LocalGitProvider(),
      snapshots,
      repos: () => this.repos(),
      loadRules: loadRepoRules,
      workspaces: this.worktrees,
      ...(this.d.emit ? { emit: this.d.emit } : {})
    })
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
        : await this.bitbucket.whoAmI().catch(() => ({ id: '', displayName: this.d.store.getJson<string>(K.email) ?? '' }))
    }
    const email = this.d.store.getJson<string>(K.email)
    const workspace = this.d.store.getJson<string>(K.workspace)
    return {
      demoMode: this.demoMode,
      me: this.me,
      connections: {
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
        secureStorage: this.d.vault.available()
      },
      demoWithCursor: this.demoWithCursor,
      agent: this.agent.kind as AgentKind,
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
      // Confluence layers: demo shows what the mockup shows; real mode has no Confluence yet
      if (this.demoMode) return { ...l, available: true, found: l.level === 'company' ? 'pages|23' : 'pages|1' }
      return { ...l, available: false, found: 'phase2' }
    })
    return { loaded, layers }
  }

  private repoById(repoId: string): RepoSettings {
    const r = this.repos().find((x) => x.id === repoId)
    if (!r) throw new Error(`Unknown repo ${repoId}`)
    return r
  }

  /** The object exposed over IPC. */
  api(): VibeApi {
    return {
      listPrs: (args) => this.service.listPrs(args),
      getPr: (key) => this.service.getPr(key),
      assess: (keys, opts) => this.service.assess(keys, opts),
      sendChat: (key, text, model, ref) => this.service.sendChat(key, text, model, ref),
      proposeChange: (key, request, model, revises, ref) => this.service.proposeChange(key, request, model, revises, ref),
      getChange: (key, id) => this.service.getChange(key, id),
      getPrDiff: (key) => this.service.prDiff(key),
      applyTarget: (key) => this.service.applyTarget(key),
      applyChange: (key, id, files) => this.service.applyChange(key, id, files),
      discardChange: (key, id) => this.service.discardChange(key, id),
      listModels: () => this.agent.listModels().catch(() => []),

      getRepos: async () => this.repos(),
      saveRepo: async (settings) => {
        const list = this.repos()
        const i = list.findIndex((r) => r.id === settings.id)
        if (i < 0) throw new Error(`Unknown repo ${settings.id}`)
        list[i] = settings
        this.saveRepos(list)
        return settings
      },
      addRepo: async ({ workspace, slug, localPath }) => {
        const list = this.repos()
        const id = `${workspace.trim()}/${slug.trim()}`
        if (list.some((r) => r.id === id)) throw new Error(`repo-exists`)
        let settings = defaultRepoSettings(workspace.trim(), slug.trim(), localPath)
        const yaml = localPath ? await readFile(join(localPath, HARNESS_PATH), 'utf8').catch(() => '') : ''
        if (yaml) settings = applyHarnessYaml(settings, yaml)
        this.saveRepos([...list, settings])
        return settings
      },
      pickFolder: () => this.d.platform.pickFolder(),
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
        if (kind === 'bitbucket') {
          this.d.vault.set('bitbucket.token', null)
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
      getUsageHistory: async (days) => this.service.usageHistory(Math.max(1, Math.min(90, days))),
      openInCursor: async (key) => {
        const path = await this.service.prepareWorkspace(key)
        await this.d.platform.openInCursor(path)
        return { path }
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

      openExternal: async (url) => {
        if (!/^https:\/\/(bitbucket\.org|[\w-]+\.atlassian\.net|id\.atlassian\.com|cursor\.com)\//.test(url)) {
          throw new Error('blocked-url')
        }
        await this.d.platform.openExternal(url)
      }
    }
  }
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
  getMergeChecks = async () => this.fail()
}
