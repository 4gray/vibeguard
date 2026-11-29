import type { AssessPhase, AssessStep } from '../types'

/** One line of the progress feed: a stretch of reasoning or a tool call. */
export type AssessLogEntry =
  | { kind: 'thinking'; text: string; at: number }
  | { kind: 'tool'; id: string; name: string; target?: string; status: 'running' | 'completed' | 'error'; at: number }

/** What the PR screen knows about an assessment that runs (or just ended). */
export interface AssessLive {
  running: boolean
  startedAt: number
  /** last step of any kind: a quiet agent for a long time is what "stuck" looks like */
  lastAt: number
  endedAt?: number
  phase: AssessPhase
  model?: string
  rules?: number
  outOfScope?: number
  log: AssessLogEntry[]
  toolCalls: number
  answerChars: number
  tokens: number
  outcome?: 'done' | 'error' | 'cancelled'
  error?: string
}

export const LOG_LIMIT = 300
export const THINKING_LIMIT = 4_000

function fresh(at: number): AssessLive {
  return { running: true, startedAt: at, lastAt: at, phase: 'workspace', log: [], toolCalls: 0, answerChars: 0, tokens: 0 }
}

/** Folds one streamed step into the live state. Pure; a new run starts from scratch. */
export function reduceAssess(prev: AssessLive | undefined, step: AssessStep, at: number): AssessLive {
  // the first step of a run (or any step after a finished one) starts a new feed
  const s: AssessLive = !prev || (!prev.running && step.kind !== 'end') ? fresh(at) : { ...prev, lastAt: at }
  switch (step.kind) {
    case 'start':
      return { ...s, phase: 'agent', model: step.model, rules: step.rules, outOfScope: step.outOfScope }
    case 'phase':
      return { ...s, phase: step.phase }
    case 'thinking': {
      const log = [...s.log]
      const last = log[log.length - 1]
      if (last?.kind === 'thinking') {
        const text = last.text + step.text
        log[log.length - 1] = { ...last, text: text.length > THINKING_LIMIT ? `…${text.slice(-THINKING_LIMIT)}` : text }
      } else log.push({ kind: 'thinking', text: step.text, at })
      return { ...s, log: log.slice(-LOG_LIMIT) }
    }
    case 'tool': {
      const i = s.log.findIndex((e) => e.kind === 'tool' && e.id === step.id)
      const entry: AssessLogEntry = { kind: 'tool', id: step.id, name: step.name, ...(step.target ? { target: step.target } : {}), status: step.status, at }
      if (i >= 0) {
        const log = [...s.log]
        const old = log[i] as Extract<AssessLogEntry, { kind: 'tool' }>
        log[i] = { ...entry, at: old.at, ...(entry.target || !old.target ? {} : { target: old.target }) }
        return { ...s, log }
      }
      return { ...s, log: [...s.log, entry].slice(-LOG_LIMIT), toolCalls: s.toolCalls + 1 }
    }
    case 'answer':
      return { ...s, answerChars: step.chars }
    case 'tokens':
      return { ...s, tokens: step.total }
    case 'end':
      return { ...s, running: false, endedAt: at, outcome: step.outcome, ...(step.error ? { error: step.error } : {}) }
  }
}
