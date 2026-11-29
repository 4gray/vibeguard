import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { PipelineStep, StepLog } from '@shared/types'
import { errorStops, markSegs, parseLog, searchLog, type LogLine, type Match } from '@shared/domain/log'
import { stepUrl } from '@shared/domain/pipeline'
import { t } from '../i18n'
import { api, errorText, usePr } from '../lib/api'
import { clock, dur } from '../lib/format'
import { go, href, type Route } from '../lib/route'
import { Crumb, TitleBar } from '../components/TitleBar'
import { Icon } from '../components/ui'
import { buildTimeNote, PipelineSteps } from '../components/Pipeline'

/** px; one fixed height per line keeps the list virtual and the scroll position exact */
const LH = 19
const OVERSCAN = 30
const SEARCH_CAP = 5000

/** Switch steps without stacking history: Back still returns to the PR. */
function replaceRoute(r: Route): void {
  window.history.replaceState(null, '', href(r))
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

const typing = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
}

export function LogScreen({ prKey, pipelineId, stepId }: { prKey: string; pipelineId: string; stepId: string }) {
  const pr = usePr(prKey).data
  const pipeline = pr?.pipeline?.id === pipelineId ? pr.pipeline : null
  const q = useQuery({
    queryKey: ['step-log', prKey, pipelineId, stepId],
    queryFn: () => api.getStepLog(prKey, pipelineId, stepId),
    // a running step's log grows; poll until it settles
    refetchInterval: (query) => (query.state.data?.steps.find((s) => s.id === stepId)?.status === 'running' ? 5000 : false),
    placeholderData: (prev) => (prev ? { ...prev, text: '', missing: false } : prev)
  })
  const steps: PipelineStep[] = q.data?.steps.length ? q.data.steps : (pipeline?.steps ?? [])
  const step = steps.find((s) => s.id === stepId)

  const open = (s: PipelineStep) => replaceRoute({ screen: 'log', key: prKey, pipelineId, stepId: s.id })
  const back = useCallback(() => go({ screen: 'pr', key: prKey }), [prKey])
  const web = pipeline?.url ? stepUrl(pipeline.url, stepId) : null
  const note = pipeline ? buildTimeNote(pipeline, steps) : null

  return (
    <div className="screen tree-rail logscreen">
      <TitleBar
        center={
          <Crumb
            parts={[
              { label: pr?.pr.repo ?? '', onClick: () => pr && go({ screen: 'list', filter: { kind: 'repo', repoId: pr.row.repoId } }) },
              { label: `#${pr?.pr.id ?? ''}`, onClick: back },
              { label: pipeline ? t.log.crumb(pipeline.buildNumber) : '', bold: true }
            ]}
          />
        }
      />
      <nav className="rail">
        <button type="button" className="item to-top" onClick={back}>
          <span>
            ← <b>#{pr?.pr.id}</b> {pr?.pr.title}
          </span>
        </button>
        <h6 className="steps-h">
          <span>{t.log.steps}</span>
          {pipeline?.durationSec ? <span title={t.detail.wallClock}>{dur(pipeline.durationSec)}</span> : null}
        </h6>
        <div className="scroll">{pipeline && <PipelineSteps pipeline={pipeline} steps={steps} current={stepId} onOpen={open} />}</div>
        {pipeline && (
          <div className="meter">
            {note && (
              <>
                {note}
                <br />
              </>
            )}
            {pipeline.url && (
              <button type="button" className="linkish" onClick={() => void api.openExternal(pipeline.url as string)}>
                {t.detail.openBuild}
              </button>
            )}
          </div>
        )}
      </nav>
      <main className="main">
        <Viewer
          key={stepId}
          step={step}
          data={q.data}
          loading={q.isLoading || (q.isPlaceholderData && !q.data?.text)}
          error={q.error}
          web={web}
          parallel={!!step && isParallel(steps, step)}
          onBack={back}
        />
      </main>
    </div>
  )
}

/** Another step overlapped this one. */
function isParallel(steps: PipelineStep[], step: PipelineStep): boolean {
  if (!step.startedOn) return false
  const a = Date.parse(step.startedOn)
  const b = step.completedOn ? Date.parse(step.completedOn) : Date.now()
  return steps.some((s) => {
    if (s === step || !s.startedOn) return false
    const x = Date.parse(s.startedOn)
    const y = s.completedOn ? Date.parse(s.completedOn) : Date.now()
    return Math.min(b, y) - Math.max(a, x) > 1000
  })
}

function Viewer({
  step,
  data,
  loading,
  error,
  web,
  parallel,
  onBack
}: {
  step: PipelineStep | undefined
  data: StepLog | undefined
  loading: boolean
  error: unknown
  web: string | null
  parallel: boolean
  onBack: () => void
}) {
  const text = data?.text ?? ''
  const lines = useMemo(() => parseLog(text), [text])
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.map((l) => l.plain).join('\n'))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // clipboard refused: the button stays as it was
    }
  }
  const status = step ? statusLine(step, parallel) : ''

  return (
    <div className="logview">
      <header className="loghead">
        <div className="t">
          <h1 className={step?.status === 'failed' ? 'failed' : undefined}>{step?.name ?? '…'}</h1>
          <p>
            <span className={step?.status === 'failed' ? 'bad' : ''}>{status}</span>
            {lines.length > 0 && <span className="quiet"> · {t.log.lines(lines.length)}</span>}
          </p>
        </div>
        <div className="acts">
          {web && (
            <button type="button" className="btn ghost" title={t.detail.openBuild} onClick={() => void api.openExternal(web)}>
              {t.log.openInBitbucket}
              <Icon name="ext" />
            </button>
          )}
          <button type="button" className="btn" disabled={!lines.length} onClick={() => void copy()}>
            {copied ? t.log.copied : t.log.copy}
          </button>
        </div>
      </header>
      {data?.truncated && <div className="lognote">{t.log.truncated}</div>}
      {!!error && <div className="errline">{errorText(error)}</div>}
      {lines.length ? (
        <Reader lines={lines} failed={step?.status === 'failed'} running={step?.status === 'running'} onBack={onBack} />
      ) : (
        <div className="logscroll">
          <p className="logempty">{loading ? t.log.loading : error ? '' : emptyText(step, data)}</p>
        </div>
      )}
    </div>
  )
}

type Nav = { kind: 'match' | 'error' | 'none'; n: number }

/** Toolbar and the virtual list. Mounted once there are lines, so first-look state comes from initializers. */
function Reader({ lines, failed, running, onBack }: { lines: LogLine[]; failed: boolean; running: boolean; onBack: () => void }) {
  const stops = useMemo(() => errorStops(lines), [lines])
  const longest = useMemo(() => lines.reduce((m, l) => Math.max(m, l.plain.length), 0), [lines])

  const [query, setQuery] = useState('')
  const deferred = useDeferredValue(query)
  const matches = useMemo(() => searchLog(lines, deferred, SEARCH_CAP), [lines, deferred])
  // the chosen match belongs to the query it was chosen for; a new query starts at its first match
  const [hitFor, setHitFor] = useState({ q: '', i: 0 })
  const hit = hitFor.q === deferred ? Math.min(hitFor.i, Math.max(0, matches.length - 1)) : 0
  // a failed step opens on its first error
  const [err, setErr] = useState(() => (failed && stops.length ? 0 : -1))
  // what the reader last jumped to; n counts jumps so the same target can be jumped to again
  const [nav, setNav] = useState<Nav>(() => (failed && stops.length ? { kind: 'error', n: 1 } : { kind: 'none', n: 0 }))
  const [follow, setFollow] = useState(true)

  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [view, setView] = useState({ top: 0, height: 600 })

  const focus = nav.kind === 'match' ? (matches[hit]?.line ?? null) : nav.kind === 'error' && err >= 0 ? (stops[err] ?? null) : null

  // scroll to the jump target; keyed on the jump, so a growing log does not pull the reader away
  const navKey = nav.kind === 'match' ? `m|${deferred}|${hit}|${nav.n}` : nav.kind === 'error' ? `e|${err}|${nav.n}` : 'none'
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || focus == null) return
    el.scrollTo({ top: Math.max(0, focus * LH - el.clientHeight / 2 + LH), behavior: nav.kind === 'error' && nav.n > 1 ? 'smooth' : 'auto' })
    // focus is read for the target only; the key decides when to move
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navKey])

  // a running step opens at its end and keeps it in view while following
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && running && follow && nav.kind === 'none') el.scrollTop = el.scrollHeight
  }, [lines, running, follow, nav.kind])

  // the viewport, for the virtual list
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setView({ top: el.scrollTop, height: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const stepMatch = (dir: 1 | -1) => {
    if (!matches.length) return
    setHitFor({ q: deferred, i: (hit + dir + matches.length) % matches.length })
    setNav((v) => ({ kind: 'match', n: v.n + 1 }))
    setFollow(false)
  }
  const stepError = useCallback(
    (dir: 1 | -1) => {
      if (!stops.length) return
      // from where the reader is now, unless they are on an error already
      const el = scroller.current
      const mid = el ? Math.floor((el.scrollTop + el.clientHeight / 2) / LH) : 0
      let next: number
      if (nav.kind === 'error' && err >= 0) next = (err + dir + stops.length) % stops.length
      else if (dir === 1) {
        next = stops.findIndex((x) => x > mid)
        if (next < 0) next = 0
      } else {
        const before = stops.filter((x) => x < mid).length
        next = before > 0 ? before - 1 : stops.length - 1
      }
      setErr(next)
      setNav((v) => ({ kind: 'error', n: v.n + 1 }))
      setFollow(false)
    },
    [stops, err, nav.kind]
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
        return
      }
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'e' || e.key === 'E') {
        e.preventDefault()
        stepError(e.shiftKey ? -1 : 1)
      } else if (e.key === 'Escape') {
        onBack()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [stepError, onBack])

  // matches by line, only for what is on screen
  const first = Math.max(0, Math.floor(view.top / LH) - OVERSCAN)
  const last = Math.min(lines.length, Math.ceil((view.top + view.height) / LH) + OVERSCAN)
  const ranges = useMemo(() => {
    const out = new Map<number, { start: number; end: number; current: boolean }[]>()
    for (let i = lowerBound(matches, first); i < matches.length && (matches[i] as Match).line < last; i++) {
      const m = matches[i] as Match
      const list = out.get(m.line) ?? []
      list.push({ start: m.start, end: m.end, current: i === hit })
      out.set(m.line, list)
    }
    return out
  }, [matches, first, last, hit])
  const capped = matches.length >= SEARCH_CAP

  return (
    <>
      <div className="logbar" role="toolbar">
        <label className="find">
          <Icon name="search" />
          <input
            ref={search}
            value={query}
            placeholder={t.log.find}
            aria-label={t.log.find}
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value)
              setNav((v) => ({ kind: e.target.value ? 'match' : 'none', n: v.n + 1 }))
              if (e.target.value) setFollow(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                stepMatch(e.shiftKey ? -1 : 1)
              } else if (e.key === 'Escape') {
                e.stopPropagation()
                if (query) {
                  setQuery('')
                  setNav((v) => ({ kind: 'none', n: v.n + 1 }))
                } else e.currentTarget.blur()
              }
            }}
          />
          <span className="count" aria-live="polite">
            {deferred ? (matches.length ? t.log.matches(hit + 1, matches.length, capped) : t.log.noMatches) : <kbd>{t.log.findHint}</kbd>}
          </span>
          <button type="button" className="nav" title={t.log.prevMatch} disabled={!matches.length} onClick={() => stepMatch(-1)}>
            <Icon name="chev" className="up" />
          </button>
          <button type="button" className="nav" title={t.log.nextMatch} disabled={!matches.length} onClick={() => stepMatch(1)}>
            <Icon name="chev" />
          </button>
        </label>

        <div className="errs">
          {stops.length ? (
            <>
              <button type="button" className="jump" title={t.log.nextError} onClick={() => stepError(1)}>
                {t.log.errors(stops.length)}
                {err >= 0 && nav.kind === 'error' && (
                  <span className="pos">
                    {err + 1}/{stops.length}
                  </span>
                )}
              </button>
              <button type="button" className="nav" title={t.log.prevError} onClick={() => stepError(-1)}>
                <Icon name="chev" className="up" />
              </button>
              <button type="button" className="nav" title={t.log.nextError} onClick={() => stepError(1)}>
                <Icon name="chev" />
              </button>
            </>
          ) : (
            <span className="quiet">{t.log.noErrors}</span>
          )}
        </div>

        <div className="fill" />
        {running && (
          <label className="follow" title={t.log.followHelp}>
            <input
              type="checkbox"
              checked={follow}
              onChange={(e) => {
                setFollow(e.target.checked)
                if (e.target.checked) setNav((v) => ({ kind: 'none', n: v.n + 1 }))
              }}
            />
            {t.log.follow}
            <span className="quiet">· {t.log.live}</span>
          </label>
        )}
      </div>

      <div
        ref={scroller}
        className="logscroll selectable"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          setView({ top: el.scrollTop, height: el.clientHeight })
          if (running && follow && el.scrollHeight - el.scrollTop - el.clientHeight > LH * 4) setFollow(false)
        }}
      >
        <div className="sizer" style={{ height: lines.length * LH, minWidth: `calc(${longest}ch + 92px)` }}>
          <div className="rows" style={{ transform: `translateY(${first * LH}px)` }}>
            {lines.slice(first, last).map((l, k) => (
              <Row key={l.n} line={l} ranges={ranges.get(first + k)} focus={focus === first + k} />
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

function lowerBound(matches: readonly Match[], line: number): number {
  let lo = 0
  let hi = matches.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((matches[mid] as Match).line < line) lo = mid + 1
    else hi = mid
  }
  return lo
}

const Row = memo(function Row({
  line,
  ranges,
  focus
}: {
  line: LogLine
  ranges: { start: number; end: number; current: boolean }[] | undefined
  focus: boolean
}) {
  const segs = ranges ? markSegs(line.segs, ranges) : line.segs
  return (
    <div className={`ln k-${line.kind}${focus ? ' focus' : ''}`}>
      <span className="no">{line.n}</span>
      <span className="tx">
        {segs.length === 0
          ? ' '
          : segs.map((s, i) => {
              const cls = [s.fg ? `a-${s.fg}` : '', s.bold ? 'a-b' : '', s.dim ? 'a-d' : '', 'mark' in s && s.mark ? `hit${s.mark === 'current' ? ' cur' : ''}` : '']
                .filter(Boolean)
                .join(' ')
              return cls ? (
                <span key={i} className={cls}>
                  {s.text}
                </span>
              ) : (
                s.text
              )
            })}
      </span>
    </div>
  )
})

function statusLine(s: PipelineStep, parallel: boolean): string {
  const parts: string[] = []
  switch (s.status) {
    case 'failed':
      parts.push(t.detail.stepFailed)
      break
    case 'running':
      parts.push(t.detail.stepRunning)
      break
    case 'pending':
      parts.push(t.detail.stepPending)
      break
    case 'stopped':
      parts.push(s.startedOn ? t.detail.stepStopped : t.detail.stepNotRun)
      break
    case 'passed':
      break
  }
  if (s.durationSec != null) parts.push(dur(s.durationSec))
  if (s.startedOn) parts.push(t.log.started(clock(s.startedOn)))
  if (parallel) parts.push(t.log.parallel)
  return parts.join(' · ')
}

function emptyText(step: PipelineStep | undefined, data: StepLog | undefined): string {
  if (step?.status === 'pending') return t.log.notStarted
  if (step?.status === 'stopped' && !step.startedOn) return t.log.notRun
  if (data?.missing) return t.log.missing
  return t.log.missing
}
