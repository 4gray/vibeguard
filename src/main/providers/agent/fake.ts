import type { Assessment } from '@shared/types'
import type { AgentProvider, AssessInput, ChatInput, ChatReply } from './types'
import { CANNED_ASSESSMENTS } from '../../demo/assessments'
import { DEMO_MODELS } from '../../demo/data'

/** Canned answers for demo mode. Deterministic apart from timestamps and ids. */
export class FakeAgentProvider implements AgentProvider {
  readonly kind = 'fake' as const
  private seq = 0

  constructor(private readonly delayMs = 0) {}

  async listModels(): Promise<string[]> {
    return [...DEMO_MODELS]
  }

  async assess(input: AssessInput): Promise<Assessment> {
    await this.wait()
    const ref = `${input.pr.repo}#${input.pr.id}`
    const canned = CANNED_ASSESSMENTS[ref]
    const base = {
      prKey: input.pr.key,
      commit: input.pr.headCommit,
      model: input.model,
      createdOn: new Date().toISOString()
    }
    if (canned) return { ...base, ...structuredClone(canned) }
    return {
      ...base,
      summary: 'Demo assessment: no repository rule is broken.',
      rules: input.rules.map((r) => ({ title: r.title, verdict: 'pass' as const, source: r.source.path, level: 'repo' as const })),
      acceptance: [],
      riskFactors: [],
      context: [],
      tokens: 9_000 + input.diff.linesAdded * 10,
      costUsd: 0.01
    }
  }

  async chat(input: ChatInput): Promise<ChatReply> {
    await this.wait()
    const failing = input.assessment?.rules.filter((r) => r.verdict === 'fail') ?? []
    const text = failing.length
      ? `Demo mode: the real agent answers once Cursor is connected. Per the latest assessment, the main issue is "${failing[0]?.title}".`
      : 'Demo mode: the real agent answers once Cursor is connected. The latest assessment found no broken rules.'
    return {
      message: { id: `fake-${++this.seq}-${Date.now()}`, role: 'agent', text, model: input.model, createdOn: new Date().toISOString() },
      tokens: 1_200,
      costUsd: 0.001
    }
  }

  private wait(): Promise<void> {
    return this.delayMs ? new Promise((r) => setTimeout(r, this.delayMs)) : Promise.resolve()
  }
}
