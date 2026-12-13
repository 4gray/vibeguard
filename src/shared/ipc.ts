import type { GitHubDeviceCode, GitHubInstallation, GitHubWorkflowRun, PipelineStep, PrComment } from './types'
import type { LinkedRequirement, RequirementAction, RequirementImport, RequirementImportInput } from './requirements'
import type { Appearance } from './themes'
import type { WatchEvent, WatchPrefs } from './domain/watch'
import type {
  AssessNotice,
  Memory,
  MemoryKind,
  MemoryScope,
  MemoryStatus,
  UiLanguage,
  AccountState,
  AgentKind,
  AgentSelection,
  CursorTestResult,
  CompanyRules,
  CompanyRulesOverview,
  JiraIssue,
  Assessment,
  BugbotNote,
  ChatMessage,
  ChangeFile,
  ChangeProposal,
  DescriptionSummary,
  RecentPr,
  ApplyTarget,
  LineRef,
  DiffStat,
  MergeChecks,
  Pipeline,
  PrState,
  PullRequest,
  Readiness,
  RepoSettings,
  Risk,
  RuleLayer,
  RulesLoadResult,
  Severity,
  Stack,
  StepLog,
  Usage,
  FollowUp,
  FollowUpCategory,
  FollowUpOrigin,
  FollowUpPriority,
  FollowUpStatus,
  FollowUpWhere,
  JiraDraft,
  JiraFieldInfo,
  JiraProjectMeta,
  RulePatch,
  RuleSuggestion,
  HealthLens,
  HealthReport,
  HealthScanMode,
  MetricsScope,
  PrJourney,
  RepoMetrics,
  ReviewNote,
  SelfCheckReport
} from './types'

export type PrFilter =
  | { kind: 'mine' }
  | { kind: 'review' }
  | { kind: 'blocking' }
  | { kind: 'repo'; repoId: string }
  | { kind: 'epic'; key: string }

export type PrSort = 'readiness' | 'updated'

export interface PrRow {
  key: string
  repoId: string
  repo: string
  id: number
  title: string
  sourceBranch: string
  destinationBranch: string
  /** short label from the branch, e.g. refunds/2-service → "service" */
  shortLabel: string
  state: PrState
  draft: boolean
  updatedOn: string
  readiness: Readiness
  risk: Risk
  pipeline: { status: Pipeline['status'] | 'none'; failedStep?: string }
  review: { approved: number; required: number; changesRequested: boolean }
  bugbot: Partial<Record<Severity, number>>
  /** all comments, Bugbot's included */
  comments: number
  jiraKey: string | null
  assessed: boolean
  assessmentStale: boolean
  stackId: string
  /** position inside a multi-PR stack, for drawing the stack line */
  stackPos: 'first' | 'middle' | 'last' | 'single'
}

export interface PrGroup {
  kind: 'stack' | 'singles'
  stack?: Stack
  rows: PrRow[]
}

export interface RailCounts {
  mine: number
  review: number
  blocking: number
  repos: { id: string; slug: string; count: number }[]
  epics: { key: string; title: string; count: number }[]
}

export interface PrListResult {
  groups: PrGroup[]
  counts: Record<PrState, number>
  needsAssessment: string[]
  rail: RailCounts
  /** my open PRs, for the detail-screen rail */
  mineOpen: { key: string; id: number; shortLabel: string; readiness: Readiness }[]
  fetchedAt: string
  usage: Usage
  source: 'demo' | 'cloud'
  /** closed PRs in this view that GitHub counted but the list did not load (only the latest page is read) */
  older?: number
  notice?: 'not-configured' | 'no-repos'
  errors: string[]
}

export interface StackRailItem {
  label: string
  key?: string
  id?: number
  /** done = base branch or a PR that is ready / merged */
  state: 'done' | 'current' | 'open'
}

export interface LocalWorktree {
  path: string
  branch: string | null
  head: string | null
  changed: number | null
}

/** PR worktrees VibeGuard made for one clone, and what they take on disk */
export interface WorktreeUsage {
  /** where they live, e.g. ~/.vibeguard/wt */
  dir: string
  count: number
  bytes: number
}

export interface WorktreeCleanup {
  removed: number
  freedBytes: number
  /** left in place: used in the last hour or with local edits */
  kept: number
}

export interface PrDetail {
  row: PrRow
  pr: PullRequest
  diff: DiffStat
  pipeline: Pipeline | null
  mergeChecks: MergeChecks
  github?: { unavailable: { files: boolean; comments: boolean }; comments: PrComment[] }
  bugbotNotes: BugbotNote[]
  openDiscussions: number
  /** open root comments by people other than the author, newest last */
  reviewNotes: ReviewNote[]
  assessment: Assessment | null
  requirements?: LinkedRequirement[]
  requirementsStale?: boolean
  /** the PR's Jira issue, when Atlassian is connected (fixtures in demo) */
  jira: JiraIssue | null
  stackRail: StackRailItem[]
  worktreePath: string
  chat: ChatMessage[]
  /** the saved summary of the description; stale when the description (or language) changed since */
  descriptionSummary: (DescriptionSummary & { stale: boolean }) | null
  /** changes proposed in this PR's chat, by id */
  changes: Record<string, ChangeProposal>
  models: string[]
  settings: RepoSettings
  agentAvailable: boolean
  agentKind: AgentKind
  /** follow-ups that came from this PR, any status */
  followUps: FollowUp[]
  /** rule titles marked "not relevant" on this PR */
  notRelevant: string[]
}

export interface FollowUpList {
  items: FollowUp[]
  /** Current Health credential actions, keyed by Inbox item ID. */
  credentialWarnings: Record<string, 'active' | 'false-positive'>
  counts: Record<FollowUpStatus, number>
  /** P0 items still open: the rail shows them in the fail colour */
  urgent: number
  repos: { id: string; slug: string }[]
  /** PRs of these items that are still open: "Do now" works only on them */
  openPrs: string[]
  /** titles of the PRs these items came from, for the Inbox group rows */
  prTitles: Record<string, string>
}

export interface NewFollowUp {
  repoId: string
  prKey?: string
  title: string
  body?: string
  category: FollowUpCategory
  priority: FollowUpPriority
  done?: string[]
  where?: FollowUpWhere[]
  origin?: FollowUpOrigin
}

export interface FollowUpPatch {
  title?: string
  body?: string
  category?: FollowUpCategory
  priority?: FollowUpPriority
  status?: FollowUpStatus
  later?: { until?: string; untilMerged?: boolean }
  dismissReason?: string
}

export interface MemoryList {
  items: Memory[]
  counts: Record<MemoryStatus, number>
  repos: { id: string; slug: string; learning: boolean; lastRun?: LearnRun }[]
  /** the newest learning run over all repos */
  lastRun?: LearnRun
  /** a learning run is going on now */
  running: boolean
}

export interface LearnRun {
  at: string
  repoId: string
  /** the PR whose merge or decline started it; absent for "Learn now" */
  after?: { id: number; state: 'MERGED' | 'DECLINED' }
  proposed: number
  error?: string
}

export interface MemoryPatch {
  text?: string
  kind?: MemoryKind
  scope?: MemoryScope
  repoId?: string
  /** empty array clears */
  globs?: string[]
  /** null clears */
  jiraProject?: string | null
  /** accept: proposed → active; reject: proposed → archived (never proposed again); archive / restore */
  action?: 'accept' | 'reject' | 'archive' | 'restore'
}

export interface JiraDraftView {
  draft: JiraDraft
  /** null when Jira did not answer: the form still works, Create then fails with Jira's reason */
  meta: JiraProjectMeta | null
  /** the repo's acceptance field exists in this project, so the criteria go there */
  acceptanceInField: boolean
  /** required fields only the user can fill */
  extra: JiraFieldInfo[]
  /** the active sprint of the repo's board, when the draft is for the repo's project; null: no active sprint */
  sprint?: string | null
  /** accepted memories about this project's tickets, for "Rewrite" */
  notes: number
  /** why the project's fields could not be read */
  error?: string
}

export interface RuleSuggestionList {
  items: RuleSuggestion[]
  /** what the numbers come from: the latest assessment of each PR, and "not relevant" marks */
  basis: { assessments: number; decisions: number; since?: string }
  rules: number
  open: number
  /** demo: Apply marks a suggestion applied without writing the fixtures */
  demo: boolean
}

export interface JiraIssueCreated {
  key: string
  url: string
  /** the sprint the issue went to */
  sprint?: string
  /** steps after the create that failed: jira-link-failed, jira-sprint-failed, jira-no-sprint */
  warnings: string[]
  item: FollowUp
}

export interface FollowUpHandoff {
  markdown: string
  /** where "Save to plans" writes in the local clone; null when there is no clone (a dialog asks) */
  target: string | null
}

export interface RulesOverview {
  loaded: RulesLoadResult
  layers: (RuleLayer & { found: string; available: boolean })[]
}

export interface ListArgs {
  state: PrState
  filter: PrFilter
  sort: PrSort
  query?: string
}

/** Everything the renderer can ask the main process. Implemented in src/main/api.ts, exposed by preload. */
export interface VibeApi {
  listPrs(args: ListArgs & { refresh?: boolean }): Promise<PrListResult>
  getPr(key: string): Promise<PrDetail>
  /** force: re-run even when the head commit, rules and model are unchanged */
  assess(keys: string[], opts?: { force?: boolean }): Promise<{ assessed: string[]; cached: string[]; errors: string[] }>
  /** stops a running assessment; false when none was running */
  cancelAssess(key: string): Promise<boolean>
  /** PR keys with an assessment running now (the live steps come as assess-progress events) */
  assessing(): Promise<string[]>
  /** finished assessments, newest first */
  recentAssessments(): Promise<AssessNotice[]>
  /** marks notices read: one PR's, or all */
  markAssessmentsSeen(prKey?: string): Promise<AssessNotice[]>
  /** ref: the question is about these diff lines; threadId: a follow-up in the thread that question opened */
  sendChat(key: string, text: string, model: string, ref?: LineRef, threadId?: string): Promise<ChatMessage[]>
  cancelChat(key: string): Promise<void>
  /** the agent edits a scratch copy of the PR head; `revises`: build on top of that change */
  proposeChange(
    key: string,
    request: string,
    model: string,
    revises?: string,
    ref?: LineRef,
    threadId?: string
  ): Promise<{ chat: ChatMessage[]; change: ChangeProposal | null }>
  /** "Fix" on Bugbot notes or review comments (by comment id): one change for all of them */
  fixComments(key: string, commentIds: number[], model: string): Promise<{ chat: ChatMessage[]; change: ChangeProposal | null }>
  /** the agent summarises the PR description; cached by description, so a repeat call is free */
  summarizeDescription(key: string, opts?: { force?: boolean }): Promise<DescriptionSummary>
  /** PRs opened in the app lately, newest first, from the configured repos */
  recentPrs(): Promise<RecentPr[]>
  getChange(key: string, id: string): Promise<ChangeProposal>
  /** the PR's own diff by file; source 'none' when there is no local clone to diff */
  getPrDiff(key: string): Promise<{ files: ChangeFile[]; source: 'git' | 'github' | 'demo' | 'none' }>
  /** one pipeline step's log, with the pipeline's steps as they are now */
  getStepLog(key: string, pipelineId: string, stepId: string): Promise<StepLog>
  listGitHubWorkflows(key: string): Promise<GitHubWorkflowRun[]>
  listGitHubJobs(key: string, runId: string): Promise<PipelineStep[]>
  applyTarget(key: string): Promise<ApplyTarget>
  /** writes the selected files of the change into the local clone, uncommitted */
  applyChange(key: string, id: string, files: string[]): Promise<ChangeProposal>
  /** the suggested message for committing an applied change */
  commitDraft(key: string, id: string): Promise<string>
  /** commits the applied files in the checkout, then pushes when asked */
  commitChange(key: string, id: string, message: string, push: boolean): Promise<ChangeProposal>
  /** pushes a committed change again after a failed push */
  pushChange(key: string, id: string): Promise<ChangeProposal>
  discardChange(key: string, id: string): Promise<ChangeProposal>
  listModels(): Promise<string[]>

  getRepos(): Promise<RepoSettings[]>
  saveRepo(settings: RepoSettings): Promise<RepoSettings>
  addRepo(input: { workspace: string; slug: string; localPath: string }): Promise<RepoSettings>
  pickFolder(): Promise<string | null>
  startGitHubLogin(): Promise<GitHubDeviceCode>
  openGitHubDevicePage(): Promise<void>
  finishGitHubLogin(): Promise<AccountState>
  cancelGitHubLogin(): Promise<void>
  disconnectGitHub(): Promise<AccountState>
  listGitHubInstallations(): Promise<GitHubInstallation[]>
  openGitHubInstallation(id?: number): Promise<void>
  importGitHubRepository(id: number): Promise<RepoSettings>
  attachGitHubFolder(repoId: string): Promise<RepoSettings | null>
  getRulesOverview(repoId: string): Promise<RulesOverview>
  harnessYaml(repoId: string): Promise<string>
  exportHarness(repoId: string): Promise<{ path: string } | null>

  getAccount(): Promise<AccountState>
  setAgent(agent: AgentSelection): Promise<AccountState>
  codexLogin(): Promise<AccountState>
  codexLoginCancel(): Promise<void>
  setDemoWithCodex(on: boolean): Promise<AccountState>
  setDemoMode(on: boolean): Promise<AccountState>
  saveBitbucket(input: { email: string; token: string; workspace: string }): Promise<AccountState>
  saveCursorKey(key: string): Promise<AccountState>
  clearConnection(kind: 'bitbucket' | 'cursor' | 'atlassian'): Promise<AccountState>
  saveAtlassian(input: { site: string; email: string; token: string }): Promise<AccountState>
  testAtlassian(): Promise<{ ok: boolean; user?: string; error?: string }>
  getCompanyRules(opts?: { refresh?: boolean }): Promise<CompanyRulesOverview>
  saveCompanyRules(rules: CompanyRules): Promise<CompanyRulesOverview>
  /** pages a team layer ref finds, for the repo settings table */
  previewConfluence(ref: string): Promise<{ pages: number } | { error: string }>
  testBitbucket(): Promise<{ ok: boolean; user?: string; error?: string }>
  /** browser sign-in via Cursor.auth.login; the minted key goes to safeStorage */
  cursorLogin(): Promise<AccountState>
  cursorLoginCancel(): Promise<void>
  testCursor(): Promise<CursorTestResult>
  setDemoWithCursor(on: boolean): Promise<AccountState>
  setLanguage(lang: UiLanguage): Promise<AccountState>
  /** theme and light/dark mode; main follows it for native chrome and the window background */
  setAppearance(appearance: Appearance): Promise<Appearance>
  /** spend per day, newest first */
  getUsageHistory(days: number): Promise<Usage[]>
  /** creates/updates the PR worktree and opens it in the Cursor app */
  openInCursor(key: string): Promise<{ path: string }>
  listWorktrees(repoId: string): Promise<LocalWorktree[]>
  openWorktree(repoId: string, path: string, app: 'cursor' | 'finder'): Promise<void>
  worktreeUsage(repoId: string): Promise<WorktreeUsage>
  /** removes this clone's PR worktrees except those in use or with local edits */
  cleanWorktrees(repoId: string): Promise<WorktreeCleanup>

  // follow-ups (the Inbox)
  listRequirementImports(repoId: string): Promise<RequirementImport[]>
  createRequirementImport(input: RequirementImportInput): Promise<RequirementImport>
  analyzeRequirements(id: string, options?: { itemId?: string; instruction?: string }): Promise<RequirementImport>
  cancelRequirements(id: string): Promise<void>
  decideRequirements(id: string, actions: RequirementAction[]): Promise<RequirementImport>
  requirementPrs(repoId: string): Promise<{ key: string; title: string; jiraKey: string | null }[]>
  linkRequirements(prKey: string, importId: string, itemIds: string[]): Promise<void>
  listFollowUps(): Promise<FollowUpList>
  addFollowUp(input: NewFollowUp): Promise<FollowUp>
  updateFollowUp(id: string, patch: FollowUpPatch): Promise<FollowUp>
  followUpHandoff(id: string): Promise<FollowUpHandoff>
  /** writes the handoff to plans/<slug>.md in the clone; marks the item handed off */
  saveFollowUpHandoff(id: string): Promise<{ path: string } | null>
  /** "Do now": the agent makes the change in a scratch copy of the PR branch */
  startFollowUp(id: string, model?: string): Promise<{ prKey: string; changeId: string | null }>
  /** opens the PR worktree (or the clone) in Cursor and copies the handoff as the prompt */
  openFollowUpInCursor(id: string): Promise<{ path: string; copied: boolean }>
  /** a Jira draft from the follow-up; with `draft`, the user's edits refitted to its project and type */
  jiraDraft(id: string, draft?: JiraDraft): Promise<JiraDraftView>
  /** the chat model rewrites summary, description and criteria; nothing goes to Jira */
  rewriteJiraDraft(id: string, draft: JiraDraft): Promise<{ draft: JiraDraft; tokens: number; costUsd: number }>
  /** "not relevant" on a rule verdict of the PR's latest assessment; returns the marked titles */
  markRuleNotRelevant(prKey: string, rule: string, on: boolean): Promise<string[]>
  listRuleSuggestions(repoId: string): Promise<RuleSuggestionList>
  /** the chat model writes the change for one suggestion; nothing is written to disk */
  writeRuleSuggestion(repoId: string, id: string): Promise<RuleSuggestion>
  /** writes the change into the local clone, uncommitted; `edited` keeps the files, changes the text */
  applyRuleSuggestion(repoId: string, id: string, edited?: RulePatch[]): Promise<RuleSuggestion>
  dismissRuleSuggestion(repoId: string, id: string, on: boolean): Promise<RuleSuggestion>
  /** "Turn into a rule…" on a memory */
  ruleFromMemory(memoryId: string, repoId?: string): Promise<{ repoId: string; id: string }>
  /** creates the issue the user confirmed, links the PR, moves it to the sprint; refuses a second ticket */
  createJiraIssue(id: string, draft: JiraDraft): Promise<JiraIssueCreated>

  listMemories(): Promise<MemoryList>
  updateMemory(id: string, patch: MemoryPatch): Promise<Memory>
  /** undo of a "remember …" from the chat: the memory is gone, not archived */
  forgetMemory(id: string): Promise<void>
  /** "Learn now": one run per repo with learning on, over comments since its last run */
  learnMemories(repoId?: string): Promise<{ proposed: number; errors: string[] }>
  setLearning(repoId: string, on: boolean): Promise<void>
  /** Markdown backup through a save dialog */
  exportMemories(): Promise<{ path: string } | null>

  /** repo metrics from Bitbucket history, no agent; reads what is new since the last look */
  getRepoMetrics(repoId: string, opts: { scope: MetricsScope; weeks: number; refresh?: boolean }): Promise<RepoMetrics>
  /** one PR's stops, compared with the repo, and what the agent cost on it */
  getPrJourney(key: string): Promise<PrJourney>
  /** the free health checks (git, pipelines, Bugbot, Jira); cached for half an hour unless refreshed */
  getHealth(repoId: string, opts?: { refresh?: boolean }): Promise<HealthReport>
  /** puts chosen findings into the Inbox; ones already there are left alone */
  healthToInbox(repoId: string, ids: string[]): Promise<HealthReport>
  /** the agent scan: hot files, files changed since the last scan, or one "where to dig next" suggestion */
  scanHealth(repoId: string, opts: { mode: HealthScanMode; suggestionId?: string; lenses?: HealthLens[] }): Promise<HealthReport>
  cancelHealthScan(repoId: string): Promise<void>
  /** hides a suggestion; later scans do not bring it back */
  setHealthCredentialFalsePositive(repoId: string, id: string, ignored: boolean): Promise<HealthReport>
  dismissHealthSuggestion(repoId: string, id: string): Promise<HealthReport>

  getWatchPrefs(): Promise<WatchPrefs>
  /** saves and restarts the watcher's timer */
  saveWatchPrefs(prefs: WatchPrefs): Promise<WatchPrefs>
  /** what the watcher noticed lately, newest first */
  recentWatchEvents(): Promise<WatchEvent[]>
  /** looks now instead of waiting for the timer; nothing in demo mode */
  watchNow(): Promise<WatchEvent[]>
  /** a made-up "ready" notification about my newest PR, to check that notifications get through */
  testNotification(): Promise<void>

  /** diagnostics; `agentRun` adds one short request to the selected agent */
  runSelfCheck(opts?: { agentRun?: boolean }): Promise<SelfCheckReport>
  lastSelfCheck(): Promise<SelfCheckReport | null>
  selfCheckRunning(): Promise<boolean>
  /** the Markdown report through a save dialog */
  saveSelfCheckReport(markdown: string): Promise<{ path: string } | null>
  /** false when there is no clipboard (tests) */
  copyText(text: string): Promise<boolean>

  openRequirementSource(importId: string, url: string): Promise<void>
  getCursorCaptureConfig(): Promise<string | null>
  openExternal(url: string): Promise<void>
}

export const API_METHODS = [
  'listPrs',
  'getPr',
  'assess',
  'cancelAssess',
  'assessing',
  'recentAssessments',
  'markAssessmentsSeen',
  'sendChat',
  'cancelChat',
  'proposeChange',
  'fixComments',
  'summarizeDescription',
  'recentPrs',
  'getChange',
  'getPrDiff',
  'getStepLog',
  'listGitHubWorkflows',
  'listGitHubJobs',
  'applyTarget',
  'applyChange',
  'commitDraft',
  'commitChange',
  'pushChange',
  'discardChange',
  'listModels',
  'getRepos',
  'saveRepo',
  'addRepo',
  'pickFolder',
  'startGitHubLogin',
  'openGitHubDevicePage',
  'finishGitHubLogin',
  'cancelGitHubLogin',
  'disconnectGitHub',
  'listGitHubInstallations',
  'openGitHubInstallation',
  'importGitHubRepository',
  'attachGitHubFolder',
  'getRulesOverview',
  'harnessYaml',
  'exportHarness',
  'getAccount',
  'setAgent',
  'codexLogin',
  'codexLoginCancel',
  'setDemoWithCodex',
  'setDemoMode',
  'saveBitbucket',
  'saveCursorKey',
  'clearConnection',
  'saveAtlassian',
  'testAtlassian',
  'getCompanyRules',
  'saveCompanyRules',
  'previewConfluence',
  'testBitbucket',
  'cursorLogin',
  'cursorLoginCancel',
  'testCursor',
  'setDemoWithCursor',
  'openInCursor',
  'listWorktrees',
  'openWorktree',
  'worktreeUsage',
  'cleanWorktrees',
  'setLanguage',
  'setAppearance',
  'getUsageHistory',
  'listRequirementImports',
  'createRequirementImport',
  'analyzeRequirements',
  'cancelRequirements',
  'decideRequirements',
  'requirementPrs',
  'linkRequirements',
  'listFollowUps',
  'addFollowUp',
  'updateFollowUp',
  'followUpHandoff',
  'saveFollowUpHandoff',
  'startFollowUp',
  'openFollowUpInCursor',
  'jiraDraft',
  'rewriteJiraDraft',
  'createJiraIssue',
  'markRuleNotRelevant',
  'listRuleSuggestions',
  'writeRuleSuggestion',
  'applyRuleSuggestion',
  'dismissRuleSuggestion',
  'ruleFromMemory',
  'listMemories',
  'updateMemory',
  'forgetMemory',
  'learnMemories',
  'setLearning',
  'exportMemories',
  'getRepoMetrics',
  'getPrJourney',
  'getHealth',
  'healthToInbox',
  'scanHealth',
  'cancelHealthScan',
  'setHealthCredentialFalsePositive',
  'dismissHealthSuggestion',
  'getWatchPrefs',
  'saveWatchPrefs',
  'recentWatchEvents',
  'watchNow',
  'testNotification',
  'runSelfCheck',
  'lastSelfCheck',
  'selfCheckRunning',
  'saveSelfCheckReport',
  'copyText',
  'openRequirementSource',
  'getCursorCaptureConfig',
  'openExternal'
] as const satisfies readonly (keyof VibeApi)[]

// compile-time check that API_METHODS lists every method
type Missing = Exclude<keyof VibeApi, (typeof API_METHODS)[number]>
export const _allMethodsListed: Missing extends never ? true : Missing = true

export const IPC_PREFIX = 'vg:'
/** main → renderer push channel, carries VibeEvent */
export const IPC_EVENT = 'vg:event'
