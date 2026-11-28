import type { Assessment, ChatMessage, DiffStat, PrComment, PullRequest, RepoRule } from '@shared/types'

export interface AssessInput {
  pr: PullRequest
  diff: DiffStat
  comments: PrComment[]
  rules: RepoRule[]
  model: string
}

export interface ChatInput {
  pr: PullRequest
  assessment: Assessment | null
  history: ChatMessage[]
  message: string
  model: string
}

export interface ChatReply {
  message: ChatMessage
  tokens: number
  costUsd: number
}

/** The coding agent behind assessments and chat. Phase 1 ships only the fake; Cursor SDK comes later. */
export interface AgentProvider {
  readonly kind: 'fake' | 'unavailable' | 'cursor'
  listModels(): Promise<string[]>
  assess(input: AssessInput): Promise<Assessment>
  chat(input: ChatInput): Promise<ChatReply>
}

export class AgentUnavailableError extends Error {
  constructor() {
    super('agent-unavailable')
  }
}

/** Used outside demo mode until the Cursor SDK integration lands: never invents results. */
export class UnavailableAgentProvider implements AgentProvider {
  readonly kind = 'unavailable' as const
  async listModels(): Promise<string[]> {
    return []
  }
  async assess(): Promise<Assessment> {
    throw new AgentUnavailableError()
  }
  async chat(): Promise<ChatReply> {
    throw new AgentUnavailableError()
  }
}
