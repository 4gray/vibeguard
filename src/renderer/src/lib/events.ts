import { useEffect, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { SelfCheckResult, VibeEvent } from '@shared/types'
import { markRunning, pushAssessStep } from './assessLive'
import { go } from './route'
import { toastAssessment, toastWatch } from '../components/AssessNotices'

/** Live state pushed from main: streamed chat text, the auto-assess queue, the login URL. */
interface LiveState {
  chat: Record<string, string>
  autoAssess: { running: boolean; queued: number }
  loginUrl: string | null
  /** health scans running now, per repo */
  health: Record<string, { read: number; files: number; tokens: number; target?: string }>
  /** rows of the self-check run in progress; null when none runs */
  selfCheck: SelfCheckResult[] | null
}

let state: LiveState = { chat: {}, autoAssess: { running: false, queued: 0 }, loginUrl: null, health: {}, selfCheck: null }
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

/** the screen starts a run: rows arrive as events */
export function startSelfCheck(): void {
  set({ selfCheck: [] })
}

export function clearLoginUrl(): void {
  set({ loginUrl: null })
}

/** Mount once at the root: turns main-process events into live state and query refreshes. */
export function useVibeEvents(): void {
  const qc = useQueryClient()
  useEffect(() => {
    // an assessment may already run (auto-assess, or the window reloaded): show it as running
    void window.vibe
      .assessing()
      .then((keys) => markRunning(keys, Date.now()))
      .catch(() => {})
  }, [])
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
            void qc.invalidateQueries({ queryKey: ['memories'] })
            break
          case 'learned':
            void qc.invalidateQueries({ queryKey: ['memories'] })
            break
          case 'auto-assess':
            set({ autoAssess: { running: e.running, queued: e.queued } })
            break
          case 'login-url':
            set({ loginUrl: e.url })
            break
          case 'health-progress': {
            const health = { ...state.health }
            if (e.done) {
              delete health[e.repoId]
              void qc.invalidateQueries({ queryKey: ['health', e.repoId] })
              void qc.invalidateQueries({ queryKey: ['followups'] })
            } else health[e.repoId] = { read: e.read, files: e.files, tokens: e.tokens, ...(e.target ? { target: e.target } : {}) }
            set({ health })
            break
          }
          case 'assess-progress':
            pushAssessStep(e.prKey, e.step, e.at)
            break
          case 'assess-finished':
            toastAssessment(e.notice)
            void qc.invalidateQueries({ queryKey: ['recent-assessments'] })
            break
          case 'watch':
            for (const w of e.events.slice(0, 3)) toastWatch(w)
            if (e.events.some((w) => !w.test)) {
              void qc.invalidateQueries({ queryKey: ['watch-events'] })
              void qc.invalidateQueries({ queryKey: ['prs'] })
            }
            break
          case 'self-check':
            if (e.done) {
              set({ selfCheck: null })
              void qc.invalidateQueries({ queryKey: ['self-check'] })
            } else if (e.result) set({ selfCheck: [...(state.selfCheck ?? []), e.result] })
            break
          case 'requirements-changed':
            void qc.invalidateQueries({ queryKey: ['requirement-imports'] })
            void qc.invalidateQueries({ queryKey: ['followups'] })
            break
          case 'open-requirement-route':
            window.location.hash = e.route
            break
          case 'open-pr':
            go({ screen: 'pr', key: e.prKey })
            break
        }
      }),
    [qc]
  )
}
