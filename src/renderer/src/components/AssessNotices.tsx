import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { AssessNotice } from '@shared/types'
import { t } from '../i18n'
import { api, codeText } from '../lib/api'
import { go, parseRoute } from '../lib/route'
import { ago } from '../lib/format'
import { Icon } from './ui'

// ---------- toasts: finished assessments while the app is in front ----------

let toasts: AssessNotice[] = []
const listeners = new Set<() => void>()
const emit = (): void => {
  for (const l of listeners) l()
}

const TOAST_MS = 9_000

/** Called for every finished assessment; the PR on screen gets no toast, it updates in place. */
export function toastAssessment(n: AssessNotice): void {
  const r = parseRoute(window.location.hash)
  if (r.screen === 'pr' && r.key === n.prKey) {
    void api.markAssessmentsSeen(n.prKey).catch(() => {})
    return
  }
  toasts = [n, ...toasts.filter((x) => x.prKey !== n.prKey)].slice(0, 3)
  emit()
  setTimeout(() => dismiss(n), TOAST_MS)
}

function dismiss(n: AssessNotice): void {
  const next = toasts.filter((x) => x !== n)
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
      {list.map((n) => (
        <div key={`${n.prKey}@${n.at}`} className={`toast ${n.outcome}`}>
          <button
            type="button"
            className="toast-main"
            onClick={() => {
              dismiss(n)
              open(n)
            }}
          >
            <span className="k">{n.outcome === 'error' ? t.notices.failedTitle : t.notices.readyTitle}</span>
            <b>
              <span className="mono">{n.repo} #{n.id}</span> {n.title}
            </b>
            <span className={n.outcome === 'error' || n.fail ? 'bad' : n.warn ? 'warn' : 'quiet'}>{outcomeText(n)}</span>
          </button>
          <button type="button" className="toast-x" aria-label={t.notices.dismiss} onClick={() => dismiss(n)}>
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
