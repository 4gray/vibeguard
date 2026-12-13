import { matchingJiraCriterion } from '@shared/requirements'
import { importsKey, RequirementLinks, SourceLink } from './Requirements'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { PrDetail } from '@shared/ipc'
import type { ChatMessage, ContextLink, FollowUpStatus, Gate, NextStep, Readiness, RiskFactor, RuleResult } from '@shared/types'
import { GATE_ORDER } from '@shared/types'
import { normalizeTitle, PRIORITY_LABEL } from '@shared/domain/followups'
import { CHAT_SOURCES, countBySource, groupChat, replyCount, type ChatSource } from '@shared/domain/chatThreads'
import { LoadingStatus, SkeletonLine } from '../components/Skeleton'
import { t } from '../i18n'
import { JourneyTab } from '../components/Journey'
import { api, codeText, errorText, keys, useAccount, useAssess, useMemories, usePr, useSummarize } from '../lib/api'
import { clearChatStream, useLive } from '../lib/events'
import { go } from '../lib/route'
import { takeChatThread, useChatThreadTarget } from '../lib/chatFocus'
import { ago, dur, points, sha7, shortPath, thousands, usd } from '../lib/format'
import { Crumb, Shell, Utility } from '../components/Shell'
import { Popover } from '../components/Popover'
import { errorBlock, errorStops, parseLog } from '@shared/domain/log'
import { gateClass, Icon, Priority, readinessText, type IconName } from '../components/ui'
import { ChangeCard } from './Change'
import { Markdown } from '../components/Markdown'
import { countByPath, DiffFileView, linesLabel, notesByPath, notesFrom, type Selection } from '../components/DiffView'
import { FileTree } from '../components/FileTree'
import { useFileInView } from '../lib/fileInView'
import { useLineAsk } from '../lib/lineAsk'
import { buildTimeNote, openStep, PipelineSteps } from '../components/Pipeline'
import { GitHubCheckStatus, GitHubWorkflows } from '../components/GitHubWorkflows'
import { AssessProgress } from '../components/AssessProgress'
import { useAssessFeed } from '../lib/assessLive'

export function PrDetailScreen({ prKey }: { prKey: string }) {
  const q = usePr(prKey)
  const qcSeen = useQueryClient()
  // opening a PR reads its "assessment finished" notice
  useEffect(() => {
    void api
      .markAssessmentsSeen(prKey)
      .then((l) => qcSeen.setQueryData(['recent-assessments'], l))
      .catch(() => {})
  }, [prKey, qcSeen])
  const d = q.data
  const [routeRepo = '', routeNumber] = prKey.split('#')
  const repoId = d?.row.repoId ?? routeRepo
  const [chatModel, setChatModel] = useState<string | null>(null)
  const model = (chatModel && d?.models.includes(chatModel) ? chatModel : d?.settings.chatModel) ?? ''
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
    <Shell
      crumb={<Crumb parts={[
        { label: d?.pr.repo ?? routeRepo.split('/').pop() ?? routeRepo, onClick: () => go({ screen: 'list', filter: { kind: 'repo', repoId } }) },
        { label: routeNumber ? '#' + routeNumber : prKey, bold: true }
      ]} />}
      detail={d}
      chat={{ open: layout.mode !== 'hidden', toggle: () => layout.setMode(layout.mode === 'hidden' ? 'panel' : 'hidden') }}
      {...(d ? { models: { review: d.settings.reviewModel, chat: model } } : {})}
    >
      <main className={`main prmain chat-${layout.mode}`} style={{ '--chat-w': `${layout.width}px` } as CSSProperties}>
        {q.error && <div className="errline" style={{ marginTop: 18 }}>{errorText(q.error)}</div>}
        {q.isLoading && <PrDetailSkeleton mode={layout.mode} />}
        {d && (
          <>
            <Detail d={d} model={model} tab={tab} setTab={setTab} diff={diff} fileTree={tree && files ? (
              <aside className="rail content-rail"><FileTree files={files} title={t.prDiff.files} current={inView.current} onPick={inView.jump} notes={noteCounts} /></aside>
            ) : undefined} />
            <ChatPanel d={d} model={model} setModel={setChatModel} layout={layout} />
          </>
        )}
      </main>
    </Shell>
  )
}

function PrDetailSkeleton({ mode }: { mode: ChatMode }) {
  return (
    <>
      <div className="prbody">
        <div className="prhead">
          <div><SkeletonLine width="72%" height={18} /></div>
          <div className="prmeta"><LoadingStatus /><SkeletonLine width="24ch" height={7} /></div>
        </div>
        <div className="verdict pr-verdict" aria-hidden="true">
          <div className="verdict-top">
            <div><SkeletonLine width="19ch" height={14} /><br /><SkeletonLine width="32ch" /></div>
            <SkeletonLine width="8ch" height={13} />
          </div>
          <ul className="gl">{GATE_ORDER.map((gate) => <li key={gate} className="skeleton-gate">
            <b>{t.gates.names[gate]}</b><br /><SkeletonLine width="72%" height={7} />
          </li>)}</ul>
          <div className="by"><SkeletonLine width="55%" height={7} /></div>
        </div>
        <div className="tabs skeleton-tabs" aria-hidden="true">
          <span>{t.prDiff.overview}</span><span>{t.prDiff.files}</span><span>{t.journey.tab}</span>
        </div>
        <div className="overview-folds" aria-hidden="true">
          {[t.detail.pipeline, t.detail.bugbot, t.detail.rules, t.detail.description, t.detail.review, t.shell.context, t.followUps.prSection, t.gates.names.merge].map((label) => (
            <div className="overview-fold skeleton-fold" key={label}>
              <b>{label}</b><SkeletonLine width="64%" /><SkeletonLine width="4ch" height={7} />
            </div>
          ))}
        </div>
      </div>
      {mode !== 'hidden' && <div className="chatpanel">
        <div className="chathead"><b>{t.chat.sources.chat}</b>{mode === 'full' ? <LoadingStatus /> : <SkeletonLine width="10ch" />}</div>
        <div className="msgs" aria-hidden="true"><div className="thread"><SkeletonLine width="58%" /><SkeletonLine width="78%" /></div></div>
        <div className="compose skeleton-compose" aria-hidden="true"><SkeletonLine width="42%" /></div>
      </div>}
    </>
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
    readLocal<ChatMode>(LAYOUT_KEY, 'hidden', (v) => v === 'panel' || v === 'full' || v === 'hidden')
  )
  const [width, setWidthState] = useState(() => readLocal(WIDTH_KEY, 384, (v) => typeof v === 'number' && v >= MIN_W && v <= MAX_W))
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
      if (e.defaultPrevented || document.querySelector('dialog[open], :popover-open')) return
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
      onDoubleClick={() => layout.setWidth(384)}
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

type FoldId = Gate['id'] | 'actions' | 'description' | 'context' | 'follow-ups'
type Folds = Partial<Record<FoldId, boolean>>
const sessionFolds = new Map<string, Folds>()

function Detail({ d, model, tab, setTab, diff, fileTree }: {
  d: PrDetail; model: string; tab: Tab; setTab: (t: Tab) => void; diff: DiffQuery; fileTree: ReactNode
}) {
  const fix = useFix(d, model)
  const [folds, setFolds] = useState<Folds>(() => sessionFolds.get(d.row.key) ?? {})
  const setFold = (id: FoldId, open: boolean) => {
    const next = { ...folds, [id]: open }
    setFolds(next)
    sessionFolds.set(d.row.key, next)
  }
  const jumpToGate = (id: Gate['id']) => {
    setTab('overview')
    setFold(id, true)
    requestAnimationFrame(() => {
      const target = document.getElementById('pr-fold-' + id)
      target?.scrollIntoView({ block: 'nearest' })
      target?.querySelector('button')?.focus({ preventScroll: true })
    })
  }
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
          <Utility icon="ext" label={demo ? t.detail.demoLink : d.github ? t.github.openPr : t.detail.bitbucket} disabled={demo} onClick={() => void api.openExternal(d.pr.url)} />
          <PrActions d={d} />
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
          {d.row.jiraKey && (d.jira
            ? <button type="button" className="linkish mono" onClick={() => void api.openExternal(d.jira!.url)}>{d.row.jiraKey}</button>
            : <span className="mono">{d.row.jiraKey}</span>)}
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
      <Verdict d={d} onGate={jumpToGate} />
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
        <Overview d={d} fix={fix} folds={folds} setFold={setFold} onGate={jumpToGate} />
      ) : tab === 'path' ? (
        <div className="prpath">
          <JourneyTab prKey={d.row.key} />
        </div>
      ) : (
        <div className="pr-files-grid">{fileTree}<PrFiles d={d} model={model} q={diff} /></div>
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
      {q.isLoading && <div><LoadingStatus /><div className="skeleton-code" aria-hidden="true">
        {['36%', '58%', '47%', '72%', '54%', '30%'].map((width) => <SkeletonLine key={width} width={width} />)}
      </div></div>}
      {q.error && <div className="errline">{errorText(q.error)}</div>}
      {d.github?.unavailable.files && <p className="quiet">{t.github.filesUnavailable}</p>}
      {q.data?.source === 'github' && !files.length && <p className="placeholder">{t.prDiff.none}</p>}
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

function githubClosedLabel(d: PrDetail): string | undefined {
  if (!d.github || d.pr.state === 'OPEN') return undefined
  return d.pr.state === 'MERGED' ? t.list.merged : t.list.declined
}

function gateDetail(g: Gate, d: PrDetail): string {
  const x = g.detail
  switch (x.gate) {
    case 'pipeline':
      if (d.github && x.status === 'none') return t.github.checkNone
      return x.status === 'failed' ? t.gates.pipeline.failed(x.failedStep?.split(':')[0]) : t.gates.pipeline[x.status]
    case 'review':
      return x.changesRequested ? t.gates.reviewChanges
        : x.decision === 'approved' ? t.github.reviewApproved
        : x.decision === 'required' ? t.github.reviewRequired
        : githubClosedLabel(d) ? t.github.approvedCount(x.approved)
        : x.decision === 'unknown' ? t.github.reviewUnknown
        : t.gates.review(x.approved, x.required)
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
      return githubClosedLabel(d) ?? (x.hasConflicts ? t.gates.mergeConflict(x.files.length) : x.state ? t.github.merge[x.state] : t.gates.mergeOk)
  }
}

function headline(r: Readiness): string {
  if (r.ready) return t.detail.verdictReady
  if (r.blockers > 0) return t.detail.verdictBlocked(r.blockers)
  return t.detail.verdictWaiting(readinessText(r).text)
}

function Verdict({ d, onGate }: { d: PrDetail; onGate: (id: Gate['id']) => void }) {
  const r = d.row.readiness
  const risk = d.row.risk
  const a = d.assessment
  const assess = useAssess()
  const running = useAssessFeed(d.row.key)?.running ?? false
  const busy = assess.isPending || running
  const [showFactors, setShowFactors] = useState(false)
  const closed = githubClosedLabel(d)
  return (
    <div className={'verdict pr-verdict' + (!closed && r.blockers ? ' blocking' : '')}>
      <div className="verdict-top">
        <div><h2>{closed ?? headline(r)}</h2><p>{a?.summary ?? (d.github ? t.github.noSummary : t.detail.noSummary)}</p></div>
        <div className={'riskline ' + risk.level}>
          <div className="risk-summary">
            <span className="lvl">{t.risk.title(t.risk.levelLower[risk.level])}</span>
            <span className="quiet">{t.risk.of100(risk.score)}</span>
          </div>
          <span className="risk-meter" aria-hidden="true"><span style={{ width: risk.score + '%' }} /></span>
          <button type="button" className="verdict-factors" aria-expanded={showFactors} onClick={() => setShowFactors(!showFactors)}>
            <Icon name={showFactors ? 'chev' : 'chevR'} />{t.shell.riskFactors(risk.factors.length)}
          </button>
        </div>
      </div>
      {showFactors && <div className="factors">{risk.factors.map((f, i) => <Factor key={i} f={f} />)}</div>}
      <ul className="gl">
        {r.gates.map((g) => (
          <li key={g.id} className={gateClass(g.state)}>
            <button type="button" onClick={() => onGate(g.id)}>
              <i aria-hidden /><b>{d.github && g.id === 'pipeline' ? t.github.checks : t.gates.names[g.id]}</b><span className="gd">{gateDetail(g, d)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="by"><Icon name="cpu" />{' '}
          {a ? (
            <>
              {t.detail.by} <b>{a.model}</b>
              {d.agentKind === 'fake' && <> ({t.detail.agentFake})</>} {t.detail.byRules(a.rules.length)} · {t.detail.commit} <span className="mono">{sha7(a.commit)}</span> ·{' '}
              <span title={a.usage ? t.detail.tokenParts(thousands(a.usage.input), thousands(a.usage.cacheRead), thousands(a.usage.output)) : undefined}>
                {t.detail.tokens(thousands(a.tokens))}
              </span>
              {a.toolCalls ? <> · {t.detail.toolCalls(a.toolCalls)}</> : null} ·{' '}
              {a.costReported === false ? <span title={a.provider === 'codex' ? t.detail.codexTokensHint : t.detail.costUnknownHint}>
                {a.provider === 'codex' ? t.detail.codexCost : t.detail.costUnknown}
              </span> : usd(a.costUsd)}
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

function PrActions({ d }: { d: PrDetail }) {
  const assess = useAssess()
  const running = useAssessFeed(d.row.key)?.running
  const copy = useMutation({ mutationFn: (text: string) => api.copyText(text) })
  return (
    <Popover label={t.shell.prActions} className="utility" trigger={<Icon name="dots" />}>
      <button type="button" className="pop-link" onClick={() => copy.mutate(d.pr.sourceBranch)}><Icon name="branch" />{t.shell.copyBranch}</button>
      <button type="button" className="pop-link" onClick={() => copy.mutate(d.pr.url)}><Icon name="copy" />{t.shell.copyLink}</button>
      <button type="button" className="pop-link" disabled={!d.agentAvailable || !!running || assess.isPending}
        onClick={() => assess.mutate({ keys: [d.row.key], force: true })}><Icon name="refresh" />{t.detail.reassess}</button>
      {copy.data && <p className="quiet" role="status">{t.shell.copied}</p>}
      {(assess.error || copy.error) && <p className="bad" role="alert">{errorText(assess.error ?? copy.error)}</p>}
      {!!assess.data?.errors.length && <p className="bad" role="alert">{codeText(assess.data.errors[0] ?? '')}</p>}
    </Popover>
  )
}

function Overview({ d, fix, folds, setFold, onGate }: { d: PrDetail; fix: Fix; folds: Folds; setFold: (id: FoldId, open: boolean) => void; onGate: (id: Gate['id']) => void }) {
  const pipeline = d.pipeline
  const open = d.bugbotNotes.filter((n) => n.open)
  const followUps = d.followUps.filter((f) => OPEN_FU.includes(f.status))
  const gates = d.row.readiness.gates
  const merge = gates.find((g) => g.id === 'merge')?.detail
  const summary = (id: Gate['id']) => {
    const gate = gates.find((item) => item.id === id)
    return gate && <span className={gate.state === 'fail' ? 'bad' : gate.state === 'warn' ? 'warn' : undefined}>{gateDetail(gate, d)}</span>
  }
  const fold = (id: FoldId, title: string, icon: IconName, note: ReactNode, meta: ReactNode, children: ReactNode) => {
    const expanded = folds[id] ?? false
    return (
      <section className="overview-fold" id={'pr-fold-' + id}>
        <button type="button" className="fold-head" aria-expanded={expanded} aria-controls={'pr-fold-body-' + id} onClick={() => setFold(id, !expanded)}>
          <Icon name={expanded ? 'chev' : 'chevR'} /><Icon name={icon} /><b>{title}</b><span className="fold-summary">{note}</span><small>{meta}</small>
        </button>
        <div className="fold-body" id={'pr-fold-body-' + id} hidden={!expanded}>{expanded && children}</div>
      </section>
    )
  }
  const desc = d.pr.description.trim().split('\n').find((line) => line.trim() && !line.startsWith('#')) ?? ''
  return (
    <>
    <Unblock d={d} fix={fix} onGate={onGate} />
    <div className="overview-folds">
      {fold('pipeline', d.github ? t.github.checks : t.detail.pipeline, 'flow',
        pipeline?.steps.find((step) => step.status === 'failed')?.name ?? summary('pipeline'),
        d.github ? pipeline?.steps.length : pipeline && ['#' + pipeline.buildNumber, pipeline.durationSec ? dur(pipeline.durationSec) : ''].filter(Boolean).join(' · '),
        d.github ? <GitHubChecks pipeline={pipeline} /> : <PipelineFold d={d} />)}
      {d.github && fold('actions', t.github.workflows, 'flow', null, null, <GitHubWorkflows prKey={d.pr.key} head={d.pr.headCommit} />)}
      {fold('bugbot', t.detail.bugbot, 'bug', summary('bugbot'), open.length ? t.detail.notes(open.length) : '', <BugbotFold d={d} fix={fix} />)}
      {fold('rules', t.detail.rules, 'rules', summary('rules'), d.assessment ? t.detail.byRules(d.assessment.rules.length) : '', <RulesFold d={d} />)}
      {fold('description', t.detail.description, 'doc', desc, d.pr.author.displayName, <Description d={d} />)}
      {fold('review', t.detail.review, 'users', summary('review'),
        d.github ? (githubClosedLabel(d) ? null : t.github.approvedCount(d.row.review.approved)) : t.detail.needApprovals(d.mergeChecks.requiredApprovals),
        <ReviewsFold d={d} fix={fix} />)}
      {fold('context', t.shell.context, 'link', d.jira?.summary, d.row.jiraKey, <ContextFold d={d} />)}
      {fold('follow-ups', t.followUps.prSection, 'next', followUps[0]?.title, followUps.length ? t.followUps.prSectionNote(followUps.length) : '', <FollowUpsBlock d={d} />)}
      {fold('merge', t.gates.names.merge, 'check', summary('merge'), null,
        merge?.gate === 'merge' && merge.files.length > 0
          ? <ul className="merge-files mono">{merge.files.map((file, i) => <li key={i}>{file}</li>)}</ul>
          : <p className="quiet">{merge?.gate === 'merge' ? summary('merge') : null}</p>)}
    </div>
    </>
  )
}

/**
 * What stands between this PR and the merge, one numbered line per blocker in gate order, each with its
 * source and the next step. Built from the gates, never from the agent's wording.
 */
function Unblock({ d, fix, onGate }: { d: PrDetail; fix: Fix; onGate: (id: Gate['id']) => void }) {
  const gates = d.row.readiness.gates
  const failing = (id: Gate['id']) => gates.some((g) => g.id === id && g.state === 'fail')
  const steps: { key: string; text: ReactNode; src: ReactNode; act: ReactNode }[] = []
  const details = (id: Gate['id']) => <button type="button" className="linkish" onClick={() => onGate(id)}>{t.detail.unblockDetails}</button>
  for (const g of GATE_ORDER) {
    if (!failing(g)) continue
    const gate = gates.find((x) => x.id === g) as Gate
    if (g === 'pipeline' && d.pipeline && !d.github) {
      const p = d.pipeline
      const failed = p.steps.filter((step) => step.status === 'failed')
      for (const step of failed) {
        const first = step.failureExcerpt?.trim().split('\n').find((line) => line.trim())
        steps.push({
          key: 'step-' + step.id,
          text: <>{t.detail.unblockStep(step.name)}{first && <span className="quiet"> · <span className="mono">{first.trim()}</span></span>}</>,
          src: <>{t.detail.pipeline} #{p.buildNumber}</>,
          act: <button type="button" className="linkish" onClick={() => openStep(d.row.key, p.id, step.id)}>{t.shell.openLog}</button>
        })
      }
      if (failed.length) continue
    }
    if (g === 'bugbot') {
      const blocking = d.bugbotNotes.filter((n) => n.open && n.severity && d.settings.bugbotBlocking.includes(n.severity))
      for (const n of blocking) {
        steps.push({
          key: 'bugbot-' + n.commentId,
          text: n.title,
          src: <>{t.detail.bugbot} {n.severity && t.shell.severity[n.severity]}{n.path && <> · <span className="mono">{shortPath(n.path)}{n.line ? ':' + n.line : ''}</span></>}</>,
          act: <FixLink fix={fix} ids={[n.commentId]} label={t.fix.one} />
        })
      }
      if (blocking.length) continue
    }
    if (g === 'rules' && d.assessment) {
      const failed = d.assessment.rules.filter((r) => r.verdict === 'fail' && !r.outOfScope)
      for (const r of failed) {
        steps.push({
          key: 'rule-' + r.title,
          text: r.title,
          src: <>{r.source}{r.evidence && <> · <span className="mono">{r.evidence.split('\n')[0]}</span></>}</>,
          act: details('rules')
        })
      }
      if (failed.length) continue
    }
    steps.push({ key: 'gate-' + g, text: <>{t.gates.names[g]}: {gateDetail(gate, d)}</>, src: null, act: details(g === 'merge' ? 'merge' : g) })
  }
  if (!steps.length) return null
  return (
    <section className="unblock" aria-label={t.detail.unblock}>
      <h3>{t.detail.unblock}</h3>
      <ol>
        {steps.map((s, i) => (
          <li key={s.key}>
            <span className="n">{i + 1}</span>
            <div className="body">
              <div className="what">{s.text}</div>
              {s.src && <div className="src">{s.src}</div>}
            </div>
            <div className="act">{s.act}</div>
          </li>
        ))}
      </ol>
      {fix.error && <p className="bad" role="alert">{errorText(fix.error)}</p>}
    </section>
  )
}

function GitHubChecks({ pipeline }: { pipeline: PrDetail['pipeline'] }) {
  const g = t.github
  const checksUrl = pipeline?.url
  return (
    <div>
      {!pipeline && <p className="placeholder">{g.checkNone}</p>}
      {pipeline?.checksIncomplete && <p className="help">{g.checksIncomplete}</p>}
      {pipeline?.steps.map((step) => {
        const url = step.url
        return (
          <div className="line" key={step.id}>
            <span>{step.name}</span>
            <span>
              <GitHubCheckStatus check={step} />
              {url?.startsWith('https://github.com/') && <> {' · '}<button type="button" className="linkish"
                onClick={() => void api.openExternal(url)}>{g.checkOpen}</button></>}
            </span>
          </div>
        )
      })}
      {checksUrl && <button type="button" className="linkish" onClick={() => void api.openExternal(checksUrl)}>{g.moreChecks}</button>}
    </div>
  )
}

function PipelineFold({ d }: { d: PrDetail }) {
  const p = d.pipeline
  const ask = useMutation({
    mutationFn: async (step: NonNullable<PrDetail['pipeline']>['steps'][number]) => {
      if (!p) return
      const data = await api.getStepLog(d.row.key, p.id, step.id)
      const lines = parseLog(data.text)
      const excerpt = step.failureExcerpt?.trim().split('\n').map((line) => line.trim()) ?? []
      const first = excerpt.length ? lines.findIndex((line, i) => line.plain.includes(excerpt[0]!) &&
        excerpt.every((part, j) => lines[i + j]?.plain.includes(part))) : -1
      const stop = errorStops(lines)[0]
      const [a, b] = first >= 0 ? [first, first + excerpt.length - 1] : stop === undefined ? [undefined, undefined] : errorBlock(lines, stop)
      go({ screen: 'log', key: d.row.key, pipelineId: p.id, stepId: step.id,
        ...(a !== undefined && b !== undefined ? { line: a + 1, lineEnd: b + 1 } : {}) })
    }
  })
  if (!p) return <p className="placeholder">{t.detail.pipelineNone}</p>
  const failed = p.steps.filter((s) => s.status === 'failed')
  const rest = p.steps.filter((s) => s.status !== 'failed')
  return (
    <div className="pipeline-fold">
      {failed.map((step) => <div key={step.id} className="failure-step">
        <div className="pop-line bad"><span>{step.name}</span><span>{t.detail.stepFailed}{step.durationSec ? ' · ' + dur(step.durationSec) : ''}</span></div>
        {step.failureExcerpt && <pre className="log mono">{step.failureExcerpt}</pre>}
        <div className="failure-actions">
          <button type="button" className="linkish" onClick={() => openStep(d.row.key, p.id, step.id)}>{t.shell.openLog}</button>
          <button type="button" className="linkish" disabled={ask.isPending} onClick={() => ask.mutate(step)}>{t.shell.askLines}</button>
        </div>
      </div>)}
      {failed.length ? (
        <details className="inner-fold">
          <summary>{t.shell.otherSteps} · {rest.length}</summary>
          {!!rest.length && <PipelineSteps pipeline={p} steps={rest} onOpen={(s) => openStep(d.row.key, p.id, s.id)} />}
          <BuildDetails pipeline={p} />
        </details>
      ) : (
        <>
          <PipelineSteps pipeline={p} onOpen={(s) => openStep(d.row.key, p.id, s.id)} />
          <BuildDetails pipeline={p} />
        </>
      )}
      {ask.error && <p className="bad" role="alert">{errorText(ask.error)}</p>}
    </div>
  )
}

function BuildDetails({ pipeline }: { pipeline: NonNullable<PrDetail['pipeline']> }) {
  const note = buildTimeNote(pipeline)
  const url = pipeline.url
  return <>
    {url && <button type="button" className="linkish quiet" onClick={() => void api.openExternal(url)}>{t.detail.openBuild}</button>}
    {note && <p className="buildtime">{note}</p>}
  </>
}

function ReviewsFold({ d, fix }: { d: PrDetail; fix: Fix }) {
  const notes = d.reviewNotes
  return (
    <div>
      {!d.pr.reviewers.length && <p className="placeholder">{t.detail.noReviewers}</p>}
      {d.pr.reviewers.map((r) => {
        const [label, tone] = r.state === 'approved' ? [t.detail.approved, '']
          : r.state === 'changes_requested' ? [t.detail.changesRequested, 'bad']
          : [r.state === 'commented' ? t.github.reviewCommented : t.detail.notLooked, 'quiet']
        return <div className="line" key={r.user.id}>
          <span className="k">{r.user.displayName}</span><span className={tone}>{label}</span>
        </div>
      })}
      <div className="line"><span className="k">{t.detail.openDiscussions}</span><span>{d.openDiscussions}</span></div>
      {d.github && <section className="review-comments">
        <h3>{t.github.comments}</h3>
        {d.github.unavailable.comments && <p className="help">{t.github.commentsUnavailable}</p>}
        {!d.github.unavailable.comments && !d.github.comments.length && <p className="help">{t.github.commentsNone}</p>}
        {d.github.comments.map((comment) => {
          const note = notes.find((item) => item.commentId === comment.id)
          return (
            <div className="review-comment" key={comment.id}>
              <div className="line">
                <span>{comment.author.displayName} {comment.parentId !== undefined && <span className="quiet">· {t.github.reply}</span>}</span>
                {comment.inline && <span className="mono quiet">{shortPath(comment.inline.path)}{comment.inline.line ? `:${comment.inline.line}` : ''}</span>}
              </div>
              <Markdown text={comment.body} />
              {comment.resolved ? <span className="quiet">{t.github.resolved}</span> : note && <div className="fix-actions"><FixLink fix={fix} ids={[comment.id]} label={t.fix.one} /></div>}
            </div>
          )
        })}
      </section>}
      {!d.github && notes.length > 0 && (
        <section className="review-comments">
          <div className="line">
            <h3>{t.fix.comments}</h3>
            {notes.length > 1 && <FixLink fix={fix} ids={notes.map((n) => n.commentId)} label={t.fix.all(notes.length)} />}
          </div>
          {notes.map((n) => (
            <div className="review-comment" key={n.commentId}>
              <div className="line">
                <span>{n.author}</span>
                {n.path && <span className="mono quiet">{shortPath(n.path)}{n.line ? `:${n.line}` : ''}</span>}
              </div>
              <p>{n.text}</p>
              <div className="fix-actions">
                {n.replies > 0 && <span>{t.fix.replies(n.replies)}</span>}
                <FixLink fix={fix} ids={[n.commentId]} label={t.fix.one} />
              </div>
            </div>
          ))}
          {fix.error && notes.some((n) => fix.variables?.includes(n.commentId)) && <p className="bad" role="alert">{errorText(fix.error)}</p>}
        </section>
      )}
    </div>
  )
}

function BugbotFold({ d, fix }: { d: PrDetail; fix: Fix }) {
  const open = d.bugbotNotes.filter((n) => n.open)
  const blocking = open.filter((n) => n.severity && d.settings.bugbotBlocking.includes(n.severity))
  const gate = d.row.readiness.gates.find((g) => g.id === 'bugbot')?.detail
  return (
    <div>
      {gate?.gate === 'bugbot' && !gate.reviewed && <p className="placeholder">{t.detail.bugbotWaiting}</p>}
      {gate?.gate === 'bugbot' && gate.reviewed && !open.length && <p className="placeholder">{t.detail.bugbotClean}</p>}
      {blocking.length > 1 && (
        <div className="fix-actions">
          <FixLink fix={fix} ids={blocking.map((n) => n.commentId)} label={t.fix.allBlocking(blocking.length)} />
        </div>
      )}
      {open.map((n) => (
        <div className="bugbot-finding" key={n.commentId}>
          <span>{n.title}</span>
          <span className="mono quiet">{n.path ? shortPath(n.path) + (n.line ? ':' + n.line : '') : ''}</span>
          <span className={n.severity && d.settings.bugbotBlocking.includes(n.severity) ? (n.severity === 'medium' ? 'warn' : 'bad') : 'quiet'}>{n.severity && t.shell.severity[n.severity]}</span>
          <FixLink fix={fix} ids={[n.commentId]} label={t.fix.one} />
        </div>
      ))}
      {fix.error && open.some((n) => fix.variables?.includes(n.commentId)) && <p className="bad" role="alert">{errorText(fix.error)}</p>}
    </div>
  )
}

type Fix = ReturnType<typeof useFix>

function useFix(d: PrDetail, model: string) {
  const qc = useQueryClient()
  const key = d.row.key
  const mutation = useMutation({
    mutationFn: (ids: number[]) => {
      clearChatStream(key)
      return api.fixComments(key, ids, model)
    },
    onSettled: () => {
      clearChatStream(key)
      void qc.invalidateQueries({ queryKey: ['pr', key] })
      void qc.invalidateQueries({ queryKey: ['usage'] })
    },
    onSuccess: ({ change }) => {
      if (change) go({ screen: 'change', key, id: change.id })
    }
  })
  return { ...mutation, available: d.agentAvailable, model }
}

function FixLink({ fix, ids, label }: { fix: Fix; ids: number[]; label: string }) {
  const pending = fix.isPending && fix.variables.length === ids.length && ids.every((id, i) => id === fix.variables[i])
  return (
    <button
      type="button"
      className="linkish fix-link"
      disabled={!fix.available || fix.isPending}
      title={fix.available ? t.fix.hint(fix.model) : t.fix.noAgent}
      onClick={() => fix.mutate(ids)}
    >
      {pending ? t.fix.fixing : label}
    </button>
  )
}

function ContextFold({ d }: { d: PrDetail }) {
  const jira = d.jira
  const epicKey = d.assessment?.epic?.key ?? jira?.epic?.key
  const context: ContextLink[] = d.assessment?.context.length ? [...d.assessment.context] : jira
    ? [{ label: jira.key, meta: jira.status, kind: 'jira', url: jira.url }]
    : []
  if (epicKey && !context.some((link) => link.kind === 'epic')) {
    context.push({ label: epicKey, kind: 'epic' })
  }
  return (
    <>
      {context.map((link, i) => {
        const url = link.url
        const action = link.kind === 'epic' && epicKey
          ? () => go({ screen: 'list', filter: { kind: 'epic', key: epicKey } })
          : url && (() => void api.openExternal(url))
        return <div className="pop-line" key={i}>
          {action ? <button type="button" className="linkish" onClick={action}>{link.label}</button> : null}
          {!action && <span>{link.label}</span>}
          {link.meta && <span className="quiet">{link.meta}</span>}
        </div>
      })}
      <Acceptance d={d} />
    </>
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

function RulesFold({ d }: { d: PrDetail }) {
  const a = d.assessment
  const [expanded, setExpanded] = useState(false)
  if (!a) return <p className="placeholder">{t.detail.noAssessmentRules}</p>
  const rules = [...a.rules].sort((x, y) => VERDICT_ORDER[x.verdict] - VERDICT_ORDER[y.verdict])
  const flagged = rules.filter((r) => r.verdict !== 'pass').length
  const visible = expanded ? rules : rules.slice(0, flagged)
  const hidden = rules.length - visible.length
  return (
    <div className="fold-rules">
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
  const r = t.requirements
  const a = d.assessment
  const jira = d.jira
  const key = jira?.key ?? a?.jiraKey ?? d.row.jiraKey ?? undefined
  const checked = a?.acceptance.length ? a.acceptance : null
  const items = checked ?? (jira?.acceptance ?? []).map((text) => ({ text, met: false, unknown: true, note: undefined }))
  const criteria = items.map((item) => item.text)
  const related = d.requirements ?? []
  const extras = related.filter((item) => matchingJiraCriterion(item, criteria) < 0)
  const met = checked?.filter((c) => c.met).length ?? 0
  const empty = !key ? t.detail.noTicket : !jira && !a?.acceptance.length && d.agentKind !== 'fake' ? t.detail.ticketUnread(key) : t.detail.noAcceptance
  const [editing, setEditing] = useState(false)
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
      {!items.length && !related.length && <p className="placeholder">{empty}</p>}
      {items.map((c, i) => {
        const linked = related.filter((item) => matchingJiraCriterion(item, criteria) === i)
        const result = !d.requirementsStale ? a?.requirementChecks?.find((check) => linked.some((item) => item.id === check.id)) : undefined
        return (
          <div className={`ac${checked && !c.unknown ? '' : ' unchecked'}`} key={i}>
            {checked && !c.unknown ? <Icon name={c.met ? 'check' : 'cross'} className={c.met ? 'okc' : 'bad'} /> : <span className="quiet" aria-hidden>–</span>}
            <div>
              {c.text}
              {linked.length ? <p className="quiet">{result ? r.check[result.status] : r.notChecked}{result?.note && ` · ${result.note}`}</p>
                : c.note && <span className="quiet"> — {c.note}</span>}
              {linked.map((item) => <RequirementSources key={item.id} item={item} repoId={d.settings.id} />)}
            </div>
          </div>
        )
      })}
      {!checked && items.length > 0 && <p className="placeholder">{t.detail.acceptanceUnchecked}</p>}
      {!!extras.length && <section className="req-links">
        <h4>{r.checked}</h4>
        {extras.map((item) => {
          const result = !d.requirementsStale ? a?.requirementChecks?.find((check) => check.id === item.id) : undefined
          return <div className="req-source" key={item.id}>
            <div>{item.text}</div>
            <p className="quiet">{result ? r.check[result.status] : r.notChecked}{result?.note && ` · ${result.note}`}</p>
            <RequirementSources item={item} repoId={d.settings.id} />
          </div>
        })}
      </section>}
      {d.requirementsStale && <p className="quiet">{r.stale}</p>}
      {d.pr.state === 'OPEN' && <button type="button" className="btn" aria-expanded={editing} onClick={() => setEditing(!editing)}>{r.linkPr}</button>}
      {editing && <ChooseRequirements repoId={d.settings.id} prKey={d.pr.key} />}
    </div>
  )
}

function RequirementSources({ item, repoId }: { item: NonNullable<PrDetail['requirements']>[number]; repoId: string }) {
  return <div className="row">
    {item.sources.filter((source) => !!source.url).map((source, index) => (
      <SourceLink key={index} id={item.importId} url={source.url!} label={source.title} />
    ))}
    <button type="button" className="linkish" onClick={() => go({ screen: 'imports', id: item.importId, repoId })}>{t.requirements.openImport}</button>
  </div>
}

function ChooseRequirements({ repoId, prKey }: { repoId: string; prKey: string }) {
  const [id, select] = useState('')
  const imports = useQuery({ queryKey: importsKey(repoId), queryFn: () => api.listRequirementImports(repoId) })
  const batch = imports.data?.find((entry) => entry.id === id)
  return <div className="req-links">
    <label>{t.requirements.chooseImport}<select value={id} onChange={(e) => select(e.target.value)}>
      <option value="">{t.requirements.choose}</option>
      {imports.data?.map((entry) => <option key={entry.id} value={entry.id}>
        {entry.jira || entry.text.trim().slice(0, 80) || t.requirements.sourceText}
      </option>)}
    </select></label>
    {imports.error && <p className="err" role="alert">{errorText(imports.error)}</p>}
    {batch && <RequirementLinks key={batch.id} batch={batch} prKey={prKey} />}
  </div>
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
  const stop = useMutation({ mutationFn: () => api.cancelChat(d.row.key) })
  const busy = send.isPending || propose.isPending
  const pending = send.isPending ? send.variables : propose.isPending ? propose.variables : undefined
  const error = send.error ?? propose.error ?? stop.error
  const stopped = send.error?.message.endsWith('chat-cancelled') === true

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
  const models = [...new Set([...d.models, model])]
  // "Make this change" and Next only under the latest answer, so they read as a reply to it
  const lastAgent = [...d.chat].reverse().find((m) => m.role === 'agent' && !m.remembered)
  const lastAgentThread = lastAgent
    ? entries.find((e) => e.kind === 'thread' && (e.answer?.id === lastAgent.id || e.replies.some((r) => r.id === lastAgent.id)))?.id
    : undefined
  const showNext = lastAgent?.next?.length && shown.some((entry) =>
    entry.kind === 'message' ? entry.message.id === lastAgent.id : entry.id === lastAgentThread)
  const input = useRef<HTMLTextAreaElement>(null)
  // the composer grows with the text, up to about ten lines
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [text, layout.mode])

  if (layout.mode === 'hidden') return null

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
          <b>{m.provider === 'codex' ? t.account.codex : t.detail.agent}</b> · {m.model}
          {change && <> · {t.change.label(change.revision)}</>}
          {m.usage && <div>
            {t.detail.tokens(thousands(m.usage.tokens))} · {m.usage.costUsd === undefined ? t.detail.codexCost : usd(m.usage.costUsd)}
          </div>}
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
        {stopped && <p className="quiet" role="status">{t.errors.codes['chat-cancelled']}</p>}
        {error && !stopped && (
          <p className="bad">
            {t.detail.chatError}: {errorText(error)}
          </p>
        )}
        <div ref={end} />
        </div>
      </div>
      {!!showNext && lastAgent && <NextLines d={d} m={lastAgent} busy={busy || !d.agentAvailable}
        onAsk={(question) => submit(question, 'ask', lastAgentThread)}
        onDo={(request) => submit(request, 'change', lastAgentThread)} />}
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
          {send.isPending ? <button type="button" className="btn" disabled={stop.isPending} onClick={() => stop.mutate()}>
            {t.detail.stopChat}
          </button> : <button
            type="button"
            className="btn primary"
            aria-label={t.detail.send}
            disabled={!text.trim() || busy || !d.agentAvailable}
            onClick={() => submit(text)}
          >
            <Icon name="send" />
          </button>}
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
