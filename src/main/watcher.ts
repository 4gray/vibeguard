import type { PrRow } from '@shared/ipc'
import type { PrState } from '@shared/types'
import { diffSnaps, readyCount, snapOf, type WatchEvent, type WatchPrefs, type WatchRole, type WatchSnap } from '@shared/domain/watch'
import type { Store } from './store/types'

/** events kept for the Notifications screen */
const KEEP = 50

export interface WatcherDeps {
  store: Store
  /** open PRs in a role, fresh from Bitbucket (no list cache) */
  list(role: WatchRole): Promise<PrRow[]>
  /** the state of a PR that left the open list; null when it cannot be read */
  stateOf(prKey: string): Promise<PrState | null>
  prefs(): WatchPrefs
  /** events the user wants to hear about, and the badge count after each look */
  emit(events: WatchEvent[], ready: number): void
  now?(): number
}

const K = { snap: 'watch.snap', events: 'watch.events' }

/**
 * Looks at my open PRs and the ones waiting for my review every few minutes, while the app runs,
 * and tells what changed since the last look. Real mode only: demo data never changes.
 */
export class Watcher {
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<WatchEvent[]> | null = null
  private lastReady = -1
  private readonly now: () => number

  constructor(private readonly d: WatcherDeps) {
    this.now = d.now ?? Date.now
  }

  /** (Re)starts the timer from the prefs; off when the watcher is off. */
  schedule(): void {
    this.stop()
    const p = this.d.prefs()
    if (!p.enabled) return
    this.timer = setInterval(() => void this.tick().catch(() => undefined), p.intervalMin * 60_000)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** One look; a second call while one runs joins it. */
  tick(): Promise<WatchEvent[]> {
    this.running ??= this.look().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async look(): Promise<WatchEvent[]> {
    const [mine, review] = await Promise.all([this.d.list('author'), this.d.list('reviewer')])
    const next: WatchSnap[] = [...mine.map((r) => snapOf(r, 'author')), ...review.filter((r) => !mine.some((m) => m.key === r.key)).map((r) => snapOf(r, 'reviewer'))]
    const prevList = this.d.store.getJson<WatchSnap[]>(K.snap) ?? []
    const prev = new Map(prevList.map((s) => [s.key, s]))
    const open = new Set(next.map((s) => s.key))
    const closed = new Map<string, PrState>()
    for (const p of prevList) {
      if (open.has(p.key) || p.role !== 'author') continue
      const state = await this.d.stateOf(p.key).catch(() => null)
      if (state) closed.set(p.key, state)
    }
    const at = new Date(this.now()).toISOString()
    const events = diffSnaps(prev, next, at, closed)
    this.d.store.setJson(K.snap, next)
    const prefs = this.d.prefs()
    const wanted = events.filter((e) => prefs.kinds[e.kind])
    if (wanted.length) this.remember(wanted)
    const ready = readyCount(next)
    if (wanted.length || ready !== this.lastReady) this.d.emit(wanted, ready)
    this.lastReady = ready
    return wanted
  }

  /** "Send a test notification": one made-up event about my newest PR, not kept. */
  async test(): Promise<WatchEvent> {
    const [row] = await this.d.list('author')
    const e: WatchEvent = {
      id: `test|${this.now()}`,
      kind: 'ready',
      prKey: row?.key ?? '',
      repo: row?.repo ?? 'repo',
      prId: row?.id ?? 0,
      title: row?.title ?? '',
      at: new Date(this.now()).toISOString(),
      test: true
    }
    this.d.emit([e], readyCount((this.d.store.getJson<WatchSnap[]>(K.snap) ?? [])))
    return e
  }

  recent(): WatchEvent[] {
    return this.d.store.getJson<WatchEvent[]>(K.events) ?? []
  }

  private remember(events: WatchEvent[]): void {
    this.d.store.setJson(K.events, [...events.slice().reverse(), ...this.recent()].slice(0, KEEP))
  }
}
