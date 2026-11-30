export const REQUIREMENT_VERDICTS = ['work', 'implemented', 'conflict', 'out-of-scope', 'unclear'] as const
export type RequirementVerdict = (typeof REQUIREMENT_VERDICTS)[number]

export interface RequirementSource {
  id: string
  title: string
  text: string
  criteria: string[]
  jiraKey?: string
  url?: string
  updatedOn?: string
}

export interface RequirementQuote {
  sourceId: string
  quote: string
}

export interface RequirementDraft {
  text: string
  verdict: RequirementVerdict
  reason: string
  quotes: RequirementQuote[]
  evidence: { path?: string; line?: number; prKey?: string }[]
}

export interface RequirementItem extends RequirementDraft {
  id: string
  revisionId: string
  decision?: RequirementDecision
  acceptedQuotes?: RequirementQuote[]
  replacedBy?: string
  prKeys?: string[]
}

export type RequirementDecision =
  | { kind: 'task'; text: string; followUpId: string }
  | { kind: 'memory'; text: string; memoryId: string }
  | { kind: 'closed'; text: string; reason: string }
  | { kind: 'accepted'; text: string }

export interface RequirementRevision {
  id: string
  at: string
  sources: RequirementSource[]
  model?: string
  costUsd?: number
  checkoutAvailable?: boolean
  itemIds?: string[]
}

export interface RequirementImportInput {
  repoId: string
  jira: string
  text: string
  url?: string
  instruction?: string
}

export interface RequirementImport extends RequirementImportInput {
  jiraOrigin?: string
  id: string
  revisions: RequirementRevision[]
  items: RequirementItem[]
  failures: { ref: string; code: 'unavailable' | 'wrong-site' | 'invalid' }[]
}

export type RequirementAction = { itemId: string; text: string; replacesId?: string } & (
  | { kind: 'task'; followUpId?: string }
  | { kind: 'memory' | 'accepted' }
  | { kind: 'closed'; reason: string }
)

export interface LinkedRequirement {
  id: string
  importId: string
  revisionId: string
  text: string
  sources: { title: string; url?: string; quote: string; jiraKey?: string }[]
}

export function matchingJiraCriterion(item: LinkedRequirement, criteria: string[]): number {
  const normalize = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()
  return criteria.findIndex((criterion) => normalize(criterion) === normalize(item.text))
}

export interface RequirementCheck {
  id: string
  status: 'met' | 'unmet' | 'unknown'
  note?: string
}

export const CAPTURE_TEXT_LIMIT = 40_000

export interface CaptureInput {
  requestId: string
  workspacePath: string
  repoId?: string
  intent: 'task' | 'analyze'
  text: string
  title?: string
  jira?: string
  url?: string
  instruction?: string
}

export type CaptureResult =
  | { id: string; url: string; analysisError?: string }
  | { repos: string[] }
