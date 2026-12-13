import { isGitHubRepo } from '@shared/domain/repoIdentity'
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { PrFilter, PrListResult, PrRow, PrSort } from '@shared/ipc'
import type { PrState, RepoSettings, Severity } from '@shared/types'
import { LoadingStatus, SkeletonLine } from '../components/Skeleton'
import { GATE_ORDER } from '@shared/types'
import { t } from '../i18n'
import { api, codeText, errorText, useAssess, usePrList, useRepos } from '../lib/api'
import { useLive } from '../lib/events'
import { go } from '../lib/route'
import { relative } from '../lib/format'
import { Crumb, Shell, Utility } from '../components/Shell'
import { Popover } from '../components/Popover'
import { usePreference } from '../lib/shellPreferences'
import { GateTicks, Icon, readinessText } from '../components/ui'
import { RepoTabs } from '../components/RepoTabs'

const STATES: PrState[] = ['OPEN', 'MERGED', 'DECLINED']

export function PrListScreen({ filter }: { filter: PrFilter }) {
  const [state, setState] = useState<PrState>('OPEN')
  const [sort, setSort] = useState<PrSort>('readiness')
  const [selected, setSelected] = useState<string | null>(null)
  const [columns, setColumns] = usePreference<string[]>('prColumns', [])
  const [expanded, setExpanded] = useState<string | null | undefined>()
  const list = usePrList({ state, filter, sort })
  const repos = useRepos().data ?? []
  const assess = useAssess()
  const auto = useLive((s) => s.autoAssess)
  const data = list.data
  // A new tab or filter shows ghost rows instead of the previous view's PRs while it loads.
  const ghost = list.isLoading || list.isPlaceholderData

  const title = listTitle(filter, data, repos)
  const rows = data?.groups.flatMap((g) => g.rows) ?? []
  const sel = selected ?? rows.find((r) => r.readiness.blockers > 0)?.key ?? null

  return (
    <Shell crumb={<Crumb parts={[{ label: title, bold: true }]} />} list={data}>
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
              <button key={s} type="button" role="tab" aria-selected={state === s} className={state === s ? 'on' : ''} onClick={() => { setSelected(null); setExpanded(null); setState(s) }}>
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
          <Popover label={t.shell.columns} className="utility" trigger={<Icon name="columns" />}>
            {EXTRA.map((col) => <label key={col} className="pop-line">
              <span>{t.list.cols[col]}</span><input type="checkbox" checked={columns.includes(col)}
                onChange={(event) => setColumns(event.target.checked ? [...columns, col] : columns.filter((c) => c !== col))} />
            </label>)}
          </Popover>
          <button
            type="button"
            className="btn primary"
            disabled={!data?.needsAssessment.length || assess.isPending || auto.running}
            onClick={() => data && assess.mutate({ keys: data.needsAssessment })}
            aria-busy={assess.isPending || auto.running}
          >
            <Icon name="refresh" className={assess.isPending || auto.running ? 'spin' : undefined} />
            {auto.running
              ? t.detail.autoAssessing(auto.queued)
              : assess.isPending
                ? t.list.assessing
                : t.list.assessChanged(data?.needsAssessment.length)}
          </button>
        </div>
        {list.error && <div className="errline">{errorText(list.error)}</div>}
        {!!data?.errors.length && <div className="errline" title={data.errors.map(codeText).join('\n')}>{t.list.errors}: {codeText(data.errors[0] ?? '')}</div>}
        {assess.data?.errors.length ? <div className="errline">{assess.data.errors.map(codeText).join('; ')}</div> : null}
        <div className="tablewrap">
          {data?.notice ? (
            <Notice notice={data.notice} />
          ) : (
            <table className="tt pr-list" aria-busy={list.isFetching}>
              <thead>
                <tr>
                  <th />
                  <th>{t.list.cols.pr}</th>
                  <th>{t.list.cols.readiness}{' '}
                    <span className="readiness-info" tabIndex={0} aria-label={t.list.legend + ' · ' + t.list.legendColour}><Icon name="info" /></span>
                  </th>
                  <th>{t.list.cols.risk}</th>
                  {EXTRA.filter((col) => columns.includes(col)).map((col) => <th key={col}>{t.list.cols[col]}</th>)}
                  <th>{t.list.cols.jira}</th>
                  <th className="r">{t.list.cols.updated}</th>
                  <th className="row-actions-width" aria-label={t.shell.actions} />
                </tr>
              </thead>
              <tbody>
                {ghost && <PrListSkeleton state={state} columns={EXTRA.filter((col) => columns.includes(col))} />}
                {!ghost && data?.groups.map((g) => (
                  <Group key={g.stack?.id ?? 'singles'} group={g} selected={sel} onSelect={setSelected} columns={columns}
                    expanded={expanded === undefined ? sel : expanded} onExpand={setExpanded} />
                ))}
                {!ghost && !!data?.older && (
                  <tr className="older">
                    <td colSpan={7 + columns.length}>
                      {t.list.older(rows.length, data.older)}{' '}
                      <button type="button" className="linkish" onClick={() => void api.openExternal(olderUrl(filter, state, repos))}>{t.list.openOnGitHub}</button>
                    </td>
                  </tr>
                )}
                {!ghost && data && !rows.length && (
                  <tr>
                    <td colSpan={7 + columns.length} className="empty">
                      {t.list.empty}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </main>
    </Shell>
  )
}

/** GitHub's own list for the closed PRs the app counted but did not load. */
function olderUrl(filter: PrFilter, state: PrState, repos: RepoSettings[]): string {
  const closed = state === 'MERGED' ? 'is:merged' : 'is:closed is:unmerged'
  const repo = filter.kind === 'repo' ? repos.find((r) => r.id === filter.repoId) : undefined
  if (repo) return `https://github.com/${encodeURIComponent(repo.workspace)}/${encodeURIComponent(repo.slug)}/pulls?q=${encodeURIComponent(`is:pr ${closed}`)}`
  return `https://github.com/pulls?q=${encodeURIComponent(`is:pr author:@me ${closed}`)}`
}

function PrListSkeleton({ columns, state }: { columns: readonly string[]; state: PrState }) {
  return (
    <>
      <tr className="group"><td colSpan={7 + columns.length}><LoadingStatus /></td></tr>
      {['28ch', '22ch', '31ch', '25ch', '19ch', '27ch'].map((width) => (
        <tr key={width} aria-hidden="true">
          <td className="num"><SkeletonLine width="3ch" /></td>
          <td><SkeletonLine width={width} /><div className="branch"><SkeletonLine width="72%" height={7} /></div></td>
          <td>
            {state === 'OPEN' && <span className="gates">{GATE_ORDER.map((gate) => <SkeletonLine key={gate} width="100%" height={13} />)}</span>}
            <SkeletonLine width="6ch" />
          </td>
          <td><SkeletonLine width="4ch" /></td>
          {columns.map((col) => <td key={col}><SkeletonLine width="5ch" /></td>)}
          <td><SkeletonLine width="7ch" /></td>
          <td className="r"><SkeletonLine width="4ch" /></td>
          <td />
        </tr>
      ))}
    </>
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
      <button type="button" className="btn" onClick={() => go(notice === 'no-repos' ? { screen: 'add-repo' } : { screen: 'account', tab: 'bitbucket' })}>
        {t.list.openSettings}
      </button>
    </div>
  )
}

const EXTRA = ['pipeline', 'review', 'bugbot'] as const

function Group({ group, selected, onSelect, columns, expanded, onExpand }: {
  group: PrListResult['groups'][number]; selected: string | null; onSelect: (key: string) => void; columns: string[]
  expanded: string | null; onExpand: (key: string | null) => void
}) {
  const st = group.stack
  const [closed, setClosed] = useState(false)
  return (
    <>
      <tr className="group">
        <td colSpan={7 + columns.length}>
          <button type="button" className="group-toggle" aria-expanded={!closed} onClick={() => setClosed(!closed)}>
            <Icon name={closed ? 'chevR' : 'chev'} />
            {group.kind === 'stack' && st ? (
              <span><b>{t.list.stack(st.title ?? group.rows[0]?.shortLabel ?? '')}</b> · {t.list.stackCount(group.rows.length)}
                {st.planPath && <> · {t.list.plan} <span className="mono">{st.planPath}</span></>}
              </span>
            ) : <span><b>{t.list.singles}</b> · {group.rows.length}</span>}
          </button>
        </td>
      </tr>
      {!closed && group.rows.map((r) => (
        <Row key={r.key} row={r} selected={selected === r.key} onSelect={() => onSelect(r.key)}
          columns={columns} expanded={expanded === r.key} toggle={() => { onSelect(r.key); onExpand(expanded === r.key ? null : r.key) }} />
      ))}
    </>
  )
}

function Row({ row, selected, onSelect, columns, expanded, toggle }: {
  row: PrRow; selected: boolean; onSelect: () => void; columns: string[]; expanded: boolean; toggle: () => void
}) {
  const open = () => go({ screen: 'pr', key: row.key })
  const cursor = useMutation({ mutationFn: () => api.openInCursor(row.key) })
  const isOpen = row.state === 'OPEN'
  const ready = readinessText(row.readiness)
  const risk = row.risk.level
  const rules = row.readiness.gates.find((g) => g.id === 'rules')?.detail
  return (
    <>
      <tr className={'pr' + (selected ? ' sel' : '')} onClick={onSelect} onDoubleClick={open}
        onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && open()} tabIndex={0} aria-selected={selected}>
        <td className="num">{row.id}</td>
        <td>
          <div className="title">
            <button type="button" className="linkish row-title" onClick={open}>{row.title}</button>
            {row.draft && <span className="draft">{t.list.draft}</span>}
          </div>
          <div className="branch"><span className="mono">{row.sourceBranch} → {row.destinationBranch}</span>
            {isGitHubRepo(row.repoId) && <span className="quiet"> · {t.github.name}</span>}
          </div>
        </td>
        <td>
          {isOpen ? (
            <span className="ready"><GateTicks readiness={row.readiness} /><span><span className={ready.cls}>{ready.text}</span>
              {!expanded && row.readiness.summary.kind === 'blockers' && <span className="ready-why">
                {row.readiness.gates.filter((g) => g.state === 'fail').map((g) => t.gates.names[g.id]).join(' · ')}
              </span>}
            </span></span>
          ) : <span className="quiet">{row.state === 'MERGED' ? t.list.merged : t.list.declined}</span>}
        </td>
        <td className={isOpen ? risk === 'low' ? 'quiet' : risk === 'medium' ? 'warn' : 'bad' : 'quiet'}>{isOpen ? t.risk.level[risk] : '—'}</td>
        {EXTRA.filter((col) => columns.includes(col)).map((col) => <td key={col}>{isOpen ? <CheckValue row={row} column={col} /> : '—'}</td>)}
        <td className={row.jiraKey ? 'mono' : isOpen ? 'warn' : 'quiet'}>{row.jiraKey ?? (isOpen ? t.list.noTicket : '—')}</td>
        <td className="r quiet">{relative(row.updatedOn)}</td>
        <td className="row-tools" onDoubleClick={(e) => e.stopPropagation()}>
          <Utility icon="code" label={t.detail.openInCursor} disabled={cursor.isPending} onClick={() => cursor.mutate()} />
          <button type="button" className="utility" aria-label={t.shell.expandRow} title={t.shell.expandRow} aria-expanded={expanded} onClick={toggle}>
            <Icon name="chev" className={expanded ? 'turned' : ''} />
          </button>
        </td>
      </tr>
      {(expanded || cursor.error) && <tr className="pr-expanded"><td colSpan={7 + columns.length}>
        {expanded && <div className="pr-expanded-grid">
          {EXTRA.map((col) => <div key={col}><small>{t.list.cols[col]}</small><CheckValue row={row} column={col} /></div>)}
          <div><small>{t.detail.rules}</small>{rules?.gate === 'rules' && rules.assessed ? t.gates.rulesCounts(rules.fail, rules.warn) : t.gates.rulesNone}</div>
          <button type="button" className="linkish" onClick={open}>{t.shell.openPr}</button>
        </div>}
        {cursor.error && <div className="bad" role="alert">{errorText(cursor.error)}</div>}
      </td></tr>}
    </>
  )
}

function CheckValue({ row, column }: { row: PrRow; column: (typeof EXTRA)[number] }) {
  const p = row.pipeline
  if (column === 'pipeline') {
    return <span className={p.status === 'failed' ? 'bad' : p.status === 'stopped' ? 'warn' : 'quiet'}>
      {p.status === 'failed' ? t.pipelineCol.failed(p.failedStep) : t.pipelineCol[p.status]}
    </span>
  }
  if (column === 'review') {
    return <span className={row.review.changesRequested ? 'bad' : ''}>
      {row.review.changesRequested ? t.reviewChanges : t.gates.review(row.review.approved, row.review.required)}
    </span>
  }
  return <span className="sev"><BugbotCounts counts={row.bugbot} /></span>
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
            {counts[s]} {t.shell.severity[s]}
          </span>
        </span>
      ))}
    </>
  )
}
