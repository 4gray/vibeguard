import type { RequirementCheck } from './requirements'
// Domain types shared by main and renderer. No Electron or Node imports here.
import type { WatchEvent } from './domain/watch'

export type PrState = 'OPEN' | 'MERGED' | 'DECLINED'
export type PrRole = 'author' | 'reviewer'

export interface UserRef {
  id: string
  displayName: string
  nickname?: string
}

export interface Reviewer {
  user: UserRef
  state: 'approved' | 'changes_requested' | 'commented' | 'none'
}

export interface PullRequest {
  /** "<repo ID>#<number>" */
  key: string
  workspace: string
  repo: string
  id: number
  title: string
  description: string
  state: PrState
  draft: boolean
  author: UserRef
  sourceBranch: string
  destinationBranch: string
  headCommit: string
  createdOn: string
  updatedOn: string
  url: string
  reviewers: Reviewer[]
  commentCount: number
  /** Owner and repository of a GitHub fork head, when present. */
  headRepository?: string
}

export interface DiffFile {
  path: string
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'conflict'
  linesAdded: number
  linesRemoved: number
}

export interface DiffStat {
  files: DiffFile[]
  linesAdded: number
  linesRemoved: number
}

export interface PrComment {
  id: number
  author: UserRef
  body: string
  createdOn: string
  parentId?: number
  resolved: boolean
  deleted: boolean
  inline?: { path: string; line?: number }
}

export type PipelineStatus = 'pending' | 'running' | 'passed' | 'failed' | 'stopped'

export interface PipelineStep {
  /** Provider step or job identifier. */
  id: string
  name: string
  status: PipelineStatus
  durationSec?: number
  /** wall-clock start and end, ISO; steps that overlap ran in parallel */
  startedOn?: string
  completedOn?: string
  /** short failure excerpt for failed steps */
  failureExcerpt?: string
  url?: string
  conclusion?: 'skipped' | 'neutral'
}

export interface Pipeline {
  id: string
  buildNumber: number
  checksIncomplete?: boolean
  status: PipelineStatus
  commit: string
  /** wall-clock, start to finish (Bitbucket's duration_in_seconds), not the sum of the steps */
  durationSec?: number
  createdOn: string
  completedOn?: string
  /** The build or job on its provider. */
  url?: string
  /** branch it ran on; set by the repo-wide listing the metrics read */
  branch?: string
  steps: PipelineStep[]
}

/** One step's log, read on demand for the log screen. */
export interface StepLog {
  /** the pipeline's steps, read fresh so a running build moves on */
  steps: PipelineStep[]
  text: string
  /** the log was longer than the cap; `text` is its tail */
  truncated: boolean
  /** The provider has no log for this step. */
  missing: boolean
  /** GitHub Actions job details for the log viewer. */
  job?: Pipeline & { name: string }
  unavailable?: 'permissions'
}

export interface GitHubWorkflowRun extends Pick<PipelineStep, 'id' | 'name' | 'status' | 'url' | 'conclusion'> {
  attempt: number
}

export interface MergeChecks {
  requiredApprovals: number
  reviewDecision?: 'approved' | 'required' | 'changes-requested' | 'unknown'
  mergeState?: 'clean' | 'blocked' | 'behind' | 'draft' | 'checks' | 'unknown'
  hasConflicts: boolean
  conflictedFiles: string[]
}

// ---------- Bugbot ----------

export type Severity = 'critical' | 'high' | 'medium' | 'low'
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low']

export interface BugbotNote {
  commentId: number
  severity: Severity | null
  title: string
  path?: string
  line?: number
  open: boolean
}

/** An open review comment by a person, one that can be fixed from the app. */
export interface ReviewNote {
  commentId: number
  author: string
  /** the comment as plain text, clipped */
  text: string
  path?: string
  line?: number
  replies: number
}

// ---------- rules ----------

export type RuleLevel = 'company' | 'team' | 'repo'
export type RuleSourceKind = 'cursor-mdc' | 'agents-md' | 'agents-dir' | 'confluence'

export interface RepoRule {
  id: string
  title: string
  body: string
  source: { kind: RuleSourceKind; path: string }
  globs?: string[]
  alwaysApply?: boolean
  /** other files that contained the same rule and were hidden as duplicates */
  duplicateSources: string[]
  /** repo when absent; company and team rules come from Confluence */
  level?: RuleLevel
  /** link to the page, for Confluence rules */
  url?: string
}

export interface RulesLoadResult {
  rules: RepoRule[]
  duplicatesHidden: number
  skills: string[]
}

// ---------- assessment (produced by the agent) ----------

export type RuleVerdict = 'pass' | 'warn' | 'fail'

export interface RuleResult {
  title: string
  verdict: RuleVerdict
  /** human-readable source, e.g. ".cursor/rules/db.mdc" or "ADR-017 · Confluence" */
  source: string
  level: RuleLevel
  evidence?: string
  /** the Confluence page, for company and team rules */
  url?: string
  /** not sent to the agent: the rule's globs match none of the changed files */
  outOfScope?: boolean
}

export interface AcceptanceCriterion {
  text: string
  met: boolean
  unknown?: boolean
  note?: string
}

export interface AgentRiskFactor {
  points: number
  text: string
}

export interface ContextLink {
  label: string
  meta?: string
  kind: 'jira' | 'epic' | 'doc'
  url?: string
}

// ---------- Jira and Confluence ----------

export type JiraStatusCategory = 'new' | 'indeterminate' | 'done'

export interface JiraEpic {
  key: string
  title: string
  done: number
  total: number
  url?: string
}

/** The PR's Jira issue, read with the Atlassian connection (or from fixtures in demo). */
export interface JiraIssue {
  key: string
  url: string
  summary: string
  status: string
  statusCategory: JiraStatusCategory
  type: string
  /** criteria from the "Acceptance criteria" section of the description (or a configured field) */
  acceptance: string[]
  epic?: JiraEpic
  fetchedAt: string
  description?: string
  updatedOn?: string
}

/** A Confluence space, optionally narrowed to pages with one label. */
export interface ConfluenceSource {
  space: string
  label?: string
}

export interface ConfluencePageInfo {
  id: string
  title: string
  url: string
  space: string
  version?: number
}

/** Company-wide rules: the same Confluence sources for every repo. */
export interface CompanyRules {
  sources: ConfluenceSource[]
}

export interface CompanyRulesOverview extends CompanyRules {
  /** pages found per source, in the same order; null when the source could not be read */
  found: ({ pages: ConfluencePageInfo[] } | { error: string })[]
  available: boolean
}

export interface Assessment {
  prKey: string
  commit: string
  model: string
  provider?: 'codex'
  requestedModel?: string
  createdOn: string
  summary: string
  rules: RuleResult[]
  jiraKey?: string
  acceptance: AcceptanceCriterion[]
  requirementsHash?: string
  requirementChecks?: RequirementCheck[]
  riskFactors: AgentRiskFactor[]
  context: ContextLink[]
  epic?: { key: string; title: string; done: number; total: number }
  tokens: number
  costUsd: number
  /** false when the provider did not report a cost */
  costReported?: boolean
  /** where the tokens went, when the SDK reports it */
  usage?: TokenBreakdown
  /** tool calls the agent made (file reads, greps) */
  toolCalls?: number
  /** rules that were not sent because their globs match none of the changed files */
  rulesOutOfScope?: number
  /** hash of the rule set the agent saw; with commit and model it is the cache key */
  rulesHash?: string
  /** rules the agent did not return a verdict for (shown as warn) */
  missingVerdicts?: number
  /** rule sources that could not be read for this assessment, e.g. "Confluence" */
  skippedSources?: string[]
  /** things worth doing that this PR does not need; they land in the Inbox */
  followUps?: FollowUpDraft[]
  /** memories the prompt carried, and the ones the agent says it used */
  memory?: { sent: string[]; used: string[]; hash: string }
}

/** Token counts of an agent run. Cache reads are re-reads of context the model already saw and bill far cheaper. */
export interface TokenBreakdown {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

// ---------- readiness ----------

export type GateId = 'pipeline' | 'review' | 'bugbot' | 'rules' | 'merge'
export const GATE_ORDER: readonly GateId[] = ['pipeline', 'review', 'bugbot', 'rules', 'merge']
export type GateState = 'pass' | 'warn' | 'fail' | 'pending'

export type GateDetail =
  | { gate: 'pipeline'; status: PipelineStatus | 'none'; failedStep?: string }
  | { gate: 'review'; approved: number; required: number; changesRequested: boolean; decision?: MergeChecks['reviewDecision'] }
  | { gate: 'bugbot'; reviewed: boolean; open: Partial<Record<Severity, number>>; blocking: number; worst: Severity | null }
  | { gate: 'rules'; assessed: boolean; stale: boolean; fail: number; warn: number }
  | { gate: 'merge'; hasConflicts: boolean; files: string[]; state?: MergeChecks['mergeState'] }

export interface Gate {
  id: GateId
  state: GateState
  detail: GateDetail
}

export type ReadinessSummary =
  | { kind: 'ready' }
  | { kind: 'blockers'; count: number }
  | { kind: 'gate'; gate: GateId; state: 'fail' | 'pending' }

export interface Readiness {
  ready: boolean
  blockers: number
  gates: Gate[]
  summary: ReadinessSummary
}

// ---------- risk ----------

export type RiskLevel = 'low' | 'medium' | 'high'

export type RiskFactor =
  | { kind: 'critical-path'; points: number; label: string; files: string[]; shown: string[] }
  | { kind: 'bugbot'; points: number; severity: Severity }
  | { kind: 'diff-size'; points: number; lines: number; files: number; size: 'small' | 'medium' | 'large' | 'huge' }
  | { kind: 'stacked-above'; points: number; count: number }
  | { kind: 'migrations'; points: number; files: string[] }
  | { kind: 'no-migrations'; points: 0 }
  | { kind: 'agent'; points: number; text: string }

export interface Risk {
  score: number
  level: RiskLevel
  factors: RiskFactor[]
}

// ---------- stacks ----------

export interface Stack {
  id: string
  /** bottom → top */
  prKeys: string[]
  title?: string
  planPath?: string
}

// ---------- settings ----------

export type EvalTrigger = 'commit-no-draft' | 'commit' | 'manual'

export interface RuleLayer {
  level: 'company' | 'team' | 'repo' | 'skills'
  source: string
  /** short reference written to harness.yaml, e.g. "ENG/label:adr" */
  ref?: string
  enabled: boolean
}

export interface CriticalPath {
  glob: string
  label: string
}

export interface RepoSettings {
  /** Bitbucket workspace/slug or the stable GitHub repository ID, prefixed with github:. */
  id: string
  workspace: string
  slug: string
  localPath: string
  reviewModel: string
  chatModel: string
  evalTrigger: EvalTrigger
  dailyBudgetUsd: number
  ruleLayers: RuleLayer[]
  bugbotAuthor: string
  bugbotBlocking: Severity[]
  jiraKeyPattern: string
  /** Jira field with the acceptance criteria (e.g. customfield_10042); default: the description section */
  jiraAcceptanceField?: string
  criticalPaths: CriticalPath[]
  migrationGlobs: string[]
  plansGlob: string
  /** Local path exclusions for Health’s churn checks and agent scan selection. */
  healthExclusions?: string[]
  /** learn memories from this repo's reviews (personal setting; default on) */
  learning?: boolean
  /** where "Ticket in Jira" creates issues; the project defaults to the Jira key pattern's prefix */
  jiraCreate?: JiraCreateSettings
}

export interface JiraCreateSettings {
  project?: string
  /** Jira Software board whose active sprint gets new tickets (when `sprint` is on) */
  boardId?: number
  sprint?: boolean
  labels?: string[]
}

export interface CursorConnection {
  configured: boolean
  /** how the key got here: browser sign-in or pasted */
  via?: 'login' | 'key'
  email?: string
  /** epoch ms; keys minted by sign-in expire after 90 days */
  expiresAt?: number
}

export interface GitHubConnection {
  available: boolean
  login?: string
}

export interface GitHubInstallation {
  id: number
  account: string
  settingsUrl: string
  repositories: GitHubRepository[]
}

export interface GitHubRepository {
  id: number
  owner: string
  name: string
  private?: boolean
}

export interface GitHubDeviceCode {
  code: string
  expiresAt: number
}

export interface ConnectionStatus {
  github: GitHubConnection
  bitbucket: { configured: boolean; email?: string; workspace?: string }
  cursor: CursorConnection
  codex?: CodexConnection
  /** Jira and Confluence Cloud: site, email and an API token */
  atlassian: { configured: boolean; site?: string; email?: string }
  secureStorage: boolean
}

export type UiLanguage = 'en' | 'ru'

/** Which agent answers right now; shown next to the model everywhere. */
export type AgentSelection = 'cursor' | 'codex'
export type AgentKind = AgentSelection | 'fake' | 'unavailable'

export interface CodexConnection {
  status: 'connected' | 'signed-out' | 'missing' | 'unavailable'
  email?: string
}

export interface AccountState {
  demoMode: boolean
  /** demo PRs, but assessed and discussed by the real Cursor agent */
  demoWithCursor: boolean
  demoWithCodex: boolean
  selectedAgent: AgentSelection
  agent: AgentKind
  /** language of the UI and of the agent's answers */
  language: UiLanguage
  connections: ConnectionStatus
  me: UserRef
}

/** Stable error codes the main process throws; the renderer turns them into text. */
export type AgentErrorCode =
  | 'agent-unavailable'
  | 'cursor-plan-required'
  | 'cursor-auth'
  | 'cursor-rate-limit'
  | 'cursor-network'
  | 'cursor-model'
  | 'cursor-bad-output'
  | 'cursor-busy'
  | 'cursor-login-cancelled'
  | 'codex-not-installed'
  | 'codex-unavailable'
  | 'codex-auth'
  | 'codex-busy'
  | 'codex-login-cancelled'
  | 'codex-rate-limit'
  | 'codex-model'
  | 'chat-cancelled'
  | 'budget-exceeded'
  | 'no-local-clone'
  | 'commit-missing'
  | 'worktree-dirty'
  | 'change-empty'
  | 'change-not-found'
  | 'change-closed'
  | 'change-in-progress'
  | 'comment-not-found'
  | 'apply-wrong-branch'
  | 'apply-conflict'
  | 'commit-not-applied'
  | 'commit-wrong-branch'
  | 'commit-gitbutler'
  | 'commit-failed'
  | 'push-failed'
  | 'description-empty'
  | 'assess-cancelled'

export interface CursorTestResult {
  ok: boolean
  user?: string
  models?: number
  error?: string
}

/** Main → renderer push events. */
export type VibeEvent =
  | { type: 'chat-delta'; prKey: string; text: string }
  | { type: 'assessed'; prKeys: string[] }
  | { type: 'auto-assess'; running: boolean; queued: number }
  | { type: 'login-url'; url: string }
  | { type: 'learned'; repoId: string; proposed: number }
  | { type: 'assess-progress'; prKey: string; at: number; step: AssessStep }
  /** an assessment finished or failed: in-app notice, and a system notification when the app is in the background */
  | { type: 'assess-finished'; notice: AssessNotice }
  /** main asks the window to show a PR, e.g. after a click on a system notification */
  | { type: 'requirements-changed' }
  | { type: 'open-requirement-route'; route: string }
  | { type: 'open-pr'; prKey: string }
  | { type: 'open-whats-new' }
  /** a health scan read another file; `done` when it ended (the report is re-read then) */
  | { type: 'health-progress'; repoId: string; read: number; files: number; tokens: number; target?: string; done?: boolean }
  /** the self-check finished one row; `done` when the whole run ended */
  | { type: 'self-check'; result?: SelfCheckResult; done?: boolean }
  /** the watcher's look found these; `badge` is the Dock count (0 hides it) */
  | { type: 'watch'; events: WatchEvent[]; badge: number }

/** One finished assessment, for the "recently assessed" list and notifications. */
export interface AssessNotice {
  prKey: string
  repo: string
  id: number
  title: string
  outcome: 'done' | 'error'
  at: string
  fail: number
  warn: number
  summary?: string
  error?: string
  /** opened since, or the list was read */
  seen: boolean
}

/** What an assessment is doing right now, streamed to the PR screen. */
export type AssessPhase = 'workspace' | 'jira' | 'agent' | 'repair' | 'saving'

export type AssessStep =
  | { kind: 'start'; model: string; rules: number; outOfScope: number }
  | { kind: 'phase'; phase: AssessPhase }
  /** a tool call; `target` is the file, folder or pattern it works on */
  | { kind: 'tool'; id: string; name: string; target?: string; status: 'running' | 'completed' | 'error' }
  /** a chunk of the model's reasoning, appended to what came before */
  | { kind: 'thinking'; text: string }
  /** the model is writing its answer; `chars` written so far */
  | { kind: 'answer'; chars: number }
  | { kind: 'tokens'; total: number }
  | { kind: 'end'; outcome: 'done' | 'error' | 'cancelled'; error?: string }

// ---------- chat ----------

export interface ChatMessage {
  id: string
  role: 'user' | 'agent'
  text: string
  model?: string
  provider?: 'codex'
  usage?: { tokens: number; costUsd?: number }
  createdOn: string
  /** follow-up actions the agent offers */
  offers?: string[]
  /** "Next" lines under an agent answer: a question to ask, or a task to do now or keep */
  next?: NextStep[]
  /** the change this agent message proposes (see ChangeProposal) */
  changeId?: string
  /** lines of a diff the user's message is about */
  ref?: LineRef
  /** a follow-up in the thread that the question with this id opened (see groupChat) */
  threadId?: string
  /** "remember …" in the chat: the memory it saved (no agent call) */
  remembered?: { id: string; text: string; scope: MemoryScope; repoSlug?: string }
}

/** A range of diff lines a question or a change request points at. */
export interface LineRef {
  path: string
  /** line numbers in the new file, or in the old one for deleted lines only */
  side: 'new' | 'old'
  from: number
  to: number
  /** the change these lines belong to; absent for the PR's own diff */
  changeId?: string
  /** the selected lines as diff text (+, -, space prefixes), what the agent sees */
  snippet: string
  /** set when the lines come from a pipeline step's log; `path` is then the step's name */
  log?: LogRef
}

/** Where log lines a question points at come from. */
export interface LogRef {
  pipelineId: string
  stepId: string
  build: number
  status: PipelineStatus
}

// ---------- changes the agent proposes ----------

export interface DiffLine {
  kind: 'ctx' | 'add' | 'del'
  /** line number in the old file (ctx, del) */
  old?: number
  /** line number in the new file (ctx, add) */
  new?: number
  text: string
}

export interface DiffHunk {
  header: string
  oldStart: number
  newStart: number
  lines: DiffLine[]
}

export interface ChangeFile {
  path: string
  /** for renames */
  oldPath?: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  additions: number
  deletions: number
  binary?: boolean
  hunks: DiffHunk[]
}

/**
 * A change the agent made in a scratch copy of the PR head. Nothing reaches the user's
 * files until they review the diff and apply it (to their own checkout, uncommitted).
 */
export interface ChangeProposal {
  id: string
  prKey: string
  /** 1 for a new change, +1 for each "ask for changes" round on top of the previous one */
  revision: number
  /** the change this one revises */
  revises?: string
  request: string
  summary: string
  model: string
  /** PR head commit the change was made on */
  baseCommit: string
  createdOn: string
  files: ChangeFile[]
  /** unified diff with --binary, what `git apply` gets */
  patch: string
  state: 'ready' | 'applied' | 'discarded' | 'superseded'
  applied?: { files: string[]; on: string; branch: string | null; path: string | null; demo?: boolean }
  /** the commit "Commit" made of the applied files in the user's checkout, and whether it was pushed */
  commit?: ChangeCommit
  /** the review notes a "Fix" asked for, one line each, for the commit message */
  fixes?: string[]
  tokens: number
  costUsd: number
  costReported?: boolean
}

export interface ChangeCommit {
  sha: string
  message: string
  on: string
  branch: string
  pushed: boolean
  /** why the push failed; the commit stays and "Push" can try again */
  pushError?: string
  demo?: boolean
}

/** Where "Apply" writes: the repo's local clone, as it is now. */
export interface ApplyTarget {
  path: string | null
  /** false for a plain folder (demo fixtures): apply is simulated */
  git: boolean
  branch: string | null
  /** the checkout is on the PR branch (or a GitButler workspace that contains it) */
  onPrBranch: boolean
  /** files with uncommitted edits in the checkout */
  dirty: string[]
}

// ---------- PR description ----------

/** A short summary of the PR description, made once by the agent and kept for later. */
export interface DescriptionSummary {
  /** hash of the description and language it was made from; a new description makes it stale */
  hash: string
  language: UiLanguage
  /** a few Markdown bullets */
  text: string
  model: string
  createdOn: string
  tokens: number
  costUsd: number
}

/** A PR opened in the app lately, for the "Recently viewed" rail section. */
export interface RecentPr {
  key: string
  repoId: string
  repo: string
  id: number
  title: string
  state: PrState
  viewedAt: string
}

export interface Usage {
  date: string
  tokens: number
  usd: number
}

// ---------- follow-ups (the Inbox) ----------

export const FOLLOW_UP_CATEGORIES = ['bugfix', 'optimization', 'refactor', 'tests', 'security', 'style', 'docs'] as const
export type FollowUpCategory = (typeof FOLLOW_UP_CATEGORIES)[number]
/** 0 = drop everything, 3 = some day */
export type FollowUpPriority = 0 | 1 | 2 | 3
export const FOLLOW_UP_PRIORITIES: readonly FollowUpPriority[] = [0, 1, 2, 3]
/** new: not triaged yet · queued: will do · later: snoozed · handed-off: given to Cursor or a plan */
export type FollowUpStatus = 'new' | 'queued' | 'later' | 'handed-off' | 'done' | 'dismissed'
export const FOLLOW_UP_STATUSES: readonly FollowUpStatus[] = ['new', 'queued', 'later', 'handed-off', 'done', 'dismissed']

export interface FollowUpWhere {
  path: string
  line?: number
  endLine?: number
}

/** What the agent (or a rule of thumb) proposes; becomes a FollowUp once stored. */
export interface FollowUpDraft {
  title: string
  /** why it matters, Markdown */
  body: string
  category: FollowUpCategory
  priority: FollowUpPriority
  where?: FollowUpWhere[]
  /** checks that say it is done, for the handoff */
  done?: string[]
}

export interface FollowUpOrigin {
  kind: 'assessment' | 'chat' | 'comment' | 'bugbot' | 'manual' | 'health'
  requirementImportId?: string
  /** reviewer name for a comment, model for the agent */
  author?: string
  /** the reviewer's words, shortened */
  quote?: string
  /** PR head the agent looked at */
  commit?: string
  /** the chat answer a "Next" line came from */
  messageId?: string
}

export interface FollowUp extends FollowUpDraft {
  id: string
  repoId: string
  /** the PR it came from; absent for repo-wide items added by hand */
  prKey?: string
  prId?: number
  status: FollowUpStatus
  origin: FollowUpOrigin
  /** "Later": back in New on this date, or once the PR is merged */
  later?: { until?: string; untilMerged?: boolean }
  /** the change "Do now" produced; applying it marks the follow-up done */
  changeId?: string
  handoff?: { at: string; savedTo?: string }
  /** the Jira ticket created from it */
  jira?: { key: string; url: string; at: string }
  dismissReason?: string
  /** same repo + category + title + first file: a reassessment never brings back a dismissed item */
  dedupeKey: string
  createdOn: string
  updatedOn: string
}

/** A "Next" line under an agent answer. */
export interface NextStep {
  kind: 'question' | 'task'
  text: string
  category?: FollowUpCategory
  priority?: FollowUpPriority
}

// ---------- memory ----------

export const MEMORY_KINDS = ['convention', 'reviewer', 'requirement', 'preference'] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]
export type MemoryScope = 'user' | 'repo'
export const MEMORY_STATUSES = ['proposed', 'active', 'archived'] as const
export type MemoryStatus = (typeof MEMORY_STATUSES)[number]

/** Why the app believes a memory: a quote it can link back to. */
export interface MemoryEvidence {
  kind: 'comment' | 'chat' | 'decision' | 'jira' | 'import'
  requirementImportId?: string
  prKey?: string
  prId?: number
  author?: string
  quote: string
  path?: string
  line?: number
  url?: string
  at: string
}

/**
 * Something learned from review comments, tickets and the user's own decisions. Personal and
 * local: it never changes a readiness gate, and is used (as a note, not a rule) only once accepted.
 */
export interface Memory {
  id: string
  scope: MemoryScope
  /** set when scope is repo */
  repoId?: string
  /** narrows it to these files */
  globs?: string[]
  /** narrows it to PRs whose Jira key is in this project */
  jiraProject?: string
  kind: MemoryKind
  /** one sentence */
  text: string
  status: MemoryStatus
  source: 'learned' | 'user'
  evidence: MemoryEvidence[]
  uses: number
  lastUsedOn?: string
  /** rejected proposals stay archived so learning does not propose them again */
  rejected?: boolean
  /** normalised text: the same memory gets more evidence instead of a copy */
  dedupeKey: string
  createdOn: string
  updatedOn: string
}

// ---------- Jira tickets from follow-ups ----------

/** What "Create in Jira" sends; the form shows exactly this. */
export interface JiraDraft {
  project: string
  issueType: string
  summary: string
  /** light Markdown: paragraphs, "## " headings, "- " bullets, `code` */
  description: string
  /** the done-when checks; a configured acceptance field gets them, else a description section */
  acceptance: string[]
  /** Jira priority name, when the project has the field */
  priority?: string
  labels: string[]
  /** epic (or other parent) key */
  parent?: string
  /** add to the board's active sprint */
  sprint: boolean
  /** values for other required fields, by field id */
  extra: Record<string, string>
}

export interface JiraFieldInfo {
  id: string
  name: string
  required: boolean
  /** "string": free text; "option": one of `options` */
  kind: 'string' | 'option' | 'number' | 'unsupported'
  options?: string[]
  hasDefault?: boolean
}

export interface JiraProjectMeta {
  project: string
  issueTypes: string[]
  /** the issue type `fields` belong to */
  issueType: string
  fields: JiraFieldInfo[]
  priorities: string[]
}

export interface JiraCreated {
  key: string
  url: string
}

// ---------- rule suggestions ----------

/** "Not relevant" on a rule verdict: feedback for rule suggestions; it never changes readiness. */
export interface RuleDecision {
  prKey: string
  prId: number
  /** the rule's title as the assessment shows it */
  rule: string
  verdict: RuleVerdict
  evidence?: string
  at: string
}

export type RuleSuggestionKind = 'new' | 'sharpen' | 'merge' | 'unused'
export type RuleSuggestionStatus = 'open' | 'applied' | 'dismissed'

export interface RuleRef {
  title: string
  /** file in the repo, or the Confluence page title */
  path: string
  level: RuleLevel
  url?: string
}

/** A file change a suggestion would make; `before` null: a new file, `after` null: the file goes. */
export interface RulePatch {
  path: string
  before: string | null
  after: string | null
}

export interface RuleSuggestion {
  /** stable across runs: kind plus what it is about */
  id: string
  repoId: string
  kind: RuleSuggestionKind
  title: string
  /** the facts behind it, counted locally from stored assessments, decisions and memory */
  facts: {
    /** PRs whose assessment had the rule in scope */
    prs?: number
    /** of those, warn or fail */
    flagged?: number
    notRelevant?: number
    /** assessments that saw the rule */
    seen?: number
    /** PR ids the evidence comes from */
    prIds?: number[]
    /** tokens a merge would save per assessment */
    tokens?: number
    since?: string
  }
  rules: RuleRef[]
  /** the memory a new rule comes from */
  memory?: { id: string; text: string }
  /** repo file changes, ready to apply; absent until written for sharpen and merge */
  patches?: RulePatch[]
  /** Confluence rules are read-only here: text to copy into the page */
  text?: string
  /** the model's one line on what the change does */
  summary?: string
  /** the model that wrote the wording */
  writtenBy?: { model: string; tokens: number; costUsd: number; at: string }
  status: RuleSuggestionStatus
  dismissedAt?: string
  applied?: { at: string; paths: string[]; demo?: boolean }
}

// ---------- metrics ----------

/** One entry of a PR's Bitbucket activity feed. */
export type PrActivity =
  | { kind: 'comment'; at: string; user: UserRef; comment: PrComment }
  | { kind: 'approval'; at: string; user: UserRef }
  | { kind: 'changes-requested'; at: string; user: UserRef }
  /** state changes and pushes; `commit` is the source head after the update */
  | { kind: 'update'; at: string; user: UserRef; state: PrState; commit?: string }

/** A reviewer's part in one PR. */
export interface FlowReviewer {
  user: UserRef
  /** first comment, approval or change request */
  firstOn: string
  approved: boolean
  bot: boolean
}

/** One PR's way from open to merge, condensed from its activity: what the metrics count. */
export interface PrFlow {
  key: string
  id: number
  title: string
  author: UserRef
  state: PrState
  branch: string
  destination: string
  createdOn: string
  /** merged or declined; absent while open */
  closedOn?: string
  /** first comment, approval or change request by a person other than the author (bots do not count) */
  firstReviewOn?: string
  /** the last approval before the close */
  lastApprovalOn?: string
  lines: number
  files: number
  /** pushes to the source branch after the first review */
  pushesAfterReview: number
  reviewers: FlowReviewer[]
  /** Bugbot notes with a severity */
  bugbot: { severity: Severity; title: string; path?: string }[]
}

/** A pipeline run as the metrics keep it: no logs, steps only when they were read. */
export interface PipelineRun {
  id: string
  build: number
  branch: string
  commit: string
  status: PipelineStatus
  createdOn: string
  durationSec?: number
  steps?: { name: string; status: PipelineStatus; durationSec?: number }[]
}

export type MetricsScope = 'mine' | 'team'
export type KpiId = 'cycle' | 'firstReview' | 'merged' | 'size' | 'firstTry'

/** A headline number and the same number for the period before. */
export interface Kpi {
  id: KpiId
  /** hours (cycle, firstReview), PRs per week (merged), lines (size), share 0–1 (firstTry) */
  value: number | null
  previous: number | null
  /** it moved the wrong way; shown in the warning colour */
  worse: boolean
}

/** Hours each PR spent waiting for a first review, in review, and from the last approval to the merge. */
export type Stages = [number, number, number]

export interface TimetableRow {
  key: string
  id: number
  title: string
  closedOn: string
  stages: Stages
}

export interface WeekPoint {
  /** first day of the rolling seven-day window, YYYY-MM-DD */
  start: string
  merged: number
  /** share of commits whose first pipeline run passed; null without runs */
  firstTry: number | null
}

export interface RepoMetrics {
  repoId: string
  scope: MetricsScope
  weeks: number
  from: string
  to: string
  /** PRs closed in the period, in scope */
  merged: number
  kpis: Kpi[]
  /** the last merged PRs, newest first */
  timetable: TimetableRow[]
  /** where the time went over the period; bigSlower: how much longer PRs over 400 lines wait for a first review */
  insight: { stage: 0 | 1 | 2; share: number; bigSlower: number | null } | null
  weekly: WeekPoint[]
  sizes: { bucket: '<50' | '50-200' | '200-400' | '400-800' | '800+'; count: number }[]
  /** the week the most failing step started to fail, when it was green before */
  onset: { week: string; step: string } | null
  flaky: { step: string; failed: number; rerunHelped: number; medianSec: number | null }[]
  /** rules flagged (warn or fail) in the latest assessment of the period's PRs */
  rules: { title: string; share: number; prs: number }[]
  reviewers: { name: string; bot: boolean; reviews: number; medianFirstHours: number | null; approvals: number }[]
  /** assessed PRs behind `rules` */
  assessed: number
  /** PRs read from Bitbucket so far, and when */
  synced: { at: string | null; prs: number; runs: number; error?: string }
}

export type JourneyStopKind = 'opened' | 'pipeline-failed' | 'pipeline-passed' | 'review' | 'changes-requested' | 'push' | 'approval' | 'merged' | 'declined' | 'now'

export interface JourneyStop {
  at: string
  kind: JourneyStopKind
  /** who did it, or the step that failed */
  who?: string
  /** several pushes or reviews in a row fold into one stop */
  count?: number
}

/** One PR's path: its stops, how it compares to the repo, and what the agent cost on it. */
export interface PrJourney {
  key: string
  stops: JourneyStop[]
  openHours: number
  lines: number
  rounds: number
  runs: number
  failedRuns: number
  failedStep?: string
  stages: Stages
  /** repo medians from the synced history; null before the metrics have read any */
  repo: { openHours: number; sizePercentile: number; rounds: number; stages: Stages; prs: number } | null
  spend: { kind: SpendKind; runs: number; tokens: number; usd: number }[]
}

export type SpendKind = 'assess' | 'chat' | 'change' | 'other'

// ---------- repo health ----------

export type HealthLens = 'bug' | 'security' | 'quick-win' | 'improvement'
export const HEALTH_LENSES: readonly HealthLens[] = ['bug', 'security', 'quick-win', 'improvement']
export type HealthSource = 'agent' | 'git' | 'pipelines' | 'bugbot' | 'jira' | 'rules'
export type HealthLevel = 'high' | 'medium' | 'low'
export type HealthEffort = 'hour' | 'day' | 'more'

/** One thing a health check found. Goes to the Inbox as a follow-up with the same dedupe key. */
export interface HealthFinding extends FollowUpDraft {
  /** = dedupeKey; stable across checks */
  id: string
  lens: HealthLens
  where: FollowUpWhere[]
  done: string[]
  effort: HealthEffort
  impact: HealthLevel
  confidence: HealthLevel
  source: HealthSource
  /** PRs, runs or issues behind it, one line */
  evidence?: string
  dedupeKey: string
  canMarkFalsePositive?: boolean
  /** when a check first saw it */
  firstSeen: string
  /** the follow-up it became, if any, and where that follow-up is now */
  followUp?: { id: string; status: FollowUpStatus }
}

export type HealthCheckId = 'secrets' | 'env' | 'hotspots' | 'uncovered' | 'todos' | 'flaky' | 'bugbot' | 'jira'
export const HEALTH_CHECKS: readonly HealthCheckId[] = ['secrets', 'env', 'hotspots', 'uncovered', 'todos', 'flaky', 'bugbot', 'jira']

/** One free check: found something, found nothing, or could not run (no clone, no Jira). */
export interface HealthCheck {
  id: HealthCheckId
  status: 'found' | 'clean' | 'skipped'
  count: number
  /** why it was skipped, or a figure to show (e.g. "3 Highest") */
  note?: string
}

/** A file that changes often: commits in 90 days × its size, and whether a test sits next to it. */
export interface Hotspot {
  path: string
  changes: number
  lines: number
  tested: boolean
}

export interface HealthReport {
  repoId: string
  checkedAt: string
  /** main's commit the checks looked at; null without a clone */
  head: string | null
  findings: HealthFinding[]
  falsePositives: HealthFinding[]
  checks: HealthCheck[]
  hotspots: Hotspot[]
  /** open P0 + P1 after each check, oldest first */
  trend: { at: string; open: number }[]
  /** follow-ups this check put into the Inbox by itself (P0–P1, medium confidence or more) */
  autoInboxed: number
  /** the last agent scan; null before the first */
  scan: HealthScan | null
  /** "Where to dig next": open suggestions from the agent */
  deeper: HealthSuggestion[]
  /** forecast before a run: the quick scan, and the files changed in main since the last scan */
  estimate: { quick: { files: number; tokens: number }; changes: { files: number; tokens: number } | null }
  /** the token ceiling of one scan */
  capTokens: number
  /** a scan runs now */
  scanning: boolean
}

export type HealthScanMode = 'quick' | 'changes' | 'focus'

export interface HealthScan {
  id: string
  at: string
  mode: HealthScanMode
  /** main's commit it read; null without git (demo) */
  head: string | null
  files: number
  model: string
  tokens: number
  usd: number
  /** stopped at the token ceiling and returned what it had */
  capped: boolean
  /** findings it reported (before dedupe) */
  found: number
  /** a suggested scan: its title */
  focus?: string
}

export interface HealthSuggestion {
  id: string
  title: string
  why: string
  files: string[]
  lens: HealthLens
  /** 1: from a quick scan; 2: from a suggested scan (which suggests nothing more) */
  depth: number
  /** forecast tokens */
  tokens: number
  status: 'open' | 'done' | 'dismissed'
  /** the scan that proposed it */
  scanId: string
}

// ---------- self-check ----------

export type SelfCheckStatus = 'ok' | 'warn' | 'fail' | 'skip'
export type SelfCheckGroup = 'app' | 'bitbucket' | 'git' | 'cursor' | 'codex' | 'atlassian'
export const SELF_CHECK_GROUPS: readonly SelfCheckGroup[] = ['app', 'bitbucket', 'git', 'cursor', 'codex', 'atlassian']

/** What a row checks; the title comes from i18n, with `subject` (a repo slug) where it has one. */
export type SelfCheckCode =
  | 'app-version'
  | 'app-mode'
  | 'app-storage'
  | 'app-cursor'
  | 'bb-auth'
  | 'bb-prs'
  | 'bb-pr'
  | 'bb-bugbot'
  | 'bb-pipelines'
  | 'bb-merge'
  | 'bb-history'
  | 'bb-shape'
  | 'git-clone'
  | 'git-remote'
  | 'git-fetch'
  | 'git-worktree'
  | 'git-rules'
  | 'cursor-key'
  | 'cursor-account'
  | 'cursor-models'
  | 'cursor-run'
  | 'codex-account'
  | 'codex-run'
  | 'atl-auth'
  | 'atl-issue'
  | 'atl-company'
  | 'atl-team'

/** One sentence of a result, worded by i18n from its key and params (the report always uses English). */
export interface SelfCheckNote {
  key: string
  p?: Record<string, string | number>
}

export interface SelfCheckResult {
  id: string
  group: SelfCheckGroup
  code: SelfCheckCode
  subject?: string
  status: SelfCheckStatus
  /** what was found */
  notes: SelfCheckNote[]
  /** what to do about it */
  hint?: SelfCheckNote
  ms: number
}

/** A field the mapping reads that a live response did not have, or a value it does not know. */
export interface ShapeIssue {
  endpoint: string
  field: string
  kind: 'missing' | 'unknown-value'
  /** responses or items that had the issue, out of `of` */
  seen: number
  of: number
  /** unknown values, at most five */
  values?: string[]
}

/** One Bitbucket endpoint the check called, with ids replaced by placeholders. */
export interface SelfCheckCall {
  endpoint: string
  status: number
  count: number
}

export interface SelfCheckReport {
  startedAt: string
  finishedAt?: string
  demo: boolean
  /** a real agent run was included */
  agentRun: boolean
  results: SelfCheckResult[]
  shapes: ShapeIssue[]
  calls: SelfCheckCall[]
  /** app, electron, os and arch, for the report header */
  env: Record<string, string>
}
