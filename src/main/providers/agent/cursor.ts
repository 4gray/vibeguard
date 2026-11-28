import type { Assessment, ChatMessage, UiLanguage } from '@shared/types'
import type { AgentProvider, AssessInput, ChatInput, ChatReply } from './types'
import type { CursorSdk, SdkAgent, SdkAgentOptions, SdkRun, SdkRunResult, SdkToolName } from './sdk'
import { AgentError, classifyAgentError } from './errors'
import { LANGUAGE_NAME, REPAIR_PROMPT, assessSystemPrompt, buildAssessPrompt, parseAssessment, rulesHash } from './assessPrompt'

/** Assessment and chat only read the worktree. Edits come later, behind an explicit confirmation. */
export const READ_ONLY_TOOLS: SdkToolName[] = ['read', 'grep', 'glob', 'ls']

export function chatSystemPrompt(language: UiLanguage): string {
  return [
    'You help the author get a pull request ready to merge.',
    'The working folder is a copy of the repository at the PR head commit. You may only read files; change nothing.',
    `Answer in ${LANGUAGE_NAME[language]}, briefly. Put file paths and identifiers in \`backticks\`.`,
    'If the answer needs a code change, describe the change but do not apply it.'
  ].join('\n')
}

/** Where chat agent ids live between launches, so a PR's conversation resumes after restart. */
export interface ChatAgentIds {
  get(prKey: string): string | undefined
  set(prKey: string, agentId: string | null): void
}

export interface CursorAgentDeps {
  sdk: CursorSdk
  apiKey: string
  chatIds: ChatAgentIds
  /** language for the agent's answers, follows the UI */
  language?: () => UiLanguage
  now?: () => number
}

interface ChatSession {
  agent: SdkAgent
  cwd: string
  /** cumulative cost already counted, so each reply adds only its own part */
  countedCents: number
  countedTokens: number
}

export class CursorAgentProvider implements AgentProvider {
  readonly kind = 'cursor' as const
  private models: Promise<string[]> | null = null
  private chats = new Map<string, ChatSession>()
  private seq = 0

  constructor(private readonly d: CursorAgentDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private lang(): UiLanguage {
    return this.d.language?.() ?? 'en'
  }

  listModels(): Promise<string[]> {
    if (!this.models) {
      this.models = this.d.sdk
        .listModels(this.d.apiKey)
        .then((list) => list.map((m) => m.id))
        .catch((e: unknown) => {
          this.models = null // retry on the next call
          throw classifyAgentError(e)
        })
    }
    return this.models
  }

  private options(model: string, cwd: string, name: string, systemPrompt: string): SdkAgentOptions {
    return {
      apiKey: this.d.apiKey,
      model: { id: model },
      name,
      systemPrompt,
      tools: READ_ONLY_TOOLS,
      // rules come from our own loader (it also reads .agents/, which Cursor does not), so the
      // agent loads none itself: no double rules and no hooks from an untrusted branch
      local: { cwd, settingSources: [] }
    }
  }

  async assess(input: AssessInput): Promise<Assessment> {
    if (!input.cwd) throw new AgentError('no-local-clone')
    const ref = `${input.pr.repo}#${input.pr.id}`
    let agent: SdkAgent | null = null
    try {
      agent = await this.d.sdk.createAgent(this.options(input.model, input.cwd, `VibeGuard · assess ${ref}`, assessSystemPrompt(this.lang())))
      const prompt = buildAssessPrompt({ pr: input.pr, diff: input.diff, comments: input.comments, rules: input.rules, patch: input.patch })
      let result = await finished(await agent.send(prompt))
      let tokens = result.usage?.totalTokens ?? 0
      let parsed
      try {
        parsed = parseAssessment(result.result ?? '', input.rules, this.lang())
      } catch (e) {
        if (!(e instanceof AgentError) || e.code !== 'cursor-bad-output') throw e
        // one repair turn on the same conversation; the model still has the full context
        result = await finished(await agent.send(REPAIR_PROMPT))
        tokens += result.usage?.totalTokens ?? 0
        parsed = parseAssessment(result.result ?? '', input.rules, this.lang())
      }
      const usage = await agent.getUsage().catch(() => null)
      return {
        prKey: input.pr.key,
        commit: input.pr.headCommit,
        model: input.model,
        createdOn: new Date(this.now()).toISOString(),
        summary: parsed.summary,
        rules: parsed.rules,
        acceptance: [],
        riskFactors: parsed.riskFactors,
        context: [],
        tokens: usage?.usage.totalTokens || tokens,
        costUsd: (usage?.cost?.rawCostCents ?? 0) / 100,
        rulesHash: rulesHash(input.rules),
        ...(parsed.missingVerdicts ? { missingVerdicts: parsed.missingVerdicts } : {})
      }
    } catch (e) {
      throw classifyAgentError(e)
    } finally {
      agent?.close()
    }
  }

  private async session(input: ChatInput, cwd: string): Promise<{ s: ChatSession; fresh: boolean }> {
    const key = input.pr.key
    const cached = this.chats.get(key)
    if (cached && cached.cwd === cwd) return { s: cached, fresh: false }
    if (cached) this.resetChat(key)
    const opts = this.options(input.model, cwd, `VibeGuard · chat ${input.pr.repo}#${input.pr.id}`, chatSystemPrompt(this.lang()))
    const known = this.d.chatIds.get(key)
    let agent: SdkAgent | null = null
    if (known) agent = await this.d.sdk.resumeAgent(known, opts).catch(() => null)
    const fresh = !agent
    agent ??= await this.d.sdk.createAgent(opts)
    this.d.chatIds.set(key, agent.agentId)
    const s: ChatSession = { agent, cwd, countedCents: 0, countedTokens: 0 }
    if (!fresh) {
      // a resumed agent reports usage since its creation: don't bill earlier turns again
      const u = await agent.getUsage().catch(() => null)
      s.countedCents = u?.cost?.rawCostCents ?? 0
      s.countedTokens = u?.usage.totalTokens ?? 0
    }
    this.chats.set(key, s)
    return { s, fresh }
  }

  async chat(input: ChatInput): Promise<ChatReply> {
    if (!input.cwd) throw new AgentError('no-local-clone')
    try {
      const { s, fresh } = await this.session(input, input.cwd)
      const text = fresh || !input.history.length ? `${chatPreamble(input)}\n\n${input.message}` : input.message
      const run = await s.agent.send(text, { model: { id: input.model } })
      if (input.onText) await pipeText(run, input.onText)
      const result = await finished(run)
      const usage = await s.agent.getUsage().catch(() => null)
      const tokens = usage ? usage.usage.totalTokens - s.countedTokens : (result.usage?.totalTokens ?? 0)
      const cents = usage?.cost ? usage.cost.rawCostCents - s.countedCents : 0
      if (usage) {
        s.countedTokens = usage.usage.totalTokens
        s.countedCents = usage.cost?.rawCostCents ?? s.countedCents
      }
      const message: ChatMessage = {
        id: `cursor-${++this.seq}-${this.now()}`,
        role: 'agent',
        text: (result.result ?? '').trim(),
        model: input.model,
        createdOn: new Date(this.now()).toISOString()
      }
      return { message, tokens: Math.max(0, tokens), costUsd: Math.max(0, cents) / 100 }
    } catch (e) {
      throw classifyAgentError(e)
    }
  }

  resetChat(prKey: string): void {
    this.chats.get(prKey)?.agent.close()
    this.chats.delete(prKey)
    this.d.chatIds.set(prKey, null)
  }

  dispose(): void {
    for (const s of this.chats.values()) s.agent.close()
    this.chats.clear()
  }
}

async function finished(run: SdkRun): Promise<SdkRunResult> {
  const r = await run.wait()
  if (r.status === 'finished') return r
  if (r.status === 'cancelled') throw new Error('cancelled')
  throw classifyAgentError(Object.assign(new Error(r.error?.message ?? 'run failed'), { code: r.error?.code }))
}

/** Forwards assistant text from the run stream; the final text still comes from wait(). */
async function pipeText(run: SdkRun, onText: (chunk: string) => void): Promise<void> {
  try {
    for await (const m of run.stream()) {
      if (m.type !== 'assistant') continue
      for (const block of m.message?.content ?? []) if (block.type === 'text' && block.text) onText(block.text)
    }
  } catch {
    // streaming is a preview; wait() decides success
  }
}

function chatPreamble(i: ChatInput): string {
  const lines = [
    `Context: PR #${i.pr.id} "${i.pr.title}", branch ${i.pr.sourceBranch} → ${i.pr.destinationBranch}, head ${i.pr.headCommit.slice(0, 7)}.`
  ]
  const a = i.assessment
  if (a) {
    lines.push(`Latest assessment (commit ${a.commit.slice(0, 7)}): ${a.summary}`)
    const flagged = a.rules.filter((r) => r.verdict !== 'pass')
    for (const r of flagged) lines.push(`- ${r.verdict.toUpperCase()} ${r.title} (${r.source})${r.evidence ? `: ${r.evidence}` : ''}`)
  }
  return lines.join('\n')
}
