import type {
  AccountState,
  Assessment,
  BugbotNote,
  ChatMessage,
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
  Usage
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

export interface PrDetail {
  row: PrRow
  pr: PullRequest
  diff: DiffStat
  pipeline: Pipeline | null
  mergeChecks: MergeChecks
  bugbotNotes: BugbotNote[]
  openDiscussions: number
  assessment: Assessment | null
  stackRail: StackRailItem[]
  worktreePath: string
  chat: ChatMessage[]
  models: string[]
  settings: RepoSettings
  agentAvailable: boolean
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
  assess(keys: string[]): Promise<{ assessed: string[]; errors: string[] }>
  sendChat(key: string, text: string, model: string): Promise<ChatMessage[]>
  listModels(): Promise<string[]>

  getRepos(): Promise<RepoSettings[]>
  saveRepo(settings: RepoSettings): Promise<RepoSettings>
  addRepo(input: { workspace: string; slug: string; localPath: string }): Promise<RepoSettings>
  pickFolder(): Promise<string | null>
  getRulesOverview(repoId: string): Promise<RulesOverview>
  harnessYaml(repoId: string): Promise<string>
  exportHarness(repoId: string): Promise<{ path: string } | null>

  getAccount(): Promise<AccountState>
  setDemoMode(on: boolean): Promise<AccountState>
  saveBitbucket(input: { email: string; token: string; workspace: string }): Promise<AccountState>
  saveCursorKey(key: string): Promise<AccountState>
  clearConnection(kind: 'bitbucket' | 'cursor'): Promise<AccountState>
  testBitbucket(): Promise<{ ok: boolean; user?: string; error?: string }>

  openExternal(url: string): Promise<void>
}

export const API_METHODS = [
  'listPrs',
  'getPr',
  'assess',
  'sendChat',
  'listModels',
  'getRepos',
  'saveRepo',
  'addRepo',
  'pickFolder',
  'getRulesOverview',
  'harnessYaml',
  'exportHarness',
  'getAccount',
  'setDemoMode',
  'saveBitbucket',
  'saveCursorKey',
  'clearConnection',
  'testBitbucket',
  'openExternal'
] as const satisfies readonly (keyof VibeApi)[]

// compile-time check that API_METHODS lists every method
type Missing = Exclude<keyof VibeApi, (typeof API_METHODS)[number]>
export const _allMethodsListed: Missing extends never ? true : Missing = true

export const IPC_PREFIX = 'vg:'
