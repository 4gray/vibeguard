import { importsKey, RequirementLinks } from './Requirements'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FollowUpList, FollowUpPatch } from '@shared/ipc'
import type { FollowUp, FollowUpCategory, FollowUpPriority, FollowUpStatus } from '@shared/types'
import { FOLLOW_UP_CATEGORIES, FOLLOW_UP_PRIORITIES } from '@shared/types'
import { PRIORITY_LABEL } from '@shared/domain/followups'
import { LoadingStatus, SkeletonRows } from '../components/Skeleton'
import { t } from '../i18n'
import { api, codeText, errorText, useFollowUps, useHealthActions, useRepos } from '../lib/api'
import { go } from '../lib/route'
import { relative, shortDate } from '../lib/format'
import { Crumb, Shell } from '../components/Shell'
import { Icon, Priority } from '../components/ui'
import { Markdown } from '../components/Markdown'
import { JiraDraftPanel } from '../components/JiraDraft'

const TABS: FollowUpStatus[] = ['new', 'queued', 'later', 'handed-off', 'done', 'dismissed']
/** history tabs show no count: a growing number there is noise */
const COUNTED: FollowUpStatus[] = ['new', 'queued', 'later', 'handed-off']
const OPEN: FollowUpStatus[] = ['new', 'queued', 'later', 'handed-off']

interface Filters {
  repo: string
  /** show priorities up to and including this one */
  upTo: FollowUpPriority
  category: FollowUpCategory | 'all'
}

const FILTER_KEY = 'vg.inbox.filters'

function readFilters(): Filters {
  try {
    const v = JSON.parse(localStorage.getItem(FILTER_KEY) ?? 'null') as Partial<Filters> | null
    return { repo: v?.repo ?? 'all', upTo: (v?.upTo ?? 3) as FollowUpPriority, category: v?.category ?? 'all' }
  } catch {
    return { repo: 'all', upTo: 3, category: 'all' }
  }
}

export function InboxScreen({ status, id }: { status: FollowUpStatus; id?: string }) {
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

  const items = useMemo(
    () =>
      (data?.items ?? []).filter(
        (f) =>
          f.status === status &&
          (filters.repo === 'all' || f.repoId === filters.repo) &&
          f.priority <= filters.upTo &&
          (filters.category === 'all' || f.category === filters.category)
      ),
    [data, status, filters]
  )
  const inTab = (data?.items ?? []).filter((f) => f.status === status).length
  const selected = adding ? null : ((data?.items ?? []).find((f) => f.id === id && f.status === status) ?? items[0] ?? null)
  const pick = (f: FollowUp | null) => go({ screen: 'inbox', status, ...(f ? { id: f.id } : {}) })
  const first = repos[0]

  return (
    <Shell
      crumb={<Crumb parts={[{ label: t.followUps.title, bold: true }]} />}
      {...(first ? { models: { review: first.reviewModel, chat: first.chatModel } } : {})}
    >
      <main className="main">
        <div className="head">
          <h1>{t.followUps.title}</h1>
          <div className="seg" role="tablist" aria-label={t.followUps.title}>
            {TABS.map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={s === status}
                className={s === status ? 'on' : ''}
                onClick={() => {
                  setAdding(false)
                  go({ screen: 'inbox', status: s })
                }}
              >
                {t.followUps.statuses[s]}
                {COUNTED.includes(s) && !!data?.counts[s] && <em>{data.counts[s]}</em>}
              </button>
            ))}
          </div>
          <span className="fill" />
          <button type="button" className="btn" disabled={!repos.length} onClick={() => go({ screen: 'imports', ...(filters.repo === 'all' ? {} : { repoId: filters.repo }) })}>{t.requirements.material}</button>
          <button type="button" className="btn ghost" onClick={() => setAdding(true)} disabled={!repos.length}>
            <Icon name="plus" />
            {t.followUps.add}
          </button>
        </div>
        <FilterRow filters={filters} setFilters={setFilters} repos={data?.repos ?? []} />
        {q.error && <div className="errline">{errorText(q.error)}</div>}
        <div className="inbox">
          <div className="tablewrap">
            {q.isLoading && <div className="skeleton-inset"><LoadingStatus /><SkeletonRows /></div>}
            {items.length ? (
              <ItemTable items={items} selected={selected?.id ?? null} onPick={pick} />
            ) : (
              data && <div className="empty"><p>{inTab ? t.followUps.empty.filtered : t.followUps.empty[status]}</p></div>
            )}
          </div>
          {adding ? (
            <AddForm
              repos={data?.repos ?? []}
              defaultRepo={filters.repo === 'all' ? (data?.repos[0]?.id ?? '') : filters.repo}
              onDone={(f) => {
                setAdding(false)
                if (f) go({ screen: 'inbox', status: f.status, id: f.id })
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

function FilterRow({ filters, setFilters, repos }: { filters: Filters; setFilters: (f: Filters) => void; repos: FollowUpList['repos'] }) {
  const f = t.followUps.filters
  const repoName = repos.find((r) => r.id === filters.repo)?.slug ?? f.all
  return (
    <div className="filters">
      <FilterSelect
        label={f.repo}
        value={filters.repo}
        display={repoName}
        options={[{ value: 'all', label: f.all }, ...repos.map((r) => ({ value: r.id, label: r.slug }))]}
        onChange={(repo) => setFilters({ ...filters, repo })}
      />
      <FilterSelect
        label={f.priority}
        value={String(filters.upTo)}
        display={filters.upTo === 3 ? f.all : `P0–${PRIORITY_LABEL[filters.upTo]}`}
        options={FOLLOW_UP_PRIORITIES.map((p) => ({ value: String(p), label: p === 3 ? f.all : f.upTo(PRIORITY_LABEL[p]) }))}
        onChange={(v) => setFilters({ ...filters, upTo: Number(v) as FollowUpPriority })}
      />
      <FilterSelect
        label={f.category}
        value={filters.category}
        display={filters.category === 'all' ? f.all : t.followUps.categories[filters.category]}
        options={[{ value: 'all' as const, label: f.all }, ...FOLLOW_UP_CATEGORIES.map((c) => ({ value: c, label: t.followUps.categories[c] }))]}
        onChange={(category) => setFilters({ ...filters, category })}
      />
    </div>
  )
}

// ---------- list ----------

function originLine(f: FollowUp, repoSlug?: string): string {
  const who = f.origin.kind === 'comment' && f.origin.author ? `${f.origin.author}, ${t.followUps.origin.comment}` : t.followUps.origin[f.origin.kind]
  return [repoSlug, who].filter(Boolean).join(' · ')
}

function ItemTable({ items, selected, onPick }: { items: FollowUp[]; selected: string | null; onPick: (f: FollowUp) => void }) {
  const repoSlug = (id: string) => id.split('/')[1] ?? id
  const rows = useRef<HTMLTableSectionElement>(null)
  // ↑/↓ move through the list like the PR table; Enter is not needed, selection shows the detail
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = items.findIndex((f) => f.id === selected)
    const next = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (next) {
      onPick(next)
      requestAnimationFrame(() => rows.current?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.focus())
    }
  }
  return (
    <table className="tt fu-table">
      <thead>
        <tr>
          <th className="p">{t.followUps.cols.p}</th>
          <th>{t.followUps.cols.item}</th>
          <th>{t.followUps.cols.category}</th>
          <th>{t.followUps.cols.from}</th>
          <th className="r">{t.followUps.cols.age}</th>
        </tr>
      </thead>
      <tbody ref={rows} onKeyDown={onKey}>
        {items.map((f) => (
          <tr
            key={f.id}
            data-id={f.id}
            className={`pr${f.id === selected ? ' sel' : ''}`}
            tabIndex={f.id === selected ? 0 : -1}
            aria-selected={f.id === selected}
            onClick={() => onPick(f)}
          >
            <td className="p">
              <Priority p={f.priority} />
            </td>
            <td>
              <div className="title">{f.title}</div>
              <div className="branch">{originLine(f, repoSlug(f.repoId))}</div>
            </td>
            <td className="cat">{t.followUps.categories[f.category]}</td>
            <td className="quiet">{f.prId ? `#${f.prId}` : '—'}</td>
            <td className="r quiet">{relative(f.createdOn)}</td>
          </tr>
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

  return (
    <aside className="fdet" aria-label={f.title}>
      <div className="fdet-scroll">
        <div className="fmeta">
          <PickPriority value={f.priority} onChange={(priority) => update.mutate({ priority })} />
          <span className="quiet">·</span>
          <PickCategory value={f.category} onChange={(category) => update.mutate({ category })} />
          <span className="quiet">· {repo}</span>
          {warning === 'false-positive'
            ? <span className="quiet">· {t.health.falsePositive}</span>
            : f.status !== 'new' && <span className="quiet">· {statusNote(f)}</span>}
        </div>
        {panel === 'edit' ? (
          <EditForm f={f} onDone={(patch) => (patch ? go2(patch) : setPanel('none'))} />
        ) : (
          <>
            <h2>{f.title}</h2>
            {f.body && f.body !== f.title && <Markdown text={f.body} />}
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
          <dt>{t.followUps.created}</dt>
          <dd>{relative(f.createdOn)}</dd>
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
            <h4>{t.followUps.doneWhen}</h4>
            <ul className="done-list">
              {f.done.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="act">
          <h4>{t.followUps.act}</h4>
          {open ? (
            <>
              <div className="row">
                <button type="button" className="btn primary" disabled={!prOpen || doNow.isPending} onClick={() => doNow.mutate()}>
                  {doNow.isPending ? t.followUps.doing : t.followUps.doNow}
                </button>
                <button type="button" className={`btn${panel === 'handoff' ? ' on' : ''}`} aria-expanded={panel === 'handoff'} onClick={() => setPanel(panel === 'handoff' ? 'none' : 'handoff')}>
                  {t.followUps.handoff}
                </button>
                <button type="button" className="btn" disabled={cursor.isPending} onClick={() => cursor.mutate()}>
                  {t.followUps.openInCursor}
                </button>
                {!f.jira && (
                  <button type="button" className={`btn${panel === 'jira' ? ' on' : ''}`} aria-expanded={panel === 'jira'} onClick={() => setPanel(panel === 'jira' ? 'none' : 'jira')}>
                    {t.jira.open}
                  </button>
                )}
              </div>
              <div className="row second">
                {f.status === 'new' && (
                  <button type="button" className="btn ghost" onClick={() => go2({ status: 'queued' })}>
                    {t.followUps.keep}
                  </button>
                )}
                <button type="button" className="btn ghost" aria-expanded={panel === 'later'} onClick={() => setPanel(panel === 'later' ? 'none' : 'later')}>
                  {t.followUps.later}
                  <Icon name="chev" />
                </button>
                <button type="button" className="btn ghost" onClick={() => go2({ status: 'done' })}>
                  {t.followUps.markDone}
                </button>
                <button type="button" className="btn ghost" onClick={() => setPanel(panel === 'edit' ? 'none' : 'edit')}>
                  {t.followUps.edit}
                </button>
                <button type="button" className="btn ghost danger" aria-expanded={panel === 'dismiss'} onClick={() => setPanel(panel === 'dismiss' ? 'none' : 'dismiss')}>
                  {t.followUps.dismiss}
                </button>
              </div>
            </>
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
          {open && <p className="help">{prOpen && f.prId ? t.followUps.doNowHint(f.prId) : t.followUps.doNowNoPr}</p>}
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
