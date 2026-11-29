import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { AssessNotice } from '@shared/types'
import type { WatchEvent } from '@shared/domain/watch'
import { toneClass, watchTitle, watchTone } from '../lib/watchText'
import { t } from '../i18n'
import { api, codeText } from '../lib/api'
import { go, parseRoute } from '../lib/route'
import { ago } from '../lib/format'
import { Icon } from './ui'

// ---------- toasts: finished assessments while the app is in front ----------

type Toast = { kind: 'assess'; n: AssessNotice; id: string } | { kind: 'watch'; e: WatchEvent; id: string }

let toasts: Toast[] = []
const listeners = new Set<() => void>()
const emit = (): void => {
  for (const l of listeners) l()
}

const TOAST_MS = 9_000

function push(t: Toast): void {
  toasts = [t, ...toasts.filter((x) => x.id !== t.id)].slice(0, 3)
  emit()
  setTimeout(() => dismiss(t), TOAST_MS)
}

/** Called for every finished assessment; the PR on screen gets no toast, it updates in place. */
export function toastAssessment(n: AssessNotice): void {
  const r = parseRoute(window.location.hash)
  if (r.screen === 'pr' && r.key === n.prKey) {
    void api.markAssessmentsSeen(n.prKey).catch(() => {})
    return
  }
  push({ kind: 'assess', n, id: `a:${n.prKey}` })
}

/** What the background watcher noticed, while the app is in front (in the background the system shows it). */
export function toastWatch(e: WatchEvent): void {
  if (!document.hasFocus() && !e.test) return
  push({ kind: 'watch', e, id: `w:${e.id}` })
}

function dismiss(t: Toast): void {
  const next = toasts.filter((x) => x !== t)
  if (next.length === toasts.length) return
  toasts = next
  emit()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

function outcomeText(n: AssessNotice): string {
  if (n.outcome === 'error') return t.notices.failed(codeText(n.error?.replace(/^.+#\d+: /, '') ?? ''))
  return t.notices.found(n.fail, n.warn)
}

function open(n: AssessNotice): void {
  go({ screen: 'pr', key: n.prKey })
}

export function AssessToasts() {
  const list = useSyncExternalStore(subscribe, () => toasts)
  if (!list.length) return null
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((x) => (
        <div key={x.id} className={`toast ${x.kind === 'assess' ? x.n.outcome : `watch ${watchTone(x.e.kind)}`}`}>
          <button
            type="button"
            className="toast-main"
            onClick={() => {
              dismiss(x)
              const key = x.kind === 'assess' ? x.n.prKey : x.e.prKey
              if (key) go({ screen: 'pr', key })
            }}
          >
            {x.kind === 'assess' ? (
              <>
                <span className="k">{x.n.outcome === 'error' ? t.notices.failedTitle : t.notices.readyTitle}</span>
                <b>
                  <span className="mono">{x.n.repo} #{x.n.id}</span> {x.n.title}
                </b>
                <span className={x.n.outcome === 'error' || x.n.fail ? 'bad' : x.n.warn ? 'warn' : 'quiet'}>{outcomeText(x.n)}</span>
              </>
            ) : (
              <>
                <span className={`k ${toneClass(x.e.kind)}`}>{watchTitle(x.e)}</span>
                <b>
                  <span className="mono">{x.e.repo} #{x.e.prId}</span> {x.e.title}
                </b>
              </>
            )}
          </button>
          <button type="button" className="toast-x" aria-label={t.notices.dismiss} onClick={() => dismiss(x)}>
            <Icon name="cross" />
          </button>
        </div>
      ))}
    </div>
  )
}

// ---------- the title-bar list of recent assessments ----------

export function useRecentAssessments() {
  return useQuery({ queryKey: ['recent-assessments'], queryFn: () => api.recentAssessments() })
}

/** "Assessments" in the title bar: unread count, and the last finished assessments on click. */
export function AssessInbox() {
  const qc = useQueryClient()
  const list = useRecentAssessments().data ?? []
  const [shown, setShown] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const unseen = list.filter((n) => !n.seen).length

  useEffect(() => {
    if (!shown) return
    const close = (e: MouseEvent | KeyboardEvent): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setShown(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [shown])

  const seen = (key?: string): void => {
    void api.markAssessmentsSeen(key).then((l) => qc.setQueryData(['recent-assessments'], l))
  }

  return (
    <div className="anotes" ref={box}>
      <button type="button" className={`anotes-btn${unseen ? ' has' : ''}`} aria-expanded={shown} onClick={() => setShown(!shown)}>
        <Icon name="bell" />
        {t.notices.title}
        {unseen > 0 && <span className="n">{unseen}</span>}
      </button>
      {shown && (
        <div className="anotes-pop">
          <div className="anotes-h">
            <b>{t.notices.recent}</b>
            {unseen > 0 && (
              <button type="button" className="linkish" onClick={() => seen()}>
                {t.notices.markRead}
              </button>
            )}
          </div>
          {!list.length ? (
            <p className="placeholder">{t.notices.empty}</p>
          ) : (
            <ul>
              {list.map((n) => (
                <li key={n.prKey}>
                  <button
                    type="button"
                    className={n.seen ? '' : 'unseen'}
                    onClick={() => {
                      setShown(false)
                      seen(n.prKey)
                      open(n)
                    }}
                  >
                    <span className="row1">
                      <span className="mono">
                        {n.repo} #{n.id}
                      </span>
                      <span className="quiet">{ago(n.at)}</span>
                    </span>
                    <span className="ttl">{n.title}</span>
                    <span className={n.outcome === 'error' || n.fail ? 'bad' : n.warn ? 'warn' : 'quiet'}>{outcomeText(n)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
