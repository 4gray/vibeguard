import { useSyncExternalStore } from 'react'
import { go, parseRoute } from './route'

/**
 * A thread of the PR chat to open: a line note in the diff or the log links to the follow-ups
 * that went on in the chat. The PR screen's chat panel takes it, opens the thread and clears it.
 */
let target: { prKey: string; id: string; at: number } | null = null
const subs = new Set<() => void>()

export function showChatThread(prKey: string, id: string): void {
  target = { prKey, id, at: Date.now() }
  subs.forEach((f) => f())
  const r = parseRoute(window.location.hash)
  if (r.screen !== 'pr' || r.key !== prKey) go({ screen: 'pr', key: prKey })
}

export function takeChatThread(): void {
  target = null
}

export function useChatThreadTarget(prKey: string): { id: string; at: number } | null {
  const t = useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => target
  )
  return t && t.prKey === prKey ? t : null
}

/** The PR a route belongs to, for screens that show line notes. */
export function routePrKey(): string | null {
  const r = parseRoute(window.location.hash)
  return r.screen === 'pr' || r.screen === 'change' || r.screen === 'log' ? r.key : null
}
