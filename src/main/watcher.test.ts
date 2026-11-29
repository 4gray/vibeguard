import { describe, expect, it } from 'vitest'
import type { PrRow } from '@shared/ipc'
import type { PrState } from '@shared/types'
import { DEFAULT_WATCH_PREFS, type WatchEvent } from '@shared/domain/watch'
import { MemoryStore } from './store/memory'
import { Watcher } from './watcher'
import { watchText } from './notify'

const row = (id: number, over: { ready?: boolean; pipeline?: PrRow['pipeline']['status']; comments?: number } = {}): PrRow =>
  ({
    key: `acme/pay#${id}`,
    repo: 'pay',
    id,
    title: `PR ${id}`,
    readiness: { ready: over.ready ?? false, blockers: 0, gates: [], summary: { kind: 'waiting' } },
    pipeline: { status: over.pipeline ?? 'running' },
    review: { approved: 0, required: 1, changesRequested: false },
    bugbot: {},
    comments: over.comments ?? 0
  }) as unknown as PrRow

function setup() {
  let mine: PrRow[] = [row(1), row(2)]
  let review: PrRow[] = []
  const states = new Map<string, PrState>()
  const emitted: { events: WatchEvent[]; ready: number }[] = []
  let prefs = structuredClone(DEFAULT_WATCH_PREFS)
  const w = new Watcher({
    store: new MemoryStore(),
    list: async (role) => (role === 'author' ? mine : review),
    stateOf: async (k) => states.get(k) ?? null,
    prefs: () => prefs,
    emit: (events, ready) => void emitted.push({ events, ready }),
    now: () => Date.parse('2026-11-29T12:00:00Z')
  })
  return {
    w,
    emitted,
    states,
    set: (m: PrRow[], r: PrRow[] = review) => {
      mine = m
      review = r
    },
    prefs: (p: typeof prefs) => (prefs = p)
  }
}

describe('Watcher', () => {
  it('keeps a baseline, then reports changes, keeps them, and leaves out kinds that are off', async () => {
    const s = setup()
    expect(await s.w.tick()).toEqual([])
    s.prefs({ ...DEFAULT_WATCH_PREFS, kinds: { ...DEFAULT_WATCH_PREFS.kinds, comments: false } })
    s.set([row(1, { ready: true, comments: 2 }), row(2, { pipeline: 'failed' })], [row(9)])
    const events = await s.w.tick()
    expect(events.map((e) => `${e.kind}:${e.prId}`)).toEqual(['ready:1', 'pipeline-failed:2', 'review-requested:9'])
    expect(s.emitted.at(-1)?.ready).toBe(1)
    expect(s.w.recent().map((e) => e.kind)).toEqual(['review-requested', 'pipeline-failed', 'ready'])
  })

  it('asks Bitbucket what happened to a PR that left the list', async () => {
    const s = setup()
    await s.w.tick()
    s.states.set('acme/pay#2', 'MERGED')
    s.set([row(1)])
    expect((await s.w.tick()).map((e) => e.kind)).toEqual(['merged'])
  })

  it('stays silent when nothing changed and the count is the same', async () => {
    const s = setup()
    await s.w.tick()
    const before = s.emitted.length
    await s.w.tick()
    expect(s.emitted.length).toBe(before)
  })

  it('sends a test event about my newest PR without keeping it', async () => {
    const s = setup()
    const e = await s.w.test()
    expect(e).toMatchObject({ test: true, kind: 'ready', prId: 1 })
    expect(s.w.recent()).toEqual([])
    expect(watchText(e, 'en')).toEqual({ title: 'Ready to merge (test) · pay #1', body: 'PR 1' })
    expect(watchText({ ...e, kind: 'comments', n: 3, test: false }, 'ru').title).toBe('Новые комментарии: 3 · pay #1')
  })
})

describe('watcher in the app (demo mode)', () => {
  it('shows demo events, never looks, and sends a test notification about a real demo PR', async () => {
    const { AppController } = await import('./app')
    const { SecretVault } = await import('./secrets')
    const { join } = await import('node:path')
    const store = new MemoryStore()
    const events: unknown[] = []
    const c = new AppController({
      store,
      vault: new SecretVault(store, { isEncryptionAvailable: () => true, encryptString: (x) => Buffer.from(x), decryptString: (b) => b.toString() }),
      platform: { pickFolder: async () => null, saveFile: async () => null, openExternal: async () => {}, openInCursor: async () => {} },
      fixturesDir: join(__dirname, '../../fixtures/sample-repos'),
      watch: true,
      emit: (e) => void events.push(e)
    })
    const api = c.api()
    expect((await api.recentWatchEvents()).map((e) => e.kind)[0]).toBe('ready')
    expect(await api.watchNow()).toEqual([])
    await api.testNotification()
    expect(events.at(-1)).toMatchObject({ type: 'watch', badge: 0, events: [{ test: true, repo: expect.any(String) }] })
    const prefs = await api.saveWatchPrefs({ ...(await api.getWatchPrefs()), intervalMin: 15 })
    expect(prefs.intervalMin).toBe(15)
  })
})
