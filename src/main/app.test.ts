import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppController, applyHarnessYaml, defaultRepoSettings } from './app'
import { MemoryStore } from './store/memory'
import { SecretVault, type Cipher } from './secrets'
import { toHarnessYaml } from '@shared/domain/harness'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import type { VibeEvent } from '@shared/types'
import type { CodexRpc } from './providers/agent/codexRpc'
import { AgentError } from './providers/agent/errors'
import { MockCursorSdk } from './providers/agent/mockSdk'

const cipher: Cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString()
}

function controller(sdk = new MockCursorSdk(), codexConnect?: () => Promise<CodexRpc>) {
  const store = new MemoryStore()
  const events: VibeEvent[] = []
  const opened: string[] = []
  const worktreeBase = mkdtempSync(join(tmpdir(), 'vg-wt-'))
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
    codexConnect,
    worktreeBase,
    gitFetch: false,
    emit: (e) => void events.push(e),
    lateCostDelaysMs: [40, 40]
  })
  return { api: c.api(), store, sdk, events, opened, controller: c, worktreeBase }
}

describe('demo mode end to end', () => {
  it('imports two tickets and assesses only the requirements selected for each PR', async () => {
    const { api } = controller()
    const repoId = 'acme/payments-api'
    const initial = await api.createRequirementImport({ repoId, jira: 'DEMO-101 DEMO-102', text: '' })
    const analyzed = await api.analyzeRequirements(initial.id)
    const task = analyzed.items.find((item) => item.verdict === 'work')!
    const conflict = analyzed.items.find((item) => item.verdict === 'conflict')!
    expect(task.quotes.map((quote) => quote.sourceId)).toEqual(['DEMO-101', 'DEMO-102'])
    expect(conflict.quotes).toHaveLength(2)
    expect(analyzed.items.some((item) => item.verdict === 'implemented' && item.evidence[0]?.prKey)).toBe(true)
    await api.decideRequirements(initial.id, [
      { itemId: task.id, kind: 'task', text: task.text },
      { itemId: conflict.id, kind: 'accepted', text: 'Confirm the selected retention policy' }
    ])
    const first = `${repoId}#412`
    const second = `${repoId}#413`
    await api.linkRequirements(first, initial.id, [task.id])
    await api.linkRequirements(second, initial.id, [conflict.id])
    expect((await api.getPr(first)).requirementsStale).toBe(true)
    expect((await api.assess([first])).assessed).toEqual([first])
    expect((await api.assess([first])).cached).toEqual([first])
    const checked = await api.getPr(first)
    expect(checked.requirementsStale).toBe(false)
    expect(checked.assessment?.requirementChecks).toEqual([{ id: task.id, status: 'unknown' }])
    expect((await api.getPr(second)).requirements?.map((item) => item.id)).toEqual([conflict.id])
    await api.decideRequirements(initial.id, [{ itemId: task.id, kind: 'task', text: 'Reopen the latest draft after restart' }])
    expect((await api.getPr(first)).requirementsStale).toBe(true)
    expect((await api.listFollowUps()).items.filter((f) => f.origin.requirementImportId === initial.id)).toHaveLength(1)
  })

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

  it('serves a step log for the log screen, with fresh steps and a Bitbucket link', async () => {
    const { api } = controller()
    const d = await api.getPr('acme/payments-api#413')
    const p = d.pipeline!
    expect(p.url).toBe('https://bitbucket.org/acme/payments-api/pipelines/results/1873')
    // wall-clock, not the sum: the four middle steps ran side by side
    const sum = p.steps.reduce((s, x) => s + (x.durationSec ?? 0), 0)
    expect(p.durationSec).toBeLessThan(sum)
    const failed = p.steps.find((s) => s.status === 'failed')!
    const log = await api.getStepLog(d.row.key, p.id, failed.id)
    expect(log.missing).toBe(false)
    expect(log.text).toContain('AssertionError')
    expect(log.steps.map((s) => s.id)).toEqual(p.steps.map((s) => s.id))
    const notRun = p.steps.find((s) => s.status === 'stopped')!
    expect(await api.getStepLog(d.row.key, p.id, notRun.id)).toMatchObject({ missing: true, text: '' })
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
    expect(d.chat).toHaveLength(9)
    expect(d.pipeline?.steps.find((s) => s.status === 'failed')?.failureExcerpt).toContain('expected 1 refund')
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
    expect(chat).toHaveLength(11)
    expect(chat[10]).toMatchObject({ role: 'agent', model: 'composer-2.5' })
  })

  it('summarises the description once and keeps the summary until the description changes', async () => {
    const { api } = controller()
    const key = 'acme/payments-api#413'
    expect((await api.getPr(key)).descriptionSummary).toBeNull()
    const s = await api.summarizeDescription(key)
    expect(s.text).toContain('Idempotency-Key')
    expect(s.model).toBe((await api.getPr(key)).settings.chatModel)
    const again = await api.summarizeDescription(key)
    expect(again.createdOn).toBe(s.createdOn)
    expect((await api.getPr(key)).descriptionSummary).toMatchObject({ text: s.text, stale: false })
    // another language is another summary
    await api.setLanguage('ru')
    expect((await api.getPr(key)).descriptionSummary?.stale).toBe(true)
    expect((await api.summarizeDescription(key)).text).toContain('Повторный запрос')
    await expect(api.summarizeDescription('acme/payments-api#412')).resolves.toMatchObject({ text: expect.stringContaining('PAY-1201') })
  })

  it('remembers recently viewed PRs, newest first, without duplicates', async () => {
    const { api } = controller()
    expect(await api.recentPrs()).toEqual([])
    await api.getPr('acme/payments-api#413')
    await api.getPr('acme/web-checkout#866')
    await api.getPr('acme/payments-api#413')
    const recent = await api.recentPrs()
    expect(recent.map((r) => r.id)).toEqual([413, 866])
    expect(recent[0]).toMatchObject({ repo: 'payments-api', title: 'Refund service and idempotency', state: 'OPEN' })
    // demo and real mode keep their own lists
    await api.setDemoMode(false)
    expect(await api.recentPrs()).toEqual([])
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

  it('asks about picked log lines and turns "fix this" into a change', async () => {
    const { api } = controller()
    const d = await api.getPr(key)
    const p = d.pipeline!
    const failed = p.steps.find((s) => s.status === 'failed')!
    const ref = {
      path: failed.name,
      side: 'new' as const,
      from: 31,
      to: 32,
      snippet: '  24 | + pnpm vitest run\n> 31 | × retries with same key',
      log: { pipelineId: p.id, stepId: failed.id, build: p.buildNumber, status: failed.status }
    }
    const chat = await api.sendChat(key, 'Why did this fail?', 'composer-2.5', ref)
    expect(chat.at(-2)).toMatchObject({ role: 'user', ref })
    expect(chat.at(-1)?.text).toContain('lines 31-32 of the `test:integration` log from build #1873')
    const fix = await api.proposeChange(key, 'Fix this', 'composer-2.5', undefined, ref)
    expect(fix.chat.at(-2)).toMatchObject({ text: 'Fix this', ref })
    expect(fix.change).not.toBeNull()
  })

  it('keeps follow-ups to a line question in its thread', async () => {
    const { api } = controller()
    const ref = { path: 'src/refunds/refund.service.ts', side: 'new' as const, from: 39, to: 41, snippet: '+    } finally {' }
    const asked = await api.sendChat(key, 'Is the lock released too early?', 'composer-2.5', ref)
    const root = asked.at(-2)!
    expect(root.threadId).toBeUndefined()
    await api.sendChat(key, 'Something else entirely', 'composer-2.5')
    const chat = await api.sendChat(key, 'And with a unique index?', 'composer-2.5', undefined, root.id)
    expect(chat.at(-2)).toMatchObject({ role: 'user', text: 'And with a unique index?', threadId: root.id })
    expect(chat.at(-2)?.ref).toBeUndefined()
    expect(chat.at(-1)).toMatchObject({ role: 'agent', threadId: root.id })
    // the agent is told which question the follow-up continues
    expect(chat.at(-1)?.text).toContain('follow-up about `src/refunds/refund.service.ts` lines 39-41')
    // a change asked for in the thread stays there too
    const fix = await api.proposeChange(key, 'Do it', 'composer-2.5', undefined, undefined, root.id)
    expect(fix.chat.at(-2)).toMatchObject({ text: 'Do it', threadId: root.id })
    expect(fix.chat.at(-1)).toMatchObject({ role: 'agent', threadId: root.id })
    // an unknown thread is ignored: the message is a plain one
    const plain = await api.sendChat(key, 'Hello', 'composer-2.5', undefined, 'nope')
    expect(plain.at(-2)?.threadId).toBeUndefined()
  })

  it('fixes a Bugbot note and a reviewer comment through the change flow', async () => {
    const { api } = controller()
    const d = await api.getPr(key)
    const note = d.bugbotNotes[0]!
    const fix = await api.fixComments(key, [note.commentId], 'composer-2.5')
    expect(fix.change).not.toBeNull()
    // the chat shows the short label
    expect(fix.chat.at(-2)?.text).toMatch(/^Fix Bugbot note: /)
    expect(fix.change!.request).toMatch(/^Fix Bugbot note: /)
    await expect(api.fixComments(key, [note.commentId, 987654], 'composer-2.5')).rejects.toThrow('comment-not-found')
    // open comments by people: Bugbot notes and resolved ones are left out
    expect(d.reviewNotes.map((n) => n.text)).toEqual([
      'Why a Redis lock and not a keys table? We have ADR-017.',
      'Will look tomorrow. One question for now: what about the outbox?',
      'RefundFailed should extend DomainError'
    ])
    const both = await api.fixComments(key, [d.reviewNotes[0]!.commentId, d.reviewNotes[2]!.commentId], 'composer-2.5')
    expect(both.chat.at(-2)?.text).toMatch(/^Fix 2 review comments: Why a Redis lock/)
  })

  it('commits and pushes an applied fix with a message that names the note (demo)', async () => {
    const { api } = controller()
    const d = await api.getPr(key)
    const { change } = await api.fixComments(key, [d.bugbotNotes[0]!.commentId], 'composer-2.5')
    expect(change!.fixes).toEqual([expect.stringMatching(/^Bugbot note: .+ \(src\/refunds\/refund\.service\.ts:88\)$/)])
    await expect(api.commitChange(key, change!.id, 'x', true)).rejects.toThrow('commit-not-applied')
    // a revision still answers the same note
    const rev = (await api.proposeChange(key, 'Also log it', 'composer-2.5', change!.id)).change!
    expect(rev.fixes).toEqual(change!.fixes)
    await api.applyChange(key, rev.id, [])

    const draft = await api.commitDraft(key, rev.id)
    const [subject] = draft.split('\n')
    expect(subject).toMatch(/^PAY-1202 Fix Bugbot note: /)
    expect(draft).toContain(`- ${change!.fixes![0]}`)
    expect(draft).toMatch(/\nPR: https:\/\/\S+413$/)

    const committed = await api.commitChange(key, rev.id, draft, false)
    expect(committed.commit).toMatchObject({ demo: true, pushed: false, message: draft, branch: 'refunds/2-service' })
    await expect(api.commitChange(key, rev.id, draft, true)).rejects.toThrow('commit-not-applied')
    expect((await api.pushChange(key, rev.id)).commit?.pushed).toBe(true)
  })

  it('keeps the scratch copy reserved while a change is running', async () => {
    const { api } = controller()
    const change = api.proposeChange(key, 'Use a unique key', 'composer-2.5')
    await expect(api.proposeChange(key, 'Use a different key', 'composer-2.5')).rejects.toThrow('change-in-progress')
    expect((await change).change).not.toBeNull()
    expect((await api.proposeChange(key, 'Retry the update', 'composer-2.5')).change).not.toBeNull()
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
    const { api, worktreeBase } = controller()
    const none = await api.proposeChange('acme/payments-api#414', 'Rename the module', 'composer-2.5')
    expect(none.change).toBeNull()
    expect(none.chat.at(-1)?.text).toContain('Demo mode')
    const { change } = await api.proposeChange('shared-ui#97'.replace(/^/, 'acme/'), 'Use the token', 'composer-2.5')
    expect(change!.files[0]?.hunks[0]?.lines.some((l) => l.kind === 'add' && l.text.includes('color.accent'))).toBe(true)
    expect(readdirSync(worktreeBase)).toContain('acme-shared-ui-97-edit')
    expect((await api.discardChange('acme/shared-ui#97', change!.id)).state).toBe('discarded')
    // the patch is kept with the change; the scratch copy is gone
    expect(readdirSync(worktreeBase)).not.toContain('acme-shared-ui-97-edit')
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
    // 11 repo rules plus Confluence: 5 company pages (ENG adr + guideline) and 1 team page (PAY guidelines)
    expect(d.assessment?.rules.length).toBe(17)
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
    // the Next block streams too, then becomes structured lines under the answer
    expect(streamed).toContain(last.text)
    expect(last.text).not.toContain('```next')
    expect(last.next).toEqual([
      { kind: 'question', text: 'Mock: what else should I check?' },
      { kind: 'task', text: 'Mock: add a regression test', category: 'tests', priority: 2 }
    ])
    const { path } = await api.openInCursor('acme/payments-api#413')
    expect(opened).toEqual([path])
    expect(path).toContain('payments-api')
  })

  it('keeps the scratch copy reserved when the agent switches mid-edit', async () => {
    let startEdit!: () => void
    let finishEdit!: () => void
    const started = new Promise<void>((resolve) => { startEdit = resolve })
    const finish = new Promise<void>((resolve) => { finishEdit = resolve })
    const sdk = new MockCursorSdk({
      script: { edit: async (cwd) => {
        startEdit()
        await finish
        writeFileSync(join(cwd, 'synthetic.txt'), 'First edit')
      } }
    })
    const { api } = controller(sdk, async () => { throw new AgentError('codex-not-installed') })
    await api.saveCursorKey('test-cursor')
    await api.setDemoWithCursor(true)
    const key = 'acme/payments-api#413'
    const change = api.proposeChange(key, 'Add a synthetic file', 'grok-4.20')
    await started
    try {
      await api.setAgent('codex')
      await expect(api.proposeChange(key, 'Make a second edit', 'auto')).rejects.toThrow('change-in-progress')
    } finally {
      finishEdit()
      await change
    }
    expect((await change).change?.patch).toContain('+First edit')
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

  it('summarises a description with the chat model in one throwaway run and bills it', async () => {
    const { api, sdk } = controller()
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    const before = (await api.getUsageHistory(1))[0]!.tokens
    const s = await api.summarizeDescription('acme/payments-api#413')
    const send = sdk.calls.filter((x) => x.kind === 'send').at(-1)
    expect(send?.message).toMatch(/^Summarise a pull request description/)
    expect(send?.message).toContain('Idempotency-Key')
    expect(sdk.calls.at(-1)?.kind).toBe('close')
    expect(s.text.length).toBeGreaterThan(0)
    expect((await api.getUsageHistory(1))[0]!.tokens).toBeGreaterThan(before)
    const sends = sdk.calls.filter((x) => x.kind === 'send').length
    await api.summarizeDescription('acme/payments-api#413')
    expect(sdk.calls.filter((x) => x.kind === 'send').length).toBe(sends)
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
    expect(c.appearance()).toEqual({ theme: 'midnight', mode: 'dark' })
    // whatever the renderer sends is cleaned up before it is kept
    expect(await c.api().setAppearance({ theme: 'slate', mode: 'neon' as never })).toEqual({ theme: 'slate', mode: 'dark' })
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

describe('follow-ups and the Inbox (demo)', () => {
  const key = 'acme/payments-api#413'

  it('collects agent findings, deferred review comments and non-blocking Bugbot notes', async () => {
    const { api } = controller()
    const before = await api.listFollowUps()
    // canned assessments seed the agent's findings
    expect(before.items.map((f) => [f.prId, f.priority, f.origin.kind])).toEqual([
      [866, 0, 'assessment'],
      [413, 1, 'assessment'],
      [866, 2, 'assessment'],
      [413, 3, 'assessment']
    ])
    expect(before.urgent).toBe(1)
    // opening the PR reads its comments: Anna's "in a follow-up" and the low Bugbot note
    const d = await api.getPr(key)
    expect(d.followUps.map((f) => [f.origin.kind, f.priority, f.category])).toEqual([
      ['assessment', 1, 'bugfix'],
      ['comment', 2, 'tests'],
      // same priority: newest first
      ['bugbot', 3, 'bugfix'],
      ['assessment', 3, 'refactor']
    ])
    expect(d.followUps.find((f) => f.origin.kind === 'comment')).toMatchObject({ origin: { author: 'Anna K.' }, where: [{ path: 'src/refunds/refund.controller.ts', line: 22 }] })
    // reading the PR again adds nothing new
    await api.getPr(key)
    expect((await api.listFollowUps()).items).toHaveLength(6)
    expect((await api.listFollowUps()).openPrs).toContain(key)
  })

  it('never brings back a dismissed item and re-opens one saved again', async () => {
    const { api } = controller()
    await api.getPr(key)
    const bugbot = (await api.listFollowUps()).items.find((f) => f.origin.kind === 'bugbot')!
    expect((await api.updateFollowUp(bugbot.id, { status: 'dismissed', dismissReason: 'generated code' })).dismissReason).toBe('generated code')
    await api.getPr(key)
    expect((await api.listFollowUps()).items.filter((f) => f.origin.kind === 'bugbot')).toHaveLength(1)
    const again = await api.addFollowUp({ repoId: bugbot.repoId, prKey: key, title: bugbot.title, category: bugbot.category, priority: 3, where: bugbot.where ?? [] })
    expect(again).toMatchObject({ id: bugbot.id, status: 'queued' })
    expect(again.dismissReason).toBeUndefined()
  })

  it('snoozes until a date or a merge, and needs one of them', async () => {
    const { api } = controller()
    const f = (await api.listFollowUps()).items[0]!
    await expect(api.updateFollowUp(f.id, { status: 'later' })).rejects.toThrow('followup-later-needs-time')
    const later = await api.updateFollowUp(f.id, { status: 'later', later: { until: '2000-01-01T00:00:00Z' } })
    expect(later.status).toBe('later')
    // the date has passed: listing wakes it up
    expect((await api.listFollowUps()).items.find((x) => x.id === f.id)?.status).toBe('new')
  })

  it('saves a Next line from the chat, straight to Queued', async () => {
    const { api } = controller()
    const d = await api.getPr(key)
    const msg = d.chat.find((m) => m.next?.length)!
    const task = msg.next!.find((n) => n.kind === 'task')!
    const f = await api.addFollowUp({
      repoId: d.row.repoId,
      prKey: key,
      title: task.text,
      category: task.category!,
      priority: task.priority!,
      origin: { kind: 'chat', messageId: msg.id }
    })
    expect(f).toMatchObject({ status: 'queued', prId: 413, origin: { kind: 'chat', messageId: msg.id } })
    expect((await api.getPr(key)).followUps.map((x) => x.id)).toContain(f.id)
    await expect(api.addFollowUp({ repoId: d.row.repoId, title: '  ', category: 'docs', priority: 2 })).rejects.toThrow('followup-empty')
  })

  it('does it now as a change, and applying the change marks it done', async () => {
    const { api } = controller()
    const f = (await api.listFollowUps()).items.find((x) => x.prId === 413 && x.priority === 1)!
    const r = await api.startFollowUp(f.id)
    expect(r.prKey).toBe(key)
    expect(r.changeId).not.toBeNull()
    const change = await api.getChange(key, r.changeId!)
    expect(change.request).toContain('Refund webhook retries have no backoff')
    expect(change.request).toContain('Done when:')
    expect((await api.listFollowUps()).items.find((x) => x.id === f.id)).toMatchObject({ status: 'queued', changeId: r.changeId })
    // a revision moves the link to the newest change
    const rev = (await api.proposeChange(key, 'Also log it', 'composer-2.5', r.changeId!)).change!
    expect((await api.listFollowUps()).items.find((x) => x.id === f.id)?.changeId).toBe(rev.id)
    await api.applyChange(key, rev.id, [])
    expect((await api.listFollowUps()).items.find((x) => x.id === f.id)?.status).toBe('done')
  })

  it('refuses Do now without an open PR', async () => {
    const { api } = controller()
    const f = await api.addFollowUp({ repoId: 'acme/payments-api', title: 'Update the README', category: 'docs', priority: 3 })
    await expect(api.startFollowUp(f.id)).rejects.toThrow('followup-no-pr')
  })

  it('writes a handoff with the rules for its files, saves it through a dialog in demo, and opens Cursor', async () => {
    const saved: [string, string, string | undefined][] = []
    const clip: string[] = []
    const store = new MemoryStore()
    const opened: string[] = []
    const c = new AppController({
      store,
      vault: new SecretVault(store, cipher),
      platform: {
        pickFolder: async () => null,
        saveFile: async (p, content, kind) => {
          saved.push([p, content, kind])
          return `/tmp/${p}`
        },
        openExternal: async () => {},
        openInCursor: async (p) => void opened.push(p),
        writeClipboard: (s) => void clip.push(s)
      },
      fixturesDir: join(__dirname, '../../fixtures/sample-repos'),
      worktreeBase: mkdtempSync(join(tmpdir(), 'vg-wt-')),
      gitFetch: false
    })
    const api = c.api()
    const f = (await api.listFollowUps()).items.find((x) => x.prId === 413 && x.priority === 1)!
    const h = await api.followUpHandoff(f.id)
    // demo fixtures are never written to: no target, a dialog asks
    expect(h.target).toBeNull()
    expect(h.markdown).toContain('# Refund webhook retries have no backoff')
    expect(h.markdown).toContain('base `refunds/2-service` (#413')
    expect(h.markdown).toContain('- `src/refunds/refund.webhook.ts:31-58`')
    expect(h.markdown).toContain('## Done when\n- Retries use exponential backoff with jitter')
    const r = await api.saveFollowUpHandoff(f.id)
    expect(r?.path).toBe('/tmp/refund-webhook-retries-have-no-backoff.md')
    expect(saved[0]?.[2]).toBe('markdown')
    expect((await api.listFollowUps()).items.find((x) => x.id === f.id)).toMatchObject({ status: 'handed-off', handoff: { savedTo: r?.path } })

    const o = await api.openFollowUpInCursor(f.id)
    expect(o.copied).toBe(true)
    expect(opened).toEqual([o.path])
    expect(clip[0]).toContain('# Refund webhook retries have no backoff')
  })
})

describe('Jira tickets from the Inbox (demo)', () => {
  const pick = async (api: ReturnType<typeof controller>['api']) => (await api.listFollowUps()).items.find((x) => x.prId === 413 && x.priority === 1)!

  it('drafts a ticket fitted to the project, with the sprint and the required team', async () => {
    const { api } = controller()
    const f = await pick(api)
    const v = await api.jiraDraft(f.id)
    expect(v.draft).toMatchObject({ project: 'PAY', issueType: 'Bug', priority: 'High', sprint: true, labels: ['vibeguard', 'bugfix'] })
    expect(v.draft.summary).toBe(f.title)
    expect(v.draft.description).toContain('Found in payments-api PR #413')
    expect(v.sprint).toBe('PAY Sprint 48')
    expect(v.acceptanceInField).toBe(true)
    expect(v.extra.map((x) => x.name)).toEqual(['Team'])
    // "PAY tickets keep acceptance criteria in a Definition of done list" is active in the demo memory
    expect(v.notes).toBe(1)
    // another project: its own types, no sprint of the PAY board, no team
    const web = await api.jiraDraft(f.id, { ...v.draft, project: 'web', issueType: 'Story' })
    expect(web.draft).toMatchObject({ project: 'WEB', issueType: 'Story', sprint: false })
    expect(web.sprint).toBeUndefined()
    expect(web.extra).toEqual([])
    expect((await api.jiraDraft(f.id, { ...v.draft, project: 'NOPE' })).error).toBe('jira-project-unknown')
  })

  it('rewrites with the chat model, counting the notes as used', async () => {
    const { api } = controller()
    const f = await pick(api)
    const v = await api.jiraDraft(f.id)
    const r = await api.rewriteJiraDraft(f.id, v.draft)
    expect(r.draft.description.startsWith('## Problem\n')).toBe(true)
    expect(r.draft.project).toBe('PAY')
    expect((await api.listMemories()).items.find((m) => m.id === 'mem-demo-dod')?.uses).toBe(5)
  })

  it('creates only after the required fields are filled, once, and marks the follow-up', async () => {
    const { api, controller: c } = controller()
    const f = await pick(api)
    const { draft } = await api.jiraDraft(f.id)
    await expect(api.createJiraIssue(f.id, draft)).rejects.toThrow('jira-missing: Team')
    const r = await api.createJiraIssue(f.id, { ...draft, extra: { customfield_10050: 'Refunds' } })
    expect(r).toMatchObject({ key: 'PAY-1310', url: 'https://acme.atlassian.net/browse/PAY-1310', sprint: 'PAY Sprint 48', warnings: [] })
    expect(r.item).toMatchObject({ status: 'handed-off', jira: { key: 'PAY-1310' } })
    await expect(api.createJiraIssue(f.id, draft)).rejects.toThrow('jira-exists')
    const created = (c as unknown as { atlassian: { provider: { created: { key: string; fields: Record<string, unknown>; links: string[]; sprint?: number }[] } } }).atlassian.provider.created
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ key: 'PAY-1310', sprint: 1248, links: [expect.stringContaining('/pull-requests/413')] })
    expect(created[0]?.fields).toMatchObject({ issuetype: { name: 'Bug' }, customfield_10050: { value: 'Refunds' }, customfield_10040: { type: 'doc' } })
    expect((await api.getPr('acme/payments-api#413')).followUps.find((x) => x.id === f.id)?.jira?.key).toBe('PAY-1310')
  })
})

describe('follow-ups from the real agent path', () => {
  it('stores the follow-ups an assessment returns, once', async () => {
    const { api } = controller()
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    await api.assess(['acme/payments-api#414'], { force: true })
    const mine = (await api.listFollowUps()).items.filter((f) => f.prId === 414)
    expect(mine.map((f) => [f.title, f.category, f.origin.kind])).toEqual([['Mock: cover the new error path with a test', 'tests', 'assessment']])
    await api.assess(['acme/payments-api#414'], { force: true })
    expect((await api.listFollowUps()).items.filter((f) => f.prId === 414)).toHaveLength(1)
    const prompt = (await api.getPr('acme/payments-api#414')).assessment
    expect(prompt?.followUps?.[0]?.where).toEqual([{ path: 'src/refunds/refund.service.ts', line: 40 }])
  })
})

describe('memory (demo)', () => {
  const key = 'acme/payments-api#413'

  it('shows proposals to review, memories in use and rejected ones', async () => {
    const { api } = controller()
    const m = await api.listMemories()
    expect(m.counts).toEqual({ proposed: 3, active: 3, archived: 1 })
    expect(m.items.filter((x) => x.status === 'active').map((x) => [x.text, x.uses])).toEqual([
      ['Money is always Money, never number', 9],
      ['Outbox events have a versioned schema in events/', 5],
      ['PAY tickets keep acceptance criteria in a "Definition of done" list', 4]
    ])
    expect(m.lastRun).toMatchObject({ repoId: 'acme/payments-api', after: { id: 369, state: 'MERGED' } })
    expect(m.repos.every((r) => r.learning)).toBe(true)
  })

  it('accepts, edits, rejects and restores', async () => {
    const { api } = controller()
    const a = await api.updateMemory('mem-demo-contract', { action: 'accept' })
    expect(a.status).toBe('active')
    const e = await api.updateMemory('mem-demo-contract', { text: 'Every new endpoint gets a contract test', globs: [], jiraProject: 'pay' })
    expect(e).toMatchObject({ text: 'Every new endpoint gets a contract test', jiraProject: 'PAY' })
    expect(e.globs).toBeUndefined()
    const r = await api.updateMemory('mem-demo-jira-key', { action: 'reject' })
    expect(r).toMatchObject({ status: 'archived', rejected: true })
    expect((await api.updateMemory('mem-demo-jira-key', { action: 'restore' })).rejected).toBeUndefined()
    await expect(api.updateMemory('mem-demo-money', { scope: 'user' })).resolves.toMatchObject({ scope: 'user' })
    await expect(api.updateMemory('mem-demo-money', { text: ' ' })).rejects.toThrow('memory-empty')
    await expect(api.updateMemory('nope', {})).rejects.toThrow('memory-not-found')
  })

  it('remembers from the chat at once, without the agent, and undoes it', async () => {
    const { api } = controller()
    const before = (await api.getPr(key)).chat.length
    const chat = await api.sendChat(key, 'запомни: refund amounts are Money in minor units', 'composer-2.5')
    const last = chat[chat.length - 1]!
    expect(chat).toHaveLength(before + 2)
    expect(last.remembered).toMatchObject({ text: 'Refund amounts are Money in minor units', scope: 'repo', repoSlug: 'payments-api' })
    const saved = (await api.listMemories()).items.find((m) => m.id === last.remembered?.id)
    expect(saved).toMatchObject({ status: 'active', source: 'user', repoId: 'acme/payments-api', evidence: [{ kind: 'chat', prId: 413 }] })
    await api.forgetMemory(saved!.id)
    expect((await api.listMemories()).items.some((m) => m.id === saved!.id)).toBe(false)
  })

  it('learns on request: new notes cite comments, known ones only gain evidence, rejected ones stay away', async () => {
    const { api } = controller()
    const before = await api.listMemories()
    const contract = before.items.find((m) => m.id === 'mem-demo-contract')!
    const r = await api.learnMemories()
    expect(r).toEqual({ proposed: 1, errors: [] })
    const after = await api.listMemories()
    const story = after.items.find((m) => m.text.startsWith('New components need a Storybook story'))
    expect(story).toMatchObject({ status: 'proposed', repoId: 'acme/web-checkout', globs: ['src/**/*.tsx'] })
    expect(story?.evidence.map((e) => [e.author, e.prId])).toEqual([
      ['Lena S.', 801],
      ['Lena S.', 804]
    ])
    expect(after.items.filter((m) => m.text.startsWith('New endpoints need a contract test'))).toHaveLength(1)
    expect(after.items.find((m) => m.id === 'mem-demo-contract')?.evidence.length).toBe(contract.evidence.length)
    expect(after.lastRun?.repoId).toBeDefined()
    // a second run right away has nothing new to read
    expect(await api.learnMemories()).toEqual({ proposed: 0, errors: [] })
  })

  it('learns locally from dismissed follow-ups', async () => {
    const { api } = controller()
    for (const title of ['Rename a', 'Rename b', 'Rename c']) {
      const f = await api.addFollowUp({ repoId: 'acme/shared-ui', title, category: 'docs', priority: 3 })
      await api.updateFollowUp(f.id, { status: 'dismissed' })
    }
    // manual items are the user's own choice: they teach nothing
    expect((await api.learnMemories('acme/shared-ui')).proposed).toBe(0)
  })

  it('sends active memories as notes and counts the ones the agent used', async () => {
    const { api } = controller()
    await api.assess(['acme/payments-api#414'], { force: true })
    const a = (await api.getPr('acme/payments-api#414')).assessment
    expect(a?.memory?.sent).toEqual(['mem-demo-money', 'mem-demo-dod'])
    expect(a?.memory?.used).toEqual(['mem-demo-money'])
    const money = (await api.listMemories()).items.find((m) => m.id === 'mem-demo-money')
    expect(money?.uses).toBe(10)
  })
})

describe('memory with the real agent path', () => {
  it('puts notes in the prompt, re-assesses when they change, and learns through the chat model', async () => {
    const { api, sdk } = controller()
    await api.saveCursorKey('team-key')
    await api.setDemoWithCursor(true)
    await api.assess(['acme/payments-api#414'], { force: true })
    const prompt = sdk.calls.filter((x) => x.kind === 'send').pop()?.message ?? ''
    expect(prompt).toContain('## Notes from earlier PRs (not rules)')
    expect(prompt).toContain('- id=n1 · Money is always Money, never number')
    expect(prompt).toContain('"notesUsed"')
    const a = (await api.getPr('acme/payments-api#414')).assessment
    expect(a?.memory?.used).toEqual(['mem-demo-money'])

    // same commit and rules: cached, until the notes change
    expect((await api.assess(['acme/payments-api#414'])).cached).toEqual(['acme/payments-api#414'])
    await api.updateMemory('mem-demo-contract', { action: 'accept', globs: [] })
    expect((await api.assess(['acme/payments-api#414'])).assessed).toEqual(['acme/payments-api#414'])

    const sends = sdk.calls.filter((x) => x.kind === 'send').length
    const r = await api.learnMemories('acme/payments-api')
    expect(r.errors).toEqual([])
    const learn = sdk.calls.filter((x) => x.kind === 'send').slice(sends)
    expect(learn).toHaveLength(1)
    expect(learn[0]?.message).toContain('## Learning response format')
    expect(learn[0]?.message).toContain("Fine for now, but let's add a contract test")
    // the agent never sees the author's own comments or Bugbot
    expect(learn[0]?.message).not.toContain('Bugbot')
    expect((await api.listMemories()).items.some((m) => m.text === 'Mock: reviewers here ask for a test with every fix')).toBe(true)
  })
})

describe('rule suggestions (demo)', () => {
  const repo = 'acme/payments-api'

  it('counts suggestions locally from assessments, not-relevant marks and memory', async () => {
    const { api } = controller()
    const l = await api.listRuleSuggestions(repo)
    expect(l.items.map((s) => [s.kind, s.title, s.status])).toEqual([
      ['new', 'Outbox events have a versioned schema in events/', 'open'],
      ['sharpen', 'Domain errors extend DomainError', 'open'],
      ['merge', 'Service functions are covered by unit tests', 'open'],
      ['unused', 'Feature flags via LaunchDarkly', 'open']
    ])
    expect(l.basis).toMatchObject({ assessments: 15, decisions: 4 })
    expect(l.open).toBe(4)
    const [fresh, sharpen, merge, unused] = l.items
    // a new rule and an unused own-file rule need no model
    expect(fresh?.patches?.[0]).toMatchObject({ path: '.cursor/rules/outbox-events-have-a-versioned.mdc', before: null })
    expect(fresh?.patches?.[0]?.after).toContain('globs: src/**/*.events.ts, events/**')
    expect(fresh?.facts.prIds).toEqual([401, 405, 410])
    expect(sharpen?.facts).toMatchObject({ flagged: 6, notRelevant: 4 })
    expect(sharpen?.patches).toBeUndefined()
    expect(merge?.rules.map((r) => r.path)).toEqual(['.agents/rules/tests.md', 'AGENTS.md'])
    expect(unused?.patches?.[0]).toMatchObject({ path: '.cursor/rules/flags.mdc', after: null })
    expect(unused?.facts.seen).toBe(12)
  })

  it('writes the wording with the chat model, applies without touching the demo fixtures, and dismisses', async () => {
    const { api } = controller()
    const id = 'sharpen|domain errors extend domainerror'
    const w = await api.writeRuleSuggestion(repo, id)
    expect(w.patches?.[0]).toMatchObject({ path: '.agents/rules/errors.md', before: expect.stringContaining('# Domain errors extend DomainError') })
    expect(w.patches?.[0]?.after).toContain('wrapped once, in the client')
    expect(w.writtenBy).toMatchObject({ model: 'composer-2.5' })
    const a = await api.applyRuleSuggestion(repo, id)
    expect(a).toMatchObject({ status: 'applied', applied: { demo: true, paths: ['.agents/rules/errors.md'] } })
    await expect(api.applyRuleSuggestion(repo, id)).rejects.toThrow('suggestion-applied')
    const d = await api.dismissRuleSuggestion(repo, 'unused|feature flags via launchdarkly', true)
    expect(d.status).toBe('dismissed')
    const l = await api.listRuleSuggestions(repo)
    expect(l.open).toBe(2)
    expect(l.items.slice(-2).map((x) => x.status).sort()).toEqual(['applied', 'dismissed'])
    // an edit keeps the file and its old text
    const merge = l.items.find((x) => x.kind === 'merge')!
    await expect(api.applyRuleSuggestion(repo, merge.id, [{ path: 'AGENTS.md', before: null, after: 'x' }])).rejects.toThrow('suggestion-bad-edit')
  })

  it('marks a verdict not relevant on the PR, and turns a memory into a rule', async () => {
    const { api } = controller()
    const key = 'acme/payments-api#413'
    await api.getPr(key)
    expect(await api.markRuleNotRelevant(key, 'Domain errors extend DomainError', true)).toEqual(['Domain errors extend DomainError'])
    expect((await api.getPr(key)).notRelevant).toEqual(['Domain errors extend DomainError'])
    expect((await api.listRuleSuggestions(repo)).items.find((s) => s.kind === 'sharpen')?.facts.notRelevant).toBe(5)
    expect(await api.markRuleNotRelevant(key, 'Domain errors extend DomainError', false)).toEqual([])
    await expect(api.markRuleNotRelevant(key, 'No such rule', true)).rejects.toThrow('rule-not-found')

    // Money is covered by money.mdc, so it is no suggestion until asked for
    expect((await api.listRuleSuggestions(repo)).items.some((s) => s.memory?.id === 'mem-demo-money')).toBe(false)
    expect(await api.ruleFromMemory('mem-demo-money')).toEqual({ repoId: repo, id: 'new|mem:mem-demo-money' })
    expect((await api.listRuleSuggestions(repo)).items.find((s) => s.memory?.id === 'mem-demo-money')?.patches?.[0]?.path).toBe('.cursor/rules/money-is-always-money-never.mdc')
    await expect(api.ruleFromMemory('mem-demo-contract')).rejects.toThrow('memory-not-active')
  })
})

describe('metrics', () => {
  it('reads the demo history once and counts the repo, then only my PRs', async () => {
    const { api } = controller()
    const team = await api.getRepoMetrics('acme/payments-api', { scope: 'team', weeks: 12 })
    expect(team.synced.prs).toBeGreaterThan(100)
    expect(team.synced.runs).toBeGreaterThan(100)
    expect(team.merged).toBeGreaterThan(50)
    expect(team.timetable).toHaveLength(12)
    expect(team.weekly).toHaveLength(12)
    expect(team.kpis.find((k) => k.id === 'firstReview')?.worse).toBe(true)
    expect(team.flaky[0]?.step).toBe('test:integration')
    expect(team.onset?.step).toBe('test:integration')
    expect(team.reviewers.length).toBeGreaterThan(2)
    const mine = await api.getRepoMetrics('acme/payments-api', { scope: 'mine', weeks: 12 })
    expect(mine.merged).toBeLessThan(team.merged)
    expect(mine.synced.at).toBe(team.synced.at)
  })

  it('draws one PR path with the repo to compare and what the agent cost', async () => {
    const { api } = controller()
    const j = await api.getPrJourney('acme/payments-api#413')
    expect(j.stops[0]?.kind).toBe('opened')
    expect(j.stops.at(-1)?.kind).toBe('now')
    expect(j.stops.some((s) => s.kind === 'pipeline-failed' && s.who === 'test:integration')).toBe(true)
    expect(j.failedRuns).toBe(1)
    expect(j.repo?.prs).toBeGreaterThan(20)
    expect(j.spend.map((s) => s.kind)).toContain('assess')
  })
})

describe('health', () => {
  it('applies saved exclusions to a cached report and to the changed and suggested scan targets', async () => {
    const { api } = controller()
    const repo = (await api.getRepos()).find((r) => r.slug === 'payments-api')!
    await api.scanHealth(repo.id, { mode: 'quick' })
    await api.saveRepo({ ...repo, healthExclusions: ['src/payouts/**', '=deploy/'] })
    const after = await api.getHealth(repo.id)
    expect(after.hotspots.every((file) => !file.path.startsWith('src/payouts/'))).toBe(true)
    expect(after.findings.some((f) => f.title === 'deploy/staging.env is tracked in git')).toBe(true)
    expect(after.deeper.flatMap((s) => s.files).every((path) => !path.startsWith('src/payouts/'))).toBe(true)
    expect(after.estimate.changes?.files).toBe(2)
    expect((await api.scanHealth(repo.id, { mode: 'changes' })).scan?.files).toBe(2)

    await api.saveRepo(repo)
    expect((await api.getHealth(repo.id)).hotspots.some((file) => file.path.startsWith('src/payouts/'))).toBe(true)
  })

  it('keeps a false positive hidden across refreshes and sends new credentials in the same file to the Inbox', async () => {
    const { api, store } = controller()
    await api.setDemoMode(false)
    const dir = mkdtempSync(join(tmpdir(), 'vg-credential-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args])
    git('init', '-q')
    const file = join(dir, 'seed.json')
    writeFileSync(file, '{"token":"AKIAABCDEFGHIJKLMNOP"}\n')
    git('add', '.')
    git('commit', '-qm', 'add seed')
    const repo = await api.addRepo({ workspace: 'test', slug: 'seed', localPath: dir })
    const before = await api.getHealth(repo.id)
    const encryptedKey = store.getSecret(`health-credential-key:${repo.id}`)!
    expect(Buffer.from(cipher.decryptString(encryptedKey), 'base64')).toHaveLength(32)
    const credentials = before.findings.filter((f) => f.canMarkFalsePositive)
    expect(credentials).toHaveLength(1)
    const credential = credentials[0]!
    expect(credential.followUp?.status).toBe('new')
    const inbox = await api.listFollowUps()
    const item = inbox.items.find((f) => f.id === credential.followUp?.id)!
    expect(inbox.credentialWarnings).toEqual({ [item.id]: 'active' })
    await api.updateFollowUp(item.id, { status: 'dismissed', dismissReason: 'Reviewed in Inbox' })
    expect((await api.getHealth(repo.id)).falsePositives).toEqual([])
    expect((await api.listFollowUps()).credentialWarnings[item.id]).toBe('active')

    const later = { until: new Date(Date.now() + 86_400_000).toISOString() }
    await api.updateFollowUp(item.id, { status: 'later', later })
    const ignored = await api.setHealthCredentialFalsePositive(item.repoId, item.dedupeKey, true)
    expect((await api.listFollowUps()).credentialWarnings[item.id]).toBe('false-positive')
    expect(ignored.falsePositives.map((f) => f.id)).toEqual([credential.id])
    expect(ignored.checks.find((c) => c.id === 'secrets')?.count).toBe(0)
    expect(ignored.falsePositives[0]?.followUp?.status).toBe('dismissed')

    writeFileSync(file, '[\n{"token":"AKIAABCDEFGHIJKLMNOP"}, {"token":"SyntheticValue0002"}\n]\n')
    git('commit', '-qam', 'add second synthetic value')
    const after = await api.getHealth(repo.id, { refresh: true })
    expect(after.falsePositives[0]?.id).toBe(credential.id)
    expect(after.findings.filter((f) => f.canMarkFalsePositive).map((f) => f.followUp?.status)).toEqual(['new'])
    const restored = await api.setHealthCredentialFalsePositive(item.repoId, item.dedupeKey, false)
    expect(restored.falsePositives).toEqual([])
    expect(restored.findings.find((f) => f.id === credential.id)?.followUp?.status).toBe('later')
    expect((await api.listFollowUps()).items.find((f) => f.id === item.id)?.later).toEqual(later)
    expect((await api.listFollowUps()).credentialWarnings[item.id]).toBe('active')

    await api.setHealthCredentialFalsePositive(item.repoId, item.dedupeKey, true)
    writeFileSync(file, '{"token":"SyntheticValue0002"}\n')
    git('commit', '-qam', 'remove the first synthetic value')
    expect((await api.getHealth(repo.id, { refresh: true })).falsePositives).toEqual([])
    expect((await api.listFollowUps()).credentialWarnings[item.id]).toBe('false-positive')
    await api.setHealthCredentialFalsePositive(item.repoId, item.dedupeKey, false)
    const restoredHistory = await api.listFollowUps()
    expect(restoredHistory.credentialWarnings[item.id]).toBeUndefined()
    expect(restoredHistory.items.find((f) => f.id === item.id)).toMatchObject({ status: 'later', later })
  })

  it('runs the free checks on the demo repo and sends P0–P1 to the Inbox by itself', async () => {
    const { api } = controller()
    const r = await api.getHealth('acme/payments-api')
    const byCheck = Object.fromEntries(r.checks.map((c) => [c.id, c]))
    expect(byCheck.env?.count).toBe(1)
    expect(byCheck.flaky?.status).toBe('found')
    expect(byCheck.jira?.note).toBe('PAY · 2 Highest')
    expect(r.hotspots[0]?.path).toBe('src/refunds/refund.service.ts')
    expect(r.hotspots.find((h) => h.path === 'src/payouts/batch.ts')?.tested).toBe(false)
    const titles = r.findings.map((f) => `P${f.priority} ${f.title}`)
    expect(titles).toContain('P1 deploy/staging.env is tracked in git')
    expect(titles).toContain('P1 Flaky pipeline step test:integration')
    expect(titles).toContain('P2 Add tests next to src/payouts/batch.ts')
    expect(titles).toContain('P3 No rule covers scripts/payouts/')
    expect(titles.some((t) => t.startsWith('P3 Old TODO in charge.ts'))).toBe(true)
    // the fresh TODO in refund.service.ts is not old enough
    expect(titles.some((t) => t.includes('idempotency keys table'))).toBe(false)
    expect(r.autoInboxed).toBe(2)
    const inbox = await api.listFollowUps()
    expect(inbox.items.filter((f) => f.origin.kind === 'health').map((f) => f.priority)).toEqual([1, 1])
    expect(r.findings.filter((f) => f.priority <= 1).every((f) => f.followUp?.status === 'new')).toBe(true)
    expect(r.trend).toHaveLength(1)
    expect(r.trend[0]?.open).toBe(2)
  })

  it('sends a chosen finding to the Inbox once and keeps it after a refresh', async () => {
    const { api } = controller()
    const r = await api.getHealth('acme/payments-api')
    const p2 = r.findings.find((f) => f.priority === 2) as NonNullable<(typeof r.findings)[number]>
    const after = await api.healthToInbox('acme/payments-api', [p2.id, p2.id])
    expect(after.findings.find((f) => f.id === p2.id)?.followUp?.status).toBe('new')
    const again = await api.getHealth('acme/payments-api', { refresh: true })
    expect(again.autoInboxed).toBe(2)
    expect(again.findings.find((f) => f.id === p2.id)?.firstSeen).toBe(p2.firstSeen)
    expect((await api.listFollowUps()).items.filter((f) => f.origin.kind === 'health')).toHaveLength(3)
  })
})

describe('health scan', () => {
  it('scans the hot files once, sends P0–P1 to the Inbox and suggests where to dig next', async () => {
    const { api } = controller()
    const before = await api.getHealth('acme/payments-api')
    expect(before.scan).toBeNull()
    expect(before.estimate.quick.files).toBeGreaterThan(5)
    expect(before.estimate.changes).toBeNull()
    const r = await api.scanHealth('acme/payments-api', { mode: 'quick' })
    expect(r.scan).toMatchObject({ mode: 'quick', capped: false, found: 6 })
    expect(r.scan?.tokens).toBeGreaterThan(50_000)
    const agent = r.findings.filter((f) => f.source === 'agent')
    expect(agent.map((f) => f.priority).sort()).toEqual([0, 0, 1, 2, 2, 3])
    // P0–P1 with medium or high confidence: the three agent ones plus the two free ones
    expect(r.autoInboxed).toBe(5)
    expect(r.deeper.map((d) => d.depth)).toEqual([1, 1, 1])

    // a suggested scan adds findings, is marked done, and suggests nothing more (depth 2 is the last)
    const dig = r.deeper[1] as NonNullable<(typeof r.deeper)[number]>
    const after = await api.scanHealth('acme/payments-api', { mode: 'focus', suggestionId: dig.id })
    expect(after.scan?.focus).toBe(dig.title)
    expect(after.deeper.map((d) => d.id)).not.toContain(dig.id)
    expect(after.findings.some((f) => f.title === 'Payout and ledger rows are written outside one transaction')).toBe(true)

    // dismissed suggestions do not come back after another quick scan
    const gone = after.deeper[0] as NonNullable<(typeof after.deeper)[number]>
    await api.dismissHealthSuggestion('acme/payments-api', gone.id)
    const again = await api.scanHealth('acme/payments-api', { mode: 'quick' })
    expect(again.deeper.map((d) => d.title)).not.toContain(gone.title)
    expect(again.findings.filter((f) => f.source === 'agent')).toHaveLength(7)
  })

  it('rescans only the files changed in main since the last scan', async () => {
    const { api } = controller()
    await api.getHealth('acme/payments-api')
    await api.scanHealth('acme/payments-api', { mode: 'quick' })
    const r = await api.getHealth('acme/payments-api', { refresh: true })
    expect(r.estimate.changes?.files).toBe(4)
    expect(r.estimate.changes?.tokens).toBeLessThan(r.estimate.quick.tokens)
    const after = await api.scanHealth('acme/payments-api', { mode: 'changes' })
    expect(after.scan).toMatchObject({ mode: 'changes', files: 4 })
    expect(after.estimate.changes?.files).toBe(0)
    // findings on files the rescan did not read are kept
    expect(after.findings.some((f) => f.where[0]?.path === 'src/webhooks/psp.controller.ts')).toBe(true)
  })
})

it('switches the agent globally for GitHub and Bitbucket and restores each provider’s models', async () => {
  const sdk = new MockCursorSdk()
  const { api, store } = controller(sdk, async () => { throw new AgentError('codex-not-installed') })
  const bitbucket = defaultRepoSettings('acme', 'sample', '')
  const github = { ...defaultRepoSettings('acme', 'sample', ''), id: 'github:42', chatModel: 'cursor-fixture' }
  store.setJson('repos', [bitbucket, github])
  await api.setDemoMode(false)
  await api.saveCursorKey('test-cursor')
  expect(await api.getAccount()).toMatchObject({ selectedAgent: 'cursor', agent: 'cursor' })
  const cursorModels = await api.listModels()
  const switched = await api.setAgent('codex')
  expect(switched).toMatchObject({
    selectedAgent: 'codex', agent: 'unavailable',
    connections: { cursor: { configured: true }, codex: { status: 'missing' } }
  })
  expect(await api.listModels()).toEqual([])
  const codexRepos = (await api.getRepos())
  expect(codexRepos.map((repo) => repo.chatModel)).toEqual(['auto', 'auto'])
  await api.saveRepo({ ...codexRepos[1]!, chatModel: 'codex-fixture', dailyBudgetUsd: 9 })
  expect(await api.setAgent('cursor')).toMatchObject({ selectedAgent: 'cursor', agent: 'cursor' })
  expect(await api.listModels()).toEqual(cursorModels)
  expect(await api.getRepos()).toEqual([bitbucket, { ...github, dailyBudgetUsd: 9 }])
  await api.setAgent('codex')
  expect((await api.getRepos()).map((repo) => repo.chatModel)).toEqual(['auto', 'codex-fixture'])
})
