import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { PrDetail, PrListResult } from '@shared/ipc'
import type { ChatMessage, ContextLink, FollowUpStatus, Gate, NextStep, Readiness, RecentPr, RiskFactor, RuleResult } from '@shared/types'
import { normalizeTitle, PRIORITY_LABEL } from '@shared/domain/followups'
import { CHAT_SOURCES, countBySource, groupChat, replyCount, type ChatSource } from '@shared/domain/chatThreads'
import { t } from '../i18n'
import { JourneyTab } from '../components/Journey'
import { api, codeText, errorText, keys, useAccount, useAssess, useMemories, usePr, usePrList, useRecent, useSummarize } from '../lib/api'
import { clearChatStream, useLive } from '../lib/events'
import { go } from '../lib/route'
import { takeChatThread, useChatThreadTarget } from '../lib/chatFocus'
import { ago, dur, homeShort, points, sha7, shortPath, thousands, usd } from '../lib/format'
import { Crumb, TitleBar } from '../components/TitleBar'
import { gateClass, Icon, Priority, RailItem, readinessShort, readinessText } from '../components/ui'
import { ChangeCard } from './Change'
import { Markdown } from '../components/Markdown'
import { countByPath, DiffFileView, linesLabel, notesByPath, notesFrom, type Selection } from '../components/DiffView'
import { FileTree } from '../components/FileTree'
import { RecentSection } from '../components/RecentSection'
import { InboxItem, MemoryItem } from '../components/InboxItem'
import { useFileInView } from '../lib/fileInView'
import { useLineAsk } from '../lib/lineAsk'
import { buildTimeNote, openStep, PipelineSteps } from '../components/Pipeline'
import { AssessProgress } from '../components/AssessProgress'
import { useAssessFeed } from '../lib/assessLive'

export function PrDetailScreen({ prKey }: { prKey: string }) {
  const q = usePr(prKey)
  const list = usePrList({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' })
  const qcSeen = useQueryClient()
  // opening a PR reads its "assessment finished" notice
  useEffect(() => {
    void api
      .markAssessmentsSeen(prKey)
      .then((l) => qcSeen.setQueryData(['recent-assessments'], l))
      .catch(() => {})
  }, [prKey, qcSeen])
  const d = q.data
  const [chatModel, setChatModel] = useState<string | null>(null)
  const model = chatModel ?? d?.settings.chatModel ?? ''
  const layout = useChatLayout()
  const [tab, setTab] = useState<Tab>('overview')
  const diff = useQuery({
    queryKey: ['pr-diff', prKey, d?.pr.headCommit],
    queryFn: () => api.getPrDiff(prKey),
    enabled: !!d && tab === 'files'
  })
  const files = diff.data?.files
  const paths = useMemo(() => files?.map((f) => f.path) ?? [], [files])
  const inView = useFileInView(paths, prFileAnchor, '.prbody.scrolling')
  const noteCounts = useMemo(() => countByPath(d ? notesFrom(d.chat, (r) => !r.changeId && !r.log) : []), [d])
  const tree = tab === 'files' && !!files?.length
  const recent = useRecent().data
  const qc = useQueryClient()
  const opened = d?.pr.key
  // main records the view when it serves the PR; the rail list follows
  useEffect(() => {
    if (opened) void qc.invalidateQueries({ queryKey: keys.recent })
  }, [opened, qc])

  // ⌘↑ back to the summary from anywhere in the diff
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== 'ArrowUp' || isTyping(e.target)) return
      e.preventDefault()
      toSummary()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="screen tree-rail">
      <TitleBar
        center={
          <Crumb
            parts={[
              { label: d?.pr.repo ?? '', onClick: () => d && go({ screen: 'list', filter: { kind: 'repo', repoId: d.row.repoId } }) },
              { label: `#${d?.pr.id ?? ''}`, bold: true }
            ]}
          />
        }
        {...(d ? { models: { review: d.settings.reviewModel, chat: model } } : {})}
      />
      {tree && files ? (
        <nav className="rail">
          <div className="scroll">
            {d && (
              <button type="button" className="item to-top" onClick={toSummary} title={`${t.prDiff.toSummary} (⌘↑)`}>
                <span>
                  <b>#{d.pr.id}</b> · {t.prDiff.summary}
                </span>
                <Icon name="chev" className="up" />
              </button>
            )}
            <FileTree files={files} title={t.prDiff.files} current={inView.current} onPick={inView.jump} notes={noteCounts} />
          </div>
          {d && <RailMeter d={d} />}
        </nav>
      ) : (
        <DetailRail current={prKey} list={list.data} detail={d} recent={recent} />
      )}
      <main className={`main prmain chat-${layout.mode}`} style={{ '--chat-w': `${layout.width}px` } as CSSProperties}>
        {q.error && <div className="errline" style={{ marginTop: 18 }}>{errorText(q.error)}</div>}
        {d && (
          <>
            <Detail d={d} model={model} tab={tab} setTab={setTab} diff={diff} />
            <ChatPanel d={d} model={model} setModel={setChatModel} layout={layout} />
          </>
        )}
      </main>
    </div>
  )
}

function OpenInCursor({ d }: { d: PrDetail }) {
  const open = useMutation({ mutationFn: () => api.openInCursor(d.row.key) })
  const noClone = !d.settings.localPath
  const status = open.isPending ? t.detail.cursorOpening : open.error ? errorText(open.error) : open.data ? t.detail.cursorOpened(open.data.path) : ''
  return (
    <button
      type="button"
      className="btn"
      disabled={noClone || open.isPending}
      title={noClone ? t.detail.cursorNoClone : status || d.worktreePath}
      onClick={() => open.mutate()}
    >
      <Icon name="code" />
      {open.isPending ? t.detail.cursorOpening : t.detail.openInCursor}
      {open.error && <span className="bad"> !</span>}
    </button>
  )
}

// ---------- chat layout: side panel (resizable), full screen, or tucked away ----------

type ChatMode = 'panel' | 'full' | 'hidden'
interface ChatLayout {
  mode: ChatMode
  setMode: (m: ChatMode) => void
  width: number
  setWidth: (w: number) => void
}

const LAYOUT_KEY = 'vg.chat.layout'
const WIDTH_KEY = 'vg.chat.width'
const MIN_W = 340
const MAX_W = 900

function readLocal<T>(key: string, fallback: T, ok: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    const v = JSON.parse(raw) as unknown
    return ok(v) ? (v as T) : fallback
  } catch {
    return fallback
  }
}

function writeLocal(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    // private mode or full storage: the layout just isn't remembered
  }
}

function useChatLayout(): ChatLayout {
  const [mode, setModeState] = useState<ChatMode>(() =>
    readLocal<ChatMode>(LAYOUT_KEY, 'panel', (v) => v === 'panel' || v === 'full' || v === 'hidden')
  )
  const [width, setWidthState] = useState(() => readLocal(WIDTH_KEY, 420, (v) => typeof v === 'number' && v >= MIN_W && v <= MAX_W))
  const setMode = useCallback((m: ChatMode) => {
    setModeState(m)
    writeLocal(LAYOUT_KEY, m)
  }, [])
  const setWidth = useCallback((w: number) => {
    const next = Math.round(Math.min(MAX_W, Math.max(MIN_W, w)))
    setWidthState(next)
    writeLocal(WIDTH_KEY, next)
  }, [])
  // ⌘J / Ctrl+J shows or hides the chat, Esc leaves full screen
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setMode(mode === 'hidden' ? 'panel' : 'hidden')
      } else if (e.key === 'Escape' && mode === 'full') {
        setMode('panel')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode, setMode])
  return { mode, setMode, width, setWidth }
}

function Resizer({ layout }: { layout: ChatLayout }) {
  const start = useRef<{ x: number; w: number } | null>(null)
  return (
    <div
      className="resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t.chat.resize}
      aria-valuenow={layout.width}
      aria-valuemin={MIN_W}
      aria-valuemax={MAX_W}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') layout.setWidth(layout.width + 24)
        if (e.key === 'ArrowRight') layout.setWidth(layout.width - 24)
      }}
      onDoubleClick={() => layout.setWidth(420)}
      onPointerDown={(e) => {
        start.current = { x: e.clientX, w: layout.width }
        e.currentTarget.setPointerCapture(e.pointerId)
        document.body.classList.add('resizing')
      }}
      onPointerMove={(e) => {
        if (start.current) layout.setWidth(start.current.w + (start.current.x - e.clientX))
      }}
      onPointerUp={(e) => {
        start.current = null
        e.currentTarget.releasePointerCapture(e.pointerId)
        document.body.classList.remove('resizing')
      }}
    />
  )
}

type Tab = 'overview' | 'files' | 'path'
type DiffQuery = UseQueryResult<Awaited<ReturnType<typeof api.getPrDiff>>>

const prFileAnchor = (path: string) => `pr-file-${path}`

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

/** Scrolls the PR column back to its head: title, verdict and risk. */
function toSummary() {
  document.querySelector('.prbody')?.scrollTo({ top: 0, behavior: 'smooth' })
}

/** True once the column has scrolled the tabs up to the top, i.e. the summary is out of sight. */
function useStuck(on: boolean) {
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.prbody')
    const tabs = root?.querySelector<HTMLElement>('.tabs')
    if (!on || !root || !tabs) return
    const check = () => setStuck(root.scrollTop > 0 && tabs.getBoundingClientRect().top <= root.getBoundingClientRect().top + 1)
    root.addEventListener('scroll', check, { passive: true })
    return () => root.removeEventListener('scroll', check)
  }, [on])
  return on && stuck
}

function Detail({ d, model, tab, setTab, diff }: { d: PrDetail; model: string; tab: Tab; setTab: (t: Tab) => void; diff: DiffQuery }) {
  const demo = useAccount().data?.demoMode ?? true
  const stuck = useStuck(tab === 'files')
  return (
    // on the files tab the whole column scrolls, so the diff gets the height once you scroll past the verdict
    <div className={`prbody${tab === 'files' ? ' scrolling' : ''}`}>
      <div className="prhead">
        <h1>
          <span>#{d.pr.id}</span>
          {d.pr.title}
        </h1>
        <div className="acts">
          <OpenInCursor d={d} />
          <button
            type="button"
            className="btn"
            disabled={demo}
            title={demo ? t.detail.demoLink : d.pr.url}
            onClick={() => void api.openExternal(d.pr.url)}
          >
            {t.detail.bitbucket}
            <Icon name="ext" />
          </button>
        </div>
        <div className="prmeta">
          <span className="mono">
            {d.pr.sourceBranch} → {d.pr.destinationBranch}
          </span>
          <span>
            <b>
              +{d.diff.linesAdded} −{d.diff.linesRemoved}
            </b>
            {t.detail.diffSummary(d.diff.files.length)}
          </span>
          <span>{t.detail.opened(ago(d.pr.createdOn))}</span>
          {d.row.jiraKey && <span className="mono">{d.row.jiraKey}</span>}
        </div>
      </div>
      {d.stackRail.length > 0 && (
        <div className="stackrail">
          {d.stackRail.map((s, i) => (
            <span key={s.key ?? s.label} style={{ display: 'contents' }}>
              {i > 0 && <span className="link" />}
              {s.key && s.state !== 'current' ? (
                <button type="button" className={`n${s.state === 'done' ? ' done' : ''}`} onClick={() => go({ screen: 'pr', key: s.key as string })}>
                  <span className="d" />
                  {s.label}
                </button>
              ) : (
                <span className={`n${s.state === 'current' ? ' on' : ' done'}`}>
                  <span className="d" />
                  {s.label}
                </span>
              )}
            </span>
          ))}
        </div>
      )}
      <Verdict d={d} />
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'overview'} className={tab === 'overview' ? 'on' : ''} onClick={() => setTab('overview')}>
          {t.prDiff.overview}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'files'} className={tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>
          {t.prDiff.files}
          <em>{d.diff.files.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'path'} className={tab === 'path' ? 'on' : ''} onClick={() => setTab('path')}>
          {t.journey.tab}
        </button>
        {tab === 'files' &&
          (stuck ? (
            <button type="button" className="tabhint to-top" onClick={toSummary} title="⌘↑">
              <Icon name="chev" className="up" />
              {t.prDiff.toSummary}
            </button>
          ) : (
            <span className="tabhint">{t.prDiff.hint}</span>
          ))}
      </div>
      {tab === 'overview' ? (
        <div className="cols">
          <FactsColumn d={d} />
          <RulesColumn d={d} />
        </div>
      ) : tab === 'path' ? (
        <div className="prpath">
          <JourneyTab prKey={d.row.key} />
        </div>
      ) : (
        <PrFiles d={d} model={model} q={diff} />
      )}
    </div>
  )
}

// ---------- the PR's own diff ----------

function PrFiles({ d, model, q }: { d: PrDetail; model: string; q: DiffQuery }) {
  const [sel, setSel] = useState<Selection | null>(null)
  const ask = useLineAsk(d.row.key, model)
  const notes = useMemo(() => {
    const list = notesFrom(d.chat, (r) => !r.changeId && !r.log)
    return ask.pending ? [...list, ask.pending] : list
  }, [d.chat, ask.pending])
  const files = q.data?.files ?? []
  const notesOf = useMemo(() => notesByPath(notes), [notes])
  return (
    <div className="prfiles">
      {q.isLoading && <p className="placeholder">…</p>}
      {q.error && <div className="errline">{errorText(q.error)}</div>}
      {q.data?.source === 'none' && <p className="placeholder">{d.settings.localPath ? t.prDiff.none : t.prDiff.noClone}</p>}
      {q.data?.source === 'demo' && <p className="quiet small">{t.prDiff.demo}</p>}
      {files.map((f) => {
        const i = f.path.lastIndexOf('/')
        return (
          <DiffFileView
            key={f.path}
            file={f}
            anchor={prFileAnchor(f.path)}
            header={
              <>
                <span className={`fs ${f.status}`}>{t.change.status[f.status]}</span>
                <span className="mono path">
                  <span className="dir">{f.path.slice(0, i + 1)}</span>
                  <b>{f.path.slice(i + 1)}</b>
                </span>
                {f.oldPath && <span className="quiet mono">{t.change.renamedFrom(f.oldPath)}</span>}
                <span className="counts">
                  {f.additions > 0 && <span className="adds">+{f.additions}</span>}
                  {f.deletions > 0 && <span className="dels">−{f.deletions}</span>}
                </span>
              </>
            }
            notes={notesOf(f.path)}
            sel={sel}
            setSel={setSel}
            canChange={d.agentAvailable}
            busy={ask.busy || !d.agentAvailable}
            onAsk={ask.run}
            onOpenNote={(n) => n.answer?.changeId && go({ screen: 'change', key: d.row.key, id: n.answer.changeId })}
          />
        )
      })}
      {ask.error && <p className="bad">{errorText(ask.error)}</p>}
    </div>
  )
}

// ---------- verdict ----------

function gateDetail(g: Gate): string {
  const x = g.detail
  switch (x.gate) {
    case 'pipeline':
      return x.status === 'failed' ? t.gates.pipeline.failed(x.failedStep?.split(':')[0]) : t.gates.pipeline[x.status]
    case 'review':
      return x.changesRequested ? t.gates.reviewChanges : t.gates.review(x.approved, x.required)
    case 'bugbot': {
      if (!x.reviewed) return t.gates.bugbotNotReviewed
      if (x.blocking > 0 && x.worst) return t.gates.bugbotOpen(x.open[x.worst] ?? x.blocking, x.worst)
      const total = Object.values(x.open).reduce((s, n) => s + (n ?? 0), 0)
      return total && x.worst ? t.gates.bugbotOpen(total, x.worst) : t.gates.bugbotNone
    }
    case 'rules':
      if (!x.assessed) return t.gates.rulesNone
      if (x.stale) return t.gates.rulesStale
      return t.gates.rulesCounts(x.fail, x.warn)
    case 'merge':
      return x.hasConflicts ? t.gates.mergeConflict(x.files.length) : t.gates.mergeOk
  }
}

function headline(r: Readiness): string {
  if (r.ready) return t.detail.verdictReady
  if (r.blockers > 0) return t.detail.verdictBlocked(r.blockers)
  return t.detail.verdictWaiting(readinessText(r).text)
}

function Verdict({ d }: { d: PrDetail }) {
  const r = d.row.readiness
  const risk = d.row.risk
  const a = d.assessment
  const assess = useAssess()
  const running = useAssessFeed(d.row.key)?.running ?? false
  const busy = assess.isPending || running
  return (
    <div className="verdict">
      <div>
        <h2>{headline(r)}</h2>
        <p>{a?.summary ?? t.detail.noSummary}</p>
        {/* one gate per line: name and state never wrap, and the ticks match the PR list */}
        <ul className="gl">
          {r.gates.map((g) => (
            <li key={g.id} className={gateClass(g.state)}>
              <i aria-hidden />
              <b>{t.gates.names[g.id]}</b>
              <span className="gd">{gateDetail(g)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <div className="riskline">
          <span className={`lvl ${risk.level}`}>{t.risk.title(t.risk.levelLower[risk.level])}</span>
          <span className="quiet">{t.risk.of100(risk.score)}</span>
        </div>
        <div className="factors">
          {risk.factors.map((f, i) => (
            <Factor key={i} f={f} />
          ))}
        </div>
        <div className="by">
          {a ? (
            <>
              {t.detail.by} <b>{a.model}</b>
              {d.agentKind === 'fake' && <> ({t.detail.agentFake})</>} {t.detail.byRules(a.rules.length)} · {t.detail.commit} <span className="mono">{sha7(a.commit)}</span> ·{' '}
              <span title={a.usage ? t.detail.tokenParts(thousands(a.usage.input), thousands(a.usage.cacheRead), thousands(a.usage.output)) : undefined}>
                {t.detail.tokens(thousands(a.tokens))}
              </span>
              {a.toolCalls ? <> · {t.detail.toolCalls(a.toolCalls)}</> : null} ·{' '}
              {a.costReported === false ? <span title={t.detail.costUnknownHint}>{t.detail.costUnknown}</span> : usd(a.costUsd)}
              {!!a.memory?.sent.length && (
                <>
                  {' · '}
                  <button type="button" className="linkish" onClick={() => go({ screen: 'memory', status: 'active', ...(a.memory?.used[0] ? { id: a.memory.used[0] } : {}) })}>
                    {t.memory.notes(a.memory.used.length, a.memory.sent.length)}
                  </button>
                </>
              )}
              {d.row.assessmentStale && <> · {t.detail.staleAssessment(sha7(a.commit))}</>} ·{' '}
            </>
          ) : (
            <>{t.detail.notAssessed} · </>
          )}
          <button
            type="button"
            className="linkish"
            disabled={!d.agentAvailable || busy}
            title={d.agentAvailable ? undefined : t.errors.agentUnavailable}
            onClick={() => assess.mutate({ keys: [d.row.key], force: true })}
          >
            {busy ? t.detail.assessing : a ? t.detail.reassess : t.detail.assess}
          </button>
          {assess.data?.errors.length ? <span className="bad"> · {codeText(assess.data.errors[0]?.replace(/^.+#\d+: /, '') ?? '')}</span> : null}
          {assess.error ? <span className="bad"> · {errorText(assess.error)}</span> : null}
        </div>
      </div>
      <AssessProgress prKey={d.row.key} />
    </div>
  )
}

function Files({ files, raw }: { files: string[]; raw?: boolean }) {
  const shown = [...new Set(raw ? files : files.map(shortPath))].slice(0, 3)
  return (
    <>
      {shown.map((f, i) => (
        <span key={f}>
          {i > 0 && ', '}
          <span className="mono">{f}</span>
        </span>
      ))}
      {files.length > 3 && ' …'}
    </>
  )
}

function Factor({ f }: { f: RiskFactor }) {
  let text: ReactNode
  switch (f.kind) {
    case 'critical-path':
      text = (
        <>
          {t.risk.criticalPath(f.label)}
          <Files files={f.shown} raw />
        </>
      )
      break
    case 'bugbot':
      text = t.risk.bugbot(f.severity)
      break
    case 'diff-size':
      text = t.risk.diff[f.size] + t.risk.diffDetail(f.lines, f.files)
      break
    case 'stacked-above':
      text = t.risk.stackedAbove(f.count)
      break
    case 'migrations':
      text = (
        <>
          {t.risk.migrations}
          <Files files={f.files} />
        </>
      )
      break
    case 'no-migrations':
      text = t.risk.noMigrations
      break
    case 'agent':
      text = f.text
      break
  }
  return (
    <>
      <span>{points(f.points)}</span>
      <span>{text}</span>
    </>
  )
}

// ---------- columns ----------

function FactsColumn({ d }: { d: PrDetail }) {
  const p = d.pipeline
  const open = d.bugbotNotes.filter((n) => n.open)
  const blockingNotes = open.filter((n) => n.severity && d.settings.bugbotBlocking.includes(n.severity))
  const bugbotGate = d.row.readiness.gates[2]?.detail
  const fix = useFix(d)
  return (
    <div className="col">
      <div className="block pipe">
        <h3>
          {t.detail.pipeline}
          {p && (
            <small>
              {p.url ? (
                <button type="button" className="linkish build" title={t.detail.openBuild} onClick={() => void api.openExternal(p.url as string)}>
                  #{p.buildNumber}
                </button>
              ) : (
                `#${p.buildNumber}`
              )}
              {p.durationSec ? (
                <>
                  {' · '}
                  <span title={t.detail.wallClock}>{dur(p.durationSec)}</span>
                </>
              ) : (
                ''
              )}
            </small>
          )}
        </h3>
        {!p && <p className="placeholder">{t.detail.pipelineNone}</p>}
        {p && <PipelineSteps pipeline={p} excerpts onOpen={(s) => openStep(d.row.key, p.id, s.id)} />}
        {p && buildTimeNote(p) && <p className="buildtime">{buildTimeNote(p)}</p>}
      </div>
      <div className="block">
        <h3>
          {t.detail.review}
          <small>{t.detail.needApprovals(d.mergeChecks.requiredApprovals)}</small>
        </h3>
        {!d.pr.reviewers.length && <p className="placeholder">{t.detail.noReviewers}</p>}
        {d.pr.reviewers.map((r) => (
          <div className="line" key={r.user.id}>
            <span className="k">{r.user.displayName}</span>
            {r.state === 'approved' ? (
              <span className="okc">{t.detail.approved}</span>
            ) : r.state === 'changes_requested' ? (
              <span className="bad">{t.detail.changesRequested}</span>
            ) : (
              <span className="quiet">{t.detail.notLooked}</span>
            )}
          </div>
        ))}
        <div className="line">
          <span className="k">{t.detail.openDiscussions}</span>
          <span>{d.openDiscussions}</span>
        </div>
        {d.reviewNotes.length > 0 && (
          <div className="fixnotes">
            <div className="fixhead">
              <span className="quiet">{t.fix.comments}</span>
              {d.reviewNotes.length > 1 && <FixLink fix={fix} ids={d.reviewNotes.map((n) => n.commentId)} label={t.fix.all(d.reviewNotes.length)} />}
            </div>
            {d.reviewNotes.map((n) => (
              <div className="note" key={n.commentId}>
                <div className="where">
                  <span>{n.author}</span>
                  {n.path && <span className="mono quiet">{`${shortPath(n.path)}${n.line ? `:${n.line}` : ''}`}</span>}
                </div>
                <p>{n.text}</p>
                <div className="fixrow">
                  {n.replies > 0 && <span className="quiet">{t.fix.replies(n.replies)}</span>}
                  <FixLink fix={fix} ids={[n.commentId]} label={t.fix.one} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="block">
        <h3>
          {t.detail.bugbot}
          {open.length > 0 && <small>{t.detail.notes(open.length)}</small>}
          {blockingNotes.length > 1 && (
            <small>
              <FixLink fix={fix} ids={blockingNotes.map((n) => n.commentId)} label={t.fix.allBlocking(blockingNotes.length)} />
            </small>
          )}
        </h3>
        {bugbotGate?.gate === 'bugbot' && !bugbotGate.reviewed && <p className="placeholder">{t.detail.bugbotWaiting}</p>}
        {bugbotGate?.gate === 'bugbot' && bugbotGate.reviewed && !open.length && <p className="placeholder">{t.detail.bugbotClean}</p>}
        {open.map((n) => {
          const blocking = n.severity && d.settings.bugbotBlocking.includes(n.severity)
          return (
            <div className="note" key={n.commentId}>
              <div className="where">
                <span className="mono">{n.path ? `${shortPath(n.path)}${n.line ? `:${n.line}` : ''}` : '—'}</span>
                <span className={blocking ? (n.severity === 'medium' ? 'warn' : 'bad') : 'quiet'}>{n.severity}</span>
              </div>
              <p>{n.title}</p>
              <div className="fixrow">
                <FixLink fix={fix} ids={[n.commentId]} label={t.fix.one} />
              </div>
            </div>
          )
        })}
        {fix.error && <p className="bad fixerr">{errorText(fix.error)}</p>}
      </div>
    </div>
  )
}

type Fix = ReturnType<typeof useFix>

/** "Fix" on Bugbot notes or review comments: one change in a scratch copy, then the review screen. */
function useFix(d: PrDetail) {
  const qc = useQueryClient()
  const m = useMutation({
    mutationFn: (ids: number[]) => {
      clearChatStream(d.row.key)
      return api.fixComments(d.row.key, ids, d.settings.chatModel)
    },
    onSettled: () => {
      clearChatStream(d.row.key)
      void qc.invalidateQueries({ queryKey: ['pr', d.row.key] })
      void qc.invalidateQueries({ queryKey: ['usage'] })
    },
    onSuccess: (r) => {
      if (r.change) go({ screen: 'change', key: d.row.key, id: r.change.id })
    }
  })
  return { ...m, available: d.agentAvailable, model: d.settings.chatModel }
}

function FixLink({ fix, ids, label }: { fix: Fix; ids: number[]; label: string }) {
  const mine = fix.isPending && fix.variables.length === ids.length && fix.variables.every((id, i) => id === ids[i])
  return (
    <button
      type="button"
      className="linkish fixlink"
      disabled={!fix.available || fix.isPending}
      title={fix.available ? t.fix.hint(fix.model) : t.fix.noAgent}
      onClick={() => fix.mutate(ids)}
    >
      {mine ? t.fix.fixing : label}
    </button>
  )
}

/** Descriptions taller than this start folded. */
const DESCRIPTION_FOLD = 520
const SUMMARY_MIN_CHARS = 280

/**
 * The author's description from Bitbucket, and a short agent summary of it that is saved by
 * description: made once on request, shown again for free, marked when the text changed since.
 */
function Description({ d }: { d: PrDetail }) {
  const text = d.pr.description.trim()
  const s = d.descriptionSummary
  const summarize = useSummarize(d.row.key)
  const long = text.length > DESCRIPTION_FOLD
  // with a summary on top the full text can wait behind "show all"
  const [open, setOpen] = useState(false)
  const folded = long && !open
  const offer = text.length >= SUMMARY_MIN_CHARS && d.agentAvailable
  const model = d.settings.chatModel
  return (
    <div className="block desc">
      <h3>
        {t.detail.description}
        <small>{t.detail.descriptionBy(d.pr.author.displayName)}</small>
      </h3>
      {!text && <p className="placeholder">{t.detail.descriptionEmpty}</p>}
      {s && (
        <div className="dsum">
          <Markdown text={s.text} />
          <div className="by">
            {t.detail.summaryBy(s.model)} · {ago(s.createdOn)}
            {s.stale && <span className="warn"> · {t.detail.summaryStale}</span>}
            {offer && (
              <>
                {' · '}
                <button type="button" className="linkish" disabled={summarize.isPending} onClick={() => summarize.mutate(!s.stale)}>
                  {summarize.isPending ? t.detail.summarizing : t.detail.summaryUpdate}
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {text && (
        <div className={`dtext${s ? ' after' : ''}${folded ? ' folded' : ''}`}>
          <Markdown text={text} />
        </div>
      )}
      {(long || (!s && offer) || summarize.error) && (
        <div className="dacts">
          {long && (
            <button type="button" className="linkish" onClick={() => setOpen(!open)}>
              {open ? t.detail.showLess : t.detail.showAll}
            </button>
          )}
          {!s && offer && (
            <button
              type="button"
              className="linkish"
              disabled={summarize.isPending}
              title={t.detail.summarizeHint(model)}
              onClick={() => summarize.mutate(false)}
            >
              {summarize.isPending ? t.detail.summarizing : t.detail.summarize}
            </button>
          )}
          {summarize.error && <span className="bad">{errorText(summarize.error)}</span>}
        </div>
      )}
    </div>
  )
}

const VERDICT_ORDER: Record<RuleResult['verdict'], number> = { fail: 0, warn: 1, pass: 2 }

function RulesColumn({ d }: { d: PrDetail }) {
  const a = d.assessment
  const [expanded, setExpanded] = useState(false)
  if (!a) {
    return (
      <div className="col">
        <Description d={d} />
        <div className="block">
          <h3>{t.detail.rules}</h3>
          <p className="placeholder">{t.detail.noAssessmentRules}</p>
        </div>
        <Acceptance d={d} />
        <FollowUpsBlock d={d} />
      </div>
    )
  }
  const rules = [...a.rules].sort((x, y) => VERDICT_ORDER[x.verdict] - VERDICT_ORDER[y.verdict])
  const count = (v: RuleResult['verdict']) => a.rules.filter((r) => r.verdict === v).length
  const flagged = rules.filter((r) => r.verdict !== 'pass').length
  const visible = expanded ? rules : rules.slice(0, flagged + 2)
  const hidden = rules.length - visible.length
  return (
    <div className="col">
      <Description d={d} />
      <div className="block">
        <h3>
          {t.detail.rules}
          <small>{t.detail.rulesSummary(count('pass'), count('warn'), count('fail'))}</small>
        </h3>
        <table className="rules">
          <tbody>
            {visible.map((r, i) => (
              <tr key={i}>
                <td className={`v ${r.verdict === 'fail' ? 'bad' : r.verdict === 'warn' ? 'warn' : 'quiet'}`}>{t.detail.verdict[r.verdict]}</td>
                <td>
                  <b>{r.title}</b>
                  <div className="src">
                    {r.url ? (
                      <button type="button" className="linkish" title={t.detail.openPage} onClick={() => void api.openExternal(r.url as string)}>
                        {r.source}
                      </button>
                    ) : (
                      r.source
                    )}
                  </div>
                  {r.outOfScope && <div className="src">{t.detail.outOfScope}</div>}
                  {r.evidence && <div className="ev mono">{r.evidence}</div>}
                </td>
                <td className="nr">{r.verdict !== 'pass' && !r.outOfScope && <NotRelevant prKey={d.row.key} title={r.title} marked={d.notRelevant.includes(r.title)} />}</td>
              </tr>
            ))}
            {(hidden > 0 || expanded) && (
              <tr className="more">
                <td />
                <td colSpan={2}>
                  <button type="button" onClick={() => setExpanded(!expanded)}>
                    {expanded ? t.detail.collapse : t.detail.morePassed(hidden)}
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {a.skippedSources?.map((s) => (
          <div className="skipped" key={s}>
            {t.detail.skipped(s)}
          </div>
        ))}
      </div>
      <Acceptance d={d} />
      <FollowUpsBlock d={d} />
    </div>
  )
}

/** Feedback for rule suggestions; it never changes the verdict or readiness. */
function NotRelevant({ prKey, title, marked }: { prKey: string; title: string; marked: boolean }) {
  const qc = useQueryClient()
  const mark = useMutation({
    mutationFn: (on: boolean) => api.markRuleNotRelevant(prKey, title, on),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.pr(prKey) })
  })
  if (marked) {
    return (
      <span className="marked">
        {t.detail.notRelevantMarked}{' '}
        <button type="button" className="linkish" disabled={mark.isPending} onClick={() => mark.mutate(false)}>
          {t.detail.undo}
        </button>
      </span>
    )
  }
  return (
    <button type="button" className="linkish nr-btn" title={t.detail.notRelevantHelp} disabled={mark.isPending} onClick={() => mark.mutate(true)}>
      {t.detail.notRelevant}
    </button>
  )
}

const OPEN_FU: FollowUpStatus[] = ['new', 'queued', 'later', 'handed-off']

/** What was deferred from this PR: agent findings, reviewer "in a follow-up", non-blocking Bugbot notes. */
function FollowUpsBlock({ d }: { d: PrDetail }) {
  const open = d.followUps.filter((f) => OPEN_FU.includes(f.status))
  return (
    <div className="block">
      <h3>
        {t.followUps.prSection}
        <small>{open.length ? t.followUps.prSectionNote(open.length) : ''}</small>
      </h3>
      {!open.length && <p className="placeholder">{t.followUps.prSectionEmpty}</p>}
      {!!open.length && (
        <table className="rules fu">
          <tbody>
            {open.map((f) => (
              <tr key={f.id} className="link-row" onClick={() => go({ screen: 'inbox', status: f.status, id: f.id })}>
                <td className="v">
                  <Priority p={f.priority} />
                </td>
                <td>
                  <button type="button" className="rowlink" onClick={(e) => { e.stopPropagation(); go({ screen: 'inbox', status: f.status, id: f.id }) }}>
                    {f.title}
                  </button>
                  <div className="src">
                    {t.followUps.categories[f.category]} ·{' '}
                    {f.origin.kind === 'comment' && f.origin.author ? `${f.origin.author}, ${t.followUps.origin.comment}` : t.followUps.origin[f.origin.kind]}
                    {f.where?.[0] && (
                      <>
                        {' · '}
                        <span className="mono">
                          {f.where[0].path.split('/').pop()}
                          {f.where[0].line ? `:${f.where[0].line}` : ''}
                        </span>
                      </>
                    )}
                  </div>
                </td>
                <td className="st">{f.jira ? <span className="mono">{f.jira.key}</span> : f.status === 'new' ? t.followUps.inInbox : t.followUps.statusOne[f.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

/** The Jira ticket and its acceptance criteria: verdicts from the assessment, or the bare list before one. */
function Acceptance({ d }: { d: PrDetail }) {
  const a = d.assessment
  const jira = d.jira
  const key = jira?.key ?? a?.jiraKey ?? d.row.jiraKey ?? undefined
  const checked = a && a.acceptance.length ? a.acceptance : null
  const items = checked ?? (jira?.acceptance ?? []).map((text) => ({ text, met: false, note: undefined as string | undefined }))
  const met = checked ? checked.filter((c) => c.met).length : 0
  const empty = !key ? t.detail.noTicket : !jira && !a?.acceptance.length && d.agentKind !== 'fake' ? t.detail.ticketUnread(key) : t.detail.noAcceptance
  return (
    <div className="block">
      <h3>
        {t.detail.acceptance(key)}
        {checked && <small>{t.detail.acceptanceCount(met, checked.length)}</small>}
      </h3>
      {jira && (
        <div className="jira-head">
          <span>{jira.summary}</span>
          <span className={`status-name${jira.statusCategory === 'done' ? ' done' : ''}`}>· {jira.status}</span>
          <button type="button" className="linkish" onClick={() => void api.openExternal(jira.url)}>
            {t.detail.openJira}
          </button>
        </div>
      )}
      {!items.length && <p className="placeholder">{empty}</p>}
      {items.map((c, i) => (
        <div className={`ac${checked ? '' : ' unchecked'}`} key={i}>
          {checked ? <Icon name={c.met ? 'check' : 'cross'} className={c.met ? 'okc' : 'bad'} /> : <span className="quiet" aria-hidden>–</span>}
          <span>
            {c.text}
            {c.note && <span className="quiet"> — {c.note}</span>}
          </span>
        </div>
      ))}
      {!checked && items.length > 0 && <p className="placeholder" style={{ marginTop: 8 }}>{t.detail.acceptanceUnchecked}</p>}
    </div>
  )
}

function ChatPanel({ d, model, setModel, layout }: { d: PrDetail; model: string; setModel: (m: string) => void; layout: ChatLayout }) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [mode, setMode] = useState<'ask' | 'change'>('ask')
  const end = useRef<HTMLDivElement>(null)
  const streamed = useLive((s) => s.chat[d.row.key] ?? '')
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['pr', d.row.key] })
    void qc.invalidateQueries({ queryKey: ['prs'] })
    void qc.invalidateQueries({ queryKey: ['usage'] })
  }
  type Send = { text: string; threadId?: string }
  const send = useMutation({
    mutationFn: (v: Send) => {
      clearChatStream(d.row.key)
      return api.sendChat(d.row.key, v.text, model, undefined, v.threadId)
    },
    onSettled: () => clearChatStream(d.row.key),
    onSuccess: () => {
      setText('')
      refresh()
      void qc.invalidateQueries({ queryKey: ['memories'] })
    }
  })
  const propose = useMutation({
    mutationFn: (v: Send) => {
      clearChatStream(d.row.key)
      return api.proposeChange(d.row.key, v.text, model, undefined, undefined, v.threadId)
    },
    onSettled: () => clearChatStream(d.row.key),
    onSuccess: () => {
      setText('')
      refresh()
    }
  })
  const busy = send.isPending || propose.isPending
  const pending = send.isPending ? send.variables : propose.isPending ? propose.variables : undefined
  const error = send.error ?? propose.error

  // one chat per PR, shown as conversations: line and log questions open threads
  const entries = useMemo(() => groupChat(d.chat), [d.chat])
  const counts = useMemo(() => countBySource(entries), [entries])
  const sources = CHAT_SOURCES.filter((k) => counts[k] > 0)
  const [filter, setFilter] = useState<'all' | ChatSource>('all')
  const shown = filter === 'all' || sources.length < 2 ? entries : entries.filter((e) => e.source === filter)
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const replyThread = replyTo ? entries.find((e) => e.kind === 'thread' && e.id === replyTo) : undefined
  // follow-ups fold away except in the latest thread, the one being answered and the one open for a reply
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const lastThread = [...entries].reverse().find((e) => e.kind === 'thread')?.id
  const isOpen = (id: string) => folded[id] === undefined ? id === lastThread || id === replyTo || pending?.threadId === id : !folded[id]

  // a note in the diff or the log asks to open its thread here
  const target = useChatThreadTarget(d.row.key)
  const threadEls = useRef(new Map<string, HTMLDivElement>())
  const [focus, setFocus] = useState<{ id: string; at: number } | null>(null)
  if (target && target.at !== focus?.at) {
    setFocus(target)
    setFilter('all')
    setFolded((f) => ({ ...f, [target.id]: false }))
  }
  const flash = focus?.id ?? null
  const { mode: layoutMode, setMode: setLayoutMode } = layout
  useEffect(() => {
    if (!focus) return
    takeChatThread()
    if (layoutMode === 'hidden') setLayoutMode('panel')
    const t1 = setTimeout(() => threadEls.current.get(focus.id)?.scrollIntoView({ block: 'center' }), 60)
    const t2 = setTimeout(() => setFocus(null), 1600)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [focus, layoutMode, setLayoutMode])

  // scroll only when the conversation grows, not on first open; a follow-up keeps its thread in view
  const seen = useRef(`${d.chat.length}|false`)
  useEffect(() => {
    const now = `${d.chat.length}|${busy}|${streamed.length >> 6}`
    if (seen.current === now) return
    seen.current = now
    const inThread = pending?.threadId ?? d.chat[d.chat.length - 1]?.threadId
    const el = inThread ? threadEls.current.get(inThread) : undefined
    if (el) el.scrollIntoView({ block: 'end' })
    else end.current?.scrollIntoView({ block: 'end' })
  }, [d.chat, busy, streamed.length, pending?.threadId])

  const submit = (msg: string, as: 'ask' | 'change' = mode, threadId: string | undefined = replyTo ?? undefined) => {
    if (!msg.trim() || busy || !d.agentAvailable) return
    send.reset()
    propose.reset()
    // a new question goes to the bottom of the chat: keep it on screen
    if (!threadId && filter !== 'all' && filter !== 'chat') setFilter('all')
    const v: Send = { text: msg.trim(), ...(threadId ? { threadId } : {}) }
    if (as === 'change') propose.mutate(v)
    else send.mutate(v)
  }
  const startReply = (id: string) => {
    setReplyTo(id)
    setFolded((f) => ({ ...f, [id]: false }))
    input.current?.focus()
  }
  const models = d.models.length ? d.models : [model]
  // "Make this change" and Next only under the latest answer, so they read as a reply to it
  const lastAgent = [...d.chat].reverse().find((m) => m.role === 'agent' && !m.remembered)
  const lastAgentThread = lastAgent
    ? entries.find((e) => e.kind === 'thread' && (e.answer?.id === lastAgent.id || e.replies.some((r) => r.id === lastAgent.id)))?.id
    : undefined
  const input = useRef<HTMLTextAreaElement>(null)
  // the composer grows with the text, up to about ten lines
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [text, layout.mode])

  if (layout.mode === 'hidden') {
    return (
      <aside className="chatpanel tucked">
        <button type="button" className="tab" onClick={() => layout.setMode('panel')} title={`${t.chat.show} (⌘J)`}>
          <Icon name="chat" />
          <span>{t.detail.chatTitle(d.pr.id)}</span>
          {d.chat.length > 0 && <em>{d.chat.length}</em>}
        </button>
      </aside>
    )
  }

  const userMsg = (m: ChatMessage) => (
    <div className="msg me" key={m.id}>
      {m.ref && (
        <button
          type="button"
          className="refchip mono"
          title={m.ref.snippet}
          disabled={!m.ref.log && (!m.ref.changeId || !d.changes[m.ref.changeId])}
          onClick={() => {
            const r = m.ref
            if (r?.log) go({ screen: 'log', key: d.row.key, pipelineId: r.log.pipelineId, stepId: r.log.stepId, line: r.from })
            else if (r?.changeId) go({ screen: 'change', key: d.row.key, id: r.changeId })
          }}
        >
          {m.ref.log ? t.log.refChip(m.ref.path) : m.ref.path.split('/').pop()} {linesLabel(m.ref)}
        </button>
      )}
      <p>{m.text}</p>
    </div>
  )
  const agentMsg = (m: ChatMessage, threadId?: string) => {
    if (m.remembered) return <Remembered key={m.id} r={m.remembered} />
    const change = m.changeId ? d.changes[m.changeId] : undefined
    const isLast = m.id === lastAgent?.id
    const showMake = d.agentAvailable && isLast && !m.id.startsWith('a-')
    return (
      <div className="msg" key={m.id}>
        <div className="who2">
          <b>{t.detail.agent}</b> · {m.model}
          {change && <> · {t.change.label(change.revision)}</>}
        </div>
        <Markdown text={m.text} />
        {change && <ChangeCard change={change} head={d.pr.headCommit} />}
        {!change && (!!m.offers?.length || showMake) && (
          <div className="offer">
            {showMake && (
              <button type="button" className="make" disabled={busy} onClick={() => submit(t.change.makeThisRequest, 'change', threadId)}>
                {t.change.makeThis}
              </button>
            )}
            {m.offers?.map((o) => (
              <button key={o} type="button" disabled={busy || !d.agentAvailable} onClick={() => submit(o, 'ask', threadId)}>
                {o}
              </button>
            ))}
          </div>
        )}
        {isLast && !!m.next?.length && (
          <NextLines
            d={d}
            m={m}
            busy={busy || !d.agentAvailable}
            onAsk={(q) => submit(q, 'ask', threadId)}
            onDo={(q) => submit(q, 'change', threadId)}
          />
        )}
      </div>
    )
  }
  const pendingMsgs = (p: Send) => (
    <>
      <div className="msg me">
        <p>{p.text}</p>
      </div>
      <div className="msg">
        <div className="who2">
          <b>{t.detail.agent}</b> · {model} · {propose.isPending ? t.change.making : t.detail.thinking}
        </div>
        {streamed && <Markdown text={withoutNextBlock(streamed)} />}
        {propose.isPending && <div className="working" aria-hidden="true" />}
      </div>
    </>
  )

  const r = d.row.readiness
  return (
    <aside className="chatpanel">
      {layout.mode === 'panel' && <Resizer layout={layout} />}
      <div className="chathead">
        <div className="ttl">
          <b>{t.detail.chatTitle(d.pr.id)}</b>
          {layout.mode === 'full' && (
            <span className="ctx">
              {d.pr.title} · <span className={readinessText(r).cls}>{readinessText(r).text}</span> ·{' '}
              {t.risk.title(t.risk.levelLower[d.row.risk.level])}
            </span>
          )}
        </div>
        <span className="picker">
          {model}
          <Icon name="chev" />
          <select aria-label={t.settings.chatModel} value={model} onChange={(e) => setModel(e.target.value)} disabled={!d.agentAvailable}>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </span>
        <span className="winbtns">
          {layout.mode === 'full' ? (
            <button type="button" className="ib" onClick={() => layout.setMode('panel')} title={`${t.chat.toPanel} (Esc)`} aria-label={t.chat.toPanel}>
              <Icon name="shrink" />
            </button>
          ) : (
            <button type="button" className="ib" onClick={() => layout.setMode('full')} title={t.chat.toFull} aria-label={t.chat.toFull}>
              <Icon name="expand" />
            </button>
          )}
          <button type="button" className="ib" onClick={() => layout.setMode('hidden')} title={`${t.chat.hide} (⌘J)`} aria-label={t.chat.hide}>
            <Icon name="cross" />
          </button>
        </span>
      </div>
      {sources.length > 1 && (
        <div className="chatfilter" role="radiogroup" aria-label={t.chat.filter}>
          {(['all', ...sources] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={filter === k}
              className={filter === k ? 'on' : ''}
              {...(k !== 'all' ? { title: t.chat.sourceHint[k] } : {})}
              onClick={() => setFilter(k)}
            >
              {t.chat.sources[k]}
              <em>{k === 'all' ? counts.changes + counts.pipeline + counts.chat : counts[k]}</em>
            </button>
          ))}
        </div>
      )}
      <div className="msgs">
        <div className="thread">
        {!d.agentAvailable && <p className="placeholder">{t.detail.chatUnavailable}</p>}
        {d.agentAvailable && !d.chat.length && pending === undefined && (
          <div className="chat-empty">
            <p>{t.chat.emptyTitle}</p>
            <div className="offer">
              {t.chat.suggestions.map((q) => (
                <button key={q} type="button" onClick={() => submit(q, 'ask')}>
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {shown.map((e) => {
          if (e.kind === 'message') return e.message.role === 'user' ? userMsg(e.message) : agentMsg(e.message)
          const open = isOpen(e.id)
          const n = replyCount(e)
          const here = pending?.threadId === e.id
          return (
            <div
              key={e.id}
              ref={(el) => {
                if (el) threadEls.current.set(e.id, el)
                else threadEls.current.delete(e.id)
              }}
              className={`cthread${replyTo === e.id ? ' replying' : ''}${flash === e.id ? ' flash' : ''}`}
            >
              {userMsg(e.root)}
              {e.answer && agentMsg(e.answer, e.id === lastAgentThread ? e.id : undefined)}
              {open && (e.replies.length > 0 || here) && (
                <div className="replies">
                  {e.replies.map((m) => (m.role === 'user' ? userMsg(m) : agentMsg(m, e.id)))}
                  {here && pending && pendingMsgs(pending)}
                </div>
              )}
              <div className="tfoot">
                {n > 0 && (
                  <button
                    type="button"
                    className="linkish fold"
                    aria-expanded={open}
                    onClick={() => setFolded((f) => ({ ...f, [e.id]: open }))}
                  >
                    <Icon name="chev" className={open ? 'up' : ''} />
                    {open ? t.chat.hideReplies : t.chat.replies(n)}
                  </button>
                )}
                {d.agentAvailable && replyTo !== e.id && (
                  <button type="button" className="linkish" disabled={busy} onClick={() => startReply(e.id)}>
                    {t.chat.reply}
                  </button>
                )}
              </div>
            </div>
          )
        })}
        {!shown.length && !!d.chat.length && <p className="placeholder">{t.chat.noneHere}</p>}
        {pending !== undefined && !pending.threadId && pendingMsgs(pending)}
        {error && (
          <p className="bad">
            {t.detail.chatError}: {errorText(error)}
          </p>
        )}
        <div ref={end} />
        </div>
      </div>
      <div className={`compose${mode === 'change' ? ' changing' : ''}${replyThread ? ' in-thread' : ''}`}>
        {replyThread?.kind === 'thread' && (
          <div className="replyto">
            <span>{t.chat.replyingTo}</span>
            <button type="button" className="linkish mono" onClick={() => threadEls.current.get(replyThread.id)?.scrollIntoView({ block: 'center' })}>
              {replyThread.root.ref?.log ? t.log.refChip(replyThread.root.ref.path) : replyThread.root.ref?.path.split('/').pop()}{' '}
              {replyThread.root.ref && linesLabel(replyThread.root.ref)}
            </button>
            <button type="button" className="ib" onClick={() => setReplyTo(null)} title={t.chat.leaveThread} aria-label={t.chat.leaveThread}>
              <Icon name="cross" />
            </button>
          </div>
        )}
        <textarea
          ref={input}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={mode === 'change' ? t.change.changePlaceholder : replyThread ? t.chat.replyPlaceholder : t.detail.askPlaceholder}
          aria-label={mode === 'change' ? t.change.changePlaceholder : replyThread ? t.chat.replyPlaceholder : t.detail.askPlaceholder}
          disabled={!d.agentAvailable}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && replyTo) {
              e.preventDefault()
              e.stopPropagation()
              setReplyTo(null)
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit(text)
            }
          }}
        />
        <div className="b">
          <span className="modes">
            <span className="seg" role="radiogroup" aria-label={t.change.modeChange}>
              {(['ask', 'change'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={mode === k}
                  className={mode === k ? 'on' : ''}
                  disabled={!d.agentAvailable}
                  onClick={() => setMode(k)}
                >
                  {k === 'ask' ? t.change.modeAsk : t.change.modeChange}
                </button>
              ))}
            </span>
            <span className="hint">{mode === 'change' ? (layout.mode === 'full' ? t.change.changeHint : t.change.composeHint) : t.detail.readOnly}</span>
          </span>
          <button
            type="button"
            className="btn primary"
            aria-label={t.detail.send}
            disabled={!text.trim() || busy || !d.agentAvailable}
            onClick={() => submit(text)}
          >
            <Icon name="send" />
          </button>
        </div>
      </div>
    </aside>
  )
}

/** The ```next block arrives at the end of a streamed answer; it becomes the Next lines, not text. */
function withoutNextBlock(text: string): string {
  const i = text.indexOf('```next')
  return i < 0 ? text : text.slice(0, i).trimEnd()
}

/**
 * Up to three suggestions under the latest answer. A question is asked on click; a task can be
 * done now (Change mode) or saved to the Inbox with the priority and category the agent proposed.
 */
/** "remember: …" in the chat: saved at once, with an undo right there. */
function Remembered({ r }: { r: NonNullable<ChatMessage['remembered']> }) {
  const qc = useQueryClient()
  const mem = useMemories().data
  const gone = !!mem && !mem.items.some((m) => m.id === r.id)
  const forget = useMutation({
    mutationFn: () => api.forgetMemory(r.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['memories'] })
  })
  return (
    <div className="msg remembered">
      {gone ? (
        <p className="quiet">{t.memory.undone}</p>
      ) : (
        <>
          <div className="who2">
            <Icon name="check" /> {r.scope === 'user' ? t.memory.rememberedAll : t.memory.rememberedRepo(r.repoSlug ?? '')}
          </div>
          <p>{r.text}</p>
          <div className="mem-acts">
            <button type="button" className="linkish" disabled={forget.isPending} onClick={() => forget.mutate()}>
              {t.memory.undo}
            </button>
            {' · '}
            <button type="button" className="linkish" onClick={() => go({ screen: 'memory', status: 'active', id: r.id })}>
              {t.memory.openMemory}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function NextLines({ d, m, busy, onAsk, onDo }: { d: PrDetail; m: ChatMessage; busy: boolean; onAsk: (q: string) => void; onDo: (q: string) => void }) {
  const qc = useQueryClient()
  const saved = useMemo(
    () => new Set(d.followUps.filter((f) => f.origin.messageId === m.id).map((f) => normalizeTitle(f.title))),
    [d.followUps, m.id]
  )
  const save = useMutation({
    mutationFn: (n: NextStep) =>
      api.addFollowUp({
        repoId: d.row.repoId,
        prKey: d.row.key,
        title: n.text,
        category: n.category ?? 'refactor',
        priority: n.priority ?? 2,
        origin: { kind: 'chat', ...(m.model ? { author: m.model } : {}), messageId: m.id }
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pr', d.row.key] })
      void qc.invalidateQueries({ queryKey: ['followups'] })
    }
  })
  return (
    <div className="next" role="group" aria-label={t.followUps.next}>
      <div className="lbl">{t.followUps.next}</div>
      {m.next?.map((n) => {
        if (n.kind === 'question') {
          return (
            <button key={n.text} type="button" className="it ask" disabled={busy} onClick={() => onAsk(n.text)}>
              <Icon name="next" />
              <span className="txt">{n.text}</span>
              <span className="meta">{t.followUps.question}</span>
            </button>
          )
        }
        const isSaved = saved.has(normalizeTitle(n.text)) || (save.isSuccess && save.variables?.text === n.text)
        const meta = `${PRIORITY_LABEL[n.priority ?? 2]} · ${t.followUps.categories[n.category ?? 'refactor']}`
        return (
          <div key={n.text} className="it task">
            <Icon name="next" />
            <span className="txt">{n.text}</span>
            <span className="meta">{isSaved ? t.followUps.keptIt : meta}</span>
            <span className="acts2">
              <button type="button" className="linkish" disabled={busy} onClick={() => onDo(n.text)}>
                {t.followUps.doNow}
              </button>
              {!isSaved && (
                <button type="button" className="linkish" disabled={save.isPending} onClick={() => save.mutate(n)}>
                  {t.followUps.keepIt} · {meta}
                </button>
              )}
            </span>
          </div>
        )
      })}
      {save.error && <p className="bad">{errorText(save.error)}</p>}
    </div>
  )
}

// ---------- rail ----------

function DetailRail({
  current,
  list,
  detail,
  recent
}: {
  current: string
  list: PrListResult | undefined
  detail: PrDetail | undefined
  recent: RecentPr[] | undefined
}) {
  const jira = detail?.jira
  const epicKey = detail?.assessment?.epic?.key ?? jira?.epic?.key
  // before an assessment the ticket alone still gives the PR its context
  const context: ContextLink[] = detail?.assessment?.context.length
    ? detail.assessment.context
    : jira
      ? [
          { label: jira.key, meta: jira.status, kind: 'jira', url: jira.url },
          ...(jira.epic
            ? [{ label: `Epic ${jira.epic.key}`, kind: 'epic' as const, ...(jira.epic.total ? { meta: `${jira.epic.done}/${jira.epic.total}` } : {}) }]
            : [])
        ]
      : []
  return (
    <nav className="rail">
      <div className="scroll">
        <InboxItem />
        <MemoryItem />
        <h6>{t.rail.myPrs}</h6>
        {list?.mineOpen.map((p) => {
          const s = readinessShort(p.readiness)
          return (
            <RailItem key={p.key} on={p.key === current} onClick={() => go({ screen: 'pr', key: p.key })} count={s.text} countFail={s.fail}>
              {p.id} · {p.shortLabel}
            </RailItem>
          )
        })}
        <RecentSection recent={recent} current={current} skip={list?.mineOpen.map((p) => p.key) ?? []} />
        {!!context.length && <h6>{t.rail.prContext}</h6>}
        {context.map((c) => (
          <RailItem
            key={c.label}
            {...(c.kind === 'epic' && epicKey
              ? { onClick: () => go({ screen: 'list', filter: { kind: 'epic', key: epicKey } }) }
              : c.url
                ? { onClick: () => void api.openExternal(c.url as string) }
                : {})}
            {...(c.meta ? { count: c.meta } : {})}
            {...(c.url && c.kind !== 'epic' ? { title: c.url } : {})}
          >
            <span>
              {c.label}
              {c.url && c.kind !== 'epic' && <Icon name="ext" className="hov" />}
            </span>
          </RailItem>
        ))}
      </div>
      {detail && <RailMeter d={detail} />}
    </nav>
  )
}

function RailMeter({ d }: { d: PrDetail }) {
  return (
    <div className="meter">
      {t.rail.worktree} <span className="mono path">{homeShort(d.worktreePath) || '—'}</span>
      <br />
      {t.rail.head} <span className="mono">{sha7(d.pr.headCommit)}</span>
    </div>
  )
}
