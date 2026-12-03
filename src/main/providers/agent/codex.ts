import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import type { AssessStep, Assessment, CodexConnection, TokenBreakdown, UiLanguage } from '@shared/types'
import { splitNextSteps } from '@shared/domain/followups'
import { parseTicket, ticketPrompt } from '@shared/domain/jiraDraft'
import { buildScanPrompt, parseScanReply, scanInstructions, SCAN_REPAIR, SCAN_WRAP_UP } from '@shared/domain/healthScan'
import { buildLearnPrompt, learnInstructions, memoryUse, parseLearned } from '@shared/domain/memory'
import { parseRuleReply, rulePrompt } from '@shared/domain/ruleSuggestions'
import { assessInstructions, buildAssessPrompt, outOfScopeResult, parseAssessment, REPAIR_PROMPT, rulesHash, scopeRules } from './assessPrompt'
import { changeInstructions, changePrompt, chatInstructions, chatPreamble } from './chatPrompt'
import { CodexRpcError, connectCodex, type CodexEvent, type CodexRpc } from './codexRpc'
import { AgentError } from './errors'
import { parseRequirements, requirementsPrompt } from './requirementsPrompt'
import { cleanSummary, summaryPrompt } from './summaryPrompt'
import type {
  AgentProvider, AssessInput, ChatInput, ChatReply, HealthScanInput, HealthScanReply, LearnInput, LearnReply,
  ProposeInput, ProposeReply, RequirementsInput, RequirementsReply, RuleInput, RuleReply, SummarizeInput,
  SummarizeReply, TicketInput, TicketReply
} from './types'

interface ChatSession {
  threadId: string
  cwd: string
  commit: string
}

interface CodexDeps {
  connect?: () => Promise<CodexRpc>
  language: () => UiLanguage
  chats: {
    get(key: string): ChatSession | undefined
    set(key: string, session: ChatSession): void
  }
}

interface CodexThread {
  thread: { id: string }
  model: string
  activePermissionProfile?: { id: string; extends: string | null }
  approvalPolicy: string
  runtimeWorkspaceRoots: string[]
  cwd: string
}

interface TokenUsage {
  totalTokens: number
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  cacheWriteInputTokens?: number
}

interface TurnEvent {
  threadId: string
  turnId?: string
  turn?: { id: string; status: string; error?: { message?: string } }
  item?: { id: string; type: string; text?: string; phase?: string; status?: string }
  delta?: string
  itemId?: string
  tokenUsage?: { total: TokenUsage; last: TokenUsage }
  toModel?: string
}

interface RunOptions {
  signal?: AbortSignal
  onText?: (text: string) => void
  onProgress?: (step: AssessStep) => void
}

interface RunResult {
  text: string
  model: string
  tokens: number
  costUsd: number
  usage?: TokenBreakdown
  toolCalls: number
}

export const CODEX_DEFAULT_MODEL = 'auto'

export class CodexAgentProvider implements AgentProvider {
  readonly kind = 'codex' as const
  private client: Promise<CodexRpc> | undefined
  private loginController: AbortController | undefined
  private catalog: Promise<{ ids: string[]; preferred?: string }> | undefined
  private disposed = false

  constructor(private readonly d: CodexDeps) {}

  private connect(): Promise<CodexRpc> {
    if (this.disposed) return Promise.reject(new AgentError('codex-unavailable'))
    this.client ??= (this.d.connect ?? connectCodex)().then((rpc) => {
      if (this.disposed) {
        rpc.close()
        throw new AgentError('codex-unavailable')
      }
      rpc.lifetime.signal.addEventListener('abort', () => {
        this.client = undefined
        this.catalog = undefined
      }, { once: true })
      return rpc
    }).catch((e: unknown) => {
      this.client = undefined
      throw codexError(e)
    })
    return this.client
  }

  private async account(rpc: CodexRpc): Promise<CodexConnection> {
    const { account } = await rpc.request<{ account: { type: string; email?: string } | null }>(
      'account/read', { refreshToken: false }
    )
    if (account?.type !== 'chatgpt') return { status: 'signed-out' }
    return { status: 'connected', ...(account.email ? { email: account.email } : {}) }
  }

  async connection(): Promise<CodexConnection> {
    try {
      return await this.account(await this.connect())
    } catch (e) {
      return { status: e instanceof AgentError && e.code === 'codex-not-installed' ? 'missing' : 'unavailable' }
    }
  }

  async available(): Promise<boolean> {
    return (await this.connection()).status === 'connected'
  }

  async login(openBrowser: (url: string) => Promise<void>): Promise<void> {
    if (this.loginController) throw new AgentError('codex-busy')
    const controller = new AbortController()
    this.loginController = controller
    let cancel: (() => Promise<unknown>) | undefined
    try {
      const rpc = await this.connect()
      const signal = AbortSignal.any([controller.signal, rpc.lifetime.signal, AbortSignal.timeout(300_000)])
      signal.throwIfAborted()
      let loginId: string | undefined
      const completed = new Map<string, boolean>()
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: unknown) => {
          stop()
          signal.removeEventListener('abort', abort)
          if (error) reject(error)
          else resolve()
        }
        const abort = () => finish(signal.reason)
        const stop = rpc.listen(({ method, params }) => {
          if (method !== 'account/login/completed') return
          const event = params as { loginId: string; success: boolean }
          completed.set(event.loginId, event.success)
          if (event.loginId === loginId) finish(event.success ? undefined : new AgentError('codex-auth'))
        })
        signal.addEventListener('abort', abort, { once: true })
        void rpc.request<{ type: string; authUrl: string; loginId: string }>(
          'account/login/start', { type: 'chatgpt', useHostedLoginSuccessPage: true }
        ).then(async (login) => {
          loginId = login.loginId
          cancel = () => rpc.request('account/login/cancel', { loginId }).catch(() => undefined)
          if (signal.aborted) {
            await cancel()
            return
          }
          if (login.type !== 'chatgpt') throw new AgentError('codex-auth')
          const url = new URL(login.authUrl)
          if (url.origin !== 'https://auth.openai.com' || url.username || url.password) throw new AgentError('codex-auth')
          await openBrowser(url.href)
          if (completed.has(loginId)) finish(completed.get(loginId) ? undefined : new AgentError('codex-auth'))
        }).catch(finish)
      })
      this.catalog = undefined
    } catch (e) {
      void cancel?.()
      if (controller.signal.aborted) throw new AgentError('codex-login-cancelled')
      throw codexError(e)
    } finally {
      this.loginController = undefined
    }
  }

  cancelLogin(): void {
    this.loginController?.abort()
  }

  listModels(): Promise<string[]> {
    return this.models().then(({ ids }) => ids.length ? [CODEX_DEFAULT_MODEL, ...ids] : [])
  }

  private models(): Promise<{ ids: string[]; preferred?: string }> {
    this.catalog ??= (async () => {
      const rpc = await this.connect()
      if ((await this.account(rpc)).status !== 'connected') return { ids: [] }
      const ids = new Set<string>()
      let preferred: string | undefined
      let cursor: string | null = null
      do {
        const page: { data: { id: string; hidden: boolean; isDefault: boolean }[]; nextCursor: string | null } =
          await rpc.request('model/list', { cursor, limit: 100 })
        for (const model of page.data) {
          if (model.hidden) continue
          ids.add(model.id)
          if (model.isDefault) preferred = model.id
        }
        cursor = page.nextCursor
      } while (cursor)
      return { ids: [...ids], preferred: preferred ?? [...ids][0] }
    })().then((models) => {
      if (!models.ids.length) this.catalog = undefined
      return models
    }).catch((e: unknown) => {
      this.catalog = undefined
      throw codexError(e)
    })
    return this.catalog
  }

  private async withThread<T>(
    options: { cwd: string; model: string; edit?: boolean; persistent?: boolean; known?: string; signal?: AbortSignal },
    use: (rpc: CodexRpc, thread: CodexThread, resumed: boolean) => Promise<T>
  ): Promise<T> {
    try {
      options.signal?.throwIfAborted()
      const rpc = await this.connect()
      if ((await this.account(rpc)).status !== 'connected') throw new AgentError('codex-auth')
      const cwd = await realpath(options.cwd)
      const model = options.model === CODEX_DEFAULT_MODEL ? (await this.models()).preferred : options.model
      if (!model) throw new AgentError('codex-model')
      const permissions = options.edit ? 'vg-edit' : 'vg-read'
      // The repo can contain Codex settings. Disable effective MCP servers before the thread starts.
      const { config } = await rpc.request<{ config: { mcp_servers?: Record<string, unknown> } }>('config/read', { cwd })
      const servers = Object.keys(config.mcp_servers ?? {})
      if (servers.some((name) => !/^[\w-]+$/.test(name))) throw new AgentError('codex-unavailable')
      const overrides = Object.fromEntries(servers.map(
        (name) => [`mcp_servers.${name}.enabled`, false]
      ))
      const params = {
        cwd, model,
        approvalPolicy: 'never', permissions, config: overrides
      }
      options.signal?.throwIfAborted()
      let thread: CodexThread | undefined
      let resumed = false
      if (options.known) {
        try {
          thread = await rpc.request('thread/resume', { ...params, threadId: options.known, excludeTurns: true })
          resumed = true
        } catch (e) {
          if (!(e instanceof CodexRpcError) || !/not found|no rollout|unknown thread/i.test(e.message)) throw e
        }
      }
      options.signal?.throwIfAborted()
      thread ??= await rpc.request<CodexThread>('thread/start', { ...params, ephemeral: !options.persistent })
      try {
        if (thread.activePermissionProfile?.id !== permissions || thread.activePermissionProfile.extends ||
            thread.approvalPolicy !== 'never' || await realpath(thread.cwd) !== cwd ||
            thread.runtimeWorkspaceRoots.length !== 1 || await realpath(thread.runtimeWorkspaceRoots[0]!) !== cwd) {
          throw new AgentError('codex-unavailable')
        }
        options.signal?.throwIfAborted()
        return await use(rpc, thread, resumed)
      } finally {
        await rpc.request('thread/unsubscribe', { threadId: thread.thread.id }, 5_000).catch(() => {})
      }
    } catch (e) {
      throw codexError(e)
    }
  }

  private simple(input: { cwd: string; model: string }, prompt: string, options: RunOptions = {}): Promise<RunResult> {
    return this.withThread({ ...input, signal: options.signal }, (rpc, thread) => runTurn(rpc, thread, prompt, options))
  }

  async assess(input: AssessInput): Promise<Assessment> {
    if (!input.cwd) throw new AgentError('no-local-clone')
    try {
      const { send, skip } = scopeRules(input.rules, input.diff.files.map((file) => file.path))
      const lang = this.d.language()
      const memories = input.memories ?? []
      const prompt = buildAssessPrompt({ ...input, rules: send, jira: input.jira ?? null, memories })
      return await this.withThread({ ...input, cwd: input.cwd }, async (rpc, thread) => {
        input.onProgress?.({ kind: 'start', model: thread.model, rules: send.length, outOfScope: skip.length })
        const parse = (answer: string) => parseAssessment(answer, send, lang, input.jira?.acceptance, input.requirements)
        const result = await runTurn(rpc, thread, assessInstructions(lang) + '\n\n' + prompt, input)
        let parsed
        try {
          parsed = parse(result.text)
        } catch (e) {
          if (!(e instanceof AgentError) || e.code !== 'cursor-bad-output') throw e
          input.onProgress?.({ kind: 'phase', phase: 'repair' })
          const retry = await runTurn(rpc, thread, REPAIR_PROMPT, {
            signal: input.signal,
            onProgress: (step) => input.onProgress?.(step.kind === 'tokens' ? { ...step, total: step.total + result.tokens } : step)
          })
          parsed = parse(retry.text)
          result.tokens += retry.tokens
          result.toolCalls += retry.toolCalls
          result.usage = sumUsage(result.usage, retry.usage)
          result.model = retry.model
        }
        const rules = new Map(send.map((rule, i) => [rule.id, parsed.rules[i]!]))
        return {
          prKey: input.pr.key, commit: input.pr.headCommit, createdOn: new Date().toISOString(),
          model: result.model, requestedModel: input.model, provider: this.kind,
          summary: parsed.summary, rules: input.rules.map((rule) => rules.get(rule.id) ?? outOfScopeResult(rule)),
          acceptance: parsed.acceptance,
          ...(parsed.requirementChecks.length ? { requirementChecks: parsed.requirementChecks } : {}),
          riskFactors: parsed.riskFactors, context: [], rulesHash: rulesHash(input.rules), rulesOutOfScope: skip.length,
          tokens: result.tokens, costUsd: result.costUsd, costReported: false, toolCalls: result.toolCalls,
          ...(result.usage ? { usage: result.usage } : {}),
          ...(parsed.missingVerdicts ? { missingVerdicts: parsed.missingVerdicts } : {}),
          ...(parsed.followUps.length ? { followUps: parsed.followUps } : {}),
          ...(memories.length ? { memory: memoryUse(memories, parsed.notesUsed) } : {})
        }
      })
    } catch (e) {
      if (input.signal?.aborted) throw new AgentError('assess-cancelled')
      throw e
    }
  }

  async chat(input: ChatInput): Promise<ChatReply> {
    if (!input.cwd) throw new AgentError('no-local-clone')
    try {
      const cwd = await realpath(input.cwd)
      const commit = input.pr.headCommit
      const session = this.d.chats.get(input.pr.key)
      const known = session?.cwd === cwd && session.commit === commit ? session.threadId : undefined
      return await this.withThread({ cwd, model: input.model, known, persistent: true, signal: input.signal }, async (rpc, thread, resumed) => {
        const context = resumed ? '' : chatPreamble(input) + '\n\n'
        const result = await runTurn(rpc, thread, chatInstructions(this.d.language()) + '\n\n' + context + input.message, input)
        this.d.chats.set(input.pr.key, { threadId: thread.thread.id, cwd, commit })
        const { text, next } = splitNextSteps(result.text)
        return {
          message: {
            id: 'codex-' + randomUUID(), role: 'agent', text, model: result.model, createdOn: new Date().toISOString(),
            provider: this.kind, usage: { tokens: result.tokens },
            ...(next.length ? { next } : {})
          },
          tokens: result.tokens, costUsd: result.costUsd
        }
      })
    } catch (e) {
      if (input.signal?.aborted) throw new AgentError('chat-cancelled')
      throw e
    }
  }

  async propose(input: ProposeInput): Promise<ProposeReply> {
    return this.withThread({ ...input, edit: true }, async (rpc, thread) => {
      const result = await runTurn(rpc, thread, changeInstructions(this.d.language(), true) + '\n\n' + changePrompt(input), input)
      return { summary: result.text, tokens: result.tokens, costUsd: result.costUsd, model: result.model, costReported: false }
    })
  }

  async probe(cwd: string): Promise<{ model: string; tokens: number }> {
    const expected = 'VIBEGUARD-OK'
    const result = await this.simple({ cwd, model: CODEX_DEFAULT_MODEL },
      `This is a connection test. Reply with exactly ${expected} and nothing else. Do not use tools.`)
    if (result.text !== expected) throw new AgentError('cursor-bad-output')
    return { model: result.model, tokens: result.tokens }
  }

  async summarize(input: SummarizeInput): Promise<SummarizeReply> {
    const { text, tokens, costUsd, model } = await this.simple(input, summaryPrompt(input.pr, input.language))
    const summary = cleanSummary(text)
    if (!summary) throw new AgentError('cursor-bad-output')
    return { text: summary, tokens, costUsd, model }
  }

  async analyzeRequirements(input: RequirementsInput): Promise<RequirementsReply> {
    try {
      const { text, tokens, costUsd } = await this.simple({ ...input, cwd: input.cwd ?? input.fallbackCwd }, requirementsPrompt(input), input)
      return { items: parseRequirements(text, input), tokens, costUsd }
    } catch (e) {
      if (input.signal.aborted) throw new AgentError('assess-cancelled')
      throw e
    }
  }

  async learn(input: LearnInput): Promise<LearnReply> {
    if (!input.cwd) throw new AgentError('no-local-clone')
    const { text, tokens, costUsd } = await this.simple({ ...input, cwd: input.cwd }, learnInstructions(this.d.language()) + '\n\n' + buildLearnPrompt(input))
    const refs = new Set([...input.comments.map((c) => c.ref), ...input.jira.map((j) => j.ref)])
    return { drafts: parseLearned(text, refs), tokens, costUsd }
  }

  async writeTicket(input: TicketInput): Promise<TicketReply> {
    const { text, tokens, costUsd } = await this.simple(input, ticketPrompt(input))
    const parsed = parseTicket(text)
    if (!parsed) throw new AgentError('cursor-bad-output')
    return { ...parsed, tokens, costUsd }
  }

  async writeRule(input: RuleInput): Promise<RuleReply> {
    const { text, tokens, costUsd } = await this.simple(input, rulePrompt(input))
    const parsed = parseRuleReply(text)
    if (!parsed) throw new AgentError('cursor-bad-output')
    return { ...parsed, tokens, costUsd }
  }

  async scanHealth(input: HealthScanInput): Promise<HealthScanReply> {
    const cap = new AbortController()
    const signal = input.signal ? AbortSignal.any([input.signal, cap.signal]) : cap.signal
    try {
      return await this.withThread({ cwd: input.cwd, model: input.model, signal: input.signal }, async (rpc, thread) => {
        let spent = 0
        let result: RunResult
        try {
          result = await runTurn(rpc, thread, scanInstructions(input.language) + '\n\n' + buildScanPrompt(input), {
            signal,
            onProgress: (step) => {
              input.onProgress?.(step)
              if (step.kind === 'tokens') {
                spent = step.total
                if (spent >= input.capTokens) cap.abort()
              }
            }
          })
        } catch (e) {
          if (!cap.signal.aborted || input.signal?.aborted) throw e
          result = await runTurn(rpc, thread, SCAN_WRAP_UP, input)
          result.tokens += spent
        }
        let parsed = parseScanReply(result.text)
        if (!parsed) {
          const repair = await runTurn(rpc, thread, SCAN_REPAIR, input)
          result.tokens += repair.tokens
          parsed = parseScanReply(repair.text)
        }
        if (!parsed) throw new AgentError('cursor-bad-output')
        return { findings: parsed.findings, deeper: input.suggest ? parsed.deeper : [], tokens: result.tokens, costUsd: result.costUsd, capped: cap.signal.aborted }
      })
    } catch (e) {
      if (input.signal?.aborted) throw new AgentError('assess-cancelled')
      throw e
    }
  }

  dispose(): void {
    this.disposed = true
    this.cancelLogin()
    void this.client?.then((rpc) => rpc.close()).catch(() => {})
  }
}

function sumUsage(a: TokenBreakdown | undefined, b: TokenBreakdown | undefined): TokenBreakdown | undefined {
  if (!a || !b) return a ?? b
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite }
}

function codexError(e: unknown): Error {
  if (e instanceof AgentError) return e
  if (e instanceof Error && /quota|usage limit|rate limit|429/i.test(e.message)) return new AgentError('codex-rate-limit')
  if (e instanceof Error && /unauthenticated|401|invalid token|login required|not logged in/i.test(e.message)) return new AgentError('codex-auth')
  if (e instanceof Error && /model_not_found|model.*(?:unsupported|not supported|not found|not available)/i.test(e.message)) return new AgentError('codex-model')
  return new AgentError('codex-unavailable')
}

async function runTurn(rpc: CodexRpc, thread: CodexThread, prompt: string, options: RunOptions): Promise<RunResult> {
  const threadId = thread.thread.id
  const deadline = AbortSignal.timeout(600_000)
  const signal = AbortSignal.any([deadline, rpc.lifetime.signal])
  let turnId: string | undefined
  let usage: TokenBreakdown | undefined
  let total: TokenUsage | undefined
  let tokens = 0
  let model = thread.model
  const answers = new Map<string, { text: string; final: boolean }>()
  const chunks = new Map<string, string>()
  const tools = new Set<string>()
  const beforeStart: CodexEvent[] = []
  options.signal?.throwIfAborted()
  signal.throwIfAborted()
  return new Promise<RunResult>((resolve, reject) => {
    let interruptTimeout: ReturnType<typeof setTimeout> | undefined
    const abort = () => finish(signal.reason)
    const interrupt = () => {
      if (!turnId || interruptTimeout) return
      interruptTimeout = setTimeout(() => rpc.close(), 5_000)
      void rpc.request('turn/interrupt', { threadId, turnId }, 5_000).catch(() => rpc.close())
    }
    const finish = (error?: unknown) => {
      stop()
      clearTimeout(interruptTimeout)
      signal.removeEventListener('abort', abort)
      options.signal?.removeEventListener('abort', interrupt)
      if (deadline.aborted) rpc.close()
      if (error) reject(error)
      else {
        const items = [...answers.values()]
        const text = items.filter((item) => item.final).map((item) => item.text).join('\n\n') ||
          items.at(-1)?.text || [...chunks.values()].at(-1) || ''
        // The App Server token notification has no billed dollar amount.
        resolve({ text: text.trim(), model, tokens, costUsd: 0, usage, toolCalls: tools.size })
      }
    }
    const receive = (event: CodexEvent) => {
      const p = event.params as TurnEvent | undefined
      if (p?.threadId !== threadId) return
      if (!turnId) {
        beforeStart.push(event)
        return
      }
      if ((p.turnId ?? p.turn?.id) !== turnId) return
      switch (event.method) {
        case 'item/agentMessage/delta':
          if (p.itemId && p.delta && !options.signal?.aborted) {
            const preceding = chunks.get(p.itemId)
            if (preceding === undefined && chunks.size) options.onText?.('\n\n')
            const text = (preceding ?? '') + p.delta
            chunks.set(p.itemId, text)
            options.onText?.(p.delta)
            options.onProgress?.({ kind: 'answer', chars: text.length })
          }
          break
        case 'item/started':
        case 'item/completed': {
          const item = p.item
          if (!item) break
          const completed = event.method === 'item/completed'
          if (item.type === 'agentMessage' && completed && item.text !== undefined) {
            answers.set(item.id, { text: item.text, final: item.phase === 'final_answer' })
          }
          if (item.type === 'commandExecution' || item.type === 'fileChange') {
            tools.add(item.id)
            options.onProgress?.({ kind: 'tool', id: item.id, name: item.type, status: completed ? (item.status === 'completed' ? 'completed' : 'error') : 'running' })
          }
          break
        }
        case 'thread/tokenUsage/updated': {
          if (!p.tokenUsage) break
          // The first update's last usage belongs to this turn. Further updates are cumulative.
          const { last, total: next } = p.tokenUsage
          const delta = (key: keyof TokenUsage) => total ? Math.max(0, (next[key] ?? 0) - (total[key] ?? 0)) : (last[key] ?? 0)
          tokens += delta('totalTokens')
          usage = sumUsage(usage, { input: delta('inputTokens'), output: delta('outputTokens'), cacheRead: delta('cachedInputTokens'), cacheWrite: delta('cacheWriteInputTokens') })
          total = next
          options.onProgress?.({ kind: 'tokens', total: tokens })
          break
        }
        case 'model/rerouted':
          if (p.toModel) model = p.toModel
          break
        case 'turn/completed':
          if (options.signal?.aborted) finish(options.signal.reason)
          else if (p.turn?.status !== 'completed') finish(new Error(p.turn?.error?.message ?? 'Codex turn interrupted'))
          else finish()
          break
      }
    }
    const stop = rpc.listen(receive)
    signal.addEventListener('abort', abort, { once: true })
    options.signal?.addEventListener('abort', interrupt, { once: true })
    void rpc.request<{ turn: { id: string } }>('turn/start', {
      threadId, input: [{ type: 'text', text: prompt, text_elements: [] }]
    }).then((response) => {
      turnId = response.turn.id
      if (options.signal?.aborted) interrupt()
      for (const event of beforeStart.splice(0)) receive(event)
    }).catch(finish)
  })
}
