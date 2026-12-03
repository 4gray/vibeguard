import { describe, expect, it } from 'vitest'
import type { AssessStep, PullRequest, RepoRule } from '@shared/types'
import { CursorAgentProvider, READ_ONLY_TOOLS, toolTarget, type ChatAgentIds } from './cursor'
import { MockCursorSdk } from './mockSdk'
import type { AssessInput, HealthScanInput } from './types'

const PR: PullRequest = {
  key: 'acme/payments-api#413',
  workspace: 'acme',
  repo: 'payments-api',
  id: 413,
  title: 'Refund service',
  description: '',
  state: 'OPEN',
  draft: false,
  author: { id: 'u1', displayName: 'Sergey' },
  sourceBranch: 'refunds/2-service',
  destinationBranch: 'refunds/1-model',
  headCommit: 'abc1234def56',
  createdOn: '2026-11-27T10:00:00Z',
  updatedOn: '2026-11-28T10:00:00Z',
  url: '',
  reviewers: [],
  commentCount: 0
}

const RULES: RepoRule[] = [
  { id: 'r1', title: 'Migrations are additive only', body: 'Only ADD COLUMN', source: { kind: 'cursor-mdc', path: '.cursor/rules/db.mdc' }, duplicateSources: [] },
  { id: 'r2', title: 'Time in UTC', body: 'UTC', source: { kind: 'agents-dir', path: '.agents/rules/time.md' }, duplicateSources: [] }
]

const input = (over: Partial<AssessInput> = {}): AssessInput => ({
  pr: PR,
  diff: { files: [], linesAdded: 0, linesRemoved: 0 },
  comments: [],
  rules: RULES,
  model: 'grok-4.20',
  cwd: '/tmp/wt/413',
  patch: null,
  ...over
})

function ids(): ChatAgentIds & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return { map, get: (k) => map.get(k), set: (k, v) => void (v ? map.set(k, v) : map.delete(k)) }
}

const CHANGED = { files: [{ path: 'src/refund.ts', status: 'modified' as const, linesAdded: 4, linesRemoved: 1 }], linesAdded: 4, linesRemoved: 1 }

describe('CursorAgentProvider.assess: progress, scope, cost', () => {
  it('streams reasoning, tool calls and tokens, and counts the tool calls', async () => {
    const sdk = new MockCursorSdk()
    const steps: AssessStep[] = []
    const a = await new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() }).assess(input({ diff: CHANGED, onProgress: (s) => steps.push(s) }))
    expect(steps[0]).toEqual({ kind: 'start', model: 'grok-4.20', rules: 2, outOfScope: 0 })
    expect(steps).toContainEqual({ kind: 'tool', id: 'c0', name: 'read', target: 'src/refund.ts', status: 'running' })
    expect(steps).toContainEqual({ kind: 'tool', id: 'c0', name: 'read', target: 'src/refund.ts', status: 'completed' })
    expect(steps.some((s) => s.kind === 'thinking' && s.text.includes('Reading the diff'))).toBe(true)
    expect(steps.some((s) => s.kind === 'tokens' && s.total > 0)).toBe(true)
    expect(a.toolCalls).toBe(1)
    expect(a.usage).toEqual({ input: 900, output: 60, cacheRead: 2_000, cacheWrite: 0 })
    expect(a.costReported).toBe(true)
  })

  it('does not send rules whose globs miss every changed file, and passes them as out of scope', async () => {
    const sdk = new MockCursorSdk()
    const scoped: RepoRule = { ...RULES[0] as RepoRule, id: 'sql', globs: ['db/**/*.sql'] }
    const a = await new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() }).assess(input({ diff: CHANGED, rules: [scoped, RULES[1] as RepoRule] }))
    const sent = sdk.calls.find((c) => c.kind === 'send')?.message ?? ''
    expect(sent).not.toContain('id=sql')
    expect(sent).toContain('id=r2')
    expect(a.rules[0]).toMatchObject({ title: scoped.title, verdict: 'pass', outOfScope: true })
    expect(a.rules[1]).toMatchObject({ verdict: 'pass' })
    expect(a.rules[1]).not.toHaveProperty('outOfScope')
    expect(a.rulesOutOfScope).toBe(1)
    expect(a.missingVerdicts).toBeUndefined()
  })

  it('marks the cost as not reported and fetches it once Cursor has billed the run', async () => {
    const sdk = new MockCursorSdk({ script: { cost: 'late', lateAfter: 1 } })
    let late: number | null = null
    const p = new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids(), lateCostDelaysMs: [1, 1, 1] })
    const a = await p.assess(input({ onLateCost: (usd) => (late = usd) }))
    expect(a).toMatchObject({ costUsd: 0, costReported: false })
    await new Promise((r) => setTimeout(r, 30))
    expect(late).toBeGreaterThan(0)
  })

  it('stops the run on abort and says it was cancelled', async () => {
    const sdk = new MockCursorSdk({ latencyMs: 40 })
    const ctrl = new AbortController()
    const p = new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() })
    const run = p.assess(input({ diff: CHANGED, signal: ctrl.signal }))
    setTimeout(() => ctrl.abort(), 10)
    await expect(run).rejects.toThrow('assess-cancelled')
    expect(sdk.calls.at(-1)).toMatchObject({ kind: 'close' })
  })

  it('shows tool targets relative to the worktree', () => {
    expect(toolTarget({ path: '/tmp/wt/413/src/a.ts' }, '/tmp/wt/413')).toBe('src/a.ts')
    expect(toolTarget({ pattern: 'TODO' }, '/tmp/wt/413')).toBe('TODO')
    expect(toolTarget('x', '/tmp')).toBeUndefined()
  })
})

describe('CursorAgentProvider.assess', () => {
  it('runs a read-only local agent in the worktree and returns a cached-by-SHA assessment', async () => {
    const sdk = new MockCursorSdk()
    const p = new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() })
    const a = await p.assess(input())
    expect(a).toMatchObject({ prKey: PR.key, commit: PR.headCommit, model: 'grok-4.20', acceptance: [] })
    expect(a.rules.map((r) => r.verdict)).toEqual(['pass', 'pass'])
    expect(a.rulesHash).toMatch(/^[0-9a-f]{12}$/)
    expect(a.tokens).toBeGreaterThan(0)
    const create = sdk.calls.find((c) => c.kind === 'create')
    expect(create?.options).toMatchObject({
      model: { id: 'grok-4.20' },
      tools: READ_ONLY_TOOLS,
      local: { cwd: '/tmp/wt/413', settingSources: [] }
    })
    expect(create?.options).not.toHaveProperty('systemPrompt')
    expect(sdk.calls.find((c) => c.kind === 'send')?.message).toMatch(/^You check a pull request/)
    // the assessment agent is single-use
    expect(sdk.calls.at(-1)).toMatchObject({ kind: 'close' })
  })

  it('asks once more when the first reply is not JSON', async () => {
    const sdk = new MockCursorSdk({
      script: {
        reply: (_m, { turn }) =>
          turn === 1
            ? 'Sure! Here is my analysis of the PR…'
            : JSON.stringify({ summary: 'Violation', rules: [{ id: 'r1', verdict: 'fail', evidence: 'db/1.sql:2 DROP' }], riskFactors: [{ points: 8, text: 'Touches refund logic' }] })
      }
    })
    const a = await new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() }).assess(input())
    const sends = sdk.calls.filter((c) => c.kind === 'send')
    expect(sends).toHaveLength(2)
    expect(sends[1]?.message).toMatch(/^You check a pull request[\s\S]*The previous reply did not parse as JSON/)
    expect(a.rules.map((r) => r.verdict)).toEqual(['fail', 'warn'])
    expect(a.missingVerdicts).toBe(1)
    expect(a.riskFactors).toEqual([{ points: 8, text: 'Touches refund logic' }])
  })

  it('needs a local folder', async () => {
    const p = new CursorAgentProvider({ sdk: new MockCursorSdk(), apiKey: 'key', chatIds: ids() })
    await expect(p.assess(input({ cwd: null }))).rejects.toThrow('no-local-clone')
  })

  it('reports a Free plan as cursor-plan-required', async () => {
    const p = new CursorAgentProvider({ sdk: new MockCursorSdk(), apiKey: 'free-123', chatIds: ids() })
    await expect(p.assess(input())).rejects.toThrow('cursor-plan-required')
    await expect(p.listModels()).rejects.toThrow('cursor-plan-required')
  })

  it('reports an unknown model', async () => {
    const p = new CursorAgentProvider({ sdk: new MockCursorSdk(), apiKey: 'key', chatIds: ids() })
    await expect(p.assess(input({ model: 'no-such-model' }))).rejects.toThrow('cursor-model')
  })
})

describe('CursorAgentProvider.chat', () => {
  const chatInput = (message: string, history = 0) => ({
    pr: PR,
    assessment: null,
    history: Array.from({ length: history }, (_, i) => ({ id: `m${i}`, role: 'user' as const, text: 'x', createdOn: '' })),
    message,
    model: 'grok-4.20',
    cwd: '/tmp/wt/413'
  })

  it('streams text, keeps one agent per PR and sends context only on the first turn', async () => {
    const sdk = new MockCursorSdk()
    const store = ids()
    const p = new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: store })
    const chunks: string[] = []
    const r1 = await p.chat({ ...chatInput('Why does the test fail?'), onText: (c) => chunks.push(c) })
    expect(chunks.join('').startsWith(r1.message.text)).toBe(true)
    expect(r1.message.next?.map((n) => n.kind)).toEqual(['question', 'task'])
    expect(r1.message).toMatchObject({ role: 'agent', model: 'grok-4.20' })
    const r2 = await p.chat({ ...chatInput('How do I fix it?', 2), model: 'composer-2.5' })
    expect(r2.tokens).toBeGreaterThan(0)
    const sends = sdk.calls.filter((c) => c.kind === 'send')
    expect(sdk.calls.filter((c) => c.kind === 'create')).toHaveLength(1)
    expect(sends[0]?.message).toMatch(/^You help the author[\s\S]*Context: PR #413[\s\S]*Why does the test fail\?$/)
    expect(sends[1]?.message).toMatch(/^You help the author[\s\S]*How do I fix it\?$/)
    expect(sends[1]?.message).not.toContain('Context: PR #413')
    expect(sends[1]?.model).toBe('composer-2.5')
    expect(store.map.get(PR.key)).toBe(sends[0]?.agentId)
  })

  it('stops a streaming chat without resetting its session', async () => {
    const sdk = new MockCursorSdk()
    const store = ids()
    const provider = new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: store })
    const controller = new AbortController()
    await expect(provider.chat({ ...chatInput('Stop the synthetic reply'), signal: controller.signal, onText: () => controller.abort() }))
      .rejects.toThrow('chat-cancelled')
    await provider.chat(chatInput('Next question', 1))
    expect(sdk.calls.filter((call) => call.kind === 'create')).toHaveLength(1)
  })

  it('resumes the saved agent after a restart', async () => {
    const sdk = new MockCursorSdk()
    const store = ids()
    await new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: store }).chat(chatInput('Hello'))
    await new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: store }).chat(chatInput('One more question', 2))
    const resumes = sdk.calls.filter((c) => c.kind === 'resume')
    expect(resumes).toHaveLength(1)
    expect(resumes[0]?.options).not.toHaveProperty('systemPrompt')
    expect(sdk.calls.filter((c) => c.kind === 'send').at(-1)?.message).toMatch(/^You help the author[\s\S]*One more question$/)
  })
})

describe('CursorAgentProvider.writeTicket', () => {
  const draft = { project: 'PAY', issueType: 'Task', summary: 'Cover cancel', description: 'No contract test.', acceptance: [] }

  it('sends the draft once and reads the JSON reply', async () => {
    const sdk = new MockCursorSdk({ script: { reply: () => 'Sure:\n{"summary": "Add a contract test for cancel", "description": "## Problem\\nNo test.", "acceptance": ["test/contract covers 409"]}' } })
    const r = await new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() }).writeTicket({ draft, notes: ['PAY keeps a Definition of done'], model: 'composer-2.5', cwd: '/tmp' })
    expect(r).toMatchObject({ summary: 'Add a contract test for cancel', description: '## Problem\nNo test.', acceptance: ['test/contract covers 409'] })
    expect(r.tokens).toBeGreaterThan(0)
    expect(sdk.calls.filter((c) => c.kind === 'close')).toHaveLength(1)
  })

  it('fails on a reply without JSON', async () => {
    const sdk = new MockCursorSdk({ script: { reply: () => 'I cannot.' } })
    await expect(new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() }).writeTicket({ draft, notes: [], model: 'composer-2.5', cwd: '/tmp' })).rejects.toThrow('cursor-bad-output')
  })
})

describe('CursorAgentProvider.scanHealth', () => {
  const scan = (capTokens: number, over: Partial<HealthScanInput> = {}): HealthScanInput => ({
    repo: 'payments-api', files: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'], lenses: ['bug'], rules: [], known: [], suggest: true,
    model: 'grok-4.20', language: 'en', cwd: '/tmp/repo', capTokens, ...over
  })

  it('reads with read-only tools, instructions inline, and returns findings and suggestions', async () => {
    const sdk = new MockCursorSdk()
    const p = new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() })
    const r = await p.scanHealth(scan(1_000_000))
    expect(r.capped).toBe(false)
    expect(r.findings.map((f) => f.title)).toEqual(['Mock: missing null check'])
    expect(r.deeper.map((d) => d.title)).toEqual(['Mock: look at the callers'])
    const create = sdk.calls.find((c) => c.kind === 'create')
    expect(create?.options).toMatchObject({ tools: READ_ONLY_TOOLS, local: { cwd: '/tmp/repo', settingSources: [] } })
    expect(create?.options).not.toHaveProperty('systemPrompt')
    expect(sdk.calls.find((c) => c.kind === 'send')?.message).toMatch(/^You review the health of a code repository/)
    expect(sdk.calls.at(-1)).toMatchObject({ kind: 'close' })
  })

  it('stops at the token ceiling and asks the same agent for what it found so far', async () => {
    const sdk = new MockCursorSdk()
    const p = new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() })
    const r = await p.scanHealth(scan(50_000, { suggest: false }))
    expect(r.capped).toBe(true)
    expect(r.findings.map((f) => f.title)).toEqual(['Mock: found before the ceiling'])
    expect(r.deeper).toEqual([])
    const sends = sdk.calls.filter((c) => c.kind === 'send')
    expect(sends).toHaveLength(2)
    expect(sends[1]?.message).toContain('token budget for this scan is used up')
  })

  it('cancels when the user stops it', async () => {
    const sdk = new MockCursorSdk()
    const p = new CursorAgentProvider({ sdk, apiKey: 'key', chatIds: ids() })
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(p.scanHealth(scan(1_000_000, { signal: ctrl.signal }))).rejects.toMatchObject({ code: 'assess-cancelled' })
  })
})
