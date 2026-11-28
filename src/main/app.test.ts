import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AppController, applyHarnessYaml, defaultRepoSettings } from './app'
import { MemoryStore } from './store/memory'
import { SecretVault, type Cipher } from './secrets'
import { toHarnessYaml } from '@shared/domain/harness'

const cipher: Cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString()
}

function controller() {
  const store = new MemoryStore()
  const c = new AppController({
    store,
    vault: new SecretVault(store, cipher),
    platform: { pickFolder: async () => null, saveFile: async () => null, openExternal: async () => {} },
    fixturesDir: join(__dirname, '../../fixtures/sample-repos')
  })
  return { api: c.api(), store }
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
    expect(res).toEqual({ assessed: ['acme/payments-api#414'], errors: [] })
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
    const chat = await api.sendChat('acme/payments-api#413', 'Что чинить первым?', 'composer-2.5')
    expect(chat).toHaveLength(5)
    expect(chat[4]).toMatchObject({ role: 'agent', model: 'composer-2.5' })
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

describe('harness.yaml', () => {
  it('round-trips the shared settings', () => {
    const s = {
      ...defaultRepoSettings('acme', 'payments-api', '/tmp/x'),
      reviewModel: 'grok-4.20',
      jiraKeyPattern: 'PAY-\\d+',
      bugbotBlocking: ['high' as const, 'medium' as const],
      criticalPaths: [{ glob: 'src/payments/**', label: 'платёжное ядро' }],
      dailyBudgetUsd: 2
    }
    const yaml = toHarnessYaml(s)
    expect(yaml).toContain('jira: { key: "PAY-\\\\d+" }')
    expect(yaml).toContain('blocking: [high, medium]')
    const back = applyHarnessYaml(defaultRepoSettings('acme', 'payments-api', '/tmp/x'), yaml)
    expect(back).toEqual(s)
  })
})
