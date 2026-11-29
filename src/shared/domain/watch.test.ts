import { describe, expect, it } from 'vitest'
import { diffSnaps, normalizeWatchPrefs, readyCount, type WatchSnap } from './watch'

const snap = (over: Partial<WatchSnap> = {}): WatchSnap => ({
  key: 'acme/pay#1',
  repo: 'pay',
  id: 1,
  title: 'T',
  role: 'author',
  ready: false,
  pipeline: 'running',
  approved: 0,
  required: 2,
  changesRequested: false,
  bugbotHigh: 0,
  bugbot: 0,
  comments: 0,
  ...over
})
const AT = '2026-11-29T12:00:00.000Z'
const kinds = (prev: WatchSnap[], next: WatchSnap[], closed = new Map()) => diffSnaps(new Map(prev.map((s) => [s.key, s])), next, AT, closed).map((e) => e.kind)

describe('diffSnaps', () => {
  it('is quiet on the first look', () => {
    expect(kinds([], [snap({ ready: true }), snap({ key: 'r#2', role: 'reviewer' })])).toEqual([])
  })

  it('reports what changed on my PR, ready last', () => {
    const before = snap()
    const after = snap({ ready: true, pipeline: 'passed', approved: 2, comments: 3, bugbot: 1, bugbotHigh: 1 })
    expect(kinds([before], [after])).toEqual(['approved', 'bugbot-high', 'comments', 'ready'])
    const [approved, , comments] = diffSnaps(new Map([[before.key, before]]), [after], AT)
    expect(approved).toMatchObject({ n: 2, of: 2, prKey: 'acme/pay#1', at: AT })
    // three new comments, one of them Bugbot's
    expect(comments).toMatchObject({ n: 2 })
  })

  it('tells a failing build with its step, and when it passes again', () => {
    expect(diffSnaps(new Map([['acme/pay#1', snap()]]), [snap({ pipeline: 'failed', failedStep: 'Tests' })], AT)[0]).toMatchObject({ kind: 'pipeline-failed', step: 'Tests' })
    expect(kinds([snap({ pipeline: 'failed' })], [snap({ pipeline: 'passed' })])).toEqual(['pipeline-fixed'])
    expect(kinds([snap({ pipeline: 'failed' })], [snap({ pipeline: 'failed' })])).toEqual([])
  })

  it('tells changes requested once', () => {
    expect(kinds([snap()], [snap({ changesRequested: true })])).toEqual(['changes-requested'])
    expect(kinds([snap({ changesRequested: true })], [snap({ changesRequested: true })])).toEqual([])
  })

  it('tells a new review request after the first look, and nothing else about reviewed PRs', () => {
    const mine = snap()
    expect(kinds([mine], [mine, snap({ key: 'r#2', role: 'reviewer' })])).toEqual(['review-requested'])
    const r = snap({ key: 'r#2', role: 'reviewer' })
    expect(kinds([mine, r], [mine, { ...r, pipeline: 'failed', ready: true }])).toEqual([])
  })

  it('tells merged and declined from the state of PRs that left the list', () => {
    const a = snap({ key: 'a#1' })
    const b = snap({ key: 'b#2' })
    const c = snap({ key: 'c#3' })
    expect(kinds([a, b, c], [], new Map([['a#1', 'MERGED'], ['b#2', 'DECLINED']]))).toEqual(['merged', 'declined'])
  })
})

describe('watch prefs', () => {
  it('fills missing kinds and drops an unknown interval', () => {
    const p = normalizeWatchPrefs({ intervalMin: 7, kinds: { comments: false } as never })
    expect(p.intervalMin).toBe(3)
    expect(p.kinds.comments).toBe(false)
    expect(p.kinds.ready).toBe(true)
    expect(p.enabled).toBe(true)
  })

  it('counts my ready PRs for the Dock', () => {
    expect(readyCount([snap({ ready: true }), snap({ ready: true, role: 'reviewer' }), snap()])).toBe(1)
  })
})
