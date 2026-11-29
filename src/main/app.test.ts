import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppController, applyHarnessYaml, defaultRepoSettings } from './app'
import { MemoryStore } from './store/memory'
import { SecretVault, type Cipher } from './secrets'
import { toHarnessYaml } from '@shared/domain/harness'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { VibeEvent } from '@shared/types'
import { MockCursorSdk } from './providers/agent/mockSdk'

const cipher: Cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString()
}

function controller(sdk = new MockCursorSdk()) {
  const store = new MemoryStore()
  const events: VibeEvent[] = []
  const opened: string[] = []
  const c = new AppController({
    store,
    vault: new SecretVault(store, cipher),
    platform: {
      pickFolder: async () => null,
      saveFile: async () => null,
      openExternal: async () => {},
      openInCursor: async (p) => void opened.push(p)
    },
    fixturesDir: join(__dirname, '../../fixtures/sample-repos'),
    cursorSdk: async () => sdk,
    worktreeBase: mkdtempSync(join(tmpdir(), 'vg-wt-')),
    gitFetch: false,
    emit: (e) => void events.push(e),
    lateCostDelaysMs: [40, 40]
  })
  return { api: c.api(), store, sdk, events, opened, controller: c }
}

describe('demo mode end to end', () => {
  it('lists the mockup PRs grouped by stack', async () => {
    const { api } = controller()
    const r = await api.listPrs({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' })
    expect(r.source).toBe('demo')
    expect(r.counts).toEqual({ OPEN: 7, MERGED: 37, DECLINED: 3 })
    const [stack, singles] = r.groups
    expect(stack?.stack?.title).toBe('Refunds v2')
    expect(stack?.stack?.planPath).toBe('plans/refunds-v2.md')
    expect(stack?.rows.map((x) => x.id)).toEqual([412, 413, 414])
    expect(stack?.rows.map((x) => x.stackPos)).toEqual(['first', 'middle', 'last'])
    expect(singles?.rows.map((x) => x.id)).toEqual([866, 409, 871, 97])
    expect(r.rail).toMatchObject({ mine: 7, review: 4 })
    expect(r.rail.repos.map((x) => x.count)).toEqual([4, 2, 1])
    expect(r.rail.epics).toEqual([
      { key: 'PAY-1200', title: 'Refunds v2', count: 3 },
      { key: 'WEB-880', title: 'Checkout A/B', count: 2 }
    ])
    expect(r.needsAssessment.sort()).toEqual(['acme/payments-api#414', 'acme/web-checkout#871'])
    const by = (id: number) => r.groups.flatMap((g) => g.rows).find((x) => x.id === id)!
    expect(by(412).readiness.ready).toBe(true)
    expect(by(412).risk.level).toBe('low')
    expect(by(413).risk.score).toBe(58)
    expect(by(97).jiraKey).toBeNull()
    expect(by(97).readiness.ready).toBe(true)
    expect(by(409).readiness.summary).toEqual({ kind: 'gate', gate: 'merge', state: 'fail' })
  })

  it('opens #413 with stack rail, notes and chat', async () => {
    const { api } = controller()
    const d = await api.getPr('acme/payments-api#413')
    expect(d.stackRail.map((s) => [s.label, s.state])).toEqual([
      ['main', 'done'],
      ['#412 model', 'done'],
      ['#413 service', 'current'],
      ['#414 api', 'open']
    ])
    expect(d.openDiscussions).toBe(3)
    expect(d.bugbotNotes.map((n) => n.severity)).toEqual(['high', 'low'])
    expect(d.assessment?.rules).toHaveLength(9)
    expect(d.chat).toHaveLength(3)
    expect(d.pipeline?.steps[2]?.failureExcerpt).toContain('expected 1 refund')
  })

  it('assesses changed PRs with the fake agent and records usage', async () => {
    const { api } = controller()
    const res = await api.assess(['acme/payments-api#414'])
    expect(res).toEqual({ assessed: ['acme/payments-api#414'], cached: [], errors: [] })
    const r = await api.listPrs({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' })
    expect(r.needsAssessment).toEqual(['acme/web-checkout#871'])
    expect(r.usage.tokens).toBeGreaterThan(412_000)
  })

  it('filters by repo, epic and search', async () => {
    const { api } = controller()
    const ids = async (filter: Parameters<typeof api.listPrs>[0]['filter'], query?: string) =>
      (await api.listPrs({ state: 'OPEN', filter, sort: 'updated', ...(query ? { query } : {}) })).groups
        .flatMap((g) => g.rows)
        .map((x) => x.id)
        .sort((a, b) => a - b)
    expect(await ids({ kind: 'repo', repoId: 'acme/web-checkout' })).toEqual([866, 871])
    expect(await ids({ kind: 'epic', key: 'PAY-1200' })).toEqual([412, 413, 414])
    expect(await ids({ kind: 'mine' }, 'WEB-861')).toEqual([866])
    expect(await ids({ kind: 'review' })).toEqual([95, 411, 415, 869])
  })

  it('chats with the fake agent', async () => {
    const { api } = controller()
    const chat = await api.sendChat('acme/payments-api#413', 'What should I fix first?', 'composer-2.5')
    expect(chat).toHaveLength(5)
    expect(chat[4]).toMatchObject({ role: 'agent', model: 'composer-2.5' })
  })
})

describe('changes proposed by the agent (demo)', () => {
  const key = 'acme/payments-api#413'

  it('proposes a change in a scratch copy, revises it and applies it without touching the fixtures', async () => {
    const { api } = controller()
    const before = (await api.getPr(key)).chat.length
    const { chat, change } = await api.proposeChange(key, 'Move the lock to the keys table per ADR-017', 'composer-2.5')
    expect(change).not.toBeNull()
    expect(change!.files.map((f) => [f.path, f.status])).toEqual([
      ['src/refunds/idempotency.repository.ts', 'added'],
      ['src/refunds/refund.errors.ts', 'modified'],
      ['src/refunds/refund.service.ts', 'modified']
    ])
    expect(change!.patch).toContain('-    const lock = await this.redis.lock(key, 5000)')
    expect(change).toMatchObject({ revision: 1, state: 'ready', model: 'composer-2.5' })
    expect(chat).toHaveLength(before + 2)
    expect(chat.at(-1)).toMatchObject({ role: 'agent', changeId: change!.id })

    const d = await api.getPr(key)
    expect(d.changes[change!.id]?.summary).toContain('idempotency keys table')

    const rev = (await api.proposeChange(key, 'Log the claimed key', 'composer-2.5', change!.id)).change!
    expect(rev).toMatchObject({ revision: 2, revises: change!.id })
    expect(rev.patch).toContain("this.log.debug('refund key claimed'")
    expect((await api.getChange(key, change!.id)).state).toBe('superseded')
    await expect(api.proposeChange(key, 'again', 'composer-2.5', change!.id)).rejects.toThrow('change-closed')

    const target = await api.applyTarget(key)
    expect(target).toMatchObject({ git: false, onPrBranch: false })
    const applied = await api.applyChange(key, rev.id, ['src/refunds/refund.service.ts'])
    expect(applied.applied).toMatchObject({ files: ['src/refunds/refund.service.ts'], demo: true })
    expect(applied.state).toBe('applied')
    await expect(api.applyChange(key, rev.id, [])).rejects.toThrow('change-closed')
    const { readFileSync } = await import('node:fs')
    const fixture = readFileSync(join(__dirname, '../../fixtures/sample-repos/payments-api/src/refunds/refund.service.ts'), 'utf8')
    expect(fixture).toContain('this.redis.lock(key, 5000)')
  })

  it('asks about selected diff lines and revises only those lines', async () => {
    const { api } = controller()
    const { change } = await api.proposeChange(key, 'Fix the race', 'composer-2.5')
    const ref = { path: 'src/refunds/refund.errors.ts', side: 'new' as const, from: 1, to: 2, changeId: change!.id, snippet: "+import { DomainError } from '../shared/domain-error'\n+" }
    const chat = await api.sendChat(key, 'Why this import?', 'composer-2.5', ref)
    expect(chat.at(-2)).toMatchObject({ role: 'user', text: 'Why this import?', ref })
    expect(chat.at(-1)?.text).toContain('`src/refunds/refund.errors.ts` lines 1-2')
    const rev = await api.proposeChange(key, 'Use a relative alias', 'composer-2.5', change!.id, ref)
    expect(rev.chat.at(-2)).toMatchObject({ text: 'Use a relative alias', ref })
    expect(rev.change?.request).toBe('Use a relative alias')
  })

  it('shows the recorded PR diff in demo mode', async () => {
    const { api } = controller()
    const d = await api.getPrDiff(key)
    expect(d.source).toBe('demo')
    expect(d.files.map((f) => [f.path, f.status])).toEqual([
      ['src/refunds/refund.errors.ts', 'added'],
      ['src/refunds/refund.service.ts', 'modified']
    ])
    expect((await api.getPrDiff('acme/payments-api#414')).source).toBe('none')
  })

  it('says so in the chat when the agent changed nothing, and discards a change', async () => {
    const { api } = controller()
    const none = await api.proposeChange('acme/payments-api#414', 'Rename the module', 'composer-2.5')
    expect(none.change).toBeNull()
    expect(none.chat.at(-1)?.text).toContain('Demo mode')
    const { change } = await api.proposeChange('shared-ui#97'.replace(/^/, 'acme/'), 'Use the token', 'composer-2.5')
    expect(change!.files[0]?.hunks[0]?.lines.some((l) => l.kind === 'add' && l.text.includes('color.accent'))).toBe(true)
    expect((await api.discardChange('acme/shared-ui#97', change!.id)).state).toBe('discarded')
  })
})

describe('real mode and secrets', () => {
  it('stores the Bitbucket token encrypted and asks to connect when missing', async () => {
    const { api, store } = controller()
    await api.setDemoMode(false)
    let r = await api.listPrs({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' })
    expect(r.notice).toBe('no-repos')
    await api.addRepo({ workspace: 'acme', slug: 'payments-api', localPath: '' })
    r = await api.listPrs({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' })
    expect(r.notice).toBe('not-configured')

    const acc = await api.saveBitbucket({ email: 'me@example.com', token: 'secret-token', workspace: 'acme' })
    expect(acc.connections.bitbucket).toMatchObject({ configured: true, email: 'me@example.com' })
    const raw = store.getSecret('bitbucket.token')!
    expect(raw.toString()).not.toContain('secret-token')
    expect(JSON.stringify(acc)).not.toContain('secret-token')
  })

  it('refuses to store secrets when secure storage is unavailable', async () => {
    const store = new MemoryStore()
    const vault = new SecretVault(store, { ...cipher, isEncryptionAvailable: () => false })
    expect(() => vault.set('cursor.apiKey', 'k')).toThrow('secure-storage-unavailable')
    expect(store.getSecret('cursor.apiKey')).toBeUndefined()
  })

  it('only opens known https hosts', async () => {
    const { api } = controller()
    await expect(api.openExternal('file:///etc/passwd')).rejects.toThrow('blocked-url')
    await expect(api.openExternal('https://bitbucket.org/acme/x')).resolves.toBeUndefined()
  })
})

describe('Cursor agent (mock SDK)', () => {
  it('signs in through the browser flow and keeps the key encrypted', async () => {
    const { api, store, sdk, events } = controller()
    const acc = await api.cursorLogin()
    expect(acc.connections.cursor).toMatchObject({ configured: true, via: 'login', email: 'you@example.com' })
    expect(acc.connections.cursor.expiresAt).toBeGreaterThan(Date.now())
    expect(sdk.calls.some((c) => c.kind === 'login')).toBe(true)
    expect(events).toContainEqual({ type: 'login-url', url: expect.stringContaining('cursor.com') })
    expect(store.getSecret('cursor.apiKey')?.toString()).not.toContain('mock-key')
    expect(JSON.stringify(acc)).not.toContain('mock-key')
    // demo stays on the fake until the user opts in
    expect(acc.agent).toBe('fake')
  })

  it('tests a pasted key and explains a Free plan', async () => {
    const { api } = controller()
    await api.saveCursorKey('free-abc')
    expect(await api.testCursor()).toEqual({ ok: false, error: 'cursor-plan-required' })
    await api.saveCursorKey('team-key')
    expect(await api.testCursor()).toMatchObject({ ok: true, user: 'Mock Cursor', models: 5 })
    expect((await api.getAccount()).connections.cursor.via).toBe('key')
  })

  it('assesses demo PRs with the real agent path, caches by commit and auto-assesses new heads', async () => {
    const { api, sdk, events, controller: c } = controller()
    await api.saveCursorKey('team-key')
    const acc = await api.setDemoWithCursor(true)
    expect(acc.agent).toBe('cursor')

    // listing queues PRs whose head has no assessment: #414 and #871 in the demo data
    await api.listPrs({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' })
    await (c as unknown as { service: { idle(): Promise<void> } }).service.idle()
    const assessed = events.filter((e) => e.type === 'assessed').flatMap((e) => (e.type === 'assessed' ? e.prKeys : []))
    expect(assessed.sort()).toEqual(['acme/payments-api#414', 'acme/web-checkout#871'])
    const create = sdk.calls.find((x) => x.kind === 'create')
    // demo fixtures are not a git repo of their own: the agent reads the folder as is
    expect(create?.options?.local.cwd).toContain('fixtures/sample-repos')

    const d = await api.getPr('acme/payments-api#414')
    expect(d.agentKind).toBe('cursor')
    expect(d.assessment?.summary).toContain('Mock Cursor')
    // 9 repo rules plus Confluence: 5 company pages (ENG adr + guideline) and 1 team page (PAY guidelines)
    expect(d.assessment?.rules.length).toBe(15)
    expect(d.assessment?.rules.filter((r) => r.level === 'company')).toHaveLength(5)
    expect(d.assessment?.rules.find((r) => r.level === 'team')).toMatchObject({ title: 'Payments guidelines', url: expect.stringContaining('/wiki/') })
    // the Jira issue's criteria went to the agent and came back with verdicts
    expect(d.jira?.key).toBe('PAY-1203')
    expect(d.assessment?.acceptance.map((a) => a.met)).toEqual([true, false])
    expect(d.assessment?.context[0]).toMatchObject({ kind: 'jira', label: 'PAY-1203', url: 'https://acme.atlassian.net/browse/PAY-1203' })
    expect(d.assessment?.epic?.key).toBe('PAY-1200')
    const prompt = sdk.calls.find((x) => x.kind === 'send')?.message ?? ''
    expect(prompt).toContain('- id=ac1 · POST /refunds returns 201')
    expect(prompt).toContain('(company rule, Confluence)')
    expect(d.models).toContain('grok-4.20')

    const sends = sdk.calls.filter((x) => x.kind === 'send').length
    expect(await api.assess(['acme/payments-api#414'])).toEqual({ assessed: [], cached: ['acme/payments-api#414'], errors: [] })
    expect(sdk.calls.filter((x) => x.kind === 'send').length).toBe(sends)
    expect((await api.assess(['acme/payments-api#414'], { force: true })).assessed).toEqual(['acme/payments-api#414'])
  })

  it('stops at the daily budget', async () => {
    const { api } = controller()
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    const repos = await api.getRepos()
    for (const r of repos) await api.saveRepo({ ...r, dailyBudgetUsd: 0.01, evalTrigger: 'manual' })
    const r = await api.assess(['acme/payments-api#414'], { force: true })
    expect(r.errors).toEqual(['acme/payments-api#414: budget-exceeded'])
  })

  it('streams the steps of an assessment, also in demo mode', async () => {
    const { api, events } = controller()
    await api.assess(['acme/payments-api#414'], { force: true })
    const steps = events.flatMap((e) => (e.type === 'assess-progress' && e.prKey === 'acme/payments-api#414' ? [e.step] : []))
    expect(steps[0]).toEqual({ kind: 'phase', phase: 'workspace' })
    expect(steps.some((s) => s.kind === 'tool')).toBe(true)
    expect(steps.at(-1)).toEqual({ kind: 'end', outcome: 'done' })
    // a notice for the inbox and the system notification
    const finished = events.find((e) => e.type === 'assess-finished')
    expect(finished).toMatchObject({ notice: { prKey: 'acme/payments-api#414', id: 414, outcome: 'done', seen: false } })
    expect((await api.recentAssessments()).map((n) => n.prKey)).toEqual(['acme/payments-api#414'])
    expect((await api.markAssessmentsSeen('acme/payments-api#414'))[0]?.seen).toBe(true)
  })

  it('runs assessments of different PRs at the same time', async () => {
    const { api, sdk } = controller(new MockCursorSdk({ latencyMs: 30 }))
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    for (const r of await api.getRepos()) await api.saveRepo({ ...r, evalTrigger: 'manual' })
    const keys = ['acme/payments-api#414', 'acme/web-checkout#871']
    const runs = keys.map((k) => api.assess([k], { force: true }))
    while ((await api.assessing()).length < 2) await new Promise((r) => setTimeout(r, 2))
    expect((await api.assessing()).sort()).toEqual(keys)
    const res = await Promise.all(runs)
    expect(res.flatMap((r) => r.assessed).sort()).toEqual(keys)
    expect(sdk.calls.filter((c) => c.kind === 'create')).toHaveLength(2)
  })

  it('stops a running assessment and saves nothing for it', async () => {
    const { api, events } = controller(new MockCursorSdk({ latencyMs: 60 }))
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    for (const r of await api.getRepos()) await api.saveRepo({ ...r, evalTrigger: 'manual' })
    const key = 'acme/payments-api#414'
    const before = (await api.getPr(key)).assessment
    const run = api.assess([key], { force: true })
    while (!(await api.assessing()).includes(key)) await new Promise((r) => setTimeout(r, 2))
    expect(await api.cancelAssess(key)).toBe(true)
    expect((await run).errors).toEqual([`${key}: assess-cancelled`])
    expect((await api.getPr(key)).assessment).toEqual(before)
    expect(await api.assessing()).toEqual([])
    const last = events.filter((e) => e.type === 'assess-progress').at(-1)
    expect(last).toMatchObject({ step: { kind: 'end', outcome: 'cancelled' } })
  })

  it('puts a cost Cursor reports late on the assessment and the day', async () => {
    const { api } = controller(new MockCursorSdk({ script: { cost: 'late' } }))
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    for (const r of await api.getRepos()) await api.saveRepo({ ...r, evalTrigger: 'manual' })
    const key = 'acme/payments-api#414'
    await api.assess([key], { force: true })
    expect((await api.getPr(key)).assessment).toMatchObject({ costUsd: 0, costReported: false })
    const spent = (await api.getUsageHistory(1))[0]?.usd ?? 0
    await new Promise((r) => setTimeout(r, 90))
    const a = (await api.getPr(key)).assessment
    expect(a?.costReported).toBe(true)
    expect(a?.costUsd).toBeGreaterThan(0)
    const [today] = await api.getUsageHistory(1)
    expect((today?.usd ?? 0) - spent).toBeCloseTo(a?.costUsd ?? 0, 3)
  })

  it('streams chat replies and opens the PR folder in Cursor', async () => {
    const { api, events, opened } = controller()
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    const chat = await api.sendChat('acme/payments-api#413', 'What about the test?', 'grok-4.20')
    const last = chat.at(-1)!
    expect(last).toMatchObject({ role: 'agent', model: 'grok-4.20' })
    const streamed = events.filter((e) => e.type === 'chat-delta').map((e) => (e.type === 'chat-delta' ? e.text : '')).join('')
    expect(streamed.trim()).toBe(last.text)
    const { path } = await api.openInCursor('acme/payments-api#413')
    expect(opened).toEqual([path])
    expect(path).toContain('payments-api')
  })

  it('proposes changes with edit tools but no shell, and bills them', async () => {
    const { api, sdk } = controller()
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    const { change } = await api.proposeChange('acme/payments-api#413', 'Note this', 'grok-4.20')
    const create = sdk.calls.filter((x) => x.kind === 'create').at(-1)
    expect(create?.options?.tools).toEqual(['read', 'grep', 'glob', 'ls', 'edit', 'delete'])
    expect(create?.options?.local.settingSources).toEqual([])
    expect(create?.options?.local.cwd).toMatch(/-edit$/)
    expect(create?.options).not.toHaveProperty('systemPrompt')
    expect(sdk.calls.filter((x) => x.kind === 'send').at(-1)?.message).toMatch(/^You change code[\s\S]*Note this$/)
    expect(change!.files.map((f) => f.path)).toEqual(['MOCK_CHANGES.md'])
    expect(change!.tokens).toBeGreaterThan(0)
    // a revision continues the same agent conversation
    const rev = (await api.proposeChange('acme/payments-api#413', 'And this', 'grok-4.20', change!.id)).change!
    expect(sdk.calls.filter((x) => x.kind === 'create').at(-1)).toBe(create)
    expect(sdk.calls.filter((x) => x.kind === 'send').at(-1)?.message).toMatch(/^You change code[\s\S]*And this$/)
    expect(rev.patch).toContain('+- Note this')
    expect(rev.patch).toContain('+- And this')
    // a line reference reaches the agent as a diff block in front of the request
    await api.sendChat('acme/payments-api#413', 'Why?', 'grok-4.20', { path: 'a.ts', side: 'new', from: 3, to: 3, snippet: '+x' })
    const last = sdk.calls.filter((x) => x.kind === 'send').at(-1)
    expect(last?.message).toContain('About `a.ts` line 3 of the PR diff:\n```diff\n+x\n```\n\nWhy?')
  })

  it('answers in the UI language, English by default', async () => {
    const { api, sdk } = controller()
    expect((await api.getAccount()).language).toBe('en')
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    expect((await api.setLanguage('ru')).language).toBe('ru')
    await api.assess(['acme/payments-api#414'], { force: true })
    expect(sdk.calls.filter((c) => c.kind === 'send').at(-1)?.message).toContain('in Russian')
  })

  it('keeps the appearance and hands it to the platform', async () => {
    const applied: unknown[] = []
    const store = new MemoryStore()
    const c = new AppController({
      store,
      vault: new SecretVault(store, cipher),
      platform: {
        pickFolder: async () => null,
        saveFile: async () => null,
        openExternal: async () => {},
        openInCursor: async () => {},
        applyAppearance: (a) => void applied.push(a)
      },
      fixturesDir: join(__dirname, '../../fixtures/sample-repos')
    })
    expect(c.appearance()).toEqual({ theme: 'paper', mode: 'system' })
    // whatever the renderer sends is cleaned up before it is kept
    expect(await c.api().setAppearance({ theme: 'slate', mode: 'neon' as never })).toEqual({ theme: 'slate', mode: 'system' })
    await c.api().setAppearance({ theme: 'contrast', mode: 'dark' })
    expect(c.appearance()).toEqual({ theme: 'contrast', mode: 'dark' })
    expect(applied.at(-1)).toEqual({ theme: 'contrast', mode: 'dark' })
  })

  it('reports spend per day for the budget screen', async () => {
    const { api } = controller()
    const days = await api.getUsageHistory(14)
    expect(days).toHaveLength(14)
    expect(days[0]).toMatchObject({ tokens: 412_000, usd: 0.31 })
    expect(days.slice(1).every((d) => d.tokens === 0)).toBe(true)
  })

  it('shows the agent as unavailable outside demo without a key', async () => {
    const { api } = controller()
    expect((await api.setDemoMode(false)).agent).toBe('unavailable')
    expect((await api.saveCursorKey('team-key')).agent).toBe('cursor')
    expect((await api.clearConnection('cursor')).agent).toBe('unavailable')
  })
})

describe('harness.yaml', () => {
  it('round-trips the shared settings', () => {
    const s = {
      ...defaultRepoSettings('acme', 'payments-api', '/tmp/x'),
      reviewModel: 'grok-4.20',
      jiraKeyPattern: 'PAY-\\d+',
      bugbotBlocking: ['high' as const, 'medium' as const],
      criticalPaths: [{ glob: 'src/payments/**', label: 'payment core' }],
      dailyBudgetUsd: 2
    }
    const yaml = toHarnessYaml(s)
    expect(yaml).toContain('jira: { key: "PAY-\\\\d+" }')
    expect(yaml).toContain('blocking: [high, medium]')
    const back = applyHarnessYaml(defaultRepoSettings('acme', 'payments-api', '/tmp/x'), yaml)
    expect(back).toEqual(s)
  })
})

describe('Jira and Confluence', () => {
  it('shows the Jira issue on a demo PR and counts Confluence pages per layer', async () => {
    const { api } = controller()
    const d = await api.getPr('acme/payments-api#413')
    expect(d.jira).toMatchObject({ key: 'PAY-1202', status: 'In Review', epic: { key: 'PAY-1200' } })
    expect(d.jira?.acceptance).toHaveLength(3)
    const o = await api.getRulesOverview('acme/payments-api')
    expect(o.layers.find((l) => l.level === 'company')?.found).toBe('pages|5')
    expect(o.layers.find((l) => l.level === 'team')?.found).toBe('pages|1')
  })

  it('edits the company sources and previews a team ref', async () => {
    const { api } = controller()
    const first = await api.getCompanyRules()
    expect(first.sources).toHaveLength(2)
    expect(first.found[0]).toMatchObject({ pages: [{ title: 'ADR-017 · Idempotency' }, {}, {}] })
    const next = await api.saveCompanyRules({ sources: [{ space: 'ENG', label: 'adr' }, { space: 'bad space' }] })
    expect(next.sources).toEqual([{ space: 'ENG', label: 'adr' }])
    expect((await api.getRulesOverview('acme/payments-api')).layers.find((l) => l.level === 'company')?.found).toBe('pages|3')
    expect(await api.previewConfluence('WEB/label:guidelines')).toEqual({ pages: 1 })
    expect(await api.previewConfluence('not a ref')).toEqual({ error: 'confluence-bad-ref' })
  })

  it('keeps the Atlassian token in the vault and reports the connection', async () => {
    const { api, store } = controller()
    await api.setDemoMode(false)
    await expect(api.saveAtlassian({ site: 'not a site', email: 'me@acme.io', token: 'x' })).rejects.toThrow('atlassian-bad-site')
    const acc = await api.saveAtlassian({ site: 'https://acme.atlassian.net/jira', email: 'me@acme.io', token: 'secret' })
    expect(acc.connections.atlassian).toEqual({ configured: true, site: 'acme.atlassian.net', email: 'me@acme.io' })
    expect(JSON.stringify(store.getJson('atlassian.site'))).not.toContain('secret')
    expect((await api.getCompanyRules()).available).toBe(true)
    const cleared = await api.clearConnection('atlassian')
    expect(cleared.connections.atlassian.configured).toBe(false)
    expect(await api.testAtlassian()).toEqual({ ok: false, error: 'not-configured' })
  })
})
