import type { LinkedRequirement, RequirementDraft, RequirementSource } from '@shared/requirements'
import type { AssessStep, Assessment, ChatMessage, DiffStat, JiraIssue, Memory, PrComment, PullRequest, RepoRule, UiLanguage } from '@shared/types'
import type { LearnedDraft, LearnPromptInput } from '@shared/domain/memory'
import type { TicketPromptInput, TicketRewrite } from '@shared/domain/jiraDraft'
import type { RulePromptInput, RuleReply as RuleWording } from '@shared/domain/ruleSuggestions'
import type { ScanFinding, ScanPromptInput, ScanSuggestion } from '@shared/domain/healthScan'

export interface AssessInput {
  pr: PullRequest
  diff: DiffStat
  comments: PrComment[]
  rules: RepoRule[]
  model: string
  /** folder the agent reads: the PR worktree, or the repo folder itself without git */
  cwd: string | null
  /** unified diff against the destination branch, when there is a local clone */
  patch: string | null
  /** the PR's Jira issue, when there is one and Atlassian is connected */
  jira?: JiraIssue | null
  /** live steps: tool calls, reasoning, tokens so far */
  onProgress?: (step: AssessStep) => void
  /** stops the run; assess() then throws `assess-cancelled` */
  signal?: AbortSignal
  /** Cursor reports cost some time after a run ends: called with the run's total once it does */
  onLateCost?: (usd: number) => void
  /** accepted memories that apply to this PR; sent as notes, never as rules */
  memories?: Memory[]
  requirements?: LinkedRequirement[]
}

export interface RequirementsInput {
  cwd: string | null
  fallbackCwd: string
  sources: RequirementSource[]
  prs: Pick<PullRequest, 'key' | 'title' | 'description'>[]
  instruction: string
  previous?: RequirementDraft
  model: string
  language: UiLanguage
  signal: AbortSignal
  onLateCost?: (usd: number) => void
}

export interface RequirementsReply {
  items: RequirementDraft[]
  tokens: number
  costUsd: number
}

export interface ChatInput {
  pr: PullRequest
  assessment: Assessment | null
  history: ChatMessage[]
  message: string
  model: string
  cwd: string | null
  /** accepted memories, sent with the first message of a conversation */
  memories?: Memory[]
  /** streamed assistant text, in chunks, before the final reply */
  onText?: (chunk: string) => void
  signal?: AbortSignal
}

/** One learning run over a repo's recent review comments and tickets. */
export interface LearnInput extends LearnPromptInput {
  model: string
  /** the repo's local clone; the agent reads nothing there, but a local agent needs a folder */
  cwd: string | null
}

export interface LearnReply {
  drafts: LearnedDraft[]
  tokens: number
  costUsd: number
}

export interface ProposeInput {
  /** id the new change will get */
  id: string
  pr: PullRequest
  assessment: Assessment | null
  /** the PR chat so far, for context */
  history: ChatMessage[]
  request: string
  model: string
  /** scratch copy of the PR head the agent may edit (with the revised change applied, if any) */
  cwd: string
  /** set for an "ask for changes" round: the change being revised */
  revises?: { id: string; request: string; summary: string }
  onText?: (chunk: string) => void
}

export interface SummarizeInput {
  pr: PullRequest
  model: string
  language: UiLanguage
  /** any folder the agent may start in; it gets the text and needs no files */
  cwd: string
}

export interface SummarizeReply {
  model?: string
  /** Markdown bullets in the UI language */
  text: string
  tokens: number
  costUsd: number
}

export interface TicketInput extends TicketPromptInput {
  model: string
  /** any folder the agent may start in; the draft is in the prompt */
  cwd: string
}

export interface TicketReply extends TicketRewrite {
  tokens: number
  costUsd: number
}

export interface RuleInput extends RulePromptInput {
  model: string
  /** any folder; the rule files are in the prompt */
  cwd: string
}

export interface RuleReply extends RuleWording {
  tokens: number
  costUsd: number
}

/** One read-only health scan of a repo's hot files. */
export interface HealthScanInput extends ScanPromptInput {
  model: string
  language: UiLanguage
  /** the repo's clone, read as it is */
  cwd: string
  /** the run is stopped at this many tokens and asked for what it has */
  capTokens: number
  onProgress?: (step: AssessStep) => void
  signal?: AbortSignal
}

export interface HealthScanReply {
  findings: ScanFinding[]
  deeper: ScanSuggestion[]
  tokens: number
  costUsd: number
  /** stopped at the token ceiling */
  capped: boolean
}

export interface ProposeReply {
  model?: string
  costReported?: boolean
  /** what the agent says it changed, in the UI language */
  summary: string
  tokens: number
  costUsd: number
}

export interface ChatReply {
  message: ChatMessage
  tokens: number
  costUsd: number
}

/** The coding agent behind assessments and chat: FakeAgentProvider (demo) or CursorAgentProvider. */
export interface AgentProvider {
  readonly kind: 'fake' | 'unavailable' | 'cursor' | 'codex'
  available?(): Promise<boolean>
  analyzeRequirements(input: RequirementsInput): Promise<RequirementsReply>
  listModels(): Promise<string[]>
  assess(input: AssessInput): Promise<Assessment>
  chat(input: ChatInput): Promise<ChatReply>
  /** edits files in `input.cwd`; the caller reads the diff from there */
  propose(input: ProposeInput): Promise<ProposeReply>
  /** a short summary of the PR description, from the text alone */
  summarize(input: SummarizeInput): Promise<SummarizeReply>
  /** proposes memories from review comments and tickets */
  learn(input: LearnInput): Promise<LearnReply>
  /** rewrites a Jira draft in the team's style; nothing is sent to Jira */
  writeTicket(input: TicketInput): Promise<TicketReply>
  /** writes the wording of one rule suggestion; nothing is written to disk */
  writeRule(input: RuleInput): Promise<RuleReply>
  /** reads the hot files of a repo and reports health findings; never edits */
  scanHealth(input: HealthScanInput): Promise<HealthScanReply>
  /** drops the cached chat agent for a PR, e.g. when its worktree moved to a new commit */
  resetChat?(prKey: string): void
  dispose?(): void
}

export class AgentUnavailableError extends Error {
  constructor() {
    super('agent-unavailable')
  }
}

/** Used when the selected agent has no connection: never invents results. */
export class UnavailableAgentProvider implements AgentProvider {
  readonly kind = 'unavailable' as const
  async analyzeRequirements(): Promise<RequirementsReply> {
    throw new AgentUnavailableError()
  }
  async listModels(): Promise<string[]> {
    return []
  }
  async assess(): Promise<Assessment> {
    throw new AgentUnavailableError()
  }
  async chat(): Promise<ChatReply> {
    throw new AgentUnavailableError()
  }
  async propose(): Promise<ProposeReply> {
    throw new AgentUnavailableError()
  }
  async summarize(): Promise<SummarizeReply> {
    throw new AgentUnavailableError()
  }
  async learn(): Promise<LearnReply> {
    throw new AgentUnavailableError()
  }
  async writeTicket(): Promise<TicketReply> {
    throw new AgentUnavailableError()
  }
  async writeRule(): Promise<RuleReply> {
    throw new AgentUnavailableError()
  }
  async scanHealth(): Promise<HealthScanReply> {
    throw new AgentUnavailableError()
  }
}
