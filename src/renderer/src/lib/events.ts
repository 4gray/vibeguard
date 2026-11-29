import { useEffect, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { VibeEvent } from '@shared/types'

/** Live state pushed from main: streamed chat text, the auto-assess queue, the login URL. */
interface LiveState {
  chat: Record<string, string>
  autoAssess: { running: boolean; queued: number }
  loginUrl: string | null
}

let state: LiveState = { chat: {}, autoAssess: { running: false, queued: 0 }, loginUrl: null }
const listeners = new Set<() => void>()

function set(next: Partial<LiveState>): void {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useLive<T>(pick: (s: LiveState) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state))
}

export function clearChatStream(prKey: string): void {
  if (!(prKey in state.chat)) return
  const chat = { ...state.chat }
  delete chat[prKey]
  set({ chat })
}

export function clearLoginUrl(): void {
  set({ loginUrl: null })
}

/** Mount once at the root: turns main-process events into live state and query refreshes. */
export function useVibeEvents(): void {
  const qc = useQueryClient()
  useEffect(
    () =>
      window.vibeEvents.on((e: VibeEvent) => {
        switch (e.type) {
          case 'chat-delta':
            set({ chat: { ...state.chat, [e.prKey]: (state.chat[e.prKey] ?? '') + e.text } })
            break
          case 'assessed':
            void qc.invalidateQueries({ queryKey: ['prs'] })
            for (const k of e.prKeys) void qc.invalidateQueries({ queryKey: ['pr', k] })
            void qc.invalidateQueries({ queryKey: ['followups'] })
            break
          case 'auto-assess':
            set({ autoAssess: { running: e.running, queued: e.queued } })
            break
          case 'login-url':
            set({ loginUrl: e.url })
            break
        }
      }),
    [qc]
  )
}
