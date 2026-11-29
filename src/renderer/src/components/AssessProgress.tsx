import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AssessLive, AssessLogEntry } from '@shared/domain/assessProgress'
import { t } from '../i18n'
import { api, codeText } from '../lib/api'
import { clearAssessFeed, useAssessFeed } from '../lib/assessLive'
import { duration, thousands } from '../lib/format'
import { Icon } from './ui'

/** After this long without a step the band says the agent is quiet, so a stuck run is visible. */
const QUIET_MS = 30_000

function clockOf(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function activity(f: AssessLive): string {
  const last = f.log[f.log.length - 1]
  if (last?.kind === 'tool' && last.status === 'running') {
    return `${t.progress.doing[last.name] ?? `${t.progress.doing.tool} ${last.name}`}${last.target ? ` ${last.target}` : ''}`
  }
  if (f.answerChars > 0) return t.progress.writing(thousands(f.answerChars))
  if (last?.kind === 'thinking') return t.progress.thinking
  return ''
}

/**
 * The band under the verdict while an assessment runs: phase, a ticking clock, tool calls and
 * tokens, and on demand the feed of what the agent reads and thinks. Also says when a run
 * stopped or failed, until dismissed.
 */
export function AssessProgress({ prKey }: { prKey: string }) {
  const f = useAssessFeed(prKey)
  const [open, setOpen] = useState(false)
  // the run a stop was asked for, so a later run starts with the button enabled again
  const [stopAsked, setStopAsked] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const running = f?.running ?? false

  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [running])

  if (!f || (!f.running && f.outcome === 'done')) return null

  if (!f.running) {
    return (
      <div className="aprog ended">
        <span className={f.outcome === 'error' ? 'bad' : 'quiet'}>
          {f.outcome === 'cancelled' ? t.progress.cancelled : t.progress.failed(codeText(f.error?.replace(/^.+#\d+: /, '') ?? ''))}
        </span>
        <button type="button" className="linkish" onClick={() => clearAssessFeed(prKey)}>
          {t.progress.dismiss}
        </button>
      </div>
    )
  }

  const quietFor = now - f.lastAt
  const stopping = stopAsked === f.startedAt
  const stop = (): void => {
    setStopAsked(f.startedAt)
    void api.cancelAssess(prKey).catch(() => setStopAsked(null))
  }
  return (
    <div className="aprog">
      <div className="aprog-line">
        <b>{t.progress.phase[f.phase]}</b>
        <span className="mono">{clockOf(now - f.startedAt)}</span>
        {f.phase === 'agent' && activity(f) && <span className="now">{activity(f)}</span>}
        <span className="facts">
          {f.rules !== undefined && <span>{t.progress.rules(f.rules, f.outOfScope ?? 0)}</span>}
          {f.toolCalls > 0 && <span>{t.progress.tools(f.toolCalls)}</span>}
          {f.tokens > 0 && <span>{t.progress.tokens(thousands(f.tokens))}</span>}
          {quietFor >= QUIET_MS && <span className="warn">{t.progress.quiet(duration(Math.round(quietFor / 1000)))}</span>}
        </span>
        <span className="acts">
          <button type="button" className="linkish" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? t.progress.hide : t.progress.show}
          </button>
          <button type="button" className="linkish stop" disabled={stopping} onClick={stop}>
            <Icon name="stop" />
            {stopping ? t.progress.stopping : t.progress.stop}
          </button>
        </span>
      </div>
      <div className="working" aria-hidden />
      {open && <Feed log={f.log} />}
    </div>
  )
}

function Feed({ log }: { log: AssessLogEntry[] }) {
  const ref = useRef<HTMLOListElement>(null)
  const pinned = useRef(true)
  // follow the newest line unless the user scrolled up to read
  useLayoutEffect(() => {
    const el = ref.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [log])
  if (!log.length) return <p className="aprog-empty">{t.progress.empty}</p>
  return (
    <ol
      className="afeed"
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
    >
      {log.map((e, i) =>
        e.kind === 'thinking' ? (
          <li key={i} className="th">
            {e.text.trim()}
          </li>
        ) : (
          <li key={e.id} className={`tl ${e.status}`}>
            <span className="mono n">{e.name}</span>
            <span className="mono tg">{e.target ?? ''}</span>
            <span className="st">{t.progress.status[e.status]}</span>
          </li>
        )
      )}
    </ol>
  )
}
