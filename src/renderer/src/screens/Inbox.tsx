import { importsKey, RequirementLinks } from './Requirements'
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FollowUpList, FollowUpPatch } from '@shared/ipc'
import type { FollowUp, FollowUpCategory, FollowUpPriority, FollowUpStatus } from '@shared/types'
import { FOLLOW_UP_CATEGORIES, FOLLOW_UP_PRIORITIES } from '@shared/types'
import { groupFollowUps, INBOX_HISTORY, INBOX_TABS, inboxTab, isActiveFollowUp, PRIORITY_LABEL, sortFollowUps, type InboxTab } from '@shared/domain/followups'
import { LoadingStatus, SkeletonRows } from '../components/Skeleton'
import { t } from '../i18n'
import { api, codeText, errorText, useFollowUps, useHealthActions, useRepos } from '../lib/api'
import { go } from '../lib/route'
import { relative, shortDate } from '../lib/format'
import { Crumb, Shell } from '../components/Shell'
import { Icon, Priority } from '../components/ui'
import { Popover } from '../components/Popover'
import { Markdown } from '../components/Markdown'
import { JiraDraftPanel } from '../components/JiraDraft'

const OPEN: FollowUpStatus[] = ['new', 'queued', 'later', 'handed-off']
/** history shows counts only for what can still come back: a growing number of done items is noise */
const HISTORY_COUNTED: FollowUpStatus[] = ['later', 'handed-off']

interface Filters {
  repo: string
  category: FollowUpCategory | 'all'
}

const FILTER_KEY = 'vg.inbox.filters'

function readFilters(): Filters {
  try {
    const v = JSON.parse(localStorage.getItem(FILTER_KEY) ?? 'null') as Partial<Filters> | null
    return { repo: v?.repo ?? 'all', category: v?.category ?? 'all' }
  } catch {
    return { repo: 'all', category: 'all' }
  }
}

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

/** A plain key press meant for the Inbox: no modifier, not typing, no popover open. */
export function inboxKey(e: KeyboardEvent): string | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || isTyping(e.target)) return null
  if (document.querySelector(':popover-open, dialog[open]')) return null
  return e.key.length === 1 ? e.key.toLowerCase() : e.key
}

export function InboxScreen({ status: view, id }: { status: FollowUpStatus | InboxTab; id?: string }) {
  const q = useFollowUps()
  const repos = useRepos().data ?? []
  const [filters, setFilters] = useState<Filters>(readFilters)
  const [adding, setAdding] = useState(false)
  const data = q.data

  useEffect(() => {
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(filters))
    } catch {
      // storage blocked: filters just reset next time
    }
  }, [filters])

  const all = useMemo(() => data?.items ?? [], [data])
  const byId = id ? all.find((f) => f.id === id) : undefined
  // links into New or Queued (notifications, PR page) open the tab the item lives in
  const tab: InboxTab | null = (INBOX_TABS as readonly string[]).includes(view)
    ? (view as InboxTab)
    : view === 'new' || view === 'queued' ? (byId && isActiveFollowUp(byId) ? inboxTab(byId.priority) : 'now') : null
  const history = tab ? null : (view as FollowUpStatus)
  const inView = (f: FollowUp) => (tab ? isActiveFollowUp(f) && inboxTab(f.priority) === tab : f.status === history)
  const passes = (f: FollowUp) => (filters.repo === 'all' || f.repoId === filters.repo) && (filters.category === 'all' || f.category === filters.category)
  const items = sortFollowUps(all.filter((f) => inView(f) && passes(f)))
  const tabCount = (x: InboxTab) => all.filter((f) => isActiveFollowUp(f) && inboxTab(f.priority) === x && passes(f)).length
  const inTab = all.filter(inView).length
  const selected = adding ? null : ((byId && inView(byId) ? byId : null) ?? items[0] ?? null)
  const here = tab ?? (history as FollowUpStatus)
  const pick = (f: FollowUp | null) => go({ screen: 'inbox', status: here, ...(f ? { id: f.id } : {}) })
  const first = repos[0]
  const groups = tab ? groupFollowUps(items) : [{ key: 'all', repoId: '', items }]

  const move = useRef<(step: number) => void>(() => {})
  useEffect(() => {
    move.current = (step: number) => {
      const order = groups.flatMap((g) => g.items)
      const i = order.findIndex((f) => f.id === selected?.id)
      const next = order[Math.max(0, Math.min(order.length - 1, i + step))]
      if (!next) return
      pick(next)
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`.fu-table [data-id="${CSS.escape(next.id)}"]`)?.focus())
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = inboxKey(e)
      if (key === 'j' || key === 'k') {
        e.preventDefault()
        move.current(key === 'j' ? 1 : -1)
      } else if (key === '1' || key === '2' || key === '3') {
        e.preventDefault()
        setAdding(false)
        go({ screen: 'inbox', status: INBOX_TABS[Number(key) - 1] as InboxTab })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const rest = tab && tab !== 'someday'
    ? INBOX_TABS.slice(INBOX_TABS.indexOf(tab) + 1).map((x) => ({ x, n: tabCount(x) })).filter((r) => r.n > 0)
    : []

  return (
    <Shell
      crumb={<Crumb parts={[{ label: t.followUps.title, bold: true }]} />}
      {...(first ? { models: { review: first.reviewModel, chat: first.chatModel } } : {})}
    >
      <main className="main">
        <div className="head">
          <h1>{t.followUps.title}</h1>
          <div className="seg" role="tablist" aria-label={t.followUps.title}>
            {INBOX_TABS.map((x) => {
              const n = tabCount(x)
              return (
                <button
                  key={x}
                  type="button"
                  role="tab"
                  aria-selected={x === tab}
                  className={x === tab ? 'on' : ''}
                  onClick={() => {
                    setAdding(false)
                    go({ screen: 'inbox', status: x })
                  }}
                >
                  {t.followUps.tabs[x]}
                  {n > 0 && <em>{n}</em>}
                </button>
              )
            })}
          </div>
          <span className="fill" />
          <FilterMenu filters={filters} setFilters={setFilters} repos={data?.repos ?? []} />
          <Popover label={t.followUps.history} className={`btn ghost${history ? ' on' : ''}`}
            trigger={<>{history ? t.followUps.statuses[history] : t.followUps.history}<Icon name="chev" /></>}>
            {(close) => INBOX_HISTORY.map((st) => (
              <button key={st} type="button" className="pop-link" aria-current={st === history ? 'true' : undefined}
                onClick={() => { close(); setAdding(false); go({ screen: 'inbox', status: st }) }}>
                {t.followUps.statuses[st]}
                {HISTORY_COUNTED.includes(st) && !!data?.counts[st] && <small>{data.counts[st]}</small>}
              </button>
            ))}
          </Popover>
          <Popover label={t.followUps.add} className="btn" trigger={<><Icon name="plus" />{t.followUps.add}</>}>
            {(close) => (
              <>
                <button type="button" className="pop-link" disabled={!repos.length} onClick={() => { close(); setAdding(true) }}>{t.followUps.addTitle}</button>
                <button type="button" className="pop-link" disabled={!repos.length}
                  onClick={() => { close(); go({ screen: 'imports', ...(filters.repo === 'all' ? {} : { repoId: filters.repo }) }) }}>{t.requirements.material}</button>
              </>
            )}
          </Popover>
        </div>
        {q.error && <div className="errline">{errorText(q.error)}</div>}
        <div className="inbox">
          <div className="tablewrap">
            {q.isLoading && <div className="skeleton-inset"><LoadingStatus /><SkeletonRows /></div>}
            {items.length ? (
              <ItemTable groups={groups} grouped={!!tab} prTitles={data?.prTitles ?? {}} repos={data?.repos ?? []} selected={selected?.id ?? null} onPick={pick}
                onKey={(step) => move.current(step)} />
            ) : (
              data && <div className="empty"><p>{inTab ? t.followUps.empty.filtered : tab ? t.followUps.emptyTab[tab] : t.followUps.empty[history as FollowUpStatus]}</p></div>
            )}
            {!!rest.length && (
              <p className="fu-rest">
                {rest.map((r, i) => (
                  <span key={r.x}>
                    {i > 0 && ', '}
                    <button type="button" className="linkish" onClick={() => go({ screen: 'inbox', status: r.x })}>{t.followUps.moreIn(r.n, t.followUps.tabs[r.x])}</button>
                  </span>
                ))}
              </p>
            )}
            {!!items.length && tab && (
              <p className="fu-keys" aria-hidden="true">
                <span><kbd>J</kbd><kbd>K</kbd> {t.followUps.keys.move}</span>
                <span><kbd>D</kbd> {t.followUps.keys.doNow}</span>
                <span><kbd>L</kbd> {t.followUps.keys.later}</span>
                <span><kbd>X</kbd> {t.followUps.keys.dismiss}</span>
                <span><kbd>1</kbd>–<kbd>3</kbd> {t.followUps.keys.tabs}</span>
              </p>
            )}
          </div>
          {adding ? (
            <AddForm
              repos={data?.repos ?? []}
              defaultRepo={filters.repo === 'all' ? (data?.repos[0]?.id ?? '') : filters.repo}
              onDone={(f) => {
                setAdding(false)
                if (f) go({ screen: 'inbox', status: inboxTab(f.priority), id: f.id })
              }}
            />
          ) : selected && data ? (
            <Detail key={selected.id} f={selected} data={data} />
          ) : (
            <aside className="fdet quiet-pane">{data && items.length ? t.followUps.pick : ''}</aside>
          )}
        </div>
      </main>
    </Shell>
  )
}

// ---------- filters ----------

export function FilterSelect<T extends string>({ label, value, display, options, onChange }: { label: string; value: T; display: string; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <label className="fsel">
      {label} <b>{display}</b>
      <Icon name="chev" />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function FilterMenu({ filters, setFilters, repos }: { filters: Filters; setFilters: (f: Filters) => void; repos: FollowUpList['repos'] }) {
  const f = t.followUps.filters
  const repoName = repos.find((r) => r.id === filters.repo)?.slug ?? f.all
  const active = (filters.repo === 'all' ? 0 : 1) + (filters.category === 'all' ? 0 : 1)
  return (
    <Popover label={t.followUps.filter} className={`btn ghost${active ? ' on' : ''}`}
      trigger={<>{t.followUps.filter}{active > 0 && <em className="quiet">{active}</em>}<Icon name="chev" /></>}>
      <div className="filters stacked">
        <FilterSelect
          label={f.repo}
          value={filters.repo}
          display={repoName}
          options={[{ value: 'all', label: f.all }, ...repos.map((r) => ({ value: r.id, label: r.slug }))]}
          onChange={(repo) => setFilters({ ...filters, repo })}
        />
        <FilterSelect
          label={f.category}
          value={filters.category}
          display={filters.category === 'all' ? f.all : t.followUps.categories[filters.category]}
          options={[{ value: 'all' as const, label: f.all }, ...FOLLOW_UP_CATEGORIES.map((c) => ({ value: c, label: t.followUps.categories[c] }))]}
          onChange={(category) => setFilters({ ...filters, category })}
        />
        {active > 0 && <button type="button" className="linkish" onClick={() => setFilters({ repo: 'all', category: 'all' })}>{f.reset}</button>}
      </div>
    </Popover>
  )
}

// ---------- list ----------

function originLine(f: FollowUp, repoSlug?: string): string {
  const who = f.origin.kind === 'comment' && f.origin.author ? `${f.origin.author}, ${t.followUps.origin.comment}` : t.followUps.origin[f.origin.kind]
  return [repoSlug, who].filter(Boolean).join(' · ')
}

function ItemTable({ groups, grouped, prTitles, repos, selected, onPick, onKey }: {
  groups: { key: string; repoId: string; prKey?: string; prId?: number; items: FollowUp[] }[]
  grouped: boolean
  prTitles: Record<string, string>
  repos: FollowUpList['repos']
  selected: string | null
  onPick: (f: FollowUp) => void
  onKey: (step: number) => void
}) {
  const slug = (id: string) => repos.find((r) => r.id === id)?.slug ?? id.split('/')[1] ?? id
  // ↑/↓ move through the list like the PR table; selection shows the detail
  const keys = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    onKey(e.key === 'ArrowDown' ? 1 : -1)
  }
  return (
    <table className="tt fu-table" aria-label={t.followUps.title}>
      <tbody onKeyDown={keys}>
        {groups.map((g) => (
          <Fragment key={g.key}>
            {grouped && (
              <tr className="group">
                <td colSpan={3}>
                  {g.prKey ? (
                    <>
                      <button type="button" className="rowlink" onClick={() => go({ screen: 'pr', key: g.prKey as string })}>
                        <b>#{g.prId} {prTitles[g.prKey] ?? ''}</b>
                      </button>
                      {' · '}{slug(g.repoId)}
                    </>
                  ) : (
                    <><b>{t.followUps.repoWide}</b> · {slug(g.repoId)}</>
                  )}
                </td>
              </tr>
            )}
            {g.items.map((f) => (
              <tr
                key={f.id}
                data-id={f.id}
                className={`pr${f.id === selected ? ' sel' : ''}${f.status === 'new' ? ' unseen' : ''}`}
                tabIndex={f.id === selected ? 0 : -1}
                aria-selected={f.id === selected}
                onClick={() => onPick(f)}
              >
                <td className="p">
                  <Priority p={f.priority} />
                </td>
                <td>
                  <div className="title">{f.title}</div>
                  {!grouped && <div className="branch">{originLine(f, slug(f.repoId))}{f.prId ? ` · #${f.prId}` : ''}</div>}
                </td>
                <td className="r quiet meta">
                  {t.followUps.categories[f.category]} · {f.status === 'new' && grouped ? t.followUps.statusOne.new : relative(f.createdOn)}
                </td>
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}

// ---------- detail ----------

function whereText(w: NonNullable<FollowUp['where']>[number]): string {
  if (!w.line) return w.path
  return w.endLine && w.endLine !== w.line ? `${w.path}:${w.line}–${w.endLine}` : `${w.path}:${w.line}`
}

function inDays(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() + n)
  d.setHours(9, 0, 0, 0)
  return d.toISOString()
}

function useUpdate(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (patch: FollowUpPatch) => api.updateFollowUp(id, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['followups'] })
      void qc.invalidateQueries({ queryKey: ['pr'] })
    }
  })
}

function Detail({ f, data }: { f: FollowUp; data: FollowUpList }) {
  const qc = useQueryClient()
  const update = useUpdate(f.id)
  const { credential } = useHealthActions(f.repoId)
  const warning = data.credentialWarnings[f.id]
  const [panel, setPanel] = useState<'none' | 'handoff' | 'later' | 'dismiss' | 'edit' | 'jira' | 'requirements'>('none')
  const [note, setNote] = useState('')
  const [showDone, setShowDone] = useState(false)
  const imports = useQuery({ queryKey: importsKey(f.repoId), queryFn: () => api.listRequirementImports(f.repoId) })
  const sourceImports = imports.data?.filter((entry) => entry.id === f.origin.requirementImportId || entry.items.some(
    (item) => !item.replacedBy && item.decision?.kind === 'task' && item.decision.followUpId === f.id
  )) ?? []

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['followups'] })
    void qc.invalidateQueries({ queryKey: ['pr'] })
  }
  const prOpen = !!f.prKey && data.openPrs.includes(f.prKey)
  const open = OPEN.includes(f.status)
  const repo = data.repos.find((r) => r.id === f.repoId)?.slug ?? f.repoId

  const doNow = useMutation({
    mutationFn: () => api.startFollowUp(f.id),
    onSuccess: (r) => {
      refresh()
      if (r.changeId) go({ screen: 'change', key: r.prKey, id: r.changeId })
      else go({ screen: 'pr', key: r.prKey })
    }
  })
  const cursor = useMutation({
    mutationFn: () => api.openFollowUpInCursor(f.id),
    onSuccess: (r) => {
      setNote(t.followUps.cursorOpened(r.copied))
      refresh()
    }
  })
  const err = doNow.error ?? cursor.error ?? update.error ?? credential.error
  const setFalsePositive = (ignored: boolean) => {
    credential.mutate({ id: f.dedupeKey, ignored }, { onSuccess: () => setPanel('none') })
  }

  const go2 = (patch: FollowUpPatch) => {
    setPanel('none')
    update.mutate(patch)
  }

  const keys = useRef<(key: string) => boolean>(() => false)
  useEffect(() => {
    keys.current = (key) => {
      if (!open) return false
      if (key === 'd' && prOpen && !doNow.isPending) doNow.mutate()
      else if (key === 'l') setPanel(panel === 'later' ? 'none' : 'later')
      else if (key === 'x') setPanel(panel === 'dismiss' ? 'none' : 'dismiss')
      else if (key === 'h') setPanel('handoff')
      else if (key === 'o' && !cursor.isPending) cursor.mutate()
      else if (key === 'e') setPanel('edit')
      else return false
      return true
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = inboxKey(e)
      if (key && keys.current(key)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <aside className="fdet" aria-label={f.title}>
      <div className="fdet-scroll">
        <div className="fmeta">
          <PickPriority value={f.priority} onChange={(priority) => update.mutate({ priority })} />
          <span className="quiet">·</span>
          <PickCategory value={f.category} onChange={(category) => update.mutate({ category })} />
          <span className="quiet">· {repo} · {relative(f.createdOn)}</span>
          {warning === 'false-positive'
            ? <span className="quiet">· {t.health.falsePositive}</span>
            : f.status !== 'new' && <span className="quiet">· {statusNote(f)}</span>}
        </div>
        {panel === 'edit' ? (
          <EditForm f={f} onDone={(patch) => (patch ? go2(patch) : setPanel('none'))} />
        ) : (
          <>
            <h2>{f.title}</h2>
            {f.body && f.body !== f.title && <Body text={f.body} />}
          </>
        )}
        {sourceImports.some((entry) => entry.items.some((item) => item.decision?.kind === 'task' && item.decision.followUpId === f.id)) && (
          <div>
            <button type="button" className="btn" aria-expanded={panel === 'requirements'}
              onClick={() => setPanel(panel === 'requirements' ? 'none' : 'requirements')}>{t.requirements.linkPr}</button>
            {panel === 'requirements' && sourceImports.map((entry) => (
              <RequirementLinks key={entry.id} batch={entry} />
            ))}
          </div>
        )}
        <dl className="kv">
          {!!f.where?.length && (
            <>
              <dt>{t.followUps.where}</dt>
              <dd>
                {f.where.map((w) => (
                  <div key={whereText(w)} className="mono">
                    {whereText(w)}
                  </div>
                ))}
              </dd>
            </>
          )}
          <dt>{t.followUps.from}</dt>
          <dd>
            {originLine(f)}
            {sourceImports.map((entry) => (
              <div key={entry.id}>
                <button type="button" className="linkish" onClick={() => go({ screen: 'imports', id: entry.id, repoId: f.repoId })}>
                  {entry.jira || t.requirements.openImport}
                </button>
              </div>
            ))}
            {f.origin.kind === 'assessment' && f.origin.commit && <span className="quiet"> · {f.origin.commit.slice(0, 7)}</span>}
            {f.prKey && (
              <>
                {' · '}
                <button type="button" className="linkish" onClick={() => go({ screen: 'pr', key: f.prKey as string })}>
                  #{f.prId}
                </button>
              </>
            )}
          </dd>
          {f.jira && (
            <>
              <dt>Jira</dt>
              <dd>
                <button type="button" className="linkish mono" onClick={() => void api.openExternal(f.jira?.url as string)}>
                  {f.jira.key}
                </button>
                <span className="quiet"> · {relative(f.jira.at)}</span>
              </dd>
            </>
          )}
        </dl>
        {f.origin.kind === 'comment' && f.origin.quote && (
          <blockquote className="quote">
            {f.origin.quote}
            <span className="by">{f.origin.author}</span>
          </blockquote>
        )}
        {!!f.done?.length && (
          <div>
            <button type="button" className="fold-link" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
              <Icon name={showDone ? 'chev' : 'chevR'} />
              {t.followUps.doneWhen} <span className="quiet">· {t.followUps.checks(f.done.length)}</span>
            </button>
            {showDone && (
              <ul className="done-list">
                {f.done.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="act">
          {open ? (
            <div className="row">
              <button type="button" className="btn primary" disabled={!prOpen || doNow.isPending} onClick={() => doNow.mutate()}
                title={prOpen && f.prId ? t.followUps.doNowHint(f.prId) : undefined}>
                {doNow.isPending ? t.followUps.doing : t.followUps.doNow}
              </button>
              <Popover label={t.followUps.handOff} className={`btn${panel === 'handoff' || panel === 'jira' ? ' on' : ''}`}
                trigger={<>{t.followUps.handOff}<Icon name="chev" /></>}>
                {(close) => (
                  <>
                    <button type="button" className="pop-link" onClick={() => { close(); setPanel('handoff') }}>{t.followUps.handoff}<small>H</small></button>
                    <button type="button" className="pop-link" disabled={cursor.isPending} onClick={() => { close(); cursor.mutate() }}>{t.followUps.openInCursor}<small>O</small></button>
                    {!f.jira && <button type="button" className="pop-link" onClick={() => { close(); setPanel('jira') }}>{t.jira.open}</button>}
                  </>
                )}
              </Popover>
              <button type="button" className="btn ghost" aria-expanded={panel === 'later'} onClick={() => setPanel(panel === 'later' ? 'none' : 'later')}>
                {t.followUps.later}
                <Icon name="chev" />
              </button>
              <button type="button" className="btn ghost danger" aria-expanded={panel === 'dismiss'} onClick={() => setPanel(panel === 'dismiss' ? 'none' : 'dismiss')}>
                {t.followUps.dismiss}
              </button>
              <Popover label={t.followUps.moreActions} className="utility" trigger={<Icon name="dots" />}>
                {(close) => (
                  <>
                    {f.status === 'new' && <button type="button" className="pop-link" onClick={() => { close(); go2({ status: 'queued' }) }}>{t.followUps.keep}</button>}
                    <button type="button" className="pop-link" onClick={() => { close(); go2({ status: 'done' }) }}>{t.followUps.markDone}</button>
                    <button type="button" className="pop-link" onClick={() => { close(); setPanel('edit') }}>{t.followUps.edit}</button>
                  </>
                )}
              </Popover>
            </div>
          ) : (
            <div className="row">
              {warning === 'false-positive' ? (
                <button type="button" className="btn" disabled={credential.isPending} onClick={() => setFalsePositive(false)}>
                  {t.health.restoreCredential}
                </button>
              ) : (
                <button type="button" className="btn" onClick={() => go2({ status: 'queued' })}>
                  {t.followUps.reopen}
                </button>
              )}
              {f.changeId && f.prKey && (
                <button type="button" className="btn ghost" onClick={() => go({ screen: 'change', key: f.prKey as string, id: f.changeId as string })}>
                  {t.followUps.openChange}
                </button>
              )}
            </div>
          )}
          {panel === 'later' && (
            <div className="choices" role="group" aria-label={t.followUps.later}>
              <button type="button" className="btn small" onClick={() => go2({ status: 'later', later: { until: inDays(1) } })}>
                {t.followUps.laterTomorrow}
              </button>
              <button type="button" className="btn small" onClick={() => go2({ status: 'later', later: { until: inDays(7) } })}>
                {t.followUps.laterWeek}
              </button>
              {prOpen && (
                <button type="button" className="btn small" onClick={() => go2({ status: 'later', later: { untilMerged: true } })}>
                  {t.followUps.laterMerged}
                </button>
              )}
            </div>
          )}
          {open && !prOpen && <p className="help">{t.followUps.doNowNoPr}</p>}
          {open && panel === 'dismiss' && (
            <>
              <DismissForm busy={credential.isPending} onDone={(reason) => (reason === null ? setPanel('none') : go2({ status: 'dismissed', dismissReason: reason }))} />
              {warning === 'active' && (
                <div className="choices">
                  <button type="button" className="btn ghost" disabled={credential.isPending} onClick={() => setFalsePositive(true)}>
                    {t.health.markFalsePositive}
                  </button>
                </div>
              )}
            </>
          )}
          {note && <p className="help ok-note">{note}</p>}
          {err && <p className="help err">{errorText(err)}</p>}
          {f.changeId && open && f.prKey && (
            <p className="help">
              <button type="button" className="linkish" onClick={() => go({ screen: 'change', key: f.prKey as string, id: f.changeId as string })}>
                {t.followUps.openChange}
              </button>
            </p>
          )}
        </div>
        {panel === 'handoff' && <Handoff f={f} onCursor={() => cursor.mutate()} />}
        {panel === 'jira' && !f.jira && (
          <JiraDraftPanel
            f={f}
            onClose={() => setPanel('none')}
            onCreated={(r) => {
              setPanel('none')
              setNote([t.jira.created(r.key, r.sprint), ...r.warnings.map(codeText)].join(' · '))
              refresh()
            }}
          />
        )}
      </div>
    </aside>
  )
}

/** The reason, cut to a few lines until asked for more. */
function Body({ text }: { text: string }) {
  const long = text.length > 240 || text.split('\n').length > 4
  const [full, setFull] = useState(!long)
  return (
    <div className={full ? undefined : 'clamp'}>
      <Markdown text={text} />
      {long && (
        <button type="button" className="linkish" onClick={() => setFull(!full)}>
          {full ? t.followUps.less : t.followUps.more}
        </button>
      )}
    </div>
  )
}

function statusNote(f: FollowUp): string {
  if (f.status === 'later' && f.later) {
    return f.later.untilMerged ? t.followUps.laterUntilMerged : f.later.until ? t.followUps.laterUntil(shortDate(f.later.until.slice(0, 10))) : t.followUps.statusOne.later
  }
  if (f.status === 'dismissed' && f.dismissReason) return `${t.followUps.statusOne.dismissed}: ${f.dismissReason}`
  return t.followUps.statusOne[f.status]
}

function PickPriority({ value, onChange }: { value: FollowUpPriority; onChange: (p: FollowUpPriority) => void }) {
  return (
    <label className="inline-pick">
      <Priority p={value} />
      <select aria-label={t.followUps.priority} value={value} onChange={(e) => onChange(Number(e.target.value) as FollowUpPriority)}>
        {FOLLOW_UP_PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {t.followUps.priorityHelp[p]}
          </option>
        ))}
      </select>
    </label>
  )
}

function PickCategory({ value, onChange }: { value: FollowUpCategory; onChange: (c: FollowUpCategory) => void }) {
  return (
    <label className="inline-pick cat">
      {t.followUps.categories[value]}
      <select aria-label={t.followUps.category} value={value} onChange={(e) => onChange(e.target.value as FollowUpCategory)}>
        {FOLLOW_UP_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {t.followUps.categories[c]}
          </option>
        ))}
      </select>
    </label>
  )
}

function DismissForm({ busy, onDone }: { busy: boolean; onDone: (reason: string | null) => void }) {
  const [reason, setReason] = useState('')
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) onDone(reason)
      }}
    >
      <div className="input">
        <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t.followUps.dismissReason} aria-label={t.followUps.dismissReason} onKeyDown={(e) => e.key === 'Escape' && onDone(null)} />
      </div>
      <button type="submit" className="btn" disabled={busy}>
        {t.followUps.dismiss}
      </button>
      <button type="button" className="btn ghost" onClick={() => onDone(null)}>
        {t.followUps.cancel}
      </button>
    </form>
  )
}

function EditForm({ f, onDone }: { f: FollowUp; onDone: (patch: FollowUpPatch | null) => void }) {
  const [title, setTitle] = useState(f.title)
  const [body, setBody] = useState(f.body)
  return (
    <form
      className="edit-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (title.trim()) onDone({ title, body })
      }}
    >
      <div className="input">
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} aria-label={t.followUps.titlePh} placeholder={t.followUps.titlePh} />
      </div>
      <div className="input">
        <textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} aria-label={t.followUps.bodyPh} placeholder={t.followUps.bodyPh} />
      </div>
      <div className="row">
        <button type="submit" className="btn" disabled={!title.trim()}>
          {t.followUps.save}
        </button>
        <button type="button" className="btn ghost" onClick={() => onDone(null)}>
          {t.followUps.cancel}
        </button>
      </div>
    </form>
  )
}

function Handoff({ f, onCursor }: { f: FollowUp; onCursor: () => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['handoff', f.id, f.updatedOn], queryFn: () => api.followUpHandoff(f.id) })
  const [copied, setCopied] = useState(false)
  const save = useMutation({
    mutationFn: () => api.saveFollowUpHandoff(f.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['followups'] })
  })
  const copy = async () => {
    if (!q.data) return
    try {
      await navigator.clipboard.writeText(q.data.markdown)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }
  return (
    <section className="handoff" aria-label={t.followUps.handoffTitle}>
      <h4>{t.followUps.handoffTitle}</h4>
      {q.error && <p className="help err">{errorText(q.error)}</p>}
      {q.data && <pre className="ho selectable">{q.data.markdown}</pre>}
      <div className="row">
        <button type="button" className="btn" disabled={!q.data} onClick={() => void copy()}>
          {copied ? t.followUps.copied : t.followUps.copy}
        </button>
        <button type="button" className="btn" disabled={!q.data || save.isPending} title={q.data?.target ?? undefined} onClick={() => save.mutate()}>
          {q.data?.target ? t.followUps.saveToPlans : t.followUps.saveAs}
        </button>
        <button type="button" className="btn" onClick={onCursor}>
          {t.followUps.openInCursor}
        </button>
      </div>
      {save.data && <p className="help ok-note">{t.followUps.saved(save.data.path)}</p>}
      {save.error && <p className="help err">{errorText(save.error)}</p>}
    </section>
  )
}

// ---------- add ----------

function AddForm({ repos, defaultRepo, onDone }: { repos: FollowUpList['repos']; defaultRepo: string; onDone: (f: FollowUp | null) => void }) {
  const qc = useQueryClient()
  const [repoId, setRepoId] = useState(defaultRepo)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [category, setCategory] = useState<FollowUpCategory>('bugfix')
  const [priority, setPriority] = useState<FollowUpPriority>(2)
  const add = useMutation({
    mutationFn: () => api.addFollowUp({ repoId, title, body, category, priority }),
    onSuccess: (f) => {
      void qc.invalidateQueries({ queryKey: ['followups'] })
      onDone(f)
    }
  })
  return (
    <aside className="fdet">
      <form
        className="fdet-scroll edit-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (title.trim() && repoId) add.mutate()
        }}
      >
        <h2>{t.followUps.addTitle}</h2>
        <div className="input">
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.followUps.titlePh} aria-label={t.followUps.titlePh} />
        </div>
        <div className="input">
          <textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t.followUps.bodyPh} aria-label={t.followUps.bodyPh} />
        </div>
        <div className="fmeta">
          <FilterSelect label={t.followUps.repo} value={repoId} display={repos.find((r) => r.id === repoId)?.slug ?? '—'} options={repos.map((r) => ({ value: r.id, label: r.slug }))} onChange={setRepoId} />
          <FilterSelect
            label={t.followUps.priority}
            value={String(priority)}
            display={PRIORITY_LABEL[priority]}
            options={FOLLOW_UP_PRIORITIES.map((p) => ({ value: String(p), label: t.followUps.priorityHelp[p] }))}
            onChange={(v) => setPriority(Number(v) as FollowUpPriority)}
          />
          <FilterSelect
            label={t.followUps.category}
            value={category}
            display={t.followUps.categories[category]}
            options={FOLLOW_UP_CATEGORIES.map((c) => ({ value: c, label: t.followUps.categories[c] }))}
            onChange={setCategory}
          />
        </div>
        <div className="row">
          <button type="submit" className="btn primary" disabled={!title.trim() || !repoId || add.isPending}>
            {t.followUps.save}
          </button>
          <button type="button" className="btn ghost" onClick={() => onDone(null)}>
            {t.followUps.cancel}
          </button>
        </div>
        {add.error && <p className="help err">{errorText(add.error)}</p>}
      </form>
    </aside>
  )
}
