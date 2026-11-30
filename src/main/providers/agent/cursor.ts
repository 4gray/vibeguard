import { parseRequirements, requirementsPrompt } from './requirementsPrompt'
import type { RequirementsInput, RequirementsReply } from './types'
import type { AssessStep, Assessment, ChatMessage, RuleResult, TokenBreakdown, UiLanguage } from '@shared/types'
import type { AgentProvider, AssessInput, ChatInput, ChatReply, HealthScanInput, HealthScanReply, LearnInput, LearnReply, ProposeInput, ProposeReply, RuleInput, RuleReply, SummarizeInput, SummarizeReply, TicketInput, TicketReply } from './types'
import type { CursorSdk, SdkAgent, SdkAgentOptions, SdkRun, SdkRunResult, SdkStreamMessage, SdkTokenUsage, SdkToolName } from './sdk'
import { AgentError, classifyAgentError } from './errors'
import {
  LANGUAGE_NAME,
  REPAIR_PROMPT,
  assessInstructions,
  buildAssessPrompt,
  outOfScopeResult,
  parseAssessment,
  rulesHash,
  scopeRules
} from './assessPrompt'
import { splitNextSteps } from '@shared/domain/followups'
import { cleanSummary, summaryPrompt } from './summaryPrompt'
import { parseTicket, ticketPrompt } from '@shared/domain/jiraDraft'
import { parseRuleReply, rulePrompt } from '@shared/domain/ruleSuggestions'
import { buildLearnPrompt, learnInstructions, memoryPromptSection, memoryUse, parseLearned } from '@shared/domain/memory'
import { buildScanPrompt, parseScanReply, scanInstructions, SCAN_REPAIR, SCAN_WRAP_UP } from '@shared/domain/healthScan'

/** Assessment and chat only read the worktree. */
export const READ_ONLY_TOOLS: SdkToolName[] = ['read', 'grep', 'glob', 'ls']

/**
 * Proposed changes: read and edit files in a scratch copy of the PR head. No shell, so the
 * agent cannot run code from an untrusted branch; the user reviews the diff before anything
 * reaches their own checkout.
 */
export const EDIT_TOOLS: SdkToolName[] = ['read', 'grep', 'glob', 'ls', 'edit', 'delete']

function changeInstructions(language: UiLanguage): string {
  return [
    'You change code in a pull request on request.',
    'The working folder is a scratch copy of the repository at the PR head. Edit files there directly.',
    'Make the smallest change that does what was asked. Follow the repository rules you are given. Keep the existing style.',
    'You cannot run commands. Do not add files the request does not need.',
    `When done, reply in ${LANGUAGE_NAME[language]} with 1-3 sentences: what you changed and why. Put file paths and identifiers in \`backticks\`. Do not paste the diff; the user sees it.`,
    'If the request is unclear or would break a rule, change nothing and say why.'
  ].join('\n')
}

function chatInstructions(language: UiLanguage): string {
  return [
    'You help the author get a pull request ready to merge.',
    'The working folder is a copy of the repository at the PR head commit. You may only read files; change nothing.',
    `Answer in ${LANGUAGE_NAME[language]}, briefly. Put file paths and identifiers in \`backticks\`.`,
    'If the answer needs a code change, describe it briefly. The user can then ask you to make it and reviews the diff first.',
    'When there are natural next steps, end with a fenced block in this exact form, at most 3 entries, nothing after it:',
    '```next',
    '[{"kind": "question", "text": "a follow-up question the user may want to ask"}, {"kind": "task", "text": "imperative task, under 80 characters", "category": "bugfix|optimization|refactor|tests|security|style|docs", "priority": 0-3}]',
    '```',
    'Leave the block out when there is nothing worth suggesting.'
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
  /** when to ask Cursor again for an assessment's cost it had not reported yet; [] turns it off */
  lateCostDelaysMs?: number[]
}

/** Cursor bills a run a little after it ends, so the cost is asked again after these delays. */
export const LATE_COST_DELAYS_MS = [15_000, 60_000]

interface EditSession {
  agent: SdkAgent
  cwd: string
  /** the change this agent produced last, so a revision of it continues the same conversation */
  lastChange: string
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
  private edits = new Map<string, EditSession>()
  private seq = 0
  private timers = new Set<ReturnType<typeof setTimeout>>()

  constructor(private readonly d: CursorAgentDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private lang(): UiLanguage {
    return this.d.language?.() ?? 'en'
  }

  async analyzeRequirements(input: RequirementsInput): Promise<RequirementsReply> {
    let agent: SdkAgent | null = null
    try {
      input.signal.throwIfAborted()
      const cwd = input.cwd ?? input.fallbackCwd
      agent = await this.d.sdk.createAgent(this.options(
        input.model, cwd, 'VibeGuard · requirements', input.cwd ? READ_ONLY_TOOLS : []
      ))
      input.signal.throwIfAborted()
      const track = new RunTracker(cwd, undefined, () => this.now())
      const result = await follow(await agent.send(requirementsPrompt(input)), track, input.signal)
      const usage = await agent.getUsage().catch(() => null)
      const reported = hasCost(usage?.cost)
      if (!reported && input.onLateCost) this.lateCost(agent.agentId, input.onLateCost)
      return {
        items: parseRequirements(result.result ?? '', input),
        tokens: usage?.usage.totalTokens || track.tokens || (result.usage?.totalTokens ?? 0),
        costUsd: reported ? (usage?.cost?.rawCostCents ?? 0) / 100 : 0
      }
    } catch (error) {
      if (input.signal.aborted) throw new AgentError('assess-cancelled')
      throw classifyAgentError(error)
    } finally {
      agent?.close()
    }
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

  // Cursor gates systemPrompt per account, so VibeGuard sends its instructions in each message.
  private options(model: string, cwd: string, name: string, tools = READ_ONLY_TOOLS): SdkAgentOptions {
    return {
      apiKey: this.d.apiKey,
      model: { id: model },
      name,
      tools,
      // rules come from our own loader (it also reads .agents/, which Cursor does not), so the
      // agent loads none itself: no double rules and no hooks from an untrusted branch
      local: { cwd, settingSources: [] }
    }
  }

  async assess(input: AssessInput): Promise<Assessment> {
    if (!input.cwd) throw new AgentError('no-local-clone')
    if (input.signal?.aborted) throw new AgentError('assess-cancelled')
    const ref = `${input.pr.repo}#${input.pr.id}`
    let agent: SdkAgent | null = null
    try {
      agent = await this.d.sdk.createAgent(this.options(input.model, input.cwd, `VibeGuard · assess ${ref}`))
      const language = this.lang()
      const instructions = assessInstructions(language)
      const memories = input.memories ?? []
      // rules scoped to files this PR does not touch cannot be broken by it: they are not sent
      const { send, skip } = scopeRules(input.rules, input.diff.files.map((f) => f.path))
      input.onProgress?.({ kind: 'start', model: input.model, rules: send.length, outOfScope: skip.length })
      const prompt = buildAssessPrompt({ pr: input.pr, diff: input.diff, comments: input.comments, rules: send, patch: input.patch, jira: input.jira ?? null, requirements: input.requirements, memories })
      const criteria = input.jira?.acceptance ?? []
      const track = new RunTracker(input.cwd, input.onProgress, () => this.now())
      let result = await follow(await agent.send(`${instructions}\n\n${prompt}`), track, input.signal)
      let parsed
      try {
        parsed = parseAssessment(result.result ?? '', send, language, criteria, input.requirements)
      } catch (e) {
        if (!(e instanceof AgentError) || e.code !== 'cursor-bad-output') throw e
        // one repair turn on the same conversation; the model still has the full context
        input.onProgress?.({ kind: 'phase', phase: 'repair' })
        result = await follow(await agent.send(`${instructions}\n\n${REPAIR_PROMPT}`), track, input.signal)
        parsed = parseAssessment(result.result ?? '', send, language, criteria, input.requirements)
      }
      const usage = await agent.getUsage().catch(() => null)
      const byId = new Map(send.map((r, n) => [r.id, parsed.rules[n] as RuleResult]))
      const skipped = new Set(skip.map((r) => r.id))
      const rules = input.rules.map((r) => (skipped.has(r.id) ? outOfScopeResult(r) : (byId.get(r.id) as RuleResult)))
      const reported = hasCost(usage?.cost)
      if (!reported && input.onLateCost) this.lateCost(agent.agentId, input.onLateCost)
      const tokens = usage?.usage.totalTokens || track.tokens || (result.usage?.totalTokens ?? 0)
      const breakdown = toBreakdown(usage?.usage) ?? track.breakdown()
      return {
        prKey: input.pr.key,
        commit: input.pr.headCommit,
        model: input.model,
        createdOn: new Date(this.now()).toISOString(),
        summary: parsed.summary,
        rules,
        acceptance: parsed.acceptance,
        ...(parsed.requirementChecks.length ? { requirementChecks: parsed.requirementChecks } : {}),
        riskFactors: parsed.riskFactors,
        context: [],
        tokens,
        costUsd: reported ? (usage?.cost?.rawCostCents ?? 0) / 100 : 0,
        costReported: reported,
        ...(breakdown ? { usage: breakdown } : {}),
        toolCalls: track.toolCalls,
        rulesOutOfScope: skip.length,
        rulesHash: rulesHash(input.rules),
        ...(parsed.missingVerdicts ? { missingVerdicts: parsed.missingVerdicts } : {}),
        ...(parsed.followUps.length ? { followUps: parsed.followUps } : {}),
        ...(memories.length ? { memory: memoryUse(memories, parsed.notesUsed) } : {})
      }
    } catch (e) {
      if (input.signal?.aborted) throw new AgentError('assess-cancelled')
      throw classifyAgentError(e)
    } finally {
      agent?.close()
    }
  }

  /** Asks Cursor again for an agent's cost after the run, until it reports one. */
  private lateCost(agentId: string, report: (usd: number) => void): void {
    const delays = [...(this.d.lateCostDelaysMs ?? LATE_COST_DELAYS_MS)]
    const next = (): void => {
      const ms = delays.shift()
      if (ms === undefined) return
      const timer = setTimeout(() => {
        this.timers.delete(timer)
        this.d.sdk
          .agentUsage(agentId, this.d.apiKey)
          .then((u) => (hasCost(u.cost) ? report((u.cost?.rawCostCents ?? 0) / 100) : next()))
          .catch(() => next())
      }, ms)
      timer.unref?.()
      this.timers.add(timer)
    }
    next()
  }

  private async session(input: ChatInput, cwd: string): Promise<{ s: ChatSession; fresh: boolean }> {
    const key = input.pr.key
    const cached = this.chats.get(key)
    if (cached && cached.cwd === cwd) return { s: cached, fresh: false }
    if (cached) this.resetChat(key)
    const opts = this.options(input.model, cwd, `VibeGuard · chat ${input.pr.repo}#${input.pr.id}`)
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
      const run = await s.agent.send(`${chatInstructions(this.lang())}\n\n${text}`, { model: { id: input.model } })
      if (input.onText) await pipeText(run, input.onText)
      const result = await finished(run)
      const usage = await s.agent.getUsage().catch(() => null)
      const tokens = usage ? usage.usage.totalTokens - s.countedTokens : (result.usage?.totalTokens ?? 0)
      const cents = usage?.cost ? usage.cost.rawCostCents - s.countedCents : 0
      if (usage) {
        s.countedTokens = usage.usage.totalTokens
        s.countedCents = usage.cost?.rawCostCents ?? s.countedCents
      }
      const { text: answer, next } = splitNextSteps((result.result ?? '').trim())
      const message: ChatMessage = {
        id: `cursor-${++this.seq}-${this.now()}`,
        role: 'agent',
        text: answer,
        model: input.model,
        createdOn: new Date(this.now()).toISOString(),
        ...(next.length ? { next } : {})
      }
      return { message, tokens: Math.max(0, tokens), costUsd: Math.max(0, cents) / 100 }
    } catch (e) {
      throw classifyAgentError(e)
    }
  }

  async propose(input: ProposeInput): Promise<ProposeReply> {
    const key = input.pr.key
    try {
      let s = this.edits.get(key)
      const cont = !!s && !!input.revises && s.lastChange === input.revises.id && s.cwd === input.cwd
      if (!cont) {
        s?.agent.close()
        this.edits.delete(key)
        const opts = this.options(
          input.model,
          input.cwd,
          `VibeGuard · change ${input.pr.repo}#${input.pr.id}`,
          EDIT_TOOLS
        )
        s = { agent: await this.d.sdk.createAgent(opts), cwd: input.cwd, lastChange: input.id }
        this.edits.set(key, s)
      }
      const session = s as EditSession
      const before = cont ? await session.agent.getUsage().catch(() => null) : null
      const text = cont ? input.request : changePrompt(input)
      const run = await session.agent.send(`${changeInstructions(this.lang())}\n\n${text}`, { model: { id: input.model } })
      if (input.onText) await pipeText(run, input.onText)
      const result = await finished(run)
      session.lastChange = input.id
      const usage = await session.agent.getUsage().catch(() => null)
      const tokens = usage ? usage.usage.totalTokens - (before?.usage.totalTokens ?? 0) : (result.usage?.totalTokens ?? 0)
      const cents = (usage?.cost?.rawCostCents ?? 0) - (before?.cost?.rawCostCents ?? 0)
      return { summary: (result.result ?? '').trim(), tokens: Math.max(0, tokens), costUsd: Math.max(0, cents) / 100 }
    } catch (e) {
      this.edits.get(key)?.agent.close()
      this.edits.delete(key)
      throw classifyAgentError(e)
    }
  }

  /** One short throwaway run: the description is in the prompt, the agent needs no files. */
  async summarize(input: SummarizeInput): Promise<SummarizeReply> {
    let agent: SdkAgent | null = null
    try {
      agent = await this.d.sdk.createAgent(
        this.options(input.model, input.cwd, `VibeGuard · summary ${input.pr.repo}#${input.pr.id}`)
      )
      const result = await finished(await agent.send(summaryPrompt(input.pr, input.language)))
      const usage = await agent.getUsage().catch(() => null)
      const text = cleanSummary(result.result ?? '')
      if (!text) throw new AgentError('cursor-bad-output')
      return {
        text,
        tokens: usage?.usage.totalTokens || (result.usage?.totalTokens ?? 0),
        costUsd: (usage?.cost?.rawCostCents ?? 0) / 100
      }
    } catch (e) {
      throw classifyAgentError(e)
    } finally {
      agent?.close()
    }
  }

  async learn(input: LearnInput): Promise<LearnReply> {
    if (!input.cwd) throw new AgentError('no-local-clone')
    let agent: SdkAgent | null = null
    try {
      agent = await this.d.sdk.createAgent(this.options(input.model, input.cwd, `VibeGuard · learn ${input.repo}`))
      const result = await finished(await agent.send(`${learnInstructions(this.lang())}\n\n${buildLearnPrompt(input)}`))
      const refs = new Set([...input.comments.map((c) => c.ref), ...input.jira.map((j) => j.ref)])
      const usage = await agent.getUsage().catch(() => null)
      return {
        drafts: parseLearned(result.result ?? '', refs),
        tokens: usage?.usage.totalTokens || (result.usage?.totalTokens ?? 0),
        costUsd: (usage?.cost?.rawCostCents ?? 0) / 100
      }
    } catch (e) {
      throw classifyAgentError(e)
    } finally {
      agent?.close()
    }
  }

  /** One short throwaway run, like the summary: the draft is in the prompt. */
  async writeTicket(input: TicketInput): Promise<TicketReply> {
    let agent: SdkAgent | null = null
    try {
      agent = await this.d.sdk.createAgent(this.options(input.model, input.cwd, `VibeGuard · Jira draft ${input.draft.project}`))
      const result = await finished(await agent.send(ticketPrompt(input)))
      const usage = await agent.getUsage().catch(() => null)
      const t = parseTicket(result.result ?? '')
      if (!t) throw new AgentError('cursor-bad-output')
      return {
        ...t,
        tokens: usage?.usage.totalTokens || (result.usage?.totalTokens ?? 0),
        costUsd: (usage?.cost?.rawCostCents ?? 0) / 100
      }
    } catch (e) {
      throw classifyAgentError(e)
    } finally {
      agent?.close()
    }
  }

  /**
   * One read-only run over the hot files. Tokens are watched as they stream in: at the ceiling
   * the run is stopped and the same agent is asked for the findings it has so far.
   */
  async scanHealth(input: HealthScanInput): Promise<HealthScanReply> {
    if (input.signal?.aborted) throw new AgentError('assess-cancelled')
    let agent: SdkAgent | null = null
    const cap = new AbortController()
    const stop = (): void => cap.abort()
    input.signal?.addEventListener('abort', stop, { once: true })
    let capped = false
    try {
      agent = await this.d.sdk.createAgent(this.options(input.model, input.cwd, `VibeGuard · health ${input.repo}`))
      const track = new RunTracker(input.cwd, (step) => {
        input.onProgress?.(step)
        if (step.kind === 'tokens' && step.total >= input.capTokens && !capped) {
          capped = true
          cap.abort()
        }
      }, () => this.now())
      let text: string
      let lastUsage: number
      try {
        const r = await follow(await agent.send(`${scanInstructions(this.lang())}\n\n${buildScanPrompt(input)}`), track, cap.signal)
        text = r.result ?? ''
        lastUsage = r.usage?.totalTokens ?? 0
      } catch (e) {
        // the ceiling, not the user: ask the same conversation for what it found
        if (!capped || input.signal?.aborted) throw e
        const r = await finished(await agent.send(`${scanInstructions(this.lang())}\n\n${SCAN_WRAP_UP}`))
        text = r.result ?? ''
        lastUsage = r.usage?.totalTokens ?? 0
      }
      let parsed = parseScanReply(text)
      if (!parsed) {
        const r = await finished(await agent.send(`${scanInstructions(this.lang())}\n\n${SCAN_REPAIR}`))
        parsed = parseScanReply(r.result ?? '')
      }
      if (!parsed) throw new AgentError('cursor-bad-output')
      const usage = await agent.getUsage().catch(() => null)
      return {
        ...parsed,
        deeper: input.suggest ? parsed.deeper : [],
        tokens: usage?.usage.totalTokens || track.tokens || lastUsage,
        costUsd: (usage?.cost?.rawCostCents ?? 0) / 100,
        capped
      }
    } catch (e) {
      if (input.signal?.aborted) throw new AgentError('assess-cancelled')
      throw classifyAgentError(e)
    } finally {
      input.signal?.removeEventListener('abort', stop)
      agent?.close()
    }
  }

  async writeRule(input: RuleInput): Promise<RuleReply> {
    let agent: SdkAgent | null = null
    try {
      agent = await this.d.sdk.createAgent(this.options(input.model, input.cwd, `VibeGuard · rule ${input.kind} ${input.repo}`))
      const result = await finished(await agent.send(rulePrompt(input)))
      const usage = await agent.getUsage().catch(() => null)
      const r = parseRuleReply(result.result ?? '')
      if (!r) throw new AgentError('cursor-bad-output')
      return { ...r, tokens: usage?.usage.totalTokens || (result.usage?.totalTokens ?? 0), costUsd: (usage?.cost?.rawCostCents ?? 0) / 100 }
    } catch (e) {
      throw classifyAgentError(e)
    } finally {
      agent?.close()
    }
  }

  resetChat(prKey: string): void {
    this.chats.get(prKey)?.agent.close()
    this.chats.delete(prKey)
    this.d.chatIds.set(prKey, null)
  }

  dispose(): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    for (const s of this.chats.values()) s.agent.close()
    for (const s of this.edits.values()) s.agent.close()
    this.chats.clear()
    this.edits.clear()
  }
}

async function finished(run: SdkRun): Promise<SdkRunResult> {
  return checked(await run.wait())
}

function checked(r: SdkRunResult): SdkRunResult {
  if (r.status === 'finished') return r
  if (r.status === 'cancelled') throw new Error('cancelled')
  throw classifyAgentError(Object.assign(new Error(r.error?.message ?? 'run failed'), { code: r.error?.code }))
}

/** A cost Cursor actually reported: request-priced or not-yet-billed usage comes back as 0. */
function hasCost(cost: { rawCostCents: number; chargedCents: number } | undefined): boolean {
  return !!cost && (cost.rawCostCents > 0 || cost.chargedCents > 0)
}

function toBreakdown(u: SdkTokenUsage | undefined): TokenBreakdown | undefined {
  if (!u || u.inputTokens === undefined) return undefined
  return { input: u.inputTokens, output: u.outputTokens ?? 0, cacheRead: u.cacheReadTokens ?? 0, cacheWrite: u.cacheWriteTokens ?? 0 }
}

/** Runs to the end, streaming its steps to `track`; `signal` cancels it. */
async function follow(run: SdkRun, track: RunTracker, signal?: AbortSignal): Promise<SdkRunResult> {
  const stop = (): void => void run.cancel().catch(() => {})
  signal?.addEventListener('abort', stop, { once: true })
  if (signal?.aborted) stop()
  try {
    await track.consume(run)
    const r = await run.wait()
    if (signal?.aborted || r.status === 'cancelled') throw new AgentError('assess-cancelled')
    return checked(r)
  } finally {
    signal?.removeEventListener('abort', stop)
  }
}

/** The file, folder or pattern a tool call works on, relative to the worktree. */
export function toolTarget(args: unknown, cwd: string): string | undefined {
  if (!args || typeof args !== 'object') return undefined
  const a = args as Record<string, unknown>
  for (const k of ['path', 'file_path', 'filePath', 'target_file', 'targetFile', 'pattern', 'query', 'glob', 'glob_pattern', 'globPattern', 'directory', 'dir']) {
    const v = a[k]
    if (typeof v === 'string' && v.trim()) {
      const rel = v.startsWith(cwd) ? v.slice(cwd.length).replace(/^[/\\]+/, '') || '.' : v
      return rel.length > 140 ? `${rel.slice(0, 139)}…` : rel
    }
  }
  return undefined
}

const THROTTLE_MS = 250

/**
 * Turns the SDK run stream into progress steps. Reasoning and answer text arrive in many small
 * chunks: they are batched so the renderer gets a few updates a second, not hundreds.
 */
class RunTracker {
  toolCalls = 0
  tokens = 0
  private seen = new Set<string>()
  private turns: SdkTokenUsage[] = []
  private thinking = ''
  private answer = 0
  private sentAnswer = 0
  private flushedAt = 0

  constructor(
    private readonly cwd: string,
    private readonly emit: ((s: AssessStep) => void) | undefined,
    private readonly now: () => number
  ) {}

  async consume(run: SdkRun): Promise<void> {
    try {
      for await (const m of run.stream()) this.on(m)
    } catch {
      // the stream only feeds progress; wait() decides success
    }
    this.flush()
  }

  private on(m: SdkStreamMessage): void {
    switch (m.type) {
      case 'thinking':
        if (m.text) this.thinking += m.text
        break
      case 'tool_call': {
        const id = m.call_id ?? `t${this.seen.size}`
        if (!this.seen.has(id)) {
          this.seen.add(id)
          this.toolCalls++
        }
        this.flush()
        const status = m.status === 'completed' || m.status === 'error' ? m.status : 'running'
        const target = toolTarget(m.args, this.cwd)
        this.emit?.({ kind: 'tool', id, name: m.name ?? 'tool', ...(target ? { target } : {}), status })
        return
      }
      case 'assistant':
        for (const b of m.message?.content ?? []) if (b.type === 'text' && b.text) this.answer += b.text.length
        break
      case 'usage':
        if (m.usage) {
          this.turns.push(m.usage)
          this.tokens += m.usage.totalTokens
          this.flush()
          this.emit?.({ kind: 'tokens', total: this.tokens })
        }
        return
      default:
        return
    }
    if (this.now() - this.flushedAt >= THROTTLE_MS) this.flush()
  }

  private flush(): void {
    this.flushedAt = this.now()
    if (this.thinking) {
      this.emit?.({ kind: 'thinking', text: this.thinking })
      this.thinking = ''
    }
    if (this.answer !== this.sentAnswer) {
      this.sentAnswer = this.answer
      this.emit?.({ kind: 'answer', chars: this.answer })
    }
  }

  /** summed per-turn usage, for when getUsage() fails */
  breakdown(): TokenBreakdown | undefined {
    const withParts = this.turns.filter((u) => u.inputTokens !== undefined)
    if (!withParts.length) return undefined
    return withParts.reduce<TokenBreakdown>(
      (acc, u) => ({
        input: acc.input + (u.inputTokens ?? 0),
        output: acc.output + (u.outputTokens ?? 0),
        cacheRead: acc.cacheRead + (u.cacheReadTokens ?? 0),
        cacheWrite: acc.cacheWrite + (u.cacheWriteTokens ?? 0)
      }),
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    )
  }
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

/** First turn of a change: PR context, flagged rules, recent chat, then the request. */
function changePrompt(i: ProposeInput): string {
  const lines = [chatPreamble(i)]
  const recent = i.history.slice(-6)
  if (recent.length) {
    lines.push('', 'Recent chat about this PR:')
    for (const m of recent) lines.push(`${m.role === 'user' ? 'User' : 'Agent'}: ${m.text.slice(0, 1500)}`)
  }
  if (i.revises) {
    lines.push('', `The folder already contains an earlier change you made for "${i.revises.request}": ${i.revises.summary}`)
    lines.push('Revise that change as asked below. Keep the parts the request does not mention.')
  }
  lines.push('', 'Request:', i.request)
  return lines.join('\n')
}

function chatPreamble(i: Pick<ChatInput, 'pr' | 'assessment' | 'memories'>): string {
  const lines = [
    `Context: PR #${i.pr.id} "${i.pr.title}", branch ${i.pr.sourceBranch} → ${i.pr.destinationBranch}, head ${i.pr.headCommit.slice(0, 7)}.`
  ]
  const a = i.assessment
  if (a) {
    lines.push(`Latest assessment (commit ${a.commit.slice(0, 7)}): ${a.summary}`)
    const flagged = a.rules.filter((r) => r.verdict !== 'pass')
    for (const r of flagged) lines.push(`- ${r.verdict.toUpperCase()} ${r.title} (${r.source})${r.evidence ? `: ${r.evidence}` : ''}`)
  }
  const notes = memoryPromptSection(i.memories ?? [])
  if (notes) lines.push('', notes)
  return lines.join('\n')
}
