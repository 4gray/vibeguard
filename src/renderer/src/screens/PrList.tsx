import { useEffect, useRef, useState } from 'react'
import type { PrFilter, PrListResult, PrRow, PrSort } from '@shared/ipc'
import type { PrState, RepoSettings, Severity } from '@shared/types'
import { t } from '../i18n'
import { codeText, errorText, useAssess, usePrList, useRecent, useRepos } from '../lib/api'
import { useLive } from '../lib/events'
import { go, sameFilter } from '../lib/route'
import { clock, relative, thousands, usd } from '../lib/format'
import { TitleBar } from '../components/TitleBar'
import { GateTicks, Icon, RailItem, readinessText } from '../components/ui'
import { RecentSection } from '../components/RecentSection'
import { InboxItem, MemoryItem } from '../components/InboxItem'
import { RepoTabs } from '../components/RepoTabs'

const STATES: PrState[] = ['OPEN', 'MERGED', 'DECLINED']

export function PrListScreen({ filter }: { filter: PrFilter }) {
  const [state, setState] = useState<PrState>('OPEN')
  const [sort, setSort] = useState<PrSort>('readiness')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = usePrList({ state, filter, sort, query })
  const repos = useRepos().data ?? []
  const assess = useAssess()
  const auto = useLive((s) => s.autoAssess)
  const data = list.data

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const repoForModels = filter.kind === 'repo' ? repos.find((r) => r.id === filter.repoId) : repos[0]
  const title = listTitle(filter, data, repos)
  const rows = data?.groups.flatMap((g) => g.rows) ?? []
  const sel = selected ?? rows.find((r) => r.readiness.blockers > 0)?.key ?? null

  return (
    <div className="screen">
      <TitleBar
        center={
          <label className="cmd">
            <Icon name="search" />
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
              placeholder={t.search}
              aria-label={t.search}
            />
            <kbd>⌘K</kbd>
          </label>
        }
        {...(repoForModels ? { models: { review: repoForModels.reviewModel, chat: repoForModels.chatModel } } : {})}
      />
      <ListRail filter={filter} data={data} />
      <main className="main">
        {filter.kind === 'repo' && (
          <div className="rhead">
            <h1>{title}</h1>
            <RepoTabs repoId={filter.repoId} on="prs" {...(data ? { prs: data.counts.OPEN } : {})} />
          </div>
        )}
        <div className="head">
          {filter.kind !== 'repo' && <h1>{title}</h1>}
          <div className="seg" role="tablist" style={filter.kind === 'repo' ? { marginLeft: 0 } : undefined}>
            {STATES.map((s) => (
              <button key={s} type="button" role="tab" aria-selected={state === s} className={state === s ? 'on' : ''} onClick={() => setState(s)}>
                {t.list.tabs[s]}
                <em>{data?.counts[s] ?? ''}</em>
              </button>
            ))}
          </div>
          <div className="fill" />
          <button type="button" className="btn ghost" onClick={() => setSort(sort === 'readiness' ? 'updated' : 'readiness')}>
            {t.list.sort[sort]}
            <Icon name="chev" />
          </button>
          <button
            type="button"
            className="btn"
            disabled={!data?.needsAssessment.length || assess.isPending || auto.running}
            onClick={() => data && assess.mutate({ keys: data.needsAssessment })}
          >
            <Icon name="refresh" />
            {auto.running
              ? t.detail.autoAssessing(auto.queued)
              : assess.isPending
                ? t.list.assessing
                : t.list.assessChanged(data?.needsAssessment.length ?? 0)}
          </button>
        </div>
        {list.error && <div className="errline">{errorText(list.error)}</div>}
        {!!data?.errors.length && <div className="errline" title={data.errors.join('\n')}>{t.list.errors}: {data.errors[0]}</div>}
        {assess.data?.errors.length ? <div className="errline">{assess.data.errors.map(codeText).join('; ')}</div> : null}
        <div className="tablewrap">
          {data?.notice ? (
            <Notice notice={data.notice} />
          ) : (
            <table className="tt">
              <thead>
                <tr>
                  <th />
                  <th>{t.list.cols.pr}</th>
                  <th>{t.list.cols.readiness}</th>
                  <th>{t.list.cols.risk}</th>
                  <th>{t.list.cols.pipeline}</th>
                  <th>{t.list.cols.review}</th>
                  <th>{t.list.cols.bugbot}</th>
                  <th>{t.list.cols.jira}</th>
                  <th className="r">{t.list.cols.updated}</th>
                </tr>
              </thead>
              <tbody>
                {data?.groups.map((g) => (
                  <Group key={g.stack?.id ?? 'singles'} group={g} selected={sel} onSelect={setSelected} />
                ))}
                {data && !rows.length && (
                  <tr>
                    <td colSpan={9} className="empty">
                      {query ? t.list.emptyFiltered : t.list.empty}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
        <div className="legend">
          <span>{t.list.legend}</span>
          <span>{t.list.legendColour}</span>
        </div>
      </main>
    </div>
  )
}

function listTitle(filter: PrFilter, data: PrListResult | undefined, repos: RepoSettings[]): string {
  switch (filter.kind) {
    case 'mine':
    case 'review':
    case 'blocking':
      return t.list.titles[filter.kind]
    case 'repo':
      return repos.find((r) => r.id === filter.repoId)?.slug ?? filter.repoId
    case 'epic': {
      const e = data?.rail.epics.find((x) => x.key === filter.key)
      return e ? `${e.key} · ${e.title}` : filter.key
    }
  }
}

function Notice({ notice }: { notice: NonNullable<PrListResult['notice']> }) {
  return (
    <div className="empty">
      <p>{notice === 'no-repos' ? t.list.noRepos : t.list.notConfigured}</p>
      <button type="button" className="btn" onClick={() => go(notice === 'no-repos' ? { screen: 'add-repo' } : { screen: 'account' })}>
        {t.list.openSettings}
      </button>
    </div>
  )
}

function Group({ group, selected, onSelect }: { group: PrListResult['groups'][number]; selected: string | null; onSelect: (k: string) => void }) {
  const st = group.stack
  return (
    <>
      <tr className="group">
        <td colSpan={9}>
          {group.kind === 'stack' && st ? (
            <>
              <b>{t.list.stack(st.title ?? group.rows[0]?.shortLabel ?? '')}</b> · {t.list.stackCount(group.rows.length)}
              {st.planPath && (
                <>
                  {' '}
                  · {t.list.plan} <span className="mono">{st.planPath}</span>
                </>
              )}
            </>
          ) : (
            <b>{t.list.singles}</b>
          )}
        </td>
      </tr>
      {group.rows.map((r) => (
        <Row key={r.key} row={r} selected={selected === r.key} onSelect={() => onSelect(r.key)} />
      ))}
    </>
  )
}

function Row({ row, selected, onSelect }: { row: PrRow; selected: boolean; onSelect: () => void }) {
  const open = () => go({ screen: 'pr', key: row.key })
  const stackCls = row.stackPos === 'single' ? '' : ` stackcell${row.stackPos === 'middle' ? '' : ` ${row.stackPos}`}${row.state === 'MERGED' ? ' merged' : ''}`
  const isOpen = row.state === 'OPEN'
  return (
    <tr
      className={`pr${selected ? ' sel' : ''}`}
      onClick={onSelect}
      onDoubleClick={open}
      onKeyDown={(e) => e.key === 'Enter' && open()}
      tabIndex={0}
      aria-selected={selected}
    >
      <td className={`num${stackCls}`}>{row.id}</td>
      <td>
        <div className="title">
          <button type="button" className="linkish" style={{ textDecoration: 'none' }} onClick={open}>
            {row.title}
          </button>
          {row.draft && <span className="draft">{t.list.draft}</span>}
        </div>
        <div className="branch mono">
          {row.sourceBranch} → {row.destinationBranch}
        </div>
      </td>
      {isOpen ? <OpenCells row={row} /> : <ClosedCells row={row} />}
      <td className="r quiet">{relative(row.updatedOn)}</td>
    </tr>
  )
}

function OpenCells({ row }: { row: PrRow }) {
  const r = readinessText(row.readiness)
  const risk = row.risk.level
  const p = row.pipeline
  return (
    <>
      <td>
        <span className="ready">
          <GateTicks readiness={row.readiness} />
          <span>
            <span className={r.cls}>{r.text}</span>
            {/* which gates block, so the ticks need no legend */}
            {row.readiness.summary.kind === 'blockers' && (
              <span className="ready-why">
                {row.readiness.gates
                  .filter((g) => g.state === 'fail')
                  .map((g) => t.gates.names[g.id])
                  .join(' · ')}
              </span>
            )}
          </span>
        </span>
      </td>
      <td className={risk === 'low' ? 'quiet' : risk === 'medium' ? 'warn' : 'bad'}>{t.risk.level[risk]}</td>
      <td className={p.status === 'failed' ? 'bad' : p.status === 'stopped' ? 'warn' : 'quiet'}>
        {p.status === 'failed' ? t.pipelineCol.failed(p.failedStep) : t.pipelineCol[p.status]}
      </td>
      <td className={row.review.changesRequested ? 'bad' : row.review.approved === 0 ? 'quiet' : ''}>
        {row.review.changesRequested ? t.reviewChanges : t.gates.review(row.review.approved, row.review.required)}
      </td>
      <td className="sev">
        <BugbotCounts counts={row.bugbot} />
      </td>
      <td className={row.jiraKey ? 'mono' : 'warn'}>{row.jiraKey ?? t.list.noTicket}</td>
    </>
  )
}

function ClosedCells({ row }: { row: PrRow }) {
  return (
    <>
      <td className="quiet">{row.state === 'MERGED' ? t.list.merged : t.list.declined}</td>
      <td className="quiet">—</td>
      <td className="quiet">—</td>
      <td className="quiet">—</td>
      <td className="quiet">—</td>
      <td className={row.jiraKey ? 'mono' : 'quiet'}>{row.jiraKey ?? '—'}</td>
    </>
  )
}

const SEV_ORDER: Severity[] = ['critical', 'high', 'medium', 'low']

export function BugbotCounts({ counts }: { counts: Partial<Record<Severity, number>> }) {
  const parts = SEV_ORDER.filter((s) => counts[s])
  if (!parts.length) return <span className="quiet">—</span>
  return (
    <>
      {parts.map((s, i) => (
        <span key={s}>
          {i > 0 && ' · '}
          <span className={s === 'critical' || s === 'high' ? 'h' : s === 'medium' ? 'm' : ''}>
            {counts[s]} {s}
          </span>
        </span>
      ))}
    </>
  )
}

/** The list's rail; the Inbox and Memory screens show it too, with no filter selected. */
export function ListRail({ filter, data, here }: { filter: PrFilter | null; data: PrListResult | undefined; here?: 'inbox' | 'memory' }) {
  const rail = data?.rail
  const to = (f: PrFilter) => () => go({ screen: 'list', filter: f })
  const on = (f: PrFilter) => !!filter && sameFilter(f, filter)
  const recent = useRecent().data
  return (
    <nav className="rail">
      <div className="scroll">
        <h6>{t.rail.work}</h6>
        <InboxItem on={here === 'inbox'} />
        <MemoryItem on={here === 'memory'} />
        <RailItem on={on({ kind: 'mine' })} onClick={to({ kind: 'mine' })} count={rail?.mine}>
          {t.rail.mine}
        </RailItem>
        <RailItem on={on({ kind: 'review' })} onClick={to({ kind: 'review' })} count={rail?.review}>
          {t.rail.review}
        </RailItem>
        <RailItem on={on({ kind: 'blocking' })} onClick={to({ kind: 'blocking' })} count={rail?.blocking} countFail={!!rail?.blocking}>
          {t.rail.blocking}
        </RailItem>
        <RecentSection recent={recent} />
        {!!rail?.repos.length && <h6>{t.rail.repos}</h6>}
        {rail?.repos.map((r) => (
          <RailItem key={r.id} on={on({ kind: 'repo', repoId: r.id })} onClick={to({ kind: 'repo', repoId: r.id })} count={r.count}>
            {r.slug}
          </RailItem>
        ))}
        {!!rail?.epics.length && <h6>{t.rail.epics}</h6>}
        {rail?.epics.map((e) => (
          <RailItem key={e.key} on={on({ kind: 'epic', key: e.key })} onClick={to({ kind: 'epic', key: e.key })} count={e.count}>
            {e.key} · {e.title}
          </RailItem>
        ))}
      </div>
      {data && (
        <div className="meter">
          {t.rail.updatedAt} <b>{clock(data.fetchedAt)}</b>
          <br />
          {t.rail.today} <b>{thousands(data.usage.tokens)}</b> {t.rail.tokensWord} · <b>{usd(data.usage.usd)}</b>
        </div>
      )}
    </nav>
  )
}
