import type { PrRow } from '../ipc'
import type { PrState } from '../types'

/**
 * The background watcher: what it remembers of each open PR between two looks, and the
 * events a change between them makes. Pure, so the rules are tested without timers or Bitbucket.
 */

export type WatchKind =
  | 'ready'
  | 'pipeline-failed'
  | 'pipeline-fixed'
  | 'changes-requested'
  | 'approved'
  | 'comments'
  | 'bugbot-high'
  | 'review-requested'
  | 'merged'
  | 'declined'

export const WATCH_KINDS: readonly WatchKind[] = [
  'ready',
  'pipeline-failed',
  'pipeline-fixed',
  'changes-requested',
  'approved',
  'comments',
  'bugbot-high',
  'review-requested',
  'merged',
  'declined'
]

export type WatchRole = 'author' | 'reviewer'

export interface WatchSnap {
  key: string
  repo: string
  id: number
  title: string
  role: WatchRole
  ready: boolean
  pipeline: PrRow['pipeline']['status']
  failedStep?: string
  approved: number
  required: number
  changesRequested: boolean
  /** critical and high Bugbot notes */
  bugbotHigh: number
  /** all Bugbot notes */
  bugbot: number
  comments: number
}

export interface WatchEvent {
  id: string
  kind: WatchKind
  prKey: string
  repo: string
  prId: number
  title: string
  at: string
  /** comments, Bugbot notes or approvals, depending on the kind */
  n?: number
  of?: number
  step?: string
  /** a "Send a test notification" event; nothing changed */
  test?: boolean
}

export interface WatchPrefs {
  enabled: boolean
  /** minutes between looks */
  intervalMin: number
  kinds: Record<WatchKind, boolean>
  /** the Dock shows how many of my PRs are ready to merge */
  badge: boolean
}

export const WATCH_INTERVALS = [1, 3, 5, 15] as const

export const DEFAULT_WATCH_PREFS: WatchPrefs = {
  enabled: true,
  intervalMin: 3,
  kinds: Object.fromEntries(WATCH_KINDS.map((k) => [k, true])) as Record<WatchKind, boolean>,
  badge: true
}

/** Fills what an older or partial stored value lacks. */
export function normalizeWatchPrefs(v: Partial<WatchPrefs> | null | undefined): WatchPrefs {
  const kinds = { ...DEFAULT_WATCH_PREFS.kinds, ...(v?.kinds ?? {}) }
  const interval = Number(v?.intervalMin)
  return {
    enabled: v?.enabled ?? DEFAULT_WATCH_PREFS.enabled,
    intervalMin: (WATCH_INTERVALS as readonly number[]).includes(interval) ? interval : DEFAULT_WATCH_PREFS.intervalMin,
    kinds,
    badge: v?.badge ?? DEFAULT_WATCH_PREFS.badge
  }
}

export function snapOf(row: PrRow, role: WatchRole): WatchSnap {
  const b = row.bugbot
  return {
    key: row.key,
    repo: row.repo,
    id: row.id,
    title: row.title,
    role,
    ready: row.readiness.ready,
    pipeline: row.pipeline.status,
    ...(row.pipeline.failedStep ? { failedStep: row.pipeline.failedStep } : {}),
    approved: row.review.approved,
    required: row.review.required,
    changesRequested: row.review.changesRequested,
    bugbotHigh: (b.critical ?? 0) + (b.high ?? 0),
    bugbot: Object.values(b).reduce((n, x) => n + (x ?? 0), 0),
    comments: row.comments
  }
}

type Draft = Omit<WatchEvent, 'id' | 'at' | 'prKey' | 'repo' | 'prId' | 'title'>

/**
 * Events between two looks. A PR seen for the first time makes no event (except a new review
 * request), so the first look after start is quiet. A PR that left the open list is reported by
 * `closed` with the state Bitbucket gives it now.
 */
export function diffSnaps(
  prev: ReadonlyMap<string, WatchSnap>,
  next: readonly WatchSnap[],
  at: string,
  closed: ReadonlyMap<string, PrState> = new Map()
): WatchEvent[] {
  const out: WatchEvent[] = []
  const push = (s: Pick<WatchSnap, 'key' | 'repo' | 'id' | 'title'>, d: Draft) =>
    out.push({ id: `${s.key}|${d.kind}|${at}`, prKey: s.key, repo: s.repo, prId: s.id, title: s.title, at, ...d })

  const firstLook = prev.size === 0
  for (const s of next) {
    const p = prev.get(s.key)
    if (!p) {
      if (s.role === 'reviewer' && !firstLook) push(s, { kind: 'review-requested' })
      continue
    }
    if (s.role !== 'author') continue
    if (s.pipeline === 'failed' && p.pipeline !== 'failed') push(s, { kind: 'pipeline-failed', ...(s.failedStep ? { step: s.failedStep } : {}) })
    if (s.pipeline === 'passed' && p.pipeline === 'failed') push(s, { kind: 'pipeline-fixed' })
    if (s.changesRequested && !p.changesRequested) push(s, { kind: 'changes-requested' })
    if (s.approved > p.approved) push(s, { kind: 'approved', n: s.approved, of: s.required })
    if (s.bugbotHigh > p.bugbotHigh) push(s, { kind: 'bugbot-high', n: s.bugbotHigh - p.bugbotHigh })
    // people's comments: the new ones that are not Bugbot notes
    const people = s.comments - p.comments - Math.max(0, s.bugbot - p.bugbot)
    if (people > 0) push(s, { kind: 'comments', n: people })
    // last, so "ready" reads as the result of the changes above
    if (s.ready && !p.ready) push(s, { kind: 'ready' })
  }
  const open = new Set(next.map((s) => s.key))
  for (const p of prev.values()) {
    if (open.has(p.key) || p.role !== 'author') continue
    const state = closed.get(p.key)
    if (state === 'MERGED') push(p, { kind: 'merged' })
    else if (state === 'DECLINED') push(p, { kind: 'declined' })
  }
  return out
}

/** The Dock badge: my open PRs that are ready to merge. */
export function readyCount(snaps: readonly WatchSnap[]): number {
  return snaps.filter((s) => s.role === 'author' && s.ready).length
}
