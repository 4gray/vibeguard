import { describe, expect, it } from 'vitest'
import type { PullRequest, RepoRule } from '@shared/types'
import { CursorAgentProvider, READ_ONLY_TOOLS, type ChatAgentIds } from './cursor'
import { MockCursorSdk } from './mockSdk'
import type { AssessInput } from './types'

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
