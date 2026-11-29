import type { Assessment } from '@shared/types'
import type { AgentProvider, AssessInput, ChatInput, ChatReply, LearnInput, LearnReply, ProposeInput, ProposeReply, SummarizeInput, SummarizeReply, TicketInput, TicketReply } from './types'
import { memoryUse } from '@shared/domain/memory'
import { CANNED_LEARNING } from '../../demo/memories'
import { CANNED_ASSESSMENTS } from '../../demo/assessments'
import { DEMO_MODELS } from '../../demo/data'
import { CANNED_CHANGES } from '../../demo/changes'
import { CANNED_SUMMARIES } from '../../demo/descriptions'
import { AgentError } from './errors'

/** Canned answers for demo mode. Deterministic apart from timestamps and ids. */
export class FakeAgentProvider implements AgentProvider {
  readonly kind = 'fake' as const
  private seq = 0

  constructor(private readonly delayMs = 0) {}

  async listModels(): Promise<string[]> {
    return [...DEMO_MODELS]
  }

  async assess(input: AssessInput): Promise<Assessment> {
    await this.script(input)
    const ref = `${input.pr.repo}#${input.pr.id}`
    const canned = CANNED_ASSESSMENTS[ref]
    const base = {
      prKey: input.pr.key,
      commit: input.pr.headCommit,
      model: input.model,
      createdOn: new Date().toISOString(),
      // the most used note "helped": enough to show the footnote in demo mode
      ...(input.memories?.length ? { memory: memoryUse(input.memories, ['n1']) } : {})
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
    const flagged = input.assessment?.rules.filter((r) => r.verdict !== 'pass') ?? []
    const about = /^About `([^`]+)` (lines? [\d-]+)/.exec(input.message)
    const log = /^About the CI log of the Bitbucket pipeline step `([^`]+)` \(build #(\d+), [^)]*\), (lines? [\d-]+)/.exec(input.message)
    const text = log
      ? [
          `Demo mode: with Cursor connected, the agent reads ${log[3]} of the \`${log[1]}\` log from build #${log[2]} together with the PR's code and explains the failure here.`,
          '',
          /retries with same key|refund/i.test(input.message)
            ? 'For this one it would point at `refund.service.ts:84`: the Redis lock is released before the refund row commits, so a retry with the same key creates a second refund. **Fix this** on the same lines has the agent change the code in a scratch copy.'
            : 'Use **Fix this** on the same lines to have it change the code in a scratch copy.'
        ].join('\n')
      : about
      ? `Demo mode: with Cursor connected, the agent answers about \`${about[1]}\` ${about[2]} here, with exactly those lines as context. Try **Change this** on the same lines to have it rewrite them.`
      : flagged.length
      ? [
          'Demo mode: the real agent answers once Cursor is connected. From the latest assessment:',
          '',
          ...flagged.map((r) => `- **${r.verdict === 'fail' ? 'Fail' : 'Warn'}** ${r.title}${r.evidence ? `: \`${r.evidence.split(/\s{2,}/)[0]}\`` : ''}`),
          '',
          'Switch the composer to **Change** to have the agent fix it in a scratch copy.'
        ].join('\n')
      : 'Demo mode: the real agent answers once Cursor is connected. The latest assessment found no broken rules.'
    return {
      message: { id: `fake-${++this.seq}-${Date.now()}`, role: 'agent', text, model: input.model, createdOn: new Date().toISOString() },
      tokens: 1_200,
      costUsd: 0.001
    }
  }

  async propose(input: ProposeInput): Promise<ProposeReply> {
    await this.wait()
    const canned = CANNED_CHANGES[`${input.pr.repo}#${input.pr.id}`]
    if (!canned) {
      return {
        summary: 'Demo mode: canned changes exist for payments-api #413, web-checkout #866 and shared-ui #97. Connect Cursor for real edits.',
        tokens: 0,
        costUsd: 0
      }
    }
    await canned.apply(input.cwd, input.revises ? 2 : 1)
    return { summary: input.revises ? (canned.revised ?? canned.summary) : canned.summary, tokens: 18_000, costUsd: 0.02 }
  }

  /** Plays what a real run streams, so the demo shows the progress panel too. */
  private async script(input: AssessInput): Promise<void> {
    const step = input.onProgress
    const stop = (): void => {
      if (input.signal?.aborted) throw new AgentError('assess-cancelled')
    }
    step?.({ kind: 'start', model: input.model, rules: input.rules.length, outOfScope: 0 })
    step?.({ kind: 'thinking', text: 'Demo mode: reading the diff against the repository rules. ' })
    let tokens = 0
    for (const [n, f] of input.diff.files.slice(0, 3).entries()) {
      stop()
      step?.({ kind: 'tool', id: `demo-${n}`, name: 'read', target: f.path, status: 'running' })
      await this.wait()
      step?.({ kind: 'tool', id: `demo-${n}`, name: 'read', target: f.path, status: 'completed' })
      tokens += 3_100
      step?.({ kind: 'tokens', total: tokens })
    }
    stop()
    step?.({ kind: 'thinking', text: 'Every rule checked; writing the verdicts.' })
    step?.({ kind: 'answer', chars: 400 })
    await this.wait()
    stop()
  }

  /** Canned notes, each proposed only when a demo comment backs it up. */
  async learn(input: LearnInput): Promise<LearnReply> {
    await this.wait()
    const drafts = CANNED_LEARNING.flatMap((c) => {
      const evidence = input.comments.filter((x) => c.match.test(x.body)).map((x) => x.ref)
      if (!evidence.length) return []
      const { match: _, ...draft } = c
      return [{ ...draft, evidence }]
    })
    return { drafts, tokens: 2_400, costUsd: 0.002 }
  }

  /** A tidy rewrite without a model: the problem first, sections named, criteria filled in. */
  async writeTicket(input: TicketInput): Promise<TicketReply> {
    await this.wait()
    const d = input.draft
    const [problem, ...rest] = d.description.split(/\n(?=## )/)
    const description = [`## Problem\n${(problem ?? '').trim() || d.summary}`, ...rest.map((x) => x.trim())].join('\n\n')
    const acceptance = d.acceptance.length ? d.acceptance : [`${d.summary.replace(/\.$/, '')}: done and covered by a test`, 'The PR checks stay green']
    return { summary: d.summary.replace(/^./, (c) => c.toUpperCase()), description, acceptance, tokens: 1_100, costUsd: 0.001 }
  }

  private wait(): Promise<void> {
    return this.delayMs ? new Promise((r) => setTimeout(r, this.delayMs)) : Promise.resolve()
  }

  async summarize(input: SummarizeInput): Promise<SummarizeReply> {
    await this.wait()
    const canned = CANNED_SUMMARIES[`${input.pr.repo}#${input.pr.id}`]
    return { text: canned?.[input.language] ?? firstSentences(input.pr.description), tokens: 900, costUsd: 0.0008 }
  }
}

/** Without a canned summary: the first sentences of the description, as bullets. */
function firstSentences(text: string): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*#+\s+.*$/gm, ' ')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  const sentences = plain.match(/[^.!?]+[.!?]+/g) ?? [plain]
  return sentences
    .slice(0, 3)
    .map((x) => `- ${x.trim()}`)
    .join('\n')
}
