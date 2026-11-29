import { useSyncExternalStore } from 'react'
import type { AssessStep } from '@shared/types'
import { reduceAssess, type AssessLive } from '@shared/domain/assessProgress'

/** Live assessment feeds by PR key, kept apart from chat streaming so neither re-renders the other. */
let feeds: Record<string, AssessLive> = {}
const listeners = new Set<() => void>()

function notify(): void {
  for (const l of listeners) l()
}

export function pushAssessStep(prKey: string, step: AssessStep, at: number): void {
  feeds = { ...feeds, [prKey]: reduceAssess(feeds[prKey], step, at) }
  notify()
}

/** Assessments main says are running that this window has no feed for (e.g. after a reload). */
export function markRunning(keys: string[], at: number): void {
  let changed = false
  for (const k of keys) {
    if (feeds[k]?.running) continue
    feeds = { ...feeds, [k]: reduceAssess(undefined, { kind: 'phase', phase: 'agent' }, at) }
    changed = true
  }
  if (changed) notify()
}

export function clearAssessFeed(prKey: string): void {
  if (!(prKey in feeds)) return
  const next = { ...feeds }
  delete next[prKey]
  feeds = next
  notify()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useAssessFeed(prKey: string): AssessLive | undefined {
  return useSyncExternalStore(subscribe, () => feeds[prKey])
}
