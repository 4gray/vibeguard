/**
 * The slice of @cursor/sdk VibeGuard uses, as our own port.
 *
 * Everything Cursor-specific goes through this interface so that:
 *  - tests and `VG_CURSOR_SDK=mock` run on a scripted fake (this Mac has no paid Cursor account),
 *  - an SDK upgrade only touches `loadCursorSdk()`.
 *
 * Shapes mirror @cursor/sdk 1.5.2 (`Agent`, `Cursor`, `Run`, `RunResult`), trimmed to what we read.
 */

export interface SdkModel {
  id: string
  displayName?: string
}

export interface SdkUser {
  apiKeyName?: string
  userEmail?: string
  userFirstName?: string
  userLastName?: string
}

export interface SdkTokenUsage {
  /** includes cache reads; `reasoningTokens` are a part of output */
  totalTokens: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export interface SdkRunResult {
  status: 'finished' | 'error' | 'cancelled'
  result?: string
  error?: { message?: string; code?: string }
  usage?: SdkTokenUsage
}

/**
 * A message from `run.stream()`, flattened over the SDK's union: `assistant` (text),
 * `thinking` (reasoning text), `tool_call` (name, args, status), `usage`, `status`.
 */
export interface SdkStreamMessage {
  type: string
  message?: { content?: Array<{ type: string; text?: string }> }
  text?: string
  call_id?: string
  name?: string
  status?: string
  args?: unknown
  usage?: SdkTokenUsage
}

export interface SdkAgentUsage {
  usage: SdkTokenUsage
  /** absent while Cursor has not reported it; billing lands some time after the run */
  cost?: { rawCostCents: number; chargedCents: number }
}

export interface SdkRun {
  readonly id: string
  stream(): AsyncGenerator<SdkStreamMessage, void>
  wait(): Promise<SdkRunResult>
  cancel(): Promise<void>
}

export interface SdkAgent {
  readonly agentId: string
  send(message: string, options?: { model?: { id: string } }): Promise<SdkRun>
  close(): void
  getUsage(): Promise<SdkAgentUsage>
}

export type SdkToolName = 'read' | 'grep' | 'glob' | 'ls' | 'readLints' | 'shell' | 'edit' | 'delete'

export interface SdkAgentOptions {
  apiKey: string
  model: { id: string }
  name?: string
  tools?: SdkToolName[]
  local: { cwd: string; settingSources: ('project' | 'user' | 'team')[] }
}

export interface SdkLoginOptions {
  openBrowser: (url: string) => void | Promise<void>
  onLoginUrl?: (url: string) => void
  signal?: AbortSignal
  /** null: do not write ~/.cursor/sdk/auth.json, we keep the key in safeStorage */
  store: null
  apiKeyName: string
}

export interface SdkLoginResult {
  apiKey: string
  email?: string
  apiKeyExpiresAtMs: number
}

export interface CursorSdk {
  readonly kind: 'real' | 'mock'
  createAgent(options: SdkAgentOptions): Promise<SdkAgent>
  resumeAgent(agentId: string, options: SdkAgentOptions): Promise<SdkAgent>
  /** usage of an agent by id, also after it was closed (cost arrives late) */
  agentUsage(agentId: string, apiKey: string): Promise<SdkAgentUsage>
  listModels(apiKey: string): Promise<SdkModel[]>
  me(apiKey: string): Promise<SdkUser>
  login(options: SdkLoginOptions): Promise<SdkLoginResult>
}

/**
 * Loads the real SDK lazily (it is 20 MB and only needed outside the fake demo),
 * or the scripted mock when `VG_CURSOR_SDK=mock`.
 */
export async function loadCursorSdk(mode = process.env.VG_CURSOR_SDK): Promise<CursorSdk> {
  if (mode === 'mock') {
    const { MockCursorSdk } = await import('./mockSdk')
    return new MockCursorSdk({ latencyMs: 900 })
  }
  const sdk = await import('@cursor/sdk')
  const { Agent, Cursor } = sdk
  const toOptions = (o: SdkAgentOptions) => ({
    apiKey: o.apiKey,
    model: o.model,
    ...(o.name ? { name: o.name } : {}),
    ...(o.tools ? { tools: o.tools } : {}),
    local: { cwd: o.local.cwd, settingSources: o.local.settingSources }
  })
  const wrap = (a: Awaited<ReturnType<typeof Agent.create>>): SdkAgent => ({
    agentId: a.agentId,
    send: async (message, options) => {
      const run = await a.send(message, options?.model ? { model: options.model } : undefined)
      return {
        id: run.id,
        stream: () => run.stream() as AsyncGenerator<SdkStreamMessage, void>,
        wait: async () => {
          const r = await run.wait()
          return {
            status: r.status,
            ...(r.result !== undefined ? { result: r.result } : {}),
            ...(r.error ? { error: { message: r.error.message, ...(r.error.code ? { code: r.error.code } : {}) } } : {}),
            ...(r.usage ? { usage: tokenUsage(r.usage) } : {})
          }
        },
        cancel: () => run.cancel()
      }
    },
    close: () => a.close(),
    getUsage: async () => agentUsage(await a.getUsage())
  })
  return {
    kind: 'real',
    createAgent: async (o) => wrap(await Agent.create(toOptions(o))),
    resumeAgent: async (id, o) => wrap(await Agent.resume(id, toOptions(o))),
    agentUsage: async (id, apiKey) => agentUsage(await Agent.getUsage(id, { apiKey })),
    listModels: async (apiKey) => (await Cursor.models.list({ apiKey })).map((m) => ({ id: m.id, displayName: m.displayName })),
    me: (apiKey) => Cursor.me({ apiKey }),
    login: (o) => Cursor.auth.login(o)
  }
}

function tokenUsage(u: SdkTokenUsage): SdkTokenUsage {
  return {
    totalTokens: u.totalTokens,
    ...(u.inputTokens !== undefined ? { inputTokens: u.inputTokens } : {}),
    ...(u.outputTokens !== undefined ? { outputTokens: u.outputTokens } : {}),
    ...(u.cacheReadTokens !== undefined ? { cacheReadTokens: u.cacheReadTokens } : {}),
    ...(u.cacheWriteTokens !== undefined ? { cacheWriteTokens: u.cacheWriteTokens } : {})
  }
}

function agentUsage(u: { usage: SdkTokenUsage; cost?: { rawCostCents: number; chargedCents: number } }): SdkAgentUsage {
  return { usage: tokenUsage(u.usage), ...(u.cost ? { cost: { rawCostCents: u.cost.rawCostCents, chargedCents: u.cost.chargedCents } } : {}) }
}
