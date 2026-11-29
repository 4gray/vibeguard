import type {
  CursorSdk,
  SdkAgent,
  SdkAgentOptions,
  SdkAgentUsage,
  SdkLoginOptions,
  SdkLoginResult,
  SdkModel,
  SdkRun,
  SdkRunResult,
  SdkStreamMessage,
  SdkUser
} from './sdk'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RESPONSE_FORMAT_HEADING } from './assessPrompt'
import { LEARN_HEADING, NOTES_HEADING } from '@shared/domain/memory'
import { SCAN_FILES_HEADING, SCAN_WRAP_UP } from '@shared/domain/healthScan'

/**
 * Scripted stand-in for @cursor/sdk. Used by tests and by `VG_CURSOR_SDK=mock pnpm dev`,
 * so the real-agent path (login, model catalog, assessment JSON, streamed chat, errors)
 * can be exercised on a machine without a paid Cursor plan.
 *
 * Keys that start with `free` behave like a Free plan (403 plan_required, as SDK 1.5.x
 * really does), keys that start with `bad` are rejected.
 */
export interface MockScript {
  /** reply for an agent message; default: valid assessment JSON or a chat echo */
  reply?: (message: string, call: { agentId: string; turn: number; options: SdkAgentOptions }) => string
  models?: string[]
  /** what an agent with the edit tool does to its folder; default: appends the request to MOCK_CHANGES.md */
  edit?: (cwd: string, message: string, turn: number) => Promise<void>
  /**
   * How cost shows up: 'now' (default) with getUsage right after the run, 'late' only from
   * agentUsage() once `lateAfter` calls went by (like Cursor's billing lag), 'never'.
   */
  cost?: 'now' | 'late' | 'never'
  lateAfter?: number
}

export interface MockCall {
  kind: 'create' | 'resume' | 'send' | 'close' | 'login' | 'models'
  agentId?: string
  options?: SdkAgentOptions
  message?: string
  model?: string
}

const MOCK_MODELS = ['grok-4.20', 'grok-4.20-fast', 'composer-2.5', 'gpt-5.5', 'claude-sonnet-5-5']

export class MockCursorSdk implements CursorSdk {
  readonly kind = 'mock' as const
  readonly calls: MockCall[] = []
  private seq = 0
  private usageById = new Map<string, { tokens: number; cents: number }>()
  private lateCalls = 0

  constructor(private readonly opts: { latencyMs?: number; script?: MockScript } = {}) {}

  private wait(): Promise<void> {
    const ms = this.opts.latencyMs ?? 0
    return ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve()
  }

  private check(apiKey: string): void {
    if (apiKey.startsWith('free')) {
      throw Object.assign(new Error('[plan_required] Cloud Agent is not available for free users. Please upgrade to Pro.'), {
        name: 'UnknownAgentError',
        code: 'plan_required',
        status: 403,
        isRetryable: false
      })
    }
    if (apiKey.startsWith('bad') || !apiKey) {
      throw Object.assign(new Error('Invalid API key'), { name: 'AuthenticationError', status: 401 })
    }
  }

  async listModels(apiKey: string): Promise<SdkModel[]> {
    this.calls.push({ kind: 'models' })
    this.check(apiKey)
    return (this.opts.script?.models ?? MOCK_MODELS).map((id) => ({ id, displayName: id }))
  }

  async agentUsage(agentId: string, apiKey: string): Promise<SdkAgentUsage> {
    this.check(apiKey)
    const u = this.usageById.get(agentId) ?? { tokens: 0, cents: 0 }
    const mode = this.opts.script?.cost ?? 'now'
    const billed = mode === 'now' || (mode === 'late' && ++this.lateCalls > (this.opts.script?.lateAfter ?? 0))
    return { usage: { totalTokens: u.tokens }, ...(billed ? { cost: { rawCostCents: u.cents, chargedCents: 0 } } : {}) }
  }

  async me(apiKey: string): Promise<SdkUser> {
    this.check(apiKey)
    return { apiKeyName: 'VibeGuard', userEmail: 'you@example.com', userFirstName: 'Mock', userLastName: 'Cursor' }
  }

  async login(o: SdkLoginOptions): Promise<SdkLoginResult> {
    this.calls.push({ kind: 'login' })
    const url = 'https://cursor.com/loginDeepControl?challenge=mock'
    // no real browser for a fake URL: the host still gets it via onLoginUrl
    o.onLoginUrl?.(url)
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, Math.max(this.opts.latencyMs ?? 0, 1))
      o.signal?.addEventListener('abort', () => {
        clearTimeout(t)
        reject(Object.assign(new Error('Login aborted'), { name: 'AuthenticationError', code: 'aborted' }))
      })
    })
    return { apiKey: `mock-key-${Date.now()}`, email: 'you@example.com', apiKeyExpiresAtMs: Date.now() + 90 * 86_400_000 }
  }

  async createAgent(options: SdkAgentOptions): Promise<SdkAgent> {
    this.check(options.apiKey)
    if (!(this.opts.script?.models ?? MOCK_MODELS).includes(options.model.id)) {
      throw Object.assign(new Error(`Unknown model ${options.model.id}`), { name: 'ConfigurationError' })
    }
    const agentId = `mock-agent-${++this.seq}`
    this.calls.push({ kind: 'create', agentId, options })
    return this.agent(agentId, options)
  }

  async resumeAgent(agentId: string, options: SdkAgentOptions): Promise<SdkAgent> {
    this.check(options.apiKey)
    if (!agentId.startsWith('mock-agent-')) throw Object.assign(new Error('not found'), { name: 'AgentNotFoundError' })
    this.calls.push({ kind: 'resume', agentId, options })
    return this.agent(agentId, options)
  }

  private agent(agentId: string, options: SdkAgentOptions): SdkAgent {
    let turn = 0
    const u = this.usageById.get(agentId) ?? { tokens: 0, cents: 0 }
    this.usageById.set(agentId, u)
    const costNow = (this.opts.script?.cost ?? 'now') === 'now'
    return {
      agentId,
      send: async (message, sendOpts) => {
        turn++
        this.calls.push({ kind: 'send', agentId, message, ...(sendOpts?.model ? { model: sendOpts.model.id } : {}) })
        const edits = options.tools?.includes('edit') ?? false
        if (edits) {
          const edit = this.opts.script?.edit ?? mockEdit
          await edit(options.local.cwd, message, turn)
        }
        const text =
          this.opts.script?.reply?.(message, { agentId, turn, options }) ??
          (edits ? `Mock Cursor: added the request to \`MOCK_CHANGES.md\` (turn ${turn}).` : defaultReply(message))
        const used = 3_000 + Math.round(message.length / 4)
        u.tokens += used
        u.cents += used / 10_000
        const steps = message.includes(RESPONSE_FORMAT_HEADING)
          ? assessSteps(message, options.local.cwd, used)
          : message.includes(SCAN_FILES_HEADING)
            ? scanSteps(message, options.local.cwd)
            : []
        return this.run(`${agentId}-run-${turn}`, text, used, steps)
      },
      close: () => void this.calls.push({ kind: 'close', agentId }),
      getUsage: async () => ({
        usage: { totalTokens: u.tokens },
        ...(costNow ? { cost: { rawCostCents: u.cents, chargedCents: 0 } } : {})
      })
    }
  }

  private run(id: string, text: string, used: number, steps: SdkStreamMessage[] = []): SdkRun {
    const ms = this.opts.latencyMs ?? 0
    let cancelled = false
    // with latency, the scripted steps spread over the run like a real agent's would
    const pause = (): Promise<void> => (ms ? new Promise((r) => setTimeout(r, ms / 2)) : Promise.resolve())
    const done = (async () => {
      for (let n = 0; n < steps.length && !cancelled; n++) if (steps[n]?.type === 'tool_call') await pause()
      if (!cancelled) await this.wait()
    })()
    return {
      id,
      async *stream(): AsyncGenerator<SdkStreamMessage, void> {
        for (const s of steps) {
          if (cancelled) return
          if (s.type === 'tool_call' && s.status === 'running') await pause()
          yield s
        }
        await done
        if (cancelled) return
        for (const part of text.match(/[\s\S]{1,40}(\s|$)/g) ?? [text]) {
          yield { type: 'assistant', message: { content: [{ type: 'text', text: part }] } }
        }
      },
      wait: async (): Promise<SdkRunResult> => {
        await done
        if (cancelled) return { status: 'cancelled' }
        return { status: 'finished', result: text, usage: { totalTokens: used } }
      },
      cancel: async () => {
        cancelled = true
      }
    }
  }
}

/** What a real assessment run streams: some reasoning, a read per changed file, per-turn usage. */
function assessSteps(message: string, cwd: string, used: number): SdkStreamMessage[] {
  const files = [...message.matchAll(/^- (?:added|modified|removed|renamed) (\S+) \(/gm)].map((m) => m[1] as string).slice(0, 4)
  const out: SdkStreamMessage[] = [
    { type: 'thinking', text: 'Reading the diff against the rules. ' },
    { type: 'thinking', text: `${files.length} changed files; checking the ones a rule is about.` }
  ]
  files.forEach((f, n) => {
    out.push({ type: 'tool_call', call_id: `c${n}`, name: 'read', status: 'running', args: { path: `${cwd}/${f}` } })
    out.push({ type: 'tool_call', call_id: `c${n}`, name: 'read', status: 'completed', args: { path: `${cwd}/${f}` } })
    out.push({ type: 'usage', usage: { totalTokens: Math.round(used / (files.length + 1)), inputTokens: 900, outputTokens: 60, cacheReadTokens: 2_000, cacheWriteTokens: 0 } })
  })
  out.push({ type: 'thinking', text: ' No rule looks broken; writing the verdicts.' })
  return out
}

/** A health scan reads each listed file; every read costs 30k tokens, so a low ceiling trips. */
function scanSteps(message: string, cwd: string): SdkStreamMessage[] {
  const files = [...message.matchAll(/^- (src\/\S+)$/gm)].map((m) => m[1] as string)
  return files.flatMap((f, n): SdkStreamMessage[] => [
    { type: 'tool_call', call_id: `s${n}`, name: 'read', status: 'completed', args: { path: `${cwd}/${f}` } },
    { type: 'usage', usage: { totalTokens: 30_000 } }
  ])
}

async function mockEdit(cwd: string, message: string, turn: number): Promise<void> {
  const asked = message.split('\n').filter(Boolean).pop() ?? ''
  await appendFile(join(cwd, 'MOCK_CHANGES.md'), `${turn === 1 ? '# Mock changes\n\n' : ''}- ${asked.slice(0, 200)}\n`)
}

/** Valid JSON for every `### id=…` rule in an assessment prompt; a short echo for chat. */
function defaultReply(message: string): string {
  if (message.includes(SCAN_FILES_HEADING) || message.includes(SCAN_WRAP_UP)) {
    const partial = message.includes(SCAN_WRAP_UP)
    return JSON.stringify({
      findings: [{ lens: 'bug', category: 'bugfix', priority: 1, title: partial ? 'Mock: found before the ceiling' : 'Mock: missing null check', body: 'Mock Cursor finding.', where: [{ path: 'src/a.ts', line: 3 }], done: ['A test covers it'], effort: 'hour', impact: 'high', confidence: 'medium' }],
      deeper: [{ title: 'Mock: look at the callers', why: 'mock', files: ['src/**'], lens: 'bug' }]
    })
  }
  if (message.includes(LEARN_HEADING)) {
    const first = /^- id=(c\d+) · /m.exec(message)?.[1]
    return JSON.stringify({
      memories: first ? [{ text: 'Mock: reviewers here ask for a test with every fix', kind: 'convention', scope: 'repo', evidence: [first] }] : []
    })
  }
  if (message.includes(RESPONSE_FORMAT_HEADING)) {
    const ids = [...message.matchAll(/^### id=(\S+) · /gm)].map((m) => m[1] as string)
    const ac = [...message.matchAll(/^- id=(ac\d+) · /gm)].map((m) => m[1] as string)
    return JSON.stringify({
      summary: 'Mock Cursor: the repository rules hold and the diff shows no obvious risk.',
      rules: ids.map((id) => ({ id, verdict: 'pass' })),
      riskFactors: [],
      acceptance: ac.map((id, i) => ({ id, met: i === 0, ...(i ? { note: 'mock: not found in the diff' } : {}) })),
      followUps: [
        {
          title: 'Mock: cover the new error path with a test',
          body: 'Mock Cursor: a follow-up the real agent would explain here.',
          category: 'tests',
          priority: 2,
          where: ['src/refunds/refund.service.ts:40']
        }
      ],
      ...(message.includes(NOTES_HEADING) ? { notesUsed: ['n1'] } : {})
    })
  }
  const asked = message.split('\n').filter(Boolean).pop() ?? ''
  const next = [
    { kind: 'question', text: 'Mock: what else should I check?' },
    { kind: 'task', text: 'Mock: add a regression test', category: 'tests', priority: 2 }
  ]
  return `Mock Cursor standing in for the real agent. Your question "${asked.slice(0, 120)}" arrived; with a real Cursor key the selected model answers here.\n\n\`\`\`next\n${JSON.stringify(next)}\n\`\`\``
}
